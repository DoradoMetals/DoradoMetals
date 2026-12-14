import { test, beforeEach, afterEach, vi } from 'vitest'
import assert from 'node:assert/strict'
import * as live from '#providers/moov/live.ts'

beforeEach(() => {
  live.resetToken()
  vi.stubEnv('MOOV_PUBLIC_KEY', 'test-public-key')
  vi.stubEnv('MOOV_SECRET_KEY', 'test-secret-key')
  vi.stubEnv('MOOV_ACCOUNT_ID', 'acct_platform')
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })

// No network: the token call and the list call both answer from here.
function moovAnswers(list: unknown): string[] {
  const asked: string[] = []
  vi.stubGlobal('fetch', async (input: string | URL | Request) => {
    const url = String(input)
    asked.push(url)
    return url.endsWith('/oauth2/token')
      ? json({ access_token: 'test-token', expires_in: 300 })
      : json(list)
  })
  return asked
}

const bankMethod = (id: string, type: string, bankAccountID: string, lastFour: string) => ({
  paymentMethodID: id,
  paymentMethodType: type,
  bankAccount: {
    bankAccountID,
    bankName: 'Test Bank',
    lastFourAccountNumber: lastFour,
    status: 'verified',
  },
})

test('a payment method on a bank account carries the id of that bank account', async () => {
  const asked = moovAnswers([
    bankMethod('pm_a_credit', 'ach-credit-standard', 'bank_a', '1111'),
    bankMethod('pm_a_debit', 'ach-debit-fund', 'bank_a', '1111'),
    bankMethod('pm_b_credit', 'ach-credit-standard', 'bank_b', '1111'),
  ])

  const offered = await live.rails.paymentMethods('acct_customer')

  assert.ok(asked.some((url) => url.endsWith('/accounts/acct_customer/payment-methods')))
  assert.deepEqual(
    offered.map((method) => [method.paymentMethodID, method.bankAccountID]),
    [
      ['pm_a_credit', 'bank_a'],
      ['pm_a_debit', 'bank_a'],
      ['pm_b_credit', 'bank_b'],
    ]
  )
  assert.equal(offered[0]?.lastFourAccountNumber, '1111')
})

test('a payment method with no bank account, the wallet, carries no bank account id', async () => {
  moovAnswers([
    { paymentMethodID: 'pm_wallet', paymentMethodType: 'moov-wallet', wallet: { walletID: 'w_1' } },
    bankMethod('pm_a_credit', 'ach-credit-standard', 'bank_a', '1111'),
  ])

  const offered = await live.rails.paymentMethods('acct_customer')

  const wallet = offered.find((method) => method.paymentMethodID === 'pm_wallet')
  assert.ok(wallet, 'the wallet is missing from the list')
  assert.equal(wallet.bankAccountID, null)
  assert.equal(wallet.lastFourAccountNumber, null)
  assert.equal(
    offered.find((method) => method.paymentMethodID === 'pm_a_credit')?.bankAccountID,
    'bank_a'
  )
})
