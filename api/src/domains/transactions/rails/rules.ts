import { Conflict, Forbidden, Invalid, NotFound } from '#shared/errors.ts'
import { LinkMethod } from '@dorado/contracts'
import { MOOV_CREDIT_TYPE_BY_RAIL, MOOV_DEBIT_TYPE } from '#providers/moov/constants.ts'
import type { MoovPaymentMethod } from '#providers/moov/types.ts'
import type {
  BankLink,
  Direction,
  InboundTransaction,
  OrderViewFacts,
  PaymentView,
  Rail,
  RefiningDirection,
  Transfer,
  TransferKind,
  TransferPatch,
  TransferState,
} from '@dorado/contracts'

const RANK = new Map<TransferState, number>([
  ['Not sent', 0],
  ['Due', 0],
  ['Processing', 1],
  ['Sent', 2],
  ['Received', 2],
  ['Failed', 3],
])

const SETTLED = new Map<TransferKind, TransferState>([
  ['payout', 'Sent'],
  ['charge', 'Received'],
])

const OPENING = new Map<TransferKind, TransferState>([
  ['payout', 'Not sent'],
  ['charge', 'Due'],
])

const MOOV = new Map<string, 'moving' | 'settled' | 'failed'>([
  ['created', 'moving'],
  ['queued', 'moving'],
  ['pending', 'moving'],
  ['completed', 'settled'],
  ['failed', 'failed'],
  ['reversed', 'failed'],
  ['canceled', 'failed'],
])

export function openingState(kind: TransferKind): TransferState {
  return OPENING.get(kind) as TransferState
}

export function settledState(kind: TransferKind): TransferState {
  return SETTLED.get(kind) as TransferState
}

export function movesForward(from: TransferState, to: TransferState): boolean {
  if (from === to) return false
  return (RANK.get(to) ?? 0) > (RANK.get(from) ?? 0)
}

export function stateFromMoov(
  kind: TransferKind,
  status: string | null
): TransferState | undefined {
  const verdict = MOOV.get((status ?? '').toLowerCase())
  if (!verdict) return undefined
  if (verdict === 'moving') return 'Processing'
  if (verdict === 'failed') return 'Failed'
  return settledState(kind)
}

export function centsOf(amount: number): number {
  return Math.round(Number(amount) * 100)
}

export function referenceFor(direction: Direction | null, number: number): string {
  return `${direction === 'sale' ? 'SO' : 'PO'}-${number}`
}

export function refiningReferenceFor(direction: RefiningDirection, number: number): string {
  return `${direction === 'buy' ? 'RP' : 'RS'}-${number}`
}

export function assertOneOrder(
  order_id: string | null | undefined,
  refining_order_id: string | null | undefined
): void {
  if (Boolean(order_id) === Boolean(refining_order_id)) {
    throw new Invalid('a payment names an order_id or a refining_order_id, and exactly one')
  }
}

export function transferKeyFor(transfer_id: string): string {
  return `transfer:${transfer_id}`
}

// The note a row holds while Moov may already have its transfer: the request was
// sent, and no answer is known. The row stays one row, and this row is sent again.
export const UNKNOWN_OUTCOME = 'provider outcome unknown - resend this row, do not open a new one'

// The note a row holds when Moov's answer arrives after the row left Processing:
// the row keeps its state, and says that the transfer exists.
export const LATE_ANSWER =
  'provider answered after this row left Processing - the provider holds this transfer'

// What a late answer writes on a row that is no longer Processing, or null when
// the row already says it. A row with no reference takes the one of the transfer.
// A row with a reference of its own keeps it, and the note names the transfer
// after it. The note a row held before is kept at the end of the new one, and a
// second answer for the same transfer changes nothing.
export function lateAnswerPatch(transfer: Transfer, provider_ref: string): TransferPatch | null {
  if (transfer.provider_ref === provider_ref) return null
  const own = transfer.provider_ref !== null
  const named = own ? ` as ${provider_ref}` : ''
  if (own && transfer.failure_reason?.startsWith(`${LATE_ANSWER}${named}`)) return null
  const before = transfer.failure_reason ? ` (before: ${transfer.failure_reason})` : ''
  const failure_reason = `${LATE_ANSWER}${named}${before}`
  return own ? { failure_reason } : { provider_ref, failure_reason }
}

