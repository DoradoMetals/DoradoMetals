import { test } from 'vitest'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import path from 'node:path'
import { constants, createDeflate, deflateRawSync, deflateSync, inflateSync } from 'node:zlib'
import { pdfText } from '#shared/text/pdf-text.ts'
import { textPdf } from '#shared/text/tests/pdf-fixture.ts'

const LINES = ['ELM-88431 · 139.0 g · 58.1% 2.531 oz', 'Total (fine) \\ 2.531 oz']

test('a FlateDecode content stream yields its Tj strings, one line each', async () => {
  const [text] = await pdfText(textPdf(LINES))
  assert.deepEqual(
    text.split('\n').filter((l) => l.trim() !== ''),
    LINES
  )
})

test('an uncompressed stream and kerned TJ arrays read the same words', async () => {
  const [text] = await pdfText(textPdf(LINES, { compress: false, kerned: true }))
  assert.match(text, /ELM-88431 · 139\.0 g · 58\.1% 2\.531 oz/)
  assert.match(text, /Total \(fine\) \\ 2\.531 oz/)
})

const HEX_BODY = Buffer.from('BT <454C4D2D31> Tj ( \\267 12.0 g) Tj ET', 'latin1')
const HEX_PDF = Buffer.concat([
  Buffer.from(`1 0 obj\n<< /Length ${HEX_BODY.length} >>\nstream\n`),
  HEX_BODY,
  Buffer.from('\nendstream\nendobj\n'),
])

test('hex strings and octal escapes decode as single bytes', async () => {
  const [text] = await pdfText(HEX_PDF)
  assert.equal(text.trim(), 'ELM-1 · 12.0 g')
})

const CORRUPT_PDF = Buffer.from(
  '1 0 obj\n<< /Filter /FlateDecode >>\nstream\nnot zlib\nendstream\nendobj\n'
)
const NOT_A_PDF = Buffer.from('plain text, no streams')

test('a corrupt deflate stream and a non-PDF read as no text, not an error', async () => {
  const [corrupt] = await pdfText(CORRUPT_PDF)
  const [plain] = await pdfText(NOT_A_PDF)
  assert.equal(corrupt, '')
  assert.equal(plain, '')
})

// The reads below run in their own process (pdf-child.ts). A read that takes
// too long is stopped from outside and fails its test, so a slow run never
// holds up the file and a large one cannot take the test worker with it.
const MiB = 1024 * 1024
const READER = path.join(import.meta.dirname, 'pdf-child.ts')

type Reading = {
  finished: boolean
  detail: string
  ms: number
  wall: number
  length: number
  whole: boolean
  counts: number[]
  threw: string | null
}

function readInChild(pdf: Buffer, markers: string[], limitMs: number): Promise<Reading> {
  const unfinished = (detail: string): Reading => ({
    finished: false,
    detail,
    ms: Infinity,
    wall: Infinity,
    length: 0,
    whole: false,
    counts: markers.map(() => 0),
    threw: null,
  })
  return new Promise((resolve) => {
    const started = process.hrtime.bigint()
    const child = spawn(process.execPath, ['--max-old-space-size=1536', READER, ...markers])
    let out = ''
    let err = ''
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (err += d))
    child.stdin.on('error', () => {})
    child.on('error', (e) => resolve(unfinished(e.message)))
    const timer = setTimeout(() => child.kill('SIGKILL'), limitMs)
    child.on('close', (code, signal) => {
      clearTimeout(timer)
      if (code !== 0) return resolve(unfinished(`${signal ?? `exit ${code}`} ${err.slice(-300)}`))
      const wall = Number((process.hrtime.bigint() - started) / 1_000_000n)
      const read = JSON.parse(out) as Omit<Reading, 'finished' | 'detail' | 'wall'>
      resolve({ ...read, finished: true, detail: '', wall })
    })
    child.stdin.end(pdf)
  })
}

const objectWith = (dict: string, data: Buffer): Buffer =>
  Buffer.concat([
    Buffer.from(`1 0 obj\n<< ${dict} >>\nstream\n`, 'latin1'),
    data,
    Buffer.from('\nendstream\nendobj\n'),
  ])

