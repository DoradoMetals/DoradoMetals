import { test } from 'vitest'
import assert from 'node:assert/strict'
import { debitMethodFor } from '#transactions/rails/rules.ts'
import type { MoovPaymentMethod } from '#providers/moov/types.ts'
import type { BankLink } from '@dorado/contracts'

// A charge draws from the one debit method of the bank account of the link.
// None, or more than one, is null: nothing is guessed, and the charge is refused.

const OWN = 'bank_own'
const OTHER = 'bank_other'

const aLink = (over: Partial<BankLink> = {}): BankLink => ({
  id: 'link_under_test',
  user_id: 'user_under_test',
  provider: 'moov',
  moov_account_id: 'acct_test',
  moov_bank_account_id: OWN,
  payment_method_id: 'pm_credit_held',
  rail: 'ACH',
  holder_name: null,
  bank_name: null,
  last_four: '4321',
  status: 'verified',
  linked_by: 'plaid',
  failure_reason: null,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
  created_by_id: null,
  updated_by_id: null,
  account_name: null,
  provider_token_encrypted: null,
  encryption_key_id: null,
  plaid_link_token: null,
  plaid_item_id: null,
  plaid_account_id: null,
  sent_via: null,
  sent_to: null,
  sent_at: null,
  verified_at: null,
  ...over,
})

const aMethod = (
  paymentMethodID: string,
  paymentMethodType: string,
  bankAccountID: string | null = OWN
): MoovPaymentMethod => ({
  paymentMethodID,
  paymentMethodType,
  bankAccountID,
  bankName: null,
  lastFourAccountNumber: '4321',
})

const COLLECT = 'ach-debit-collect'
const FUND = 'ach-debit-fund'

test('the one ach-debit-collect method of the link bank account is the method', () => {
  const offered = [
    aMethod('pm_credit_held', 'ach-credit-standard'),
    aMethod('pm_collect_elsewhere', COLLECT, OTHER),
    aMethod('pm_collect', COLLECT),
    aMethod('pm_fund', FUND),
  ]
  assert.equal(debitMethodFor(aLink(), offered)?.paymentMethodID, 'pm_collect')
})

test('the credit method the link holds for payouts is never the answer', () => {
  const offered = [aMethod('pm_credit_held', 'ach-credit-standard'), aMethod('pm_collect', COLLECT)]
  const link = aLink({ payment_method_id: 'pm_credit_held' })
  assert.notEqual(debitMethodFor(link, offered)?.paymentMethodID, link.payment_method_id)
})

test('no method of the right type on the link bank account gives no method', () => {
  assert.equal(debitMethodFor(aLink(), []), null)
  assert.equal(debitMethodFor(aLink(), [aMethod('pm_credit_held', 'ach-credit-standard')]), null)
})

test('two ach-debit-collect methods of the link bank account give no method', () => {
  const offered = [aMethod('pm_collect_a', COLLECT), aMethod('pm_collect_b', COLLECT)]
  assert.equal(debitMethodFor(aLink(), offered), null)
})

test('a debit method of another bank account is not the method, and is not a second match', () => {
  assert.equal(debitMethodFor(aLink(), [aMethod('pm_collect_elsewhere', COLLECT, OTHER)]), null)
  const offered = [aMethod('pm_collect', COLLECT), aMethod('pm_collect_elsewhere', COLLECT, OTHER)]
  assert.equal(debitMethodFor(aLink(), offered)?.paymentMethodID, 'pm_collect')
})

test('a method of another type is not the method: ach-debit-fund tops up our wallet, a credit method pays out', () => {
  const offered = [
    aMethod('pm_fund', FUND),
    aMethod('pm_standard', 'ach-credit-standard'),
    aMethod('pm_same_day', 'ach-credit-same-day'),
    aMethod('pm_rtp', 'rtp-credit'),
  ]
  assert.equal(debitMethodFor(aLink(), offered), null)
})

test('a link with no bank account id has no method, whether the method names none, omits it or both are empty', () => {
  const unnamed = aMethod('pm_unnamed', COLLECT, null)
  const omitted = {
    paymentMethodID: 'pm_omitted',
    paymentMethodType: COLLECT,
    bankName: null,
    lastFourAccountNumber: '4321',
  } as unknown as MoovPaymentMethod
  const blank = aMethod('pm_blank', COLLECT, '')

  const noAccount = aLink({ moov_bank_account_id: null })
  assert.equal(debitMethodFor(noAccount, [unnamed]), null, 'a null on both sides')
  assert.equal(debitMethodFor(noAccount, [omitted]), null, 'a missing id on the method')

  const emptyAccount = aLink({ moov_bank_account_id: '' })
  assert.equal(debitMethodFor(emptyAccount, [blank]), null, 'an empty string on both sides')
  assert.equal(debitMethodFor(emptyAccount, [unnamed]), null, 'an empty string on the link only')
})
