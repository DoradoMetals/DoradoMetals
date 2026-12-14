import { test } from 'vitest'
import assert from 'node:assert/strict'
import { methodFor } from '#transactions/rails/rules.ts'
import type { MoovPaymentMethod } from '#providers/moov/types.ts'
import type { BankLink, Rail } from '@dorado/contracts'

const OWN = 'bank_own'
const OTHER = 'bank_other'

const aLink = (over: Partial<BankLink> = {}): BankLink => ({
  id: 'link_under_test',
  user_id: 'user_under_test',
  provider: 'moov',
  moov_account_id: 'acct_test',
  moov_bank_account_id: OWN,
  payment_method_id: null,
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

const STANDARD = 'ach-credit-standard'
const SAME_DAY = 'ach-credit-same-day'
const RTP = 'rtp-credit'

test('each rail in the table binds the credit method of its own type and no other', () => {
  const offered = [
    aMethod('pm_debit', 'ach-debit-fund'),
    aMethod('pm_rtp', RTP),
    aMethod('pm_same_day', SAME_DAY),
    aMethod('pm_standard', STANDARD),
  ]
  const expected: [Rail, string][] = [
    ['ACH', 'pm_standard'],
    ['ACH_SAME_DAY', 'pm_same_day'],
    ['RTP', 'pm_rtp'],
  ]
  for (const [rail, id] of expected) {
    assert.equal(methodFor(aLink({ rail }), offered)?.paymentMethodID, id, `rail ${rail}`)
  }
})

test('a rail with no entry in the table has no method, even when a standard credit method is offered', () => {
  const offered = [aMethod('pm_standard', STANDARD), aMethod('pm_rtp', RTP)]
  for (const rail of ['FEDNOW', 'CARD', 'WIRE'] as const) {
    assert.equal(methodFor(aLink({ rail }), offered), null, `rail ${rail}`)
  }
})

test('two methods of the link bank account with the credit type of its rail give no method', () => {
  const offered = [aMethod('pm_standard_a', STANDARD), aMethod('pm_standard_b', STANDARD)]
  assert.equal(methodFor(aLink(), offered), null)
})

test('methods of another bank account or of another type do not count as a second match', () => {
  const offered = [
    aMethod('pm_standard', STANDARD),
    aMethod('pm_standard_elsewhere', STANDARD, OTHER),
    aMethod('pm_debit', 'ach-debit-fund'),
  ]
  assert.equal(methodFor(aLink(), offered)?.paymentMethodID, 'pm_standard')
})

test('a link with no rail has no method', () => {
  const offered = [aMethod('pm_standard', STANDARD)]
  assert.equal(methodFor(aLink({ rail: null }), offered), null)
})

test('a link with no bank account id has no method, whether the method names none, omits it or both are empty', () => {
  const unnamed = aMethod('pm_unnamed', STANDARD, null)
  const omitted = {
    paymentMethodID: 'pm_omitted',
    paymentMethodType: STANDARD,
    bankName: null,
    lastFourAccountNumber: '4321',
  } as unknown as MoovPaymentMethod
  const blank = aMethod('pm_blank', STANDARD, '')

  const noAccount = aLink({ moov_bank_account_id: null })
  assert.equal(methodFor(noAccount, [unnamed]), null, 'a null on both sides')
  assert.equal(methodFor(noAccount, [omitted]), null, 'a missing id on the method')

  const emptyAccount = aLink({ moov_bank_account_id: '' })
  assert.equal(methodFor(emptyAccount, [blank]), null, 'an empty string on both sides')
  assert.equal(methodFor(emptyAccount, [unnamed]), null, 'an empty string on the link only')
})
