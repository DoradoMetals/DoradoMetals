import withTransaction from '#shared/db/withTransaction.ts'
import { attempt } from '#shared/attempt.ts'
import { outbound } from '#shared/outbound.ts'
import {
  orders,
  orderPayoutMethods,
  paymentTransfers as transfers,
  bankLinks,
  refiningOrders,
} from '#db'
import * as moov from '#providers/moov/index.ts'
import * as rails from '#transactions/rails/service.ts'
import * as banks from '#transactions/banks/service.ts'
import * as rules from '#transactions/payouts/rules.ts'
import {
  PROVIDER_REFUSED_PAYOUT,
  accountOverrideFor,
  assertKind,
  assertLink,
  assertOpenable,
  assertOwned,
  assertOverrideReason,
  assertOwnerNamesRefinerDetails,
  assertOwnerUsesRefinerLink,
  assertPayable,
  assertPayoutOrder,
  assertOneOrder,
  assertRail,
  assertRailOfLink,
  assertTransfer,
  assertWalletMethod,
  assertWritten,
  centsOf,
  handFailureOverrideFor,
  isRecordedByHand,
  openingState,
  overrideFor,
  payoutOverrideFor,
  referenceFor,
  refiningReferenceFor,
  transferKeyFor,
} from '#transactions/rails/rules.ts'
import * as accounts from '#accounts/auth/step-up.ts'
import { PayTo as PayToShape } from '@dorado/contracts'
import type {
  BankLink,
  OpenPayoutBody,
  OverrideBody,
  PayoutPatch,
  PayTo,
  SendPayoutBody,
  Transfer,
} from '@dorado/contracts'

const MOOV = 'moov'
const MANUAL = 'manual'

export async function openPayout(
  body: OpenPayoutBody,
  session_id: string | null = null,
  is_owner = false
): Promise<Transfer> {
  assertOneOrder(body.order_id, body.refining_order_id)
  assertRail(body.rail, 'payout')
  assertOwnerUsesRefinerLink(is_owner, body.refining_order_id, body.bank_link_id)
  assertOwnerNamesRefinerDetails(is_owner, body.refining_order_id, body.details_id)
  if (body.refining_order_id) return await openRefiningPayout(body, body.refining_order_id)

  const order_id = body.order_id as string
  const facts = assertPayoutOrder(order_id, await orders.view(order_id))
  const order = facts.order
  if (body.bank_link_id) {
    assertOwned(
      assertLink(body.bank_link_id, await bankLinks.getOne(body.bank_link_id)),
      order.user_id
    )
  }
  const shares = await orderPayoutMethods.shares(order_id)
  const owed = shares.transfer ?? assertOpenable(order_id, facts.totals?.total)
  const excess = payoutOverrideFor(owed, body.amount)
  const standing = await transfers.getForOrder(order_id, 'payout')
  const second =
    standing && !['Not sent', 'Due'].includes(standing.state)
      ? `order ${order.number} already has a ${standing.state} payout`
      : null
  const reason = excess ?? second ?? accountOverrideFor(facts, shares.split)

  if (reason !== null) {
    assertOverrideReason(body.override_reason, reason)
    await accounts.assertSteppedUp(session_id)
  }

  return await withTransaction(async (tx) => {
    const created = await transfers.create(
      {
        order_id,
        refining_order_id: null,
        kind: 'payout',
        rail: body.rail,
        state: openingState('payout'),
        amount: body.amount ?? owed,
        counterparty_user_id: order.user_id,
        details_id: body.details_id ?? facts.totals?.payout_details_id ?? null,
        bank_link_id: body.bank_link_id ?? facts.totals?.payout_bank_link_id ?? null,
        funding_source_id: facts.totals?.payout_funding_source_id ?? null,
        provider: null,
        provider_ref: null,
        reference: referenceFor(order.direction, order.number),
        idempotency_key: null,
        override_reason: reason === null ? null : (body.override_reason as string),
      },
      tx
    )
    if (created) return created
    return assertTransfer(order_id, await transfers.getForOrder(order_id, 'payout', tx))
  })
}

async function openRefiningPayout(
  body: OpenPayoutBody,
  refining_order_id: string
): Promise<Transfer> {
  return await withTransaction(async (tx) => {
    const order = await refiningOrders.view(refining_order_id, tx)
    const owed = assertOpenable(refining_order_id, order?.totals.total)

    const created = await transfers.create(
      {
        order_id: null,
        refining_order_id,
        kind: 'payout',
        rail: body.rail,
        state: openingState('payout'),
        amount: owed,
        counterparty_user_id: null,
        details_id: body.details_id ?? null,
        bank_link_id: body.bank_link_id ?? null,
        provider: null,
        provider_ref: null,
        reference: order?.number ?? refiningReferenceFor('sell', 0),
        idempotency_key: null,
        override_reason: null,
      },
      tx
    )
    if (created) return created
    return assertTransfer(
      refining_order_id,
      await transfers.getForRefiningOrder(refining_order_id, 'payout', tx)
    )
  })
}

async function payoutAccount(transfer: Transfer): Promise<BankLink> {
  const named = transfer.bank_link_id ? await bankLinks.getOne(transfer.bank_link_id) : undefined
  const fallback = transfer.counterparty_user_id
    ? await bankLinks.findAccount(transfer.counterparty_user_id)
    : undefined
  return assertPayable(transfer, named ?? fallback)
}

