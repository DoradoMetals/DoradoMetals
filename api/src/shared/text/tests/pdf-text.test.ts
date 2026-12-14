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
  const text = await pdfText(textPdf(LINES))
  assert.deepEqual(
    text.split('\n').filter((l) => l.trim() !== ''),
    LINES
  )
})

test('an uncompressed stream and kerned TJ arrays read the same words', async () => {
  const text = await pdfText(textPdf(LINES, { compress: false, kerned: true }))
  assert.match(text, /ELM-88431 · 139\.0 g · 58\.1% 2\.531 oz/)
  assert.match(text, /Total \(fine\) \\ 2\.531 oz/)
})

test('hex strings and octal escapes decode as single bytes', async () => {
  const body = Buffer.from('BT <454C4D2D31> Tj ( \\267 12.0 g) Tj ET', 'latin1')
  const pdf = Buffer.concat([
    Buffer.from(`1 0 obj\n<< /Length ${body.length} >>\nstream\n`),
    body,
    Buffer.from('\nendstream\nendobj\n'),
  ])
  assert.equal((await pdfText(pdf)).trim(), 'ELM-1 · 12.0 g')
})

test('a corrupt deflate stream and a non-PDF read as no text, not an error', async () => {
  const pdf = Buffer.from(
    '1 0 obj\n<< /Filter /FlateDecode >>\nstream\nnot zlib\nendstream\nendobj\n'
  )
  assert.equal(await pdfText(pdf), '')
  assert.equal(await pdfText(Buffer.from('plain text, no streams')), '')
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

test('two megabytes of text-block starts with no end read as no text in under a second', async () => {
  const limit = 8_000
  const starts = 'BT '.repeat(Math.ceil((2 * MiB) / 3))
  const run = await readInChild(objectWith('/Length 0', Buffer.from(starts)), [], limit)
  finished(run, limit)
  assert.equal(run.threw, null)
  assert.ok(run.ms < 1000, `the read took ${run.ms} ms`)
  assert.equal(run.length, 0)
}, 20_000)

test('two megabytes of stream markers with no endstream read as no text in under a second', async () => {
  const limit = 8_000
  const markers = 'stream\n'.repeat(Math.ceil((2 * MiB) / 7))
  const run = await readInChild(Buffer.from(`1 0 obj\n<< >>\n${markers}`), [], limit)
  finished(run, limit)
  assert.equal(run.threw, null)
  assert.ok(run.ms < 1000, `the read took ${run.ms} ms`)
  assert.equal(run.length, 0)
}, 20_000)

test('a stream that inflates past 32 MB is unreadable and its text is not returned', async () => {
  const limit = 15_000
  const run = await readInChild(
    await flateStream('OVERSIZE-MARKER', 200 * MiB),
    ['OVERSIZE-MARKER'],
    limit
  )
  finished(run, limit)
  assert.equal(run.threw, null)
  assert.ok(run.ms < 2000, `the read took ${run.ms} ms`)
  assert.equal(run.counts[0], 0, 'the text of a stream past the 32 MB cap was returned')
}, 30_000)

test('two 40 MB streams are both unreadable and none of their text is returned', async () => {
  const limit = 20_000
  const pdf = Buffer.concat([
    await flateStream('MARK-1', 40 * MiB),
    await flateStream('MARK-2', 40 * MiB),
  ])
  const run = await readInChild(pdf, ['MARK-1', 'MARK-2'], limit)
  finished(run, limit)
  assert.equal(run.threw, null)
  assert.deepEqual(run.counts, [0, 0], 'a stream past the 32 MB bound was read')
}, 30_000)

test('the reader stops at 64 MB of decoded streams and returns the text read before it', async () => {
  const limit = 20_000
  const pdf = Buffer.concat([
    await flateStream('MARK-1', 30 * MiB),
    await flateStream('MARK-2', 30 * MiB),
    await flateStream('MARK-3', 30 * MiB),
  ])
  const run = await readInChild(pdf, ['MARK-1', 'MARK-2', 'MARK-3'], limit)
  finished(run, limit)
  assert.equal(run.threw, null)
  assert.deepEqual(run.counts, [1, 1, 0], 'the text read is not the first 64 MB of decoded bytes')
}, 30_000)

test('a stream that decodes past the bound leaves a small text stream after it readable', async () => {
  const limit = 15_000
  const pdf = Buffer.concat([
    await flateStream('BIG-MARKER', 200 * MiB),
    await flateStream('SMALL-MARKER', 0),
  ])
  const run = await readInChild(pdf, ['BIG-MARKER', 'SMALL-MARKER'], limit)
  finished(run, limit)
  assert.equal(run.threw, null)
  assert.deepEqual(run.counts, [0, 1], 'the small stream after the oversize one was not read')
}, 30_000)

test('a text stream after two streams that each decode past 32 MB is not read', async () => {
  const limit = 15_000
  const big = objectWith('/Filter /FlateDecode', await deflated('', 32 * MiB + 1024))
  const pdf = Buffer.concat([big, big, await flateStream('SMALL-MARKER', 0)])
  const run = await readInChild(pdf, ['SMALL-MARKER'], limit)
  finished(run, limit)
  assert.equal(run.threw, null)
  assert.deepEqual(run.counts, [0], 'the stream after the two oversize ones was read')
}, 30_000)

test('a text stream after three streams that each stop part way through 31.9 MB is not read', async () => {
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
  assert.deepEqual(run.counts, [0], 'the stream after the three failing ones was read')
}, 30_000)

test('streams that stop decoding after a few bytes leave the text stream after them readable', async () => {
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

test('a process that reads a 26 MB file of one stream of 25 GB of zeros ends in under three seconds', async () => {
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

test('a 5 MB stream with no filter after 60 MB of decoded streams is not read', async () => {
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
  assert.deepEqual(run.counts, [1, 1, 0], 'the stream that does not fit in what is left was read')
}, 30_000)

test('a flate stream that decodes past what 50 MB of earlier streams leave is not read', async () => {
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
  assert.deepEqual(run.counts, [1, 0], 'the stream past the document total was read')
}, 30_000)

const SMALL_STREAM = 'x\nendstream\nendobj\n'
const streamsThenText = (count: number, dict: string): Buffer =>
  Buffer.concat([
    Buffer.from(`1 0 obj\n<< ${dict} >>\nstream\n${SMALL_STREAM}`.repeat(count)),
    objectWith('', Buffer.from('BT (found) Tj ET')),
  ])

for (const [kind, dict] of [
  ['with no text', ''],
  ['that are images', '/Subtype /Image'],
] as const) {
  test(`a text stream after 4,096 streams ${kind} is not read`, async () => {
    const limit = 8_000
    const run = await readInChild(streamsThenText(4_096, dict), ['found'], limit)
    finished(run, limit)
    assert.equal(run.threw, null)
    assert.deepEqual(run.counts, [0], 'the 4,097th stream was read')
  }, 20_000)

  test(`a text stream after 4,095 streams ${kind} is read`, async () => {
    const limit = 8_000
    const run = await readInChild(streamsThenText(4_095, dict), ['found'], limit)
    finished(run, limit)
    assert.equal(run.threw, null)
    assert.deepEqual(run.counts, [1], 'the 4,096th stream was not read')
  }, 20_000)
}

test('a text block is read up to 4 MB, and the read ends there', async () => {
  const limit = 8_000
  const steps = 'T* '.repeat(Math.ceil((4 * MiB) / 3))
  const pdf = Buffer.concat([
    objectWith('', Buffer.from(`BT (first) Tj ${steps}(last) Tj ET`)),
    objectWith('', Buffer.from('BT (next) Tj ET')),
  ])
  const run = await readInChild(pdf, ['first', 'last', 'next'], limit)
  finished(run, limit)
  assert.equal(run.threw, null)
  assert.deepEqual(run.counts, [1, 0, 0], 'text past the 4 MB of blocks was read')
}, 20_000)

test('a block under 4 MB leaves a small block in the next stream readable', async () => {
  const limit = 8_000
  const steps = 'T* '.repeat(Math.floor((3.9 * MiB) / 3))
  const pdf = Buffer.concat([
    objectWith('', Buffer.from(`BT (before) Tj ${steps}ET`)),
    objectWith('', Buffer.from('BT (after) Tj ET')),
  ])
  const run = await readInChild(pdf, ['before', 'after'], limit)
  finished(run, limit)
  assert.equal(run.threw, null)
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
  const text = await pdfText(pdf)
  clearImmediate(next)
  for (const name of names)
    assert.ok(text.includes(name), `the text of ${name} is not in the result`)
  assert.ok(runs >= 40, `the event loop ran ${runs} times while the reader scanned 40 streams`)
})

test('blocks of 16 bytes that total exactly 4 MiB are read, and a block in the next stream is not', async () => {
  const limit = 15_000
  const count = (4 * MiB) / 16
  const blocks = Array.from({ length: count }, () => 'BT (abcde) Tj ET')
  blocks[0] = 'BT (aaaaa) Tj ET'
  blocks[count - 1] = 'BT (zzzzz) Tj ET'
  const body = Buffer.from(blocks.join(' '))
  assert.equal(body.length, count * 16 + (count - 1), 'the blocks do not total 4 MiB')
  const pdf = Buffer.concat([objectWith('', body), objectWith('', Buffer.from('BT (over) Tj ET'))])
  const run = await readInChild(pdf, ['aaaaa', 'zzzzz', 'over'], limit)
  finished(run, limit)
  assert.equal(run.threw, null)
  assert.deepEqual(run.counts, [1, 1, 0], 'the text past the 4 MiB of blocks was read')
}, 30_000)

test('a digit or an underscore that touches BT or ET makes it no keyword', async () => {
  const body = '9BT (nine) Tj ET _BT (under) Tj ET 0BT (zero) Tj ET BT (ok) Tj ET9 (tail) Tj ET'
  assert.equal(await pdfText(objectWith('', Buffer.from(body))), 'oktail\n')
})