// A flate stream of `head` followed by `bytes` of spaces, compressed as it is
// produced so a large stream never sits in memory decoded.
async function deflated(head: string, bytes: number): Promise<Buffer> {
  const deflater = createDeflate()
  const parts: Buffer[] = []
  deflater.on('data', (part: Buffer) => parts.push(part))
  const closed = once(deflater, 'end')
  deflater.write(Buffer.from(head))
  const block = Buffer.alloc(MiB, 0x20)
  for (let left = bytes; left > 0; left -= block.length) {
    const room = deflater.write(block.subarray(0, Math.min(left, block.length)))
    if (!room) await once(deflater, 'drain')
  }
  deflater.end()
  await closed
  return Buffer.concat(parts)
}

// One flate object: a text block that shows `marker`, then `filler` bytes that
// hold no text operator. It decodes to the size asked for and compresses to a
// few kilobytes.
const flateStream = async (marker: string, filler: number): Promise<Buffer> =>
  objectWith('/Filter /FlateDecode', await deflated(`BT (${marker}) Tj ET\n`, filler))

const finished = (run: Reading, limitMs: number): void =>
  assert.ok(run.finished, `the reader did not finish within ${limitMs} ms (${run.detail})`)

const readIsNotWhole = (run: Reading): void =>
  assert.equal(run.whole, false, 'a bound ended the read and the read is whole')

const readIsWhole = (run: Reading): void =>
  assert.equal(run.whole, true, 'no bound ended the read and the read is not whole')

test('two megabytes of text-block starts with no end read as no text, whole, in under a second', async () => {
  const limit = 8_000
  const starts = 'BT '.repeat(Math.ceil((2 * MiB) / 3))
  const run = await readInChild(objectWith('/Length 0', Buffer.from(starts)), [], limit)
  finished(run, limit)
  assert.equal(run.threw, null)
  readIsWhole(run)
  assert.ok(run.ms < 1000, `the read took ${run.ms} ms`)
  assert.equal(run.length, 0)
}, 20_000)

test('two megabytes of stream markers with no endstream read as no text, whole, in under a second', async () => {
  const limit = 8_000
  const markers = 'stream\n'.repeat(Math.ceil((2 * MiB) / 7))
  const run = await readInChild(Buffer.from(`1 0 obj\n<< >>\n${markers}`), [], limit)
  finished(run, limit)
  assert.equal(run.threw, null)
  readIsWhole(run)
  assert.ok(run.ms < 1000, `the read took ${run.ms} ms`)
  assert.equal(run.length, 0)
}, 20_000)

test('a stream that inflates past 32 MB is unreadable, its text is not returned and the read is not whole', async () => {
  const limit = 15_000
  const run = await readInChild(
    await flateStream('OVERSIZE-MARKER', 200 * MiB),
    ['OVERSIZE-MARKER'],
    limit
  )
  finished(run, limit)
  assert.equal(run.threw, null)
  readIsNotWhole(run)
  assert.ok(run.ms < 2000, `the read took ${run.ms} ms`)
  assert.equal(run.counts[0], 0, 'the text of a stream past the 32 MB cap was returned')
}, 30_000)

test('two 40 MB streams are both unreadable, none of their text is returned and the read is not whole', async () => {
  const limit = 20_000
  const pdf = Buffer.concat([
    await flateStream('MARK-1', 40 * MiB),
    await flateStream('MARK-2', 40 * MiB),
  ])
  const run = await readInChild(pdf, ['MARK-1', 'MARK-2'], limit)
  finished(run, limit)
  assert.equal(run.threw, null)
  readIsNotWhole(run)
  assert.deepEqual(run.counts, [0, 0], 'a stream past the 32 MB bound was read')
}, 30_000)

test('the reader stops at 64 MB of decoded streams, returns the text read before it and the read is not whole', async () => {
  const limit = 20_000
  const pdf = Buffer.concat([
    await flateStream('MARK-1', 30 * MiB),
    await flateStream('MARK-2', 30 * MiB),
    await flateStream('MARK-3', 30 * MiB),
  ])
  const run = await readInChild(pdf, ['MARK-1', 'MARK-2', 'MARK-3'], limit)
  finished(run, limit)
  assert.equal(run.threw, null)
  readIsNotWhole(run)
  assert.deepEqual(run.counts, [1, 1, 0], 'the text read is not the first 64 MB of decoded bytes')
}, 30_000)

