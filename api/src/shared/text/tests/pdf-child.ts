// Reads one PDF from stdin, runs pdfText over it and answers one JSON line:
// the milliseconds the reader took, the length of the text, whether the read
// was whole, how many times each marker named in argv appears in the text, and
// the message of anything thrown.
// The test file runs this in its own process so a slow or large read can be
// stopped from outside and never holds up the test run.
import { pdfText } from '#shared/text/pdf-text.ts'

const chunks: Buffer[] = []
for await (const chunk of process.stdin) chunks.push(chunk as Buffer)
const pdf = Buffer.concat(chunks)

let text = ''
let whole = false
let threw: string | null = null
const started = process.hrtime.bigint()
try {
  ;[text, whole] = await pdfText(pdf)
} catch (err) {
  threw = err instanceof Error ? err.message : String(err)
}
const ms = Number((process.hrtime.bigint() - started) / 1_000_000n)

const count = (marker: string): number => {
  let n = 0
  for (let at = text.indexOf(marker); at !== -1; at = text.indexOf(marker, at + marker.length)) n++
  return n
}

process.stdout.write(
  JSON.stringify({
    ms,
    length: text.length,
    whole,
    counts: process.argv.slice(2).map(count),
    threw,
  })
)
