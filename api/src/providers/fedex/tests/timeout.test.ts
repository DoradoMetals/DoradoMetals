import { test, afterEach, beforeEach, vi } from 'vitest'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'

type Fn = ReturnType<typeof vi.fn>
type Methods = { post: Fn; put: Fn; get: Fn; request: Fn }
type Made = Methods & { config: { timeout?: number } }

const library = vi.hoisted((): Methods => ({
  post: vi.fn(),
  put: vi.fn(),
  get: vi.fn(),
  request: vi.fn(),
}))
const made = vi.hoisted((): Made[] => [])

vi.mock('axios', () => ({
  default: {
    ...library,
    create: (config: { timeout?: number }) => {
      const own: Made = { config, post: vi.fn(), put: vi.fn(), get: vi.fn(), request: vi.fn() }
      made.push(own)
      return own
    },
  },
}))

import * as endpoints from '#providers/fedex/endpoints.ts'
import * as fedex from '#providers/fedex/fedex.ts'
import * as adapters from '#providers/fedex/adapters/fedex.ts'
import {
  FEDEX_CANCEL_SHIPMENT_PATH,
  FEDEX_CREATE_PICKUP_PATH,
  FEDEX_CREATE_SHIPMENT_PATH,
  FEDEX_OAUTH_TOKEN_PATH,
  FEDEX_RATE_QUOTES_PATH,
  FEDEX_TRACKING_PATH,
} from '#providers/fedex/constants.ts'

const THIRTY_SECONDS = 30_000
const METHODS = ['post', 'put', 'get', 'request'] as const

const ADDRESS = {
  line_1: '6100 Main St',
  city: 'Houston',
  state: 'TX',
  zip: '77005',
  country_code: 'US',
  is_residential: true,
}
const STORE = {
  line_1: '1600 Lamar St',
  city: 'Houston',
  state: 'TX',
  zip: '77010',
  country_code: 'US',
  is_residential: false,
}
const PKG = {
  weight: { units: 'LB', value: 5 },
  dimensions: { length: 10, width: 8, height: 6, units: 'IN' },
}
const NUMBER = '794600000401'

const bodyFor = (url: string) => {
  if (url.endsWith(FEDEX_OAUTH_TOKEN_PATH)) return { access_token: 'timeout-token' }
  if (url.endsWith(FEDEX_RATE_QUOTES_PATH)) return { output: { rateReplyDetails: [] } }
  if (url.endsWith(FEDEX_CREATE_SHIPMENT_PATH)) {
    return {
      output: {
        transactionShipments: [
          {
            masterTrackingNumber: NUMBER,
            pieceResponses: [{ packageDocuments: [{ encodedLabel: 'TEFCRUw=' }] }],
          },
        ],
      },
    }
  }
  if (url.endsWith(FEDEX_CREATE_PICKUP_PATH)) {
    return { output: { pickupConfirmationCode: 'TIMEOUT-1', location: 'MEM' } }
  }
  if (url.endsWith(FEDEX_TRACKING_PATH)) {
    return { output: { completeTrackResults: [{ trackResults: [{ scanEvents: [] }] }] } }
  }
  return { output: { cancelledShipment: true } }
}

const answer = async (url: unknown) => ({ data: bodyFor(String(url)) })

const everyFn = (): Fn[] => [
  ...METHODS.map((method) => library[method]),
  ...made.flatMap((own) => METHODS.map((method) => own[method])),
]

beforeEach(() => {
  vi.stubEnv('FEDEX_ENV', 'sandbox')
  vi.stubEnv('FEDEX_SANDBOX_API_URL', 'https://carrier.dorado.test')
  vi.stubEnv('FEDEX_SANDBOX_CLIENT_ID', 'timeout-client')
  vi.stubEnv('FEDEX_SANDBOX_CLIENT_SECRET', 'timeout-secret')
  vi.stubEnv('FEDEX_TRACKING_SANDBOX_CLIENT_ID', 'timeout-tracking-client')
  vi.stubEnv('FEDEX_TRACKING_SANDBOX_CLIENT_SECRET', 'timeout-tracking-secret')
  for (const fn of everyFn()) fn.mockImplementation(answer)
})

afterEach(() => {
  vi.unstubAllEnvs()
  for (const fn of everyFn()) fn.mockReset()
})