export const PROVIDER_REFUSED_PAYOUT = 'the provider did not accept the transfer'
export const PROVIDER_REFUSED_CHARGE = 'the provider did not accept the charge'

export function assertTransfer(id: string, transfer: Transfer | undefined): Transfer {
  if (!transfer) throw new NotFound(`no payment ${id}`)
  return transfer
}

export function assertOpenable(order_id: string, amount: number | null | undefined): number {
  const owed = Number(amount ?? 0)
  if (!(owed > 0)) {
    throw new Invalid(`order ${order_id} owes nothing, so there is no payment to open`)
  }
  return owed
}

export function assertKind(transfer: Transfer, kind: TransferKind): Transfer {
  if (transfer.kind !== kind) {
    throw new Invalid(`payment ${transfer.id} is a ${transfer.kind}, not a ${kind}`)
  }
  return transfer
}

export function assertSendable(transfer: Transfer): Transfer {
  if (!isOpening(transfer)) {
    throw new Conflict(
      `payment ${transfer.id} is ${transfer.state} - only a ${openingState(transfer.kind)} payment may be sent`
    )
  }
  return transfer
}

export function isOpening(transfer: Transfer): boolean {
  return transfer.state === openingState(transfer.kind)
}

// A request that was sent and never answered leaves a Processing row with no
// provider reference.
export function isUnanswered(transfer: Transfer): boolean {
  return transfer.state === 'Processing' && transfer.provider_ref === null
}

// A charge is requested while it is Due, and again while its request has no
// answer. Any other charge has been answered or closed, and is refused.
export function assertRequestable(transfer: Transfer): Transfer {
  return isUnanswered(transfer) ? transfer : assertSendable(transfer)
}

export function requestOverrideFor(transfer: Transfer): string | null {
  if (isOpening(transfer)) return null
  return (
    `Payment ${transfer.id} was requested and no answer was recorded - requesting it again ` +
    `asks Moov for the transfer it may already hold`
  )
}

export function assertOverrideReason(
  override_reason: string | null | undefined,
  what: string
): asserts override_reason is string {
  if (!override_reason || override_reason.trim().length < 10) {
    throw new Conflict(
      `${what}. Money leaves twice or in excess here, so this needs a written ` +
        `override_reason of at least 10 characters AND a session stepped up in the last ` +
        `five minutes (POST /api/account/step_up)`
    )
  }
}

export function overrideFor(transfer: Transfer): string | null {
  if (isOpening(transfer)) return null
  return `This payment is ${transfer.state} - sending it again moves the money twice`
}

export function payoutOverrideFor(owed: number, amount: number | null | undefined): string | null {
  if (amount == null) return null
  if (Number(amount) <= Number(owed)) return null
  return `${amount} is more than the ${owed} this order owes`
}

// A row with no answer from Moov may be a transfer Moov holds. Failing it by
// hand closes the row and leaves that transfer without one.
export function handFailureOverrideFor(transfer: Transfer): string | null {
  if (!isUnanswered(transfer)) return null
  return (
    `Payment ${transfer.id} has no answer from Moov, which may hold its transfer, ` +
    `so failing it by hand`
  )
}

// A request that is made again names the link the row was first sent over.
export function assertResendsOwnLink(transfer: Transfer, bank_link_id: string): void {
  if (isUnanswered(transfer) && transfer.bank_link_id !== bank_link_id) {
    throw new Conflict(
      `payment ${transfer.id} was requested over bank account ${transfer.bank_link_id}, ` +
        `so it is requested again over that account and no other`
    )
  }
}

const ACCOUNT_METHOD = 'DORADO_ACCOUNT'

