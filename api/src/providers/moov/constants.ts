import type { Rail } from '@dorado/contracts'

export const MOOV_DEFAULT_HOST = 'https://api.moov.io'
export const MOOV_API_VERSION = 'v2024.01.00'

export const MOOV_OAUTH_TOKEN_PATH = '/oauth2/token'
export const MOOV_ACCOUNTS_PATH = '/accounts'
export const MOOV_BANK_ACCOUNTS_SEGMENT = 'bank-accounts'
export const MOOV_MICRO_DEPOSITS_SEGMENT = 'micro-deposits'
export const MOOV_PAYMENT_METHODS_SEGMENT = 'payment-methods'
export const MOOV_TRANSFERS_SEGMENT = 'transfers'
export const MOOV_WALLETS_SEGMENT = 'wallets'

export const MOOV_VERSION_HEADER = 'x-moov-version'
export const MOOV_IDEMPOTENCY_KEY_HEADER = 'X-Idempotency-Key'

export const MOOV_SIGNATURE_HEADER = 'x-signature'
export const MOOV_TIMESTAMP_HEADER = 'x-timestamp'
export const MOOV_NONCE_HEADER = 'x-nonce'
export const MOOV_WEBHOOK_ID_HEADER = 'x-webhook-id'

// The payment method type a payout to a bank account uses, by rail. A rail with
// no entry has no method.
export const MOOV_CREDIT_TYPE_BY_RAIL = new Map<Rail, string>([
  ['ACH', 'ach-credit-standard'],
  ['ACH_SAME_DAY', 'ach-credit-same-day'],
  ['RTP', 'rtp-credit'],
])

// The payment method type a charge to a customer's bank account draws from: the
// method Moov names for pulling funds out of a customer's verified bank account.
// `ach-debit-fund` is the method that tops up our own wallet and is not a source.
// The rail of the link plays no part: a charge is an ACH debit on any rail.
export const MOOV_DEBIT_TYPE = 'ach-debit-collect'
