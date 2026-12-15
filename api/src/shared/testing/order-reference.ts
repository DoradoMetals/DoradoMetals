import assert from 'node:assert/strict'
import type { Message } from '#providers/resend/index.ts'

const OLD_WIDTH = 6
const OLD_PREFIX = /\b(?:PO|SO)\s+-/
const REFERENCE_LIKE = /\b(?:PO|SO)\s*-\s*\d+/g

export type OrderIdentity = { reference: string; number: number }

export function assertNumberShowsTheDifference(number: number): void {
  const plain = String(number)
  assert.ok(plain.length < OLD_WIDTH, `order ${number} is too long for a padded form to differ`)
  assert.notEqual(plain.padStart(OLD_WIDTH, '0'), plain)
}

function paddedFormsIn(text: string, number: number): string[] {
  const padded = String(number).padStart(OLD_WIDTH, '0')
  const found: string[] = []
  if (OLD_PREFIX.test(text)) found.push('a spaced PO/SO prefix')
  if (padded !== String(number) && new RegExp(`(?<![\\w#])${padded}(?!\\w)`).test(text)) {
    found.push(`the padded ${padded}`)
  }
  return found
}

function wrongReferencesIn(text: string, reference: string): string[] {
  return (text.match(REFERENCE_LIKE) ?? []).filter((token) => token !== reference)
}

export function assertTextHoldsOnlyTheReference(
  text: string,
  { reference, number }: OrderIdentity,
  what: string
): void {
  assert.deepEqual(paddedFormsIn(text, number), [], `${what} prints a padded form of the number`)
  assert.deepEqual(
    wrongReferencesIn(text, reference),
    [],
    `${what} prints a reference other than ${reference}`
  )
}

export function assertMailHoldsTheReference(
  message: Message,
  order: OrderIdentity,
  what: string,
  expected: { filenames?: string[]; body?: boolean } = {}
): void {
  const subject = message.subject ?? ''
  assert.ok(
    subject.includes(order.reference),
    `${what}: the subject ${subject} lacks ${order.reference}`
  )
  assertTextHoldsOnlyTheReference(subject, order, `${what}: the subject`)

  for (const [part, text] of [
    ['html', message.html],
    ['text', message.text],
  ] as const) {
    if (typeof text !== 'string') continue
    assertTextHoldsOnlyTheReference(text, order, `${what}: the ${part} body`)
    if (expected.body) {
      assert.ok(
        text.includes(order.reference),
        `${what}: the ${part} body lacks ${order.reference}`
      )
    }
  }

  const filenames = (message.attachments ?? []).map((attachment) => attachment.filename)
  for (const filename of filenames) {
    assertTextHoldsOnlyTheReference(filename, order, `${what}: the file name ${filename}`)
  }
  if (expected.filenames) assert.deepEqual(filenames, expected.filenames, `${what}: file names`)
}