// An order with no split that is paid out into the customer's Dorado balance, or
// is already credited to it, has its money paid once. A payout to a bank beside
// that pays twice. A split order opens and sends its bank share as it is.
export function accountOverrideFor(facts: OrderViewFacts, split: boolean): string | null {
  if (split) return null
  const { number } = facts.order
  if (facts.credited) return `order ${number} has already been credited to the customer's balance`
  if (facts.payout?.method === ACCOUNT_METHOD) {
    return `order ${number} is paid out into the customer's Dorado balance, not to a bank`
  }
  return null
}

export function assertPayoutOrder(
  order_id: string,
  facts: OrderViewFacts | undefined
): OrderViewFacts {
  if (!facts) throw new NotFound(`no order ${order_id}`)
  const { order } = facts
  if (order.direction !== 'purchase') {
    throw new Invalid(
      `a payout is paid on a purchase order, and order ${order.number} is a ${order.direction ?? 'directionless'} order`
    )
  }
  if (order.cancelled_at !== null) {
    throw new Conflict(`order ${order.number} is cancelled, so no payout is opened for it`)
  }
  return facts
}

export function assertWritten(id: string, written: boolean): void {
  if (!written) {
    throw new Conflict(`payment ${id} changed under this request - nothing was written`)
  }
}

// The one payment method a payout to this link is sent to: a method of the
// link's own bank account, of the credit type for its rail. No method, or more
// than one, is null - nothing is guessed from a last-four value.
export function methodFor(link: BankLink, offered: MoovPaymentMethod[]): MoovPaymentMethod | null {
  const type = link.rail ? MOOV_CREDIT_TYPE_BY_RAIL.get(link.rail) : undefined
  if (!type || !link.moov_bank_account_id) return null
  const own = offered.filter(
    (method) =>
      method.bankAccountID === link.moov_bank_account_id && method.paymentMethodType === type
  )
  return own.length === 1 ? (own[0] as MoovPaymentMethod) : null
}

// The one payment method a charge to this link is drawn from: the debit method
// of the link's own bank account. The method the link holds is the credit method
// of a payout and is never the source. No method, or more than one, is null.
export function debitMethodFor(
  link: BankLink,
  offered: MoovPaymentMethod[]
): MoovPaymentMethod | null {
  if (!link.moov_bank_account_id) return null
  const own = offered.filter(
    (method) =>
      method.bankAccountID === link.moov_bank_account_id &&
      method.paymentMethodType === MOOV_DEBIT_TYPE
  )
  return own.length === 1 ? (own[0] as MoovPaymentMethod) : null
}

export function assertDebitMethod(link: BankLink, method: MoovPaymentMethod | null): string {
  if (!method) {
    throw new Conflict(
      `bank account ${link.id} has no single debit method at Moov, so nothing is drawn from it`
    )
  }
  return method.paymentMethodID
}

// A payout is sent over the rail of the link it pays.
export function assertRailOfLink(transfer: Transfer, link: BankLink): void {
  if (transfer.rail !== link.rail) {
    throw new Conflict(
      `payment ${transfer.id} is on the ${transfer.rail} rail and bank account ${link.id} is on the ${link.rail ?? 'no'} rail`
    )
  }
}

// A link that staff recorded by hand has no bank account of ours to check it by.
export const isRecordedByHand = (link: BankLink): boolean =>
  link.linked_by === LinkMethod.enum.vendor_form

export function assertPayable(transfer: Transfer, link: BankLink | undefined): BankLink {
  if (!link) throw new NotFound(`payment ${transfer.id} names no bank account to pay`)
  // A payment with no customer and no refiner order has no one a bank account could belong to.
  if (transfer.counterparty_user_id === null && !transfer.refining_order_id) {
    throw new Conflict(
      `payment ${transfer.id} has no customer and no refiner order, so no bank account is paid for it`
    )
  }
  if (transfer.counterparty_user_id !== null && link.user_id !== transfer.counterparty_user_id) {
    throw new Conflict(`bank account ${link.id} does not belong to the customer of this payment`)
  }
  if (isRecordedByHand(link) && !transfer.refining_order_id) {
    throw new Conflict(
      `bank account ${link.id} was recorded by hand by staff, and is paid on a refiner order only`
    )
  }
  if (link.status !== 'verified') {
    throw new Conflict(`bank account ${link.id} is ${link.status}, so nothing may be sent to it`)
  }
  if (!link.payment_method_id) {
    throw new Conflict(`bank account ${link.id} has no Moov payment method yet`)
  }
  return link
}

