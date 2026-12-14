import withTransaction from '#shared/db/withTransaction.ts'
import { outbound } from '#shared/outbound.ts'
import { orders, paymentTransfers as transfers, bankLinks, refiningOrders } from '#db'
import * as moov from '#providers/moov/index.ts'
import * as rails from '#transactions/rails/service.ts'
import * as rules from '#transactions/charges/rules.ts'
import * as accounts from '#accounts/auth/step-up.ts'
import {
  PROVIDER_REFUSED_CHARGE,
  assertDebitMethod,
  assertKind,
  assertLink,
  assertOneOrder,
  assertOpenable,
  assertOverrideReason,
  assertOwned,
  assertOwnerUsesRefinerLink,
  assertPayable,
  assertRequestable,
  assertResendsOwnLink,
  assertTransfer,
  assertWalletMethod,
  assertWritten,
  centsOf,
  debitMethodFor,
  handFailureOverrideFor,
  openingState,
  referenceFor,
  refiningReferenceFor,
  requestOverrideFor,
  transferKeyFor,
} from '#transactions/rails/rules.ts'
import type { ChargePatch, OpenChargeBody, OverrideBody, Transfer } from '@dorado/contracts'

const MOOV = 'moov'
const MANUAL = 'manual'

export async function openCharge(body: OpenChargeBody): Promise<Transfer> {
  assertOneOrder(body.order_id, body.refining_order_id)
  if (body.refining_order_id) return await openRefiningCharge(body, body.refining_order_id)
  return await withTransaction(async (tx) => {
    const order = await orders.getOne(body.order_id as string, tx)
    const owed = assertOpenable(body.order_id as string, order?.totals?.post_charges_amount)

    const created = await transfers.create(
      {
        order_id: body.order_id as string,
        refining_order_id: null,
        kind: 'charge',
        rail: body.rail,
        state: openingState('charge'),
        amount: owed,
        counterparty_user_id: order?.user_id ?? null,
        details_id: null,
        bank_link_id: null,
        provider: null,
        provider_ref: null,
        reference: referenceFor(order?.direction ?? null, order?.number ?? 0),
        idempotency_key: null,
        override_reason: null,
      },
      tx
    )
    if (created) return created
    return assertTransfer(
      body.order_id as string,
      await transfers.getForOrder(body.order_id as string, 'charge', tx)
    )
  })
}

async function openRefiningCharge(
  body: OpenChargeBody,
  refining_order_id: string
): Promise<Transfer> {
  return await withTransaction(async (tx) => {
    const order = await refiningOrders.view(refining_order_id, tx)
    const owed = assertOpenable(refining_order_id, order?.totals.total)

    const created = await transfers.create(
      {
        order_id: null,
        refining_order_id,
        kind: 'charge',
        rail: body.rail,
        state: openingState('charge'),
        amount: owed,
        counterparty_user_id: null,
        details_id: null,
        bank_link_id: null,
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
      await transfers.getForRefiningOrder(refining_order_id, 'charge', tx)
    )
  })
}

// A charge is requested while it is Due, and again, with a reason and a fresh
// step-up, while its request has no answer. The second request sends the key of
// the first, so Moov answers with the transfer it already made.
export async function requestCharge(
  transfer_id: string,
  bank_link_id: string,
  body: OverrideBody = {},
  session_id: string | null = null,
  is_owner = false
): Promise<Transfer> {
  const found = assertKind(
    assertTransfer(transfer_id, await transfers.getOne(transfer_id)),
    'charge'
  )
  assertOwnerUsesRefinerLink(is_owner, found.refining_order_id, bank_link_id)
  const opened = assertRequestable(found)
  assertResendsOwnLink(opened, bank_link_id)
  const reason = requestOverrideFor(opened)
  if (reason !== null) {
    assertOverrideReason(body.override_reason, reason)
    await accounts.assertSteppedUp(session_id)
  }
  const named = assertLink(bank_link_id, await bankLinks.getOne(bank_link_id))
  const link = assertPayable(opened, assertOwned(named, opened.counterparty_user_id))
  const offered = link.moov_account_id
    ? await moov.rails().paymentMethods(link.moov_account_id)
    : []
  const source = assertDebitMethod(link, debitMethodFor(link, offered))
  const destination = assertWalletMethod(process.env.MOOV_WALLET_PAYMENT_METHOD_ID)

  await withTransaction(async (tx) => {
    assertWritten(
      transfer_id,
      await transfers.update(
        transfer_id,
        {
          state: 'Processing',
          provider: MOOV,
          bank_link_id: link.id,
          override_reason: reason === null ? undefined : body.override_reason,
        },
        { state: opened.state },
        tx
      )
    )
  })

  const requested = await outbound('moov.createTransfer', async () =>
    moov.rails().createTransfer({
      sourcePaymentMethodID: source,
      destinationPaymentMethodID: destination,
      amountCents: centsOf(opened.amount),
      description: opened.reference ?? transfer_id,
      idempotencyKey: transferKeyFor(transfer_id),
    })
  )
  return await rails.settle(transfer_id, requested, PROVIDER_REFUSED_CHARGE)
}

// Failing by hand a charge that is Processing and holds no provider reference
// closes a row whose transfer Moov may hold, so it needs a reason and a fresh
// step-up, and the reason is written on the row.
export async function failCharge(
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

export async function markReceived(transfer_id: string, reference: string): Promise<Transfer> {
  await withTransaction(async (tx) => {
    const current = assertKind(
      assertTransfer(transfer_id, await transfers.getOne(transfer_id, tx)),
      'charge'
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
    assertWritten(transfer_id, await rails.moveState(stamped, 'Received', null, tx))
  })
  return await rails.getTransfer(transfer_id)
}

export async function patchCharge(
  transfer_id: string,
  changes: ChargePatch,
  session_id: string | null = null,
  is_owner = false
): Promise<Transfer> {
  rules.assertNamesExactlyOneField(changes)
  if (changes.reference !== undefined) return await markReceived(transfer_id, changes.reference)
  return await failCharge(
    transfer_id,
    changes.failure_reason as string,
    { override_reason: changes.override_reason },
    session_id,
    is_owner
  )
}

export async function getCharge(transfer_id: string): Promise<Transfer> {
  return assertKind(await rails.getTransfer(transfer_id), 'charge')
}
