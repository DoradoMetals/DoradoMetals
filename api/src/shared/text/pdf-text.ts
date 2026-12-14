import { createInflate } from 'node:zlib'

const STREAM = /(?<!end)stream\r?\n/g
const MAX_STREAM_BYTES = 32 * 1024 * 1024
const MAX_DOCUMENT_BYTES = 64 * 1024 * 1024
const MAX_STREAMS = 4096
const MAX_BLOCK_BYTES = 4 * 1024 * 1024
const INFLATE_CHUNK_BYTES = 256 * 1024
const TEXT_SHOWN = new Set(['Tj', 'TJ', "'", '"'])
const NEW_LINE = new Set(['Td', 'TD', 'T*', 'Tm', "'", '"'])
const WORD_GAP = -200

// Inflates one stream, counting the bytes as zlib gives them. The decode ends
// when the count passes `limit` or zlib refuses the stream. The result is the
// bytes only when the stream ended inside the limit, the count of what was
// decoded, whichever way it ended, and whether the count passed the limit.
const inflated = (data: Buffer, limit: number): Promise<[Buffer | null, number, boolean]> =>
  new Promise((resolve) => {
    const inflater = createInflate({ chunkSize: INFLATE_CHUNK_BYTES })
    const chunks: Buffer[] = []
    let count = 0
    let settled = false
    let over = false
    const settle = (complete: boolean): void => {
      if (settled) return
      settled = true
      inflater.destroy()
      resolve([complete ? Buffer.concat(chunks, count) : null, count, over])
    }
    inflater.on('data', (chunk: Buffer) => {
      count += chunk.length
      if (count > limit) {
        over = true
        settle(false)
      } else chunks.push(chunk)
    })
    inflater.on('end', () => settle(true))
    inflater.on('error', () => settle(false))
    inflater.end(data)
  })

const isDelimiter = (c: string): boolean => /[\s()<>[\]{}/%]/.test(c)

function literal(src: string, start: number): [string, number] {
  let depth = 1
  let out = ''
  let i = start + 1
  while (i < src.length && depth > 0) {
    const c = src[i]!
    if (c === '\\') {
      const n = src[i + 1] ?? ''
      const octal = /^[0-7]{1,3}/.exec(src.slice(i + 1, i + 4))
      if (octal) {
        out += String.fromCharCode(parseInt(octal[0], 8) & 0xff)
        i += 1 + octal[0].length
        continue
      }
      const named = 'nrtbf'.indexOf(n)
      const escaped = named === -1 ? n : '\n\r\t\b\f'[named]!
      out += n === '\r' || n === '\n' ? '' : escaped
      i += n === '\r' && src[i + 2] === '\n' ? 3 : 2
      continue
    }
    if (c === '(') depth += 1
    if (c === ')') depth -= 1
    if (depth > 0) out += c
    i += 1
  }
  return [out, i]
}

function hex(src: string, start: number): [string, number] {
  const end = src.indexOf('>', start)
  const close = end === -1 ? src.length : end
  const digits = src.slice(start + 1, close).replace(/[^0-9a-fA-F]/g, '')
  const even = digits.length % 2 === 0 ? digits : digits + '0'
  return [Buffer.from(even, 'hex').toString('latin1'), close + 1]
}

function shownText(content: string): string {
  let out = ''
  let operands: (string | number)[] = []
  let inArray = false
  let i = 0
  while (i < content.length) {
    const c = content[i]!
    if (/\s/.test(c)) {
      i += 1
    } else if (c === '%') {
      const eol = content.slice(i).search(/[\r\n]/)
      i = eol === -1 ? content.length : i + eol
    } else if (c === '(') {
      const [text, next] = literal(content, i)
      operands.push(text)
      i = next
    } else if (c === '<' && content[i + 1] === '<') {
      i += 2
    } else if (c === '>' && content[i + 1] === '>') {
      i += 2
    } else if (c === '<') {
      const [text, next] = hex(content, i)
      operands.push(text)
      i = next
    } else if (c === '[') {
      inArray = true
      i += 1
    } else if (c === ']') {
      inArray = false
      i += 1
    } else if (c === '/') {
      let j = i + 1
      while (j < content.length && !isDelimiter(content[j]!)) j += 1
      i = j
    } else {
      let j = i
      while (j < content.length && !isDelimiter(content[j]!)) j += 1
      const token = content.slice(i, j === i ? i + 1 : j)
      i = j === i ? i + 1 : j
      const number = Number(token)
      if (token !== '' && Number.isFinite(number) && /^[-+.\d]/.test(token)) {
        operands.push(number)
        continue
      }
      if (inArray) continue
      if (NEW_LINE.has(token)) out += '\n'
      if (TEXT_SHOWN.has(token)) {
        out += operands.map((o) => (typeof o === 'string' ? o : o < WORD_GAP ? ' ' : '')).join('')
      }
      if (token === 'ET') out += '\n'
      operands = []
    }
  }
  return out
}

// A letter, a digit or an underscore, tested by character code.
const isWordChar = (c: string | undefined): boolean => {
  if (c === undefined) return false
  const code = c.charCodeAt(0)
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 95
  )
}

// Gives the event loop one turn: the other work waiting on it runs before the
// reader goes on.
const turn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