test('a stream that decodes past the bound leaves a small text stream after it readable and the read is not whole', async () => {
  const limit = 15_000
  const pdf = Buffer.concat([
    await flateStream('BIG-MARKER', 200 * MiB),
    await flateStream('SMALL-MARKER', 0),
  ])
  const run = await readInChild(pdf, ['BIG-MARKER', 'SMALL-MARKER'], limit)
  finished(run, limit)
  assert.equal(run.threw, null)
  readIsNotWhole(run)
  assert.deepEqual(run.counts, [0, 1], 'the small stream after the oversize one was not read')
}, 30_000)

test('a text stream after two streams that each decode past 32 MB is not read and the read is not whole', async () => {
  const limit = 15_000
  const big = objectWith('/Filter /FlateDecode', await deflated('', 32 * MiB + 1024))
  const pdf = Buffer.concat([big, big, await flateStream('SMALL-MARKER', 0)])
  const run = await readInChild(pdf, ['SMALL-MARKER'], limit)
  finished(run, limit)
  assert.equal(run.threw, null)
  readIsNotWhole(run)
  assert.deepEqual(run.counts, [0], 'the stream after the two oversize ones was read')
}, 30_000)

test('a text stream after three streams that each stop part way through 31.9 MB is not read and the read is not whole', async () => {
  const limit = 15_000
  const whole = await deflated('', Math.floor(31.9 * MiB))
  const cut = whole.subarray(0, whole.length - 16)
  assert.throws(() => inflateSync(cut), 'the cut stream decodes without an error')
  const partial = inflateSync(cut, { finishFlush: constants.Z_SYNC_FLUSH })
  assert.ok(partial.length > 31 * MiB, `the cut stream decodes ${partial.length} bytes`)
  const failing = objectWith('/Filter /FlateDecode', cut)
  const pdf = Buffer.concat([failing, failing, failing, await flateStream('SMALL-MARKER', 0)])
  const run = await readInChild(pdf, ['SMALL-MARKER'], limit)
  finished(run, limit)
  assert.equal(run.threw, null)
  readIsNotWhole(run)
  assert.deepEqual(run.counts, [0], 'the stream after the three failing ones was read')
}, 30_000)

test('streams that stop decoding after a few bytes leave the text stream after them readable and the read whole', async () => {
  const limit = 8_000
  const invalidBlock = Buffer.from([0x78, 0x9c, 0xff, 0xff, 0xff, 0xff])
  const cutShort = deflateSync(Buffer.from('BT (cut) Tj ET')).subarray(0, 6)
  for (const bad of [invalidBlock, cutShort, invalidBlock]) {
    assert.throws(() => inflateSync(bad), 'a stream that should fail decodes without an error')
  }
  const pdf = Buffer.concat([
    objectWith('/Filter /FlateDecode', invalidBlock),
    objectWith('/Filter /FlateDecode', cutShort),
    objectWith('/Filter /FlateDecode', invalidBlock),
    objectWith('/Filter /FlateDecode', deflateSync(Buffer.from('BT (kept) Tj ET'))),
  ])
  const run = await readInChild(pdf, ['kept'], limit)
  finished(run, limit)
  assert.equal(run.threw, null)
  readIsWhole(run)
  assert.deepEqual(run.counts, [1], 'the text after the failed streams was not read')
}, 20_000)

test('four megabytes of filter openers in one dictionary read in under a second', async () => {
  const limit = 8_000
  const openers = '/Filter ['.repeat(Math.ceil((4 * MiB) / 9))
  const run = await readInChild(objectWith(openers, Buffer.from('BT (small) Tj ET')), [], limit)
  finished(run, limit)
  assert.equal(run.threw, null)
  assert.ok(run.ms < 1000, `the read took ${run.ms} ms`)
}, 20_000)

