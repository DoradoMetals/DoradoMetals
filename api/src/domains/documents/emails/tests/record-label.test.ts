import { test } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import { recordEmail } from '#documents/emails/record.ts'
import { logger } from '#shared/logging/logger.ts'

const ADDRESS = 'customer.name@example.test'

// An executor whose insert is rejected. Nothing reaches a database.
const rejecting = {
  query: async () => {
    throw new Error('insert rejected')
  },
} as unknown as PoolClient

function captureErrors(): { calls: unknown[][]; restore: () => void } {
  const original = logger.error.bind(logger)
  const calls: unknown[][] = []
  logger.error = ((...args: unknown[]) => {
    calls.push(args)
  }) as unknown as typeof logger.error
  return {
    calls,
    restore: () => {
      logger.error = original
    },
  }
}

const base = {
  kind: 'purchase_order_created' as const,
  to: ADDRESS,
  subject: 'Your order was received',
}

test('a rejected insert of a sent email is logged under a label that names the action and kind', async () => {
  const { calls, restore } = captureErrors()
  try {
    await recordEmail(base, { status: 'sent', provider_message_id: 'msg_test_1' }, rejecting)
    assert.equal(calls.length, 1)
    const [fields, message] = calls[0]!
    assert.equal((fields as { what: string }).what, 'record sent purchase_order_created email')
    assert.equal(message, 'record sent purchase_order_created email failed')
    assert.equal(JSON.stringify(calls[0]).includes(ADDRESS), false)
  } finally {
    restore()
  }
})

test('a rejected insert of a failed email is logged under a label that holds no address', async () => {
  const { calls, restore } = captureErrors()
  try {
    await recordEmail(base, { status: 'failed', error: 'mailbox full' }, rejecting)
    assert.equal(calls.length, 1)
    const [fields, message] = calls[0]!
    assert.equal((fields as { what: string }).what, 'record failed purchase_order_created email')
    assert.equal(message, 'record failed purchase_order_created email failed')
    assert.equal(JSON.stringify(calls[0]).includes(ADDRESS), false)
  } finally {
    restore()
  }
})
