import withTransaction from '#shared/db/withTransaction.ts'
import { paymentTransfers as transfers, paymentTransferEvents as events } from '#db'
import {
  UNKNOWN_OUTCOME,
  assertTransfer,
  assertViewable,
  assertWritten,
  lateAnswerPatch,
  movesForward,
  settledState,
  stateFromMoov,
} from '#transactions/rails/rules.ts'
import type { MoovEvent, MoovTransfer } from '#providers/moov/types.ts'
import type { Outbound } from '#shared/outbound.ts'
import type { Executor } from '#shared/db/executor.ts'
import { reportError } from '#shared/observability/report.ts'
import type { OrderPaymentView, PaymentView, Transfer, TransferState } from '@dorado/contracts'

const MOOV = 'moov'
const STRIPE = 'stripe'

async function attachEvent(
  event_id: string,
  transfer_id: string,
  applied: boolean,
  tx: Executor
): Promise<void> {
  if (await events.attach(event_id, transfer_id, applied, tx)) return
  reportError({
    at: 'rails.attachEvent',
    message: `transfer event ${event_id} was recorded and could not be attached to its transfer`,
    extra: { transfer_id, applied },
  })
}

export async function moveState(
  transfer: Transfer,
  to: TransferState,
  failure_reason: string | null,
  tx: Executor
): Promise<boolean> {
  if (!movesForward(transfer.state, to)) return false
  const stamped = new Date().toISOString()
  const written = await transfers.update(
    transfer.id,
    {
      state: to,
      failure_reason,
      sent_at: to === 'Processing' ? stamped : undefined,
      completed_at: to === settledState(transfer.kind) || to === 'Failed' ? stamped : undefined,
    },
    { state: transfer.state },
    tx
  )
  return written
}

// Moov answered with the transfer: the row holds its reference, and the note
// that its answer was lost, if it held one, goes.
async function markProcessing(
  transfer: Transfer,
  provider_ref: string,
  tx: Executor
): Promise<boolean> {
  return await transfers.update(
    transfer.id,
    { provider_ref, failure_reason: null },
    { state: 'Processing' },
    tx
  )
}

// Moov answered for a row that is no longer Processing. The row keeps its state.
// It takes the reference of the transfer when it holds none, keeps the one it
// holds otherwise, and says that Moov holds the transfer. A second answer for
// the same transfer writes nothing.
async function markLateAnswer(transfer_id: string, provider_ref: string, tx: Executor) {
  const current = assertTransfer(transfer_id, await transfers.getOne(transfer_id, tx))
  const patch = lateAnswerPatch(current, provider_ref)
  if (patch === null) return
  assertWritten(transfer_id, await transfers.update(transfer_id, patch, {}, tx))
}

// `override_reason` is the reason of a failure by hand of a row with no answer,
// and is written with the state.
export async function markFailed(
  transfer_id: string,
  reason: string,
  override_reason?: string
): Promise<void> {
  await withTransaction(async (tx) => {
    const current = assertTransfer(transfer_id, await transfers.getOne(transfer_id, tx))
    const moved = await moveState(current, 'Failed', reason, tx)
    if (moved && override_reason !== undefined) {
      assertWritten(transfer_id, await transfers.update(transfer_id, { override_reason }, {}, tx))
    }
  })
}

// Ends a request to Moov for a row sent as Processing. An answer gives the row
// its reference, a refusal fails it with `refusal`, and no answer leaves it
// Processing with a note to send this row again. A row that left Processing
// while the request was out keeps its state and its own reference: an answer
// adds the note of `markLateAnswer`, and a refusal or no answer changes nothing.
export async function settle(
  transfer_id: string,
  answer: Outbound<MoovTransfer>,
  refusal: string
): Promise<Transfer> {
  await withTransaction(async (tx) => {
    const current = assertTransfer(transfer_id, await transfers.getOne(transfer_id, tx))
    if (answer.outcome === 'sent') {
      const held =
        current.state === 'Processing' &&
        (await markProcessing(current, answer.value.transferID, tx))
      if (!held) await markLateAnswer(transfer_id, answer.value.transferID, tx)
    } else if (current.state === 'Processing' && answer.outcome === 'refused') {
      await moveState(current, 'Failed', refusal, tx)
    } else if (current.state === 'Processing') {
      await transfers.update(
        transfer_id,
        { failure_reason: UNKNOWN_OUTCOME },
        { state: 'Processing' },
        tx
      )
    }
  })
  return await getTransfer(transfer_id)
}

export async function applyMoovEvent(event: MoovEvent): Promise<boolean> {
  return await withTransaction(async (tx) => {
    const recorded = await events.record(
      {
        transfer_id: null,
        provider: MOOV,
        event_id: event.eventID,
        event_type: event.type,
        provider_ref: event.transferID,
        reported_state: null,
        failure_reason: event.failureReason,
        occurred_at: event.occurredAt,
      },
      tx
    )
    if (!recorded) return false
    if (!event.transferID) return false

    const transfer = await transfers.findByProviderRef(MOOV, event.transferID, tx)
    if (!transfer) return false

    const to = stateFromMoov(transfer.kind, event.status)
    if (!to) {
      await attachEvent(recorded.id, transfer.id, false, tx)
      return false
    }

    const moved = await moveState(transfer, to, event.failureReason, tx)
    await attachEvent(recorded.id, transfer.id, moved, tx)
    return moved
  })
}

export async function settleCardCharge(
  order_id: string,
  provider_ref: string,
  tx: Executor
): Promise<boolean> {
  const transfer = await transfers.getForOrder(order_id, 'charge', tx)
  if (!transfer) return false
  const recorded = await events.record(
    {
      transfer_id: transfer.id,
      provider: STRIPE,
      event_id: `${provider_ref}:succeeded`,
      event_type: 'payment_intent.succeeded',
      provider_ref,
      reported_state: 'Received',
      failure_reason: null,
      occurred_at: new Date().toISOString(),
    },
    tx
  )
  if (!recorded) return false
  return await moveState(transfer, 'Received', null, tx)
}

export async function getTransfer(id: string): Promise<Transfer> {
  return assertTransfer(id, await transfers.getOne(id))
}

export async function paymentView(order_id: string): Promise<OrderPaymentView> {
  return assertViewable(order_id, await transfers.view(order_id))
}

export async function refiningPaymentView(refining_order_id: string): Promise<PaymentView> {
  return assertViewable(refining_order_id, await transfers.viewRefining(refining_order_id))
}