test('two megabytes of stream objects with no obj in the file read in under a second', async () => {
  const limit = 8_000
  const unit = '<< >>\nstream\nBT (n) Tj ET\nendstream\n'
  const run = await readInChild(
    Buffer.from(unit.repeat(Math.ceil((2 * MiB) / unit.length))),
    [],
    limit
  )
  finished(run, limit)
  assert.equal(run.threw, null)
  assert.ok(run.ms < 1000, `the read took ${run.ms} ms`)
}, 20_000)

test('BT and ET inside a longer word start and end no text block', async () => {
  const limit = 8_000
  const body = Buffer.from('ABT (one) Tj ETA BT (two) Tj ET')
  const run = await readInChild(objectWith('', body), ['one', 'two'], limit)
  finished(run, limit)
  assert.equal(run.threw, null)
  assert.deepEqual(run.counts, [0, 1])
}, 20_000)

test('the word stream inside a body starts no second read of that body', async () => {
  const limit = 8_000
  const body = Buffer.from('BT (a) Tj ET\nstream\nBT (b) Tj ET')
  const run = await readInChild(objectWith('', body), ['a', 'b'], limit)
  finished(run, limit)
  assert.equal(run.threw, null)
  assert.deepEqual(run.counts, [1, 1])
}, 20_000)

const adler32OfZeros = (bytes: number): Buffer => {
  const sum = bytes % 65521
  return Buffer.from([sum >> 8, sum & 0xff, 0, 1])
}

test('a process that reads a 26 MB file of one stream of 25 GB of zeros ends in under three seconds and the read is not whole', async () => {
  const limit = 10_000
  // One deflate block of 4 MiB of zeros ends with a full flush, so any number of
  // them in a row is one zlib stream. The file holds 6,400 of them: 25 GiB of
  // zeros in about 26 MB.
  const segment = deflateRawSync(Buffer.alloc(4 * MiB), {
    finishFlush: constants.Z_FULL_FLUSH,
    level: 9,
  })
  const framed = (segments: number): Buffer =>
    Buffer.concat([
      Buffer.from([0x78, 0x9c]),
      Buffer.concat(Array.from({ length: segments }, () => segment)),
      Buffer.from([0x03, 0x00]),
      adler32OfZeros(segments * 4 * MiB),
    ])
  assert.equal(inflateSync(framed(3)).length, 12 * MiB, 'the repeated segments are not one stream')
  const pdf = objectWith('/Filter /FlateDecode', framed(6_400))
  assert.ok(pdf.length > 25_000_000 && pdf.length <= 25 * MiB, `the file holds ${pdf.length} bytes`)
  const run = await readInChild(pdf, [], limit)
  finished(run, limit)
  assert.equal(run.threw, null)
  readIsNotWhole(run)
  assert.ok(run.wall < 3000, `the process ran ${run.wall} ms`)
}, 30_000)

test('the Filter entry after a FilterX entry in one dictionary is the one read', async () => {
  const limit = 8_000
  const body = deflateSync(Buffer.from('BT (filtered) Tj ET'))
  const run = await readInChild(
    objectWith('/FilterX 1 /Filter /FlateDecode', body),
    ['filtered'],
    limit
  )
  finished(run, limit)
  assert.equal(run.threw, null)
  assert.deepEqual(run.counts, [1])
}, 20_000)

test('a 5 MB stream with no filter after 60 MB of decoded streams is not read and the read is not whole', async () => {
  const limit = 20_000
  const late = Buffer.concat([Buffer.from('BT (late) Tj ET\n'), Buffer.alloc(5 * MiB, 0x20)])
  const pdf = Buffer.concat([
    await flateStream('MARK-1', 30 * MiB),
    await flateStream('MARK-2', 30 * MiB),
    objectWith('', late),
  ])
  const run = await readInChild(pdf, ['MARK-1', 'MARK-2', 'late'], limit)
  finished(run, limit)
  assert.equal(run.threw, null)
  readIsNotWhole(run)
  assert.deepEqual(run.counts, [1, 1, 0], 'the stream that does not fit in what is left was read')
}, 30_000)