const through = (suffix: string) =>
  made.flatMap((own) =>
    METHODS.flatMap((method) =>
      own[method].mock.calls
        .filter((call) => String(call[0]).endsWith(suffix))
        .map((call) => ({
          method,
          timeout: (call[2] as { timeout?: number } | undefined)?.timeout ?? own.config.timeout,
        }))
    )
  )

const onTheLibrary = () => METHODS.map((method) => library[method].mock.calls.length)

const assertHeld = (suffix: string, method: (typeof METHODS)[number]) => {
  const sent = through(suffix)
  assert.equal(sent.length, 1, `${suffix} went out ${sent.length} times through a created client`)
  assert.equal(sent[0]!.method, method)
  assert.equal(sent[0]!.timeout, THIRTY_SECONDS, `${suffix} carries no 30 second time-out`)
  assert.deepEqual(onTheLibrary(), [0, 0, 0, 0], 'a request went out on the HTTP library itself')
}

test('the carrier requests go out through a client created with the 30 second time-out', () => {
  assert.ok(made.length >= 1, 'no client was created')
  assert.ok(
    made.every((own) => own.config.timeout === THIRTY_SECONDS),
    'a created client holds no 30 second time-out'
  )
})

test('the access token request goes out through the client that holds the time-out', async () => {
  await endpoints.fetchAccessToken()
  assertHeld(FEDEX_OAUTH_TOKEN_PATH, 'post')
})

test('the tracking token request goes out through the client that holds the time-out', async () => {
  await endpoints.fetchTrackingToken()
  assertHeld(FEDEX_OAUTH_TOKEN_PATH, 'post')
})

test('a rate quote goes out through the client that holds the time-out', async () => {
  await fedex.getRates(
    adapters.getRatesInput({
      shipperAddress: ADDRESS,
      recipientAddress: STORE,
      pickupType: 'DROPOFF_AT_FEDEX_LOCATION',
      pkg: PKG,
    })
  )
  assertHeld(FEDEX_RATE_QUOTES_PATH, 'post')
  assert.equal(through(FEDEX_OAUTH_TOKEN_PATH).length, 1)
})

test('a purchase goes out through the client that holds the time-out', async () => {
  await fedex.createLabel(
    adapters.createLabelInput({
      shipper: { contact: { name: 'Timeout Suite', phone: '7135551234' }, address: ADDRESS },
      recipient: { contact: { name: 'Dorado Metals', phone: '7135551234' }, address: STORE },
      serviceType: 'FEDEX_GROUND',
      pickupType: 'DROPOFF_AT_FEDEX_LOCATION',
      pkg: PKG,
    })
  )
  assertHeld(FEDEX_CREATE_SHIPMENT_PATH, 'post')
  assert.equal(through(FEDEX_OAUTH_TOKEN_PATH).length, 1)
})

test('a void goes out through the client that holds the time-out', async () => {
  await fedex.cancelLabel(adapters.cancelLabelInput({ tracking_number: NUMBER }))
  assertHeld(FEDEX_CANCEL_SHIPMENT_PATH, 'put')
  assert.equal(through(FEDEX_OAUTH_TOKEN_PATH).length, 1)
})

test('a pickup booking goes out through the client that holds the time-out', async () => {
  await fedex.createPickup(
    adapters.createPickupInput({
      pickupContact: { name: 'Timeout Suite', phone: '7135551234' },
      pickupAddress: ADDRESS,
      pickupDate: '2026-09-15',
      pickupTime: '10:30:00',
      carrierCode: 'FDXE',
      trackingNumber: NUMBER,
    })
  )
  assertHeld(FEDEX_CREATE_PICKUP_PATH, 'post')
  assert.equal(through(FEDEX_OAUTH_TOKEN_PATH).length, 1)
})

test('a tracking read goes out through the client that holds the time-out', async () => {
  await fedex.getTracking(adapters.getTrackingInput({ tracking_number: NUMBER }))
  assertHeld(FEDEX_TRACKING_PATH, 'post')
  assert.equal(through(FEDEX_OAUTH_TOKEN_PATH).length, 1)
})

test('no file of the FedEx client calls axios except endpoints.ts', () => {
  const dir = path.join(import.meta.dirname, '..')
  const callers = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.ts'))
    .map((entry) => path.join(entry.parentPath, entry.name))
    .filter((file) => !file.includes(`${path.sep}tests${path.sep}`))
    .filter((file) => /\baxios\b/.test(readFileSync(file, 'utf8')))
    .map((file) => path.relative(dir, file))
  assert.deepEqual(callers, ['endpoints.ts'])
})
