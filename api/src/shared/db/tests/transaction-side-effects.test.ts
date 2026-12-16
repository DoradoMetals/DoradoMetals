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
  {
    name: 'stripe',
    pattern:
      /\bstripeClient\.\w+|\bstripe\.(charges|paymentIntents|refunds)\b|\bstripeProvider\.\w+\(/,
  },
  {
    name: 'stripe-intent',
    pattern:
      /(?<![\w$])(retrieveIntent|cancelIntent|cancelIntentByRef|cancelPaymentIntent|reconcileIntentFor)\(/,
  },
  {
    name: 'carrier',
    pattern:
      /\bprovider\.\w+\(|\bfedex\w*\.\w+\(|\bshippingOps\.\w+\(|\bshippingHandler\.\w+\(|\bshippingLabels\.buy\w*\(/,
  },
  {
    name: 'carrier-door',
    pattern:
      /(?<![\w$.])(?<!function )(cancel|buy|buyInbound|buyOutbound|fetchTracking)\)?\(|(?<![\w$])(?<!function )(?<!\b(?:world|provider|shippingHandler|shippingOps|fedex\w*|shippingLabels)\.)(buyLabel|buyReturnLabel|buyOutboundLabel)\(|(?<![\w$])(?<!function )(?<!\b(?:world|provider|shippingHandler|shippingOps|fedex\w*)\.)(voidAndRetire|voidLiveLabel|labelShipment|voidTracking|voidLabel|labelBufferOrVoid|cancelLabel|getTracking|trackCancelledLabel|quoteRate|getFulfillmentRates|validateAddress|checkPickup|getLocations|cancelPickup)\(/,
  },
  {
    name: 'rails',
    pattern: /\bmoov\.rails\(\)\.\w+\(|\bplaid\.data\(\)\.\w+\(|\brails\(\)\.\w+\(/,
  },
  { name: 'http', pattern: /\baxios\.\w+\(|(?<![.\w])fetch\(/ },
  { name: 'world', pattern: /\bworld\.(buyLabel|authorize|confirm|voidLabel)\(/ },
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
const DECLARES =
  /^\s*(?:export\s+)?(?:(?:async\s+)?function\s+(\w+)\s*[(<]|const\s+(\w+)\s*=\s*(?:async\s*)?\()/
const CALLS = /(?<![.\w$])(\w+)\s*\(/g
const depthOf = (text: string): number =>
  (text.match(/[({]/g) ?? []).length - (text.match(/[)}]/g) ?? []).length

// Each function a file declares at the start of a line: its first and last line.
function functionsIn(lines: string[]): Map<string, { from: number; to: number }> {
  const found = new Map<string, { from: number; to: number }>()
  lines.forEach((line, from) => {
    const named = DECLARES.exec(line)
    if (!named) return
    let depth = 0
    for (let to = from; to < lines.length; to++) {
      depth += depthOf(lines[to]!)
      const closed = depth <= 0 && !/=>\s*$/.test(lines[to]!)
      if (closed && (to > from || /[)}]\s*;?\s*$/.test(lines[to]!))) {
        found.set((named[1] ?? named[2])!, { from, to })
        return
      }
    }
  })
  return found
}

// The functions of the same file a body calls, and the ones those call, in turn.
function reachedFrom(body: string, lines: string[]): Map<string, { from: number; to: number }> {
  const declared = functionsIn(lines)
  const reached = new Map<string, { from: number; to: number }>()
  const visit = (text: string): void => {
    for (const [, name] of text.matchAll(CALLS)) {
      const span = declared.get(name!)
      if (!span || reached.has(name!)) continue
      reached.set(name!, span)
      visit(lines.slice(span.from, span.to + 1).join('\n'))
    }
  }
  visit(body)
  return reached
}

function sideEffectsInLines(lines: string[], where: string): string[] {
  const hits: string[] = []
  let depth = 0
  let openedAt = 0
  let parens = 0
  let body: string[] = []

  const scan = (text: string, lineNo: number, through?: string): void => {
    for (const { name, pattern } of EXTERNAL) {
      if (pattern.test(text)) {
        hits.push(
          `${where}:${lineNo} sends ${name} inside the ` +
            `transaction opened at line ${openedAt}` +
            `${through ? `, through ${through}` : ''} - ${text.trim()}`
        )
      }
    }
  }

  const follow = (): void => {
    for (const [name, { from, to }] of reachedFrom(body.join('\n'), lines)) {
      for (let i = from; i <= to; i++) {
        if (!COMMENT.test(lines[i]!)) scan(lines[i]!, i + 1, name)
      }
    }
    body = []
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (depth === 0) {
      const at = line.search(/withTransaction\(/)
      if (at === -1) continue
      openedAt = i + 1
      const opening = line.slice(at)
      if (!COMMENT.test(line)) {
        scan(opening, i + 1)
        body.push(opening)
      }
      const unclosed = (opening.match(/\(/g) ?? []).length - (opening.match(/\)/g) ?? []).length
      if (unclosed > 0) depth = 1
      else follow()
      parens = opening.includes('{') ? 0 : unclosed
      continue
    }

    if (parens > 0) {
      parens += (line.match(/\(/g) ?? []).length - (line.match(/\)/g) ?? []).length
      if (parens <= 0) {
        depth = 0
        parens = 0
        follow()
        continue
      }
      if (!COMMENT.test(line)) {
        scan(line, i + 1)
        body.push(line)
      }
      continue
    }

    depth += (line.match(/\{/g) ?? []).length - (line.match(/\}/g) ?? []).length
    if (depth <= 0) {
      depth = 0
      follow()
      continue
    }
    if (COMMENT.test(line)) continue
    scan(line, i + 1)
    body.push(line)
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
    "labels.voidAndRetire(s.id, live, 'relabelled', cancel)",
    'await labels.buyLabel(shipment_id)',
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
    assert.deepEqual(
      EXTERNAL.filter((rule) => rule.pattern.test(line)).map((rule) => rule.name),
      ['carrier-door'],
      `another rule also matched: ${line}`
    )
  }

  const theirs = [
    ['await world.voidLabel(shipment.id)', 'world'],
    ['await world.buyLabel(placed.shipment_id)', 'world'],
    ['await shippingLabels.buyLabel(shipment_id)', 'carrier'],
    ['await provider.voidLabel(trackingNumber)', 'carrier'],
    ['await shippingHandler.cancelLabel(carrier_id, undefined, { trackingNumber })', 'carrier'],
    ['trackingInfo = await shippingHandler.getTracking(carrier_id, undefined, input)', 'carrier'],
  ]
  for (const [line, owner] of theirs) {
    assert.deepEqual(
      EXTERNAL.filter((rule) => rule.pattern.test(line!)).map((rule) => rule.name),
      [owner],
      `the call does not belong to the ${owner} rule alone: ${line}`
    )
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

test('the scan follows a call from the transaction into the functions of the same file', () => {
  const lines = [
    'async function place(tx) {',
    '  await withTransaction(async (tx) => {',
    '    await placeSale(tx)',
    '  })',
    '  await world.confirm(order_id)',
    '}',
    'async function placeSale(tx) {',
    '  await writeOrder(tx)',
    '  await openIntentFor(tx)',
    '}',
    'const writeOrder = async (tx) => {',
    '  await emailService.sendOrderPlacedConfirmation(order_id)',
    '}',
    'async function openIntentFor(tx) {',
    '  await stripeProvider.updateIntent(ref, { amount: cents })',
    '  await world.buyLabel(shipment_id)',
    '}',
    'async function afterwards() {',
    '  await shippingLabels.buyLabel(shipment_id)',
    '}',
  ]
  const hits = sideEffectsInLines(lines, 'sample.ts')
  assert.deepEqual(
    hits.map((hit) => hit.replace(/ - .*/, '')),
    [
      'sample.ts:12 sends email inside the transaction opened at line 2, through writeOrder',
      'sample.ts:15 sends stripe inside the transaction opened at line 2, through openIntentFor',
      'sample.ts:16 sends world inside the transaction opened at line 2, through openIntentFor',
    ]
  )

  const expression = [
    'const view = await withTransaction((tx) =>',
    '  schedule(order_id, tx)',
    ')',
    'async function schedule(order_id, tx) {',
    '  await emails.sendPickupBooked(order_id)',
    '}',
  ]
  assert.deepEqual(
    sideEffectsInLines(expression, 'sample.ts').map((hit) => hit.replace(/ - .*/, '')),
    ['sample.ts:5 sends email inside the transaction opened at line 1, through schedule']
  )
})

test('the scan reads every function of place.ts the placement transaction runs', () => {
  const file = path.join(FEATURES, 'domains', 'orders', 'place.ts')
  const lines = fs.readFileSync(file, 'utf8').split('\n')
  const opened = lines.findIndex((line) => /withTransaction\(async \(tx\) => \{/.test(line))
  assert.ok(opened >= 0, 'place.ts opens no transaction')
  let depth = 0
  let closed = opened
  for (let i = opened; i < lines.length; i++) {
    depth += depthOf(
      i === opened ? lines[i]!.slice(lines[i]!.search(/withTransaction\(/)) : lines[i]!
    )
    if (depth <= 0) {
      closed = i
      break
    }
  }
  const reached = [...reachedFrom(lines.slice(opened, closed + 1).join('\n'), lines).keys()]
  for (const name of ['placeSale', 'placePurchase', 'openIntentFor', 'writeOrder']) {
    assert.ok(reached.includes(name), `the scan does not read ${name}`)
  }
})

test('the scan knows the outside doors of place.ts', () => {
  const doors = [
    'await world.buyLabel(placed.shipment_id)',
    'await world.authorize(placed.charge.payment_intent_id, placed.charge.cents)',
    'await world.confirm(placed.order_id)',
    'const updated = await stripeProvider.updateIntent(payment_intent_id, { amount: cents })',
    'await shippingLabels.buyLabel(shipment_id)',
    'confirm: (order_id: string) => emailService.sendOrderPlacedConfirmation(order_id),',
  ]
  for (const line of doors) {
    assert.ok(
      EXTERNAL.some((rule) => rule.pattern.test(line)),
      `no rule matches the outside call: ${line}`
    )
  }
  assert.ok(
    !EXTERNAL.some((rule) =>
      rule.pattern.test('await shippingLabels.sealForPlacement(s, c, t, tx)')
    ),
    'a rule matched the seal, which writes only rows'
  )
})

// The local names a file gives the transaction opener it imports.
function openersIn(lines: string[]): RegExp {
  const names = new Set(['withTransaction'])
  const imports = lines
    .join('\n')
    .matchAll(/import\s+([^;'"]*?)\s+from\s+['"]#shared\/db\/withTransaction\.ts['"]/g)
  for (const [, clause] of imports) {
    const fallback = /^\s*(\w+)/.exec(clause!)
    if (fallback) names.add(fallback[1]!)
    const named = /\{([^}]*)\}/.exec(clause!)?.[1] ?? ''
    for (const part of named.split(',')) {
      const local = part
        .trim()
        .split(/\s+as\s+/)
        .pop()
      if (local) names.add(local)
    }
  }
  return new RegExp(`(?<![.\\w$])(${[...names].join('|')})\\s*\\(`)
}

// Whether a function, or a function of its file that it calls, opens a transaction.
function opensTransaction(lines: string[], name: string): boolean {
  const own = functionsIn(lines).get(name)
  assert.ok(own, `no function ${name}`)
  const body = lines.slice(own.from, own.to + 1).join('\n')
  const reached = [...reachedFrom(body, lines).values()].map(({ from, to }) =>
    lines.slice(from, to + 1).join('\n')
  )
  const opens = openersIn(lines)
  return [body, ...reached].some((text) => opens.test(text))
}

test('clearLots opens no transaction of its own', () => {
  const file = path.join(FEATURES, 'domains', 'checkout', 'service.ts')
  const lines = fs.readFileSync(file, 'utf8').split('\n')
  assert.equal(opensTransaction(lines, 'clearLots'), false)
})

test('the transaction check sees withTransaction in the function and in a function of the file it calls', () => {
  const ternary = [
    'export async function clearLots(user_id, direction, tx) {',
    '  const write = async (c) => {',
    '    return await removeFor(user_id, direction, c)',
    '  }',
    '  return tx ? await write(tx) : await withTransaction(write)',
    '}',
  ]
  assert.equal(opensTransaction(ternary, 'clearLots'), true)

  const throughHelper = [
    'export async function clearLots(user_id, direction, tx) {',
    '  return await clearIn(user_id, direction, tx)',
    '}',
    'async function clearIn(user_id, direction, tx) {',
    '  return await withTransaction((c) => removeFor(user_id, direction, c))',
    '}',
  ]
  assert.equal(opensTransaction(throughHelper, 'clearLots'), true)

  const renamed = [
    "import { withTransaction as inOne } from '#shared/db/withTransaction.ts'",
    'export async function clearLots(user_id, direction, tx) {',
    '  const write = async (c) => removeFor(user_id, direction, c)',
    '  return tx ? await write(tx) : await inOne(write)',
    '}',
  ]
  assert.equal(opensTransaction(renamed, 'clearLots'), true)

  const renamedDefault = [
    "import begin from '#shared/db/withTransaction.ts'",
    'export async function clearLots(user_id, direction, tx) {',
    '  return tx ? await removeFor(user_id, direction, tx) : await begin((c) => removeFor(c))',
    '}',
  ]
  assert.equal(opensTransaction(renamedDefault, 'clearLots'), true)

  const onTheExecutor = [
    'export async function clearLots(user_id, direction, tx) {',
    '  return await removeFor(user_id, direction, tx)',
    '}',
  ]
  assert.equal(opensTransaction(onTheExecutor, 'clearLots'), false)
})