test('a flate stream that decodes past what 50 MB of earlier streams leave is not read and the read is not whole', async () => {
  const limit = 20_000
  const raw = Buffer.concat([Buffer.from('BT (raw) Tj ET\n'), Buffer.alloc(20 * MiB, 0x20)])
  const pdf = Buffer.concat([
    objectWith('', raw),
    await flateStream('MARK-1', 30 * MiB),
    await flateStream('MARK-2', 30 * MiB),
  ])
  const run = await readInChild(pdf, ['MARK-1', 'MARK-2'], limit)
  finished(run, limit)
  assert.equal(run.threw, null)
  readIsNotWhole(run)
  assert.deepEqual(run.counts, [1, 0], 'the stream past the document total was read')
}, 30_000)

const SMALL_STREAM = 'x\nendstream\nendobj\n'
const smallStreams = (count: number, dict: string): Buffer =>
  Buffer.from(`1 0 obj\n<< ${dict} >>\nstream\n${SMALL_STREAM}`.repeat(count))
const streamsThenText = (count: number, dict: string): Buffer =>
  Buffer.concat([smallStreams(count, dict), objectWith('', Buffer.from('BT (found) Tj ET'))])

for (const [kind, dict] of [
  ['with no text', ''],
  ['that are images', '/Subtype /Image'],
] as const) {
  test(`a text stream after 4,096 streams ${kind} is not read and the read is not whole`, async () => {
    const limit = 8_000
    const run = await readInChild(streamsThenText(4_096, dict), ['found'], limit)
    finished(run, limit)
    assert.equal(run.threw, null)
    readIsNotWhole(run)
    assert.deepEqual(run.counts, [0], 'the 4,097th stream was read')
  }, 20_000)

  test(`a text stream after 4,095 streams ${kind} is read and the read is whole`, async () => {
    const limit = 8_000
    const run = await readInChild(streamsThenText(4_095, dict), ['found'], limit)
    finished(run, limit)
    assert.equal(run.threw, null)
    readIsWhole(run)
    assert.deepEqual(run.counts, [1], 'the 4,096th stream was not read')
  }, 20_000)
}

const IMAGE_STREAM = objectWith('/Subtype /Image', Buffer.from('not text'))
const TEXT_STREAM = objectWith('', Buffer.from('BT (found) Tj ET'))

for (const [kind, after, found] of [
  ['an image stream', [IMAGE_STREAM], 0],
  ['an image stream and then a text stream', [IMAGE_STREAM, TEXT_STREAM], 0],
] as const) {
  test(`${kind} after 4,096 streams is not read and the read is not whole`, async () => {
    const limit = 8_000
    const pdf = Buffer.concat([smallStreams(4_096, ''), ...after])
    const run = await readInChild(pdf, ['found'], limit)
    finished(run, limit)
    assert.equal(run.threw, null)
    readIsNotWhole(run)
    assert.deepEqual(run.counts, [found], 'a stream after the 4,096th was read')
  }, 20_000)
}

test('a text block is read up to 4 MB, the read ends there and the read is not whole', async () => {
  const limit = 8_000
  const steps = 'T* '.repeat(Math.ceil((4 * MiB) / 3))
  const pdf = Buffer.concat([
    objectWith('', Buffer.from(`BT (first) Tj ${steps}(last) Tj ET`)),
    objectWith('', Buffer.from('BT (next) Tj ET')),
  ])
  const run = await readInChild(pdf, ['first', 'last', 'next'], limit)
  finished(run, limit)
  assert.equal(run.threw, null)
  readIsNotWhole(run)
  assert.deepEqual(run.counts, [1, 0, 0], 'text past the 4 MB of blocks was read')
}, 20_000)

test('a block under 4 MB leaves a small block in the next stream readable and the read whole', async () => {
  const limit = 8_000
  const steps = 'T* '.repeat(Math.floor((3.9 * MiB) / 3))
  const pdf = Buffer.concat([
    objectWith('', Buffer.from(`BT (before) Tj ${steps}ET`)),
    objectWith('', Buffer.from('BT (after) Tj ET')),
  ])
  const run = await readInChild(pdf, ['before', 'after'], limit)
  finished(run, limit)
  assert.equal(run.threw, null)
  readIsWhole(run)
  assert.deepEqual(run.counts, [1, 1], 'the small block after a 3.9 MB block was not read')
}, 20_000)