export function assertLink(id: string, link: BankLink | undefined): BankLink {
  if (!link) throw new NotFound(`no bank link ${id}`)
  return link
}

// A bank link belongs to one customer. `user_id` is the customer the request
// is about: a payout or a charge names a link of the order's customer, never
// another's, whoever asks. An order with no customer (a refiner order) has
// none to judge it by.
export function assertOwned(link: BankLink, user_id: string | null): BankLink {
  if (user_id !== null && link.user_id !== user_id) throw new NotFound(`no bank link ${link.id}`)
  return link
}

// A refiner order has no customer for `assertOwned` to judge a link by, and no
// table ties a refiner to a bank link. Until one does, naming a link on a
// refiner order, and sending or requesting money through one, is the owner's.
// An employee's refiner-order payout that holds no link is not affected.
export function assertOwnerUsesRefinerLink(
  is_owner: boolean,
  refining_order_id: string | null | undefined,
  bank_link_id: string | null | undefined
): void {
  if (is_owner || !refining_order_id || !bank_link_id) return
  throw new Forbidden('only an owner names or uses a bank link on a refiner order')
}

// The same for payment details: a refiner order has no customer whose details
// they could be, so naming details on a refiner-order payout is the owner's.
export function assertOwnerNamesRefinerDetails(
  is_owner: boolean,
  refining_order_id: string | null | undefined,
  details_id: string | null | undefined
): void {
  if (is_owner || !refining_order_id || !details_id) return
  throw new Forbidden('only an owner names payment details on a refiner order')
}

export function assertInbound(id: string, row: InboundTransaction | undefined): InboundTransaction {
  if (!row) throw new NotFound(`no inbound transaction ${id}`)
  return row
}

export function assertUnmatched(row: InboundTransaction): InboundTransaction {
  if (row.state !== 'Unmatched') {
    throw new Conflict(`inbound transaction ${row.id} is already ${row.state}`)
  }
  return row
}

export function assertMatched(row: InboundTransaction): InboundTransaction {
  if (row.state !== 'Matched') {
    throw new Conflict(`inbound transaction ${row.id} is not matched to anything`)
  }
  return row
}

export function assertRail(rail: Rail, kind: TransferKind): Rail {
  if (kind === 'payout' && rail === 'CARD') {
    throw new Invalid('a payout is never sent to a card on these rails')
  }
  return rail
}

export function assertRecorded<T>(what: string, row: T | undefined): T {
  if (row === undefined) throw new Conflict(`${what} was not written`)
  return row
}

export function assertWalletMethod(payment_method_id: string | undefined): string {
  if (!payment_method_id) {
    throw new Invalid(
      'MOOV_WALLET_PAYMENT_METHOD_ID is not set - there is no wallet to move money from'
    )
  }
  return payment_method_id
}

export function assertMoovAccount(moov_account_id: string | undefined): string {
  if (!moov_account_id) {
    throw new Invalid('MOOV_ACCOUNT_ID is not set - no Moov account owns this link')
  }
  return moov_account_id
}

export function assertFeedToken(access_token: string | undefined): string {
  if (!access_token) {
    throw new Invalid('PLAID_TRUIST_ACCESS_TOKEN is not set - there is no feed to read')
  }
  return access_token
}

export function assertViewable<T extends PaymentView>(order_id: string, view: T | undefined): T {
  if (!view) throw new NotFound(`no order ${order_id}`)
  return view
}