// The first `word` at or after `from` that stands alone: no letter, digit or
// underscore touches it on either side.
function keywordAt(src: string, word: string, from: number): number {
  for (let at = src.indexOf(word, from); at !== -1; at = src.indexOf(word, at + 1)) {
    if (!isWordChar(src[at - 1]) && !isWordChar(src[at + word.length])) return at
  }
  return -1
}

// Each BT .. ET pair, found left to right in one pass. A BT with no ET after
// it ends the scan. The bytes of a pair run from the B of its BT to the T of
// its ET; at most `left` of them are scanned, and a pair that does not fit is
// cut there, which ends the scan. A pair that starts after the last of the
// `left` bytes is not scanned and counts as cut. Returns the text, the bytes
// scanned and whether a pair was cut.
function textBlocks(content: string, left: number): [string, number, boolean] {
  const blocks: string[] = []
  let used = 0
  let from = 0
  let cut = false
  while (!cut) {
    const begin = keywordAt(content, 'BT', from)
    if (begin === -1) break
    const end = keywordAt(content, 'ET', begin + 2)
    if (end === -1) break
    const take = Math.min(end + 2 - begin, left - used)
    cut = take < end + 2 - begin
    if (take > 0) blocks.push(shownText(content.slice(begin, begin + take)))
    used += take
    from = end + 2
  }
  return [blocks.join('\n'), used, cut]
}

// The /Filter value of a dictionary: a name, or an array from [ to the first
// ]. One pass: when no ] follows a [, none follows a later one, so a later [
// is not searched for.
function filterOf(dict: string): string {
  let closes = true
  for (let at = dict.indexOf('/Filter'); at !== -1; at = dict.indexOf('/Filter', at + 7)) {
    let i = at + '/Filter'.length
    while (i < dict.length && /\s/.test(dict[i]!)) i += 1
    if (dict[i] === '[' && closes) {
      const close = dict.indexOf(']', i)
      if (close !== -1) return dict.slice(i, close + 1)
      closes = false
    } else if (dict[i] === '/' && isWordChar(dict[i + 1])) {
      let j = i + 1
      while (isWordChar(dict[j])) j += 1
      return dict.slice(i, j)
    }
  }
  return ''
}

// Streams are read in file order. The dictionary of a stream is looked for only
// after the end of the stream before it. A stream with no endstream ends the
// read. Three totals bound one document, and the text read up to the point one
// is used up is returned, with `false` for whether the read is whole:
//   - MAX_STREAMS streams, every stream found counting as one;
//   - MAX_DOCUMENT_BYTES of decoded bytes, a stream counting what it decoded
//     whether it is read or not; a decode stops at the smaller of
//     MAX_STREAM_BYTES and what is left of that total, and a stream with no
//     filter is read only when it fits in what is left;
//   - MAX_BLOCK_BYTES of text blocks, taken in file order across streams.
// The read is not whole when a total or the stream bound kept any byte from
// being read: a stream that decodes past the bound, a stream the total cut or
// kept out, a text block the total cut, or a stream found after a total is
// used up. A stream the decoder refuses, a stream with a filter that is not
// decoded, an image and a cross-reference stream leave the read whole.
// After each stream scanned for text the event loop gets one turn.
export async function pdfText(bytes: Uint8Array): Promise<[string, boolean]> {
  const buffer = Buffer.from(bytes)
  const raw = buffer.toString('latin1')
  const streams = new RegExp(STREAM)
  const parts: string[] = []
  let previousEnd = 0
  let decodedBytes = 0
  let blockBytes = 0
  let streamCount = 0
  let whole = true
  for (let match = streams.exec(raw); match; match = streams.exec(raw)) {
    const spent = decodedBytes >= MAX_DOCUMENT_BYTES || blockBytes >= MAX_BLOCK_BYTES
    if (spent || streamCount >= MAX_STREAMS) {
      whole = false
      break
    }
    streamCount += 1
    const start = match.index + match[0].length
    const end = raw.indexOf('endstream', start)
    if (end === -1) break
    streams.lastIndex = end + 'endstream'.length
    const before = raw.slice(previousEnd, match.index)
    previousEnd = streams.lastIndex
    const head = before.slice(Math.max(0, before.lastIndexOf('obj')))
    if (/\/Subtype\s*\/Image|\/Type\s*\/XRef/.test(head)) continue
    const data = buffer.subarray(start, end)
    const filters = filterOf(head)
    const left = MAX_DOCUMENT_BYTES - decodedBytes
    let decoded: Buffer | null = null
    if (filters === '') {
      decodedBytes += data.length
      if (data.length <= left) decoded = data
      else whole = false
    } else if (filters.replace(/[[\]\s]/g, '') === '/FlateDecode') {
      const [bytesOut, count, over] = await inflated(data, Math.min(MAX_STREAM_BYTES, left))
      decodedBytes += count
      decoded = bytesOut
      if (over) whole = false
    }
    if (decoded) {
      const [text, used, cut] = textBlocks(decoded.toString('latin1'), MAX_BLOCK_BYTES - blockBytes)
      parts.push(text)
      blockBytes += used
      if (cut) whole = false
      await turn()
    }
  }
  return [parts.join('\n'), whole]
}