test('the event loop gets a turn between the streams of a document with no filter', async () => {
  const names = Array.from({ length: 40 }, (_, n) => `s${String(n + 1).padStart(2, '0')}`)
  const pdf = Buffer.concat(names.map((name) => objectWith('', Buffer.from(`BT (${name}) Tj ET`))))
  let runs = 0
  let next: NodeJS.Immediate | undefined
  const tick = (): void => {
    runs += 1
    next = setImmediate(tick)
  }
  next = setImmediate(tick)
  const [text] = await pdfText(pdf)
  clearImmediate(next)
  for (const name of names)
    assert.ok(text.includes(name), `the text of ${name} is not in the result`)
  assert.ok(runs >= 40, `the event loop ran ${runs} times while the reader scanned 40 streams`)
})

// Blocks of 16 bytes (`BT (abcde) Tj ET`) in one body, a space between each,
// that total exactly 4 MiB. The first shows `aaaaa` and the last `zzzzz`.
const blocksOfFourMiB = (): Buffer => {
  const count = (4 * MiB) / 16
  const blocks = Array.from({ length: count }, () => 'BT (abcde) Tj ET')
  blocks[0] = 'BT (aaaaa) Tj ET'
  blocks[count - 1] = 'BT (zzzzz) Tj ET'
  const body = Buffer.from(blocks.join(' '))
  assert.equal(body.length, count * 16 + (count - 1), 'the blocks do not total 4 MiB')
  return body
}

test('blocks of 16 bytes that total exactly 4 MiB are read, a block in the next stream is not and the read is not whole', async () => {
  const limit = 15_000
  const pdf = Buffer.concat([
    objectWith('', blocksOfFourMiB()),
    objectWith('', Buffer.from('BT (over) Tj ET')),
  ])
  const run = await readInChild(pdf, ['aaaaa', 'zzzzz', 'over'], limit)
  finished(run, limit)
  assert.equal(run.threw, null)
  readIsNotWhole(run)
  assert.deepEqual(run.counts, [1, 1, 0], 'the text past the 4 MiB of blocks was read')
}, 30_000)

test('blocks of 16 bytes that total exactly 4 MiB with nothing after them are read and the read is whole', async () => {
  const limit = 15_000
  const run = await readInChild(objectWith('', blocksOfFourMiB()), ['aaaaa', 'zzzzz'], limit)
  finished(run, limit)
  assert.equal(run.threw, null)
  readIsWhole(run)
  assert.deepEqual(run.counts, [1, 1], 'a block inside the 4 MiB was not read')
}, 30_000)

test('a complete block after blocks that total exactly 4 MiB in one stream is not read and the read is not whole', async () => {
  const limit = 15_000
  const body = Buffer.concat([blocksOfFourMiB(), Buffer.from(' BT (extra) Tj ET')])
  const run = await readInChild(objectWith('', body), ['aaaaa', 'zzzzz', 'extra'], limit)
  finished(run, limit)
  assert.equal(run.threw, null)
  readIsNotWhole(run)
  assert.deepEqual(run.counts, [1, 1, 0], 'the block after the 4 MiB of blocks was read')
  const [alone] = await pdfText(objectWith('', blocksOfFourMiB()))
  const [text] = await pdfText(objectWith('', body))
  assert.equal(text.length, alone.length, 'the block that was not read changed the text')
  assert.equal(text, alone, 'the block that was not read changed the text')
}, 30_000)

test('a BT with no ET after blocks that total exactly 4 MiB in one stream leaves the read whole and the text unchanged', async () => {
  const limit = 15_000
  const alone = await readInChild(objectWith('', blocksOfFourMiB()), ['aaaaa', 'zzzzz'], limit)
  finished(alone, limit)
  const body = Buffer.concat([blocksOfFourMiB(), Buffer.from(' BT (open) Tj')])
  const run = await readInChild(objectWith('', body), ['aaaaa', 'zzzzz', 'open'], limit)
  finished(run, limit)
  assert.equal(run.threw, null)
  readIsWhole(run)
  assert.deepEqual(run.counts, [1, 1, 0], 'the text of the open BT was read')
  assert.equal(run.length, alone.length, 'the text is not the text of the blocks alone')
}, 30_000)

