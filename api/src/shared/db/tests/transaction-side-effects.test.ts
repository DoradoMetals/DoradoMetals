import { test } from 'vitest'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { domainDirs, sourceRoot } from '../../../../scripts/lib/layout.ts'

const API = path.join(import.meta.dirname, '..', '..', '..', '..')
const FEATURES = sourceRoot(API)
const LAYER_ROOTS = ['db', ...domainDirs(API)].map((l) => path.join(FEATURES, l))
const walkAll = (): string[] => LAYER_ROOTS.flatMap((r) => walk(r))

const EXTERNAL = [
  { name: 'email', pattern: /\bsendEmail\(|\bemailService\.\w+\(|\bemails\.send[A-Z]\w*\(/ },
  { name: 'stripe', pattern: /\bstripeClient\.\w+|\bstripe\.(charges|paymentIntents|refunds)\b/ },
  {
    name: 'stripe-intent',
    pattern:
      /(?<![\w$])(retrieveIntent|cancelIntent|cancelIntentByRef|cancelPaymentIntent|reconcileIntentFor)\(/,
  },
  {
    name: 'carrier',
    pattern: /\bprovider\.\w+\(|\bfedex\w*\.\w+\(|\bshippingOps\.\w+\(|\bshippingHandler\.\w+\(/,
  },
  {
    name: 'carrier-door',
    pattern:
      /(?<![\w$.])(?<!function )(cancel|buy|buyInbound|buyOutbound|fetchTracking)\)?\(|\bworld\.(voidLabel|buyLabel)\(|(?<![\w$])(?<!function )(voidAndRetire|voidLiveLabel|labelShipment|buyLabel|buyReturnLabel|buyOutboundLabel|voidTracking|voidLabel|labelBufferOrVoid|cancelLabel|getTracking|trackCancelledLabel|quoteRate|getFulfillmentRates|validateAddress|checkPickup|getLocations|cancelPickup)\(/,
  },
  {
    name: 'rails',
    pattern: /\bmoov\.rails\(\)\.\w+\(|\bplaid\.data\(\)\.\w+\(|\brails\(\)\.\w+\(/,
  },
  { name: 'http', pattern: /\baxios\.\w+\(|(?<![.\w])fetch\(/ },
]

const walk = (dir: string, out: string[] = []): string[] => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) walk(full, out)
    else if (/\.(js|ts)$/.test(e.name) && !e.name.includes('.test.')) out.push(full)
  }
  return out
}

const COMMENT = /^\s*(\/\/|\*|\/\*)/

function sideEffectsInLines(lines: string[], where: string): string[] {
  const hits: string[] = []
  let depth = 0
  let openedAt = 0
  let parens = 0

  const scan = (text: string, lineNo: number): void => {
    for (const { name, pattern } of EXTERNAL) {
      if (pattern.test(text)) {
        hits.push(
          `${where}:${lineNo} sends ${name} inside the ` +
            `transaction opened at line ${openedAt} - ${text.trim()}`
        )
      }
    }
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (depth === 0) {
      const at = line.search(/withTransaction\(/)
      if (at === -1) continue
      openedAt = i + 1
      const opening = line.slice(at)
      if (!COMMENT.test(line)) scan(opening, i + 1)
      const unclosed = (opening.match(/\(/g) ?? []).length - (opening.match(/\)/g) ?? []).length
      if (unclosed > 0) depth = 1
      parens = opening.includes('{') ? 0 : unclosed
      continue
    }

    if (parens > 0) {
      parens += (line.match(/\(/g) ?? []).length - (line.match(/\)/g) ?? []).length
      if (parens <= 0) {
        depth = 0
        parens = 0
        continue
      }
      if (!COMMENT.test(line)) scan(line, i + 1)
      continue
    }

    depth += (line.match(/\{/g) ?? []).length - (line.match(/\}/g) ?? []).length
    if (depth <= 0) {
      depth = 0
      continue
    }
    if (COMMENT.test(line)) continue
    scan(line, i + 1)
  }
  return hits
}

const sideEffectsInTransactions = (file: string): string[] =>
  sideEffectsInLines(fs.readFileSync(file, 'utf8').split('\n'), path.relative(FEATURES, file))

test('there are transactions to check', () => {
  const withTx = walkAll().filter((f) => /withTransaction\(/.test(fs.readFileSync(f, 'utf8')))
  assert.ok(
    withTx.length > 15,
    `only ${withTx.length} files use withTransaction - the walk is probably wrong`
  )
})

test('no irreversible side effect happens inside a transaction', () => {
  const hits = walkAll().flatMap(sideEffectsInTransactions)
  assert.deepEqual(
    hits,
    [],
    'a transaction can be rolled back; an email, a charge and a shipping label cannot. ' +
      'Do the database work first, commit, then act on the outside world.'
  )
})

test('the payment-rail rule matches every real Moov and Plaid call shape', () => {
  const railRule = EXTERNAL.find((rule) => rule.name === 'rails')
  assert.ok(railRule, 'no rails rule in EXTERNAL')

  const railCalls = [
    'const sent = await moov.rails().createTransfer({',
    'await moov.rails().startMicroDeposits(account, linked.bankAccountID)',
    'const exchanged = await plaid.data().exchangePublicToken(body.public_token)',
    'const page = await plaid.data().syncTransactions(token, held?.cursor ?? null)',
  ]
  for (const line of railCalls) {
    assert.ok(railRule!.pattern.test(line), `rails rule did not match: ${line}`)
  }

  assert.ok(
    !railRule!.pattern.test('await transfers.update(id, patch, guard, tx)'),
    'rails rule matched an unrelated repo call'
  )
})

test('the carrier rule matches every real carrier call shape', () => {
  const carrierRule = EXTERNAL.find((rule) => rule.name === 'carrier')
  assert.ok(carrierRule, 'no carrier rule in EXTERNAL')

  const carrierCalls = [
    'const labelData = await shippingOps.createLabel(',
    '? await shippingOps.createPickup(',
    'trackingInfo = await shippingHandler.getTracking(carrier_id, client, {',
    'await shippingHandler.cancelLabel(await carrierIdOr(carrier_id), undefined, {',
    'await provider.voidLabel(trackingNumber)',
    'await fedexClient.createShipment(payload)',
  ]
  for (const line of carrierCalls) {
    assert.ok(carrierRule!.pattern.test(line), `carrier rule did not match: ${line}`)
  }

  assert.ok(
    !carrierRule!.pattern.test('await ordersRepo.update(id, patch, tx)'),
    'carrier rule matched an unrelated repo call'
  )
})

test('the carrier-door rule knows an injected carrier call by the name the shipping code gives it', () => {
  const doorRule = EXTERNAL.find((rule) => rule.name === 'carrier-door')
  assert.ok(doorRule, 'no carrier-door rule in EXTERNAL')

  const doorCalls = [
    'await cancel(shipment.tracking_number)',
    'const voided = await attempt(`void label ${n}`, () => cancel(s.tracking_number!))',
    "(s.direction === 'Inbound' ? buyInbound : buyOutbound)(s.id)",
    'await buy(shipment_id)',
    'trackingInfo = await fetchTracking(shipment)',
    'await world.voidLabel(shipment.id)',
    'await world.buyLabel(placed.shipment_id)',
    "labels.voidAndRetire(s.id, live, 'relabelled', cancel)",
    'shippingLabels.voidLiveLabel(shipment_id).then(() => undefined)',
    'await labels.labelShipment(id)',
    'await shippingOperations.cancelLabel({ shipment_id, carrier_id: undefined }, cancel)',
    'const view = await operations.getTracking(body.shipment_id, isStaff(req))',
    'await operations.trackCancelledLabel(id, label_id, isStaff(req))',
    'await shippingOperations.quoteRate(parcel.carrier_id, "Inbound", shipper, pkg, code, value)',
    'const label = await shippingOperations.labelBufferOrVoid(labelData)',
  ]
  for (const line of doorCalls) {
    assert.ok(doorRule!.pattern.test(line), `carrier-door rule did not match: ${line}`)
  }

  const otherCalls = [
    'export async function cancel(id: string): Promise<RefiningOrderRead> {',
    'await orders.cancel(order_id, input, buy)',
    'const label = await shipmentRepo.cancelledLabel(shipment_id, label_id)',
    'export async function voidAndRetire(',
    'const retired = await shipmentService.cancelLive(shipment.id, voided, "cancelled", tx)',
    'await ordersRepo.update(order_id, patch, {}, tx)',
  ]
  for (const line of otherCalls) {
    assert.ok(!doorRule!.pattern.test(line), `carrier-door rule matched an unrelated call: ${line}`)
  }
})

test('the scan reports an injected carrier call written inside a transaction', () => {
  const voidInside = [
    'return await withTransaction(async (tx) => {',
    '  await cancel(shipment.tracking_number)',
    "  await shipmentRepo.retire(shipment.id, 'cancelled', tx)",
    '})',
  ]
  const hits = sideEffectsInLines(voidInside, 'sample.ts')
  assert.equal(hits.length, 1)
  assert.ok(hits[0]!.includes('sends carrier-door inside'))

  const buyInside = [
    'await withTransaction(async (tx) => {',
    "  await shipmentService.retire(s.id, 'relabelled', tx)",
    "  await (s.direction === 'Inbound' ? buyInbound : buyOutbound)(s.id)",
    '})',
  ]
  assert.equal(sideEffectsInLines(buyInside, 'sample.ts').length, 1)

  const voidBefore = [
    'await cancel(shipment.tracking_number)',
    'return await withTransaction(async (tx) => {',
    "  await shipmentRepo.retire(shipment.id, 'cancelled', tx)",
    '})',
  ]
  assert.deepEqual(sideEffectsInLines(voidBefore, 'sample.ts'), [])
})

test('the scan reports a shipping function that calls the carrier, called inside a transaction', () => {
  const inside = [
    'await withTransaction(async (tx) => {',
    "  await actionReasons.create({ order_id, action: 'cancel', reason }, tx)",
    '  await shippingLabels.voidLiveLabel(shipment_id)',
    '})',
  ]
  const hits = sideEffectsInLines(inside, 'sample.ts')
  assert.equal(hits.length, 1)
  assert.ok(hits[0]!.includes('sends carrier-door inside'))

  const oneLine = [
    "await withTransaction((tx) => labels.voidAndRetire(id, number, 'relabelled', cancel))",
  ]
  assert.equal(sideEffectsInLines(oneLine, 'sample.ts').length, 1)

  const after = [
    "await withTransaction((tx) => actionReasons.create({ order_id, action: 'cancel' }, tx))",
    'await shippingLabels.voidLiveLabel(shipment_id)',
  ]
  assert.deepEqual(sideEffectsInLines(after, 'sample.ts'), [])
})

test('the stripe-intent rule knows each door by its name, through any receiver or none', () => {
  const intentRule = EXTERNAL.find((rule) => rule.name === 'stripe-intent')
  assert.ok(intentRule, 'no stripe-intent rule in EXTERNAL')

  const intentCalls = [
    'const live = await stripe.retrieveIntent(provider_ref)',
    'const live = await stripeProvider.retrieveIntent(provider_ref)',
    'const canceled = await stripe.cancelIntent(provider_ref)',
    'const paymentIntent = await world.retrieveIntent(event.id)',
    'if (live && live.status !== "canceled") await world.cancelIntent(live.id)',
    'const live = await world.reconcileIntentFor(order_id)',
    'const live = await paymentsService.reconcileIntentFor(order_id)',
    'await paymentsService.cancelIntentByRef(provider_ref)',
    'await stripeService.cancelPaymentIntent(payment_intent_id)',
    'const live = await reconcileIntentFor(order_id)',
    'await cancelIntentByRef(provider_ref)',
    'return retrieveIntent(id)',
    'return reconcileIntentFor(order_id)',
  ]
  for (const line of intentCalls) {
    assert.ok(intentRule!.pattern.test(line), `stripe-intent rule did not match: ${line}`)
  }

  const otherCalls = [
    'await world.confirm(order_id)',
    'await world.voidLabel(shipment.id)',
    'await world.buyLabel(placed.shipment_id)',
    'const updated = await stripe.updateIntent(payment_intent_id, { amount: cents })',
    'await paymentsService.cancelIntentByRefs(provider_ref)',
    'await myRetrieveIntent(provider_ref)',
    'await xretrieveIntent(provider_ref)',
    'await retrieveIntentCache(provider_ref)',
    'await xreconcileIntentFor(order_id)',
    'await reconcileIntentForOrder(order_id)',
    'await ordersRepo.update(order_id, patch, {}, tx)',
  ]
  for (const line of otherCalls) {
    assert.ok(
      !intentRule!.pattern.test(line),
      `stripe-intent rule matched an unrelated call: ${line}`
    )
  }
})

test('the scan reports an intent read or cancel written inside a transaction', () => {
  const multiLine = [
    'await withTransaction(async (tx) => {',
    '  const live = await world.reconcileIntentFor(order_id)',
    '  await stripe.cancelIntent(live.id)',
    '})',
  ]
  const hits = sideEffectsInLines(multiLine, 'sample.ts')
  assert.equal(hits.length, 2)
  assert.ok(hits.every((hit) => hit.includes('sends stripe-intent inside')))

  const oneLine = [
    'await withTransaction(async (tx) => updateFromProvider(await stripe.retrieveIntent(ref), tx))',
  ]
  assert.equal(sideEffectsInLines(oneLine, 'sample.ts').length, 1)

  const throughService = [
    'await withTransaction(async (tx) => {',
    '  await paymentsService.cancelIntentByRef(live.id)',
    '})',
  ]
  assert.equal(sideEffectsInLines(throughService, 'sample.ts').length, 1)
})

test('the scan reports a reconcileIntentFor call written inside a transaction', () => {
  const multiLine = [
    'await withTransaction(async (tx) => {',
    '  await ordersRepo.lock(order_id, tx)',
    '  const live = await paymentsService.reconcileIntentFor(order_id)',
    '})',
  ]
  const hits = sideEffectsInLines(multiLine, 'sample.ts')
  assert.equal(hits.length, 1)
  assert.ok(hits[0]!.includes('sends stripe-intent inside'))
  assert.ok(hits[0]!.includes('reconcileIntentFor'))

  const oneLine = [
    'await withTransaction(async (tx) => settle(await reconcileIntentFor(order_id), tx))',
  ]
  assert.equal(sideEffectsInLines(oneLine, 'sample.ts').length, 1)

  const beside = [
    'const live = await paymentsService.reconcileIntentFor(order_id)',
    'await withTransaction(async (tx) => {',
    '  await ordersRepo.lock(order_id, tx)',
    '})',
  ]
  assert.deepEqual(sideEffectsInLines(beside, 'sample.ts'), [])
})

test('the scan does not report an intent call outside the transaction callback', () => {
  const around = [
    'const before = await stripe.retrieveIntent(ref)',
    'await withTransaction(async (tx) => {',
    '  await ordersRepo.lock(order_id, tx)',
    '})',
    'const after = await world.reconcileIntentFor(order_id)',
  ]
  assert.deepEqual(sideEffectsInLines(around, 'sample.ts'), [])

  const afterOneLine = [
    'async function refresh(ref: string) {',
    '  await withTransaction((tx) => updateFromProvider(live, tx))',
    '  const next = await stripe.retrieveIntent(ref)',
    '  return next',
    '}',
  ]
  assert.deepEqual(sideEffectsInLines(afterOneLine, 'sample.ts'), [])
})

test('the email rule matches every real call into the email service', () => {
  const emailRule = EXTERNAL.find((rule) => rule.name === 'email')
  assert.ok(emailRule, 'no email rule in EXTERNAL')

  const emailCalls = [
    'await sendEmail({ to, subject, html })',
    'await emailService.sendPickupBooked(order_id)',
    'await emails.sendDocument(order_id, document.name, bytes, pdf_id)',
    'await emails.sendDocument(order_id, label, bytes, pdf_id, kind, transport, executor)',
    'return emails.sendDocument(order_id, label, bytes, pdf_id)',
    'await emails.sendOrderReceived(order_id)',
    'await emails.sendPricedEmail(input, transport)',
    'await emails.sendLeadDocument(lead_id, label, bytes, pdf_id)',
    'void emails.sendShipmentSent(order_id)',
  ]
  for (const line of emailCalls) {
    assert.ok(emailRule!.pattern.test(line), `email rule did not match: ${line}`)
  }

  const otherCalls = [
    'await emails.applyDeliveryEvent(event, tx)',
    'await emails.recordEmail(base, outcome, tx)',
    'await emails.sender(order_id)',
    'await myemails.sendDocument(order_id)',
    'await mailers.documentSent(order_id, label, size, executor)',
    'await ordersRepo.update(order_id, patch, {}, tx)',
  ]
  for (const line of otherCalls) {
    assert.ok(!emailRule!.pattern.test(line), `email rule matched an unrelated call: ${line}`)
  }
})

test('the scan reports a document mail written inside a transaction', () => {
  const multiLine = [
    'await withTransaction(async (tx) => {',
    '  await pdfs.setShared(pdf_id, true)',
    '  await emails.sendDocument(order_id, document.name, bytes, pdf_id)',
    '})',
  ]
  const hits = sideEffectsInLines(multiLine, 'sample.ts')
  assert.equal(hits.length, 1)
  assert.ok(hits[0]!.includes('sends email inside'))
  assert.ok(hits[0]!.includes('emails.sendDocument'))

  const oneLine = [
    'await withTransaction(async (tx) => emails.sendDocument(order_id, label, bytes, pdf_id, kind, undefined, tx))',
  ]
  assert.equal(sideEffectsInLines(oneLine, 'sample.ts').length, 1)

  const named = [
    'await withTransaction(async (tx) => {',
    '  await emails.sendOrderReceived(order_id, undefined, tx)',
    '})',
  ]
  assert.equal(sideEffectsInLines(named, 'sample.ts').length, 1)
})

test('the scan does not report a document mail written beside a transaction', () => {
  const after = [
    'await withTransaction(async (tx) => {',
    '  await pdfs.setShared(pdf_id, true)',
    '})',
    'await emails.sendDocument(order_id, document.name, bytes, pdf_id)',
  ]
  assert.deepEqual(sideEffectsInLines(after, 'sample.ts'), [])

  const before = [
    'const bytes = await pdfService.bytesOf(pdf_id)',
    'await emails.sendDocument(order_id, document.name, bytes, pdf_id)',
    'await withTransaction(async (tx) => {',
    '  await pdfs.setShared(pdf_id, false)',
    '})',
  ]
  assert.deepEqual(sideEffectsInLines(before, 'sample.ts'), [])
})

test('the scan ends a transaction written as an expression at its closing parenthesis', () => {
  const expression = [
    'const view = await withTransaction((tx) =>',
    '  pickupService.schedule(body.fulfillment_id, body.pickup, tx)',
    ')',
    'if (view?.fulfillment.order_id) await emails.sendPickupBooked(view.fulfillment.order_id)',
  ]
  assert.deepEqual(sideEffectsInLines(expression, 'sample.ts'), [])

  const inside = [
    'const view = await withTransaction((tx) =>',
    '  emails.sendPickupBooked(order_id, undefined, tx)',
    ')',
  ]
  assert.equal(sideEffectsInLines(inside, 'sample.ts').length, 1)

  const braced = [
    'await withTransaction(',
    '  async (tx) => {',
    '    await emails.sendDocument(order_id, label, bytes, pdf_id)',
    '  }',
    ')',
    'await emails.sendDocument(order_id, label, bytes, pdf_id)',
  ]
  assert.equal(sideEffectsInLines(braced, 'sample.ts').length, 1)
})