// What the order of a payout says, before the payout is sent: a sale or a
// cancelled order is refused, and an order paid out into the customer's balance
// or credited to it needs a reason, as it does when the payout is opened. A
// refiner order's payout has no customer order to read.
async function orderReasonFor(transfer: Transfer): Promise<string | null> {
  if (!transfer.order_id) return null
  const facts = assertPayoutOrder(transfer.order_id, await orders.view(transfer.order_id))
  return accountOverrideFor(facts, (await orderPayoutMethods.shares(transfer.order_id)).split)
}

export async function sendPayout(
  transfer_id: string,
  body: SendPayoutBody = {},
  session_id: string | null = null,
  is_owner = false
): Promise<Transfer> {
  const opened = assertKind(
    assertTransfer(transfer_id, await transfers.getOne(transfer_id)),
    'payout'
  )
  assertOwnerUsesRefinerLink(is_owner, opened.refining_order_id, opened.bank_link_id)
  const reason = (await orderReasonFor(opened)) ?? overrideFor(opened)
  if (reason !== null) {
    assertOverrideReason(body.override_reason, reason)
    await accounts.assertSteppedUp(session_id)
    await withTransaction(async (tx) => {
      assertWritten(
        transfer_id,
        await transfers.update(transfer_id, { override_reason: body.override_reason }, {}, tx)
      )
    })
  }
  const link = await payoutAccount(opened)
  assertRailOfLink(opened, link)
  const source = assertWalletMethod(process.env.MOOV_WALLET_PAYMENT_METHOD_ID)

  await withTransaction(async (tx) => {
    assertWritten(
      transfer_id,
      await transfers.update(
        transfer_id,
        {
          state: 'Processing',
          provider: MOOV,
          bank_link_id: link.id,
          rail: opened.rail,
        },
        { state: opened.state },
        tx
      )
    )
  })

  const sent = await outbound('moov.createTransfer', async () =>
    moov.rails().createTransfer({
      sourcePaymentMethodID: source,
      destinationPaymentMethodID: link.payment_method_id as string,
      amountCents: centsOf(opened.amount),
      description: opened.reference ?? transfer_id,
      idempotencyKey: transferKeyFor(transfer_id),
    })
  )
  return await rails.settle(transfer_id, sent, PROVIDER_REFUSED_PAYOUT)
}

export async function markSent(transfer_id: string, reference: string): Promise<Transfer> {
  await withTransaction(async (tx) => {
    const current = assertKind(
      assertTransfer(transfer_id, await transfers.getOne(transfer_id, tx)),
      'payout'
    )
    assertWritten(
      transfer_id,
      await transfers.update(
        transfer_id,
        { provider: MANUAL, provider_ref: reference, reference },
        { state: current.state },
        tx
      )
    )
    const stamped = assertTransfer(transfer_id, await transfers.getOne(transfer_id, tx))
    assertWritten(transfer_id, await rails.moveState(stamped, 'Sent', null, tx))
  })
  return await rails.getTransfer(transfer_id)
}

// Failing by hand a payout that is Processing and holds no provider reference
// closes a row whose transfer Moov may hold, so it needs a reason and a fresh
// step-up, and the reason is written on the row.
export async function failPayout(
  transfer_id: string,
  reason: string,
  body: OverrideBody = {},
  session_id: string | null = null,
  is_owner = false
): Promise<Transfer> {
  const current = assertTransfer(transfer_id, await transfers.getOne(transfer_id))
  const override = handFailureOverrideFor(current)
  if (override === null) {
    await rails.markFailed(transfer_id, reason)
    return await rails.getTransfer(transfer_id)
  }
  assertOwnerUsesRefinerLink(is_owner, current.refining_order_id, current.bank_link_id)
  assertOverrideReason(body.override_reason, override)
  await accounts.assertSteppedUp(session_id)
  await rails.markFailed(transfer_id, reason, body.override_reason)
  return await rails.getTransfer(transfer_id)
}

export async function patchPayout(
  transfer_id: string,
  changes: PayoutPatch,
  session_id: string | null = null,
  is_owner = false
): Promise<Transfer> {
  rules.assertNamesExactlyOneField(changes)
  if (changes.reference !== undefined) return await markSent(transfer_id, changes.reference)
  return await failPayout(
    transfer_id,
    changes.failure_reason as string,
    { override_reason: changes.override_reason },
    session_id,
    is_owner
  )
}

// The bank accounts a customer's payout may go to. A link that staff recorded by
// hand is not one of them. A link whose method another link holds stays unbound,
// and the list is still answered.
export async function payTo(user_id: string): Promise<PayTo[]> {
  const links = (await bankLinks.listForUser(user_id)).filter((link) => !isRecordedByHand(link))
  const missing = links.filter(
    (link) => link.payment_method_id === null && link.moov_account_id !== null
  )
  if (missing.length === 0) return links.map(payToOf)

  const accounts = [...new Set(missing.map((link) => link.moov_account_id as string))]
  for (const account of accounts) {
    const listed = await attempt('moov.paymentMethods', async () =>
      moov.rails().paymentMethods(account)
    )
    if (!listed) continue
    for (const link of missing.filter((candidate) => candidate.moov_account_id === account)) {
      const payment_method_id = await banks.bindableMethod(link, listed)
      if (payment_method_id === null) continue
      await withTransaction(async (tx) => {
        await bankLinks.update(link.id, { payment_method_id }, tx)
      })
    }
  }
  return (await bankLinks.listForUser(user_id))
    .filter((link) => !isRecordedByHand(link))
    .map(payToOf)
}

const payToOf = (link: BankLink): PayTo => PayToShape.parse(link)

export async function getPayout(transfer_id: string): Promise<Transfer> {
  return assertKind(await rails.getTransfer(transfer_id), 'payout')
}