for (const [kind, after] of [
  ['an image stream', objectWith('/Subtype /Image', Buffer.from('not text'))],
  ['a stream with no text block', objectWith('', Buffer.from('0 0 m 10 10 l S'))],
] as const) {
  test(`${kind} after blocks that total exactly 4 MiB makes the read not whole`, async () => {
    const limit = 15_000
    const pdf = Buffer.concat([objectWith('', blocksOfFourMiB()), after])
    const run = await readInChild(pdf, ['aaaaa', 'zzzzz'], limit)
    finished(run, limit)
    assert.equal(run.threw, null)
    readIsNotWhole(run)
    assert.deepEqual(run.counts, [1, 1], 'a block inside the 4 MiB was not read')
  }, 30_000)
}

// Two flate streams of 30 MiB each, then a stream with no filter of 4 MiB, so
// that the three decode to exactly 64 MiB. The last shows `LAST-MARKER`. The
// body is one byte short of 4 MiB: the newline before `endstream` is the last
// byte of the stream.
async function documentOf64MiB(): Promise<Buffer> {
  const flate = async (marker: string): Promise<Buffer> => {
    const head = `BT (${marker}) Tj ET\n`
    const data = await deflated(head, 30 * MiB - head.length)
    assert.equal(inflateSync(data).length, 30 * MiB, `${marker} does not decode to 30 MiB`)
    return objectWith('/Filter /FlateDecode', data)
  }
  const head = Buffer.from('BT (LAST-MARKER) Tj ET\n')
  const body = Buffer.concat([head, Buffer.alloc(4 * MiB - 1 - head.length, 0x20)])
  return Buffer.concat([await flate('MARK-1'), await flate('MARK-2'), objectWith('', body)])
}

test('streams that decode to exactly 64 MiB are read, the last one with no filter included, and the read is whole', async () => {
  const limit = 20_000
  const run = await readInChild(await documentOf64MiB(), ['MARK-1', 'MARK-2', 'LAST-MARKER'], limit)
  finished(run, limit)
  assert.equal(run.threw, null)
  readIsWhole(run)
  assert.deepEqual(run.counts, [1, 1, 1], 'a stream inside the 64 MiB was not read')
}, 30_000)

test('one more stream after streams that decode to exactly 64 MiB makes the read not whole, and its text is not read', async () => {
  const limit = 20_000
  const document = await documentOf64MiB()
  const image = await readInChild(Buffer.concat([document, IMAGE_STREAM]), ['LAST-MARKER'], limit)
  finished(image, limit)
  assert.equal(image.threw, null)
  readIsNotWhole(image)
  assert.deepEqual(image.counts, [1], 'a stream inside the 64 MiB was not read')
  const text = await readInChild(
    Buffer.concat([document, objectWith('', Buffer.from('BT (after) Tj ET'))]),
    ['LAST-MARKER', 'after'],
    limit
  )
  finished(text, limit)
  assert.equal(text.threw, null)
  readIsNotWhole(text)
  assert.deepEqual(text.counts, [1, 0], 'the stream after the 64 MiB was read')
}, 40_000)

test('a flate stream that decodes to exactly 32 MiB is read and the read is whole', async () => {
  const limit = 15_000
  const head = 'BT (EXACT-MARKER) Tj ET\n'
  const data = await deflated(head, 32 * MiB - head.length)
  assert.equal(inflateSync(data).length, 32 * MiB, 'the stream does not decode to 32 MiB')
  const run = await readInChild(objectWith('/Filter /FlateDecode', data), ['EXACT-MARKER'], limit)
  finished(run, limit)
  assert.equal(run.threw, null)
  readIsWhole(run)
  assert.deepEqual(run.counts, [1], 'the stream of exactly 32 MiB was not read')
}, 30_000)

test('a digit or an underscore that touches BT or ET makes it no keyword', async () => {
  const body = '9BT (nine) Tj ET _BT (under) Tj ET 0BT (zero) Tj ET BT (ok) Tj ET9 (tail) Tj ET'
  const [text] = await pdfText(objectWith('', Buffer.from(body)))
  assert.equal(text, 'oktail\n')
})

const STATEMENT = [
  'Elemetal Refining LLC - Settlement statement',
  'ELM-88431 · 139.0 g · 58.1% 2.531 oz',
  'ELM-88432 · 60.4 g · 72.6% 1.410 oz',
  'ELM-88433 · Silver · 1,196 g · 92.0%',
  'ELM-88434 · 41.2 g · 61.0% 0.808 oz',
  'Total fine 4.749 oz',
]
const IMPORTED = [
  'Elemetal Refining LLC',
  'ELM-88431 · 10.0 g · 92.5% 0.297 oz',
  'ELM-88432 · 11.0 g · 92.5% 0.330 oz',
  'ELM-88433 · 200.0 g · 92.5% 5.948 oz',
  'ELM-88434 · Silver · 31.1 g · 99.9% 0.999 oz',
]
const OTHER_REFINER = ['Acme Assay Co', 'Lot 77 · 12.0 g · 58.5%']
const linesAsText = (lines: string[]): string => `\n${lines.join('\n')}\n`

// The documents the other suites of the API build, each read whole.
const DOCUMENTS: [string, Buffer, string][] = [
  ['a flate statement', textPdf(LINES), linesAsText(LINES)],
  ['a raw kerned statement', textPdf(LINES, { compress: false, kerned: true }), linesAsText(LINES)],
  ['a hex and octal body', HEX_PDF, 'ELM-1 · 12.0 g\n'],
  ['a corrupt deflate stream', CORRUPT_PDF, ''],
  ['a file with no stream', NOT_A_PDF, ''],
  ['an Elemetal statement, flate', textPdf(STATEMENT), linesAsText(STATEMENT)],
  ['an Elemetal statement, raw', textPdf(STATEMENT, { compress: false }), linesAsText(STATEMENT)],
  ['an Elemetal statement, kerned', textPdf(STATEMENT, { kerned: true }), linesAsText(STATEMENT)],
  ['an imported Elemetal statement', textPdf(IMPORTED), linesAsText(IMPORTED)],
  ['a statement from another refiner', textPdf(OTHER_REFINER), linesAsText(OTHER_REFINER)],
]

for (const [name, pdf, expected] of DOCUMENTS) {
  test(`${name} reads whole and gives its text`, async () => {
    const [text, whole] = await pdfText(pdf)
    assert.equal(text, expected)
    assert.equal(whole, true, 'a document far below every bound is not whole')
  })
}

const BESIDE = objectWith('', Buffer.from('BT (beside) Tj ET'))
const SKIPPED: [string, Buffer][] = [
  [
    'an image stream',
    objectWith(
      '/Subtype /Image /Filter /FlateDecode',
      deflateSync(Buffer.from('BT (picture) Tj ET'))
    ),
  ],
  ['a cross-reference stream', objectWith('/Type /XRef', Buffer.from('BT (index) Tj ET'))],
  [
    'a stream with a filter the reader does not decode',
    objectWith('/Filter /LZWDecode', Buffer.from('BT (packed) Tj ET')),
  ],
  ['a stream the decoder refuses', objectWith('/Filter /FlateDecode', Buffer.from('not zlib'))],
]

for (const [name, skipped] of SKIPPED) {
  test(`${name} beside a text stream is skipped and the read is whole`, async () => {
    for (const pdf of [Buffer.concat([skipped, BESIDE]), Buffer.concat([BESIDE, skipped])]) {
      const [text, whole] = await pdfText(pdf)
      assert.equal(text, 'beside\n')
      assert.equal(whole, true, 'a skipped stream made the read not whole')
    }
  })
}

test('a BT with no ET and a stream with no endstream read as text read to that point and are whole', async () => {
  const [open, openWhole] = await pdfText(
    objectWith('', Buffer.from('BT (kept) Tj ET BT (open) Tj'))
  )
  assert.equal(open, 'kept\n')
  assert.equal(openWhole, true, 'a BT with no ET made the read not whole')
  const [cut, cutWhole] = await pdfText(Buffer.from('1 0 obj\n<< >>\nstream\nBT (a) Tj ET'))
  assert.equal(cut, '')
  assert.equal(cutWhole, true, 'a stream with no endstream made the read not whole')
})
