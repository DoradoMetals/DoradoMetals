import nock from 'nock'
import {
  FEDEX_CANCEL_SHIPMENT_PATH,
  FEDEX_CREATE_PICKUP_PATH,
  FEDEX_CREATE_SHIPMENT_PATH,
  FEDEX_OAUTH_TOKEN_PATH,
  FEDEX_RATE_QUOTES_PATH,
  FEDEX_TRACKING_PATH,
} from '#providers/fedex/constants.ts'

// The carrier's HTTP answers, scripted one call at a time; the FedEx client runs as it is.

export type StubStage = 'rates' | 'label' | 'pickup' | 'cancel' | 'tracking'

export type StubReply = { status: number; body: unknown } | { fails: string }

export type FedexStub = {
  calls: Record<StubStage, number>
  requests: Record<StubStage, unknown[]>
  stop: () => void
}

type StubOptions = {
  replies?: Partial<Record<StubStage, StubReply | StubReply[]>>
  service?: string
  charge?: number
  tracking?: string
  onCall?: (stage: StubStage, at: number) => void | Promise<void>
}

const HOST = 'https://carrier.dorado.test'

const ENV: Record<string, string> = {
  FEDEX_ENV: 'sandbox',
  FEDEX_SANDBOX_API_URL: HOST,
  FEDEX_SANDBOX_CLIENT_ID: 'stub-client',
  FEDEX_SANDBOX_CLIENT_SECRET: 'stub-secret',
  FEDEX_SANDBOX_ACCOUNT_NUMBER: 'stub-account',
  FEDEX_TRACKING_SANDBOX_CLIENT_ID: 'stub-tracking-client',
  FEDEX_TRACKING_SANDBOX_CLIENT_SECRET: 'stub-tracking-secret',
}

export const FILE_TEXT = 'STUB-LABEL-FILE'
export const PICKUP_CONFIRMATION = 'STUB-PICKUP-1'

export const answers = (body: unknown, status = 200): StubReply => ({ status, body })

export const refuses = (status: number, message: string): StubReply => ({
  status,
  body: { transactionId: 'stub-transaction', errors: [{ code: 'STUB.REFUSED', message }] },
})

export const timesOut = (): StubReply => ({ fails: 'ECONNABORTED' })

export const labelBody = (tracking: string, file: string | null = FILE_TEXT) => ({
  output: {
    transactionShipments: [
      {
        masterTrackingNumber: tracking,
        pieceResponses: [
          {
            packageDocuments:
              file === null ? [] : [{ encodedLabel: Buffer.from(file).toString('base64') }],
          },
        ],
      },
    ],
  },
})

export const NO_LABEL = {
  output: { transactionShipments: [{ pieceResponses: [{ packageDocuments: [] }] }] },
}

export const ratesBody = (service: string, charge: number) => ({
  output: {
    rateReplyDetails: [
      {
        serviceType: service,
        packagingType: 'YOUR_PACKAGING',
        ratedShipmentDetails: [{ rateType: 'ACCOUNT', totalNetCharge: charge, currency: 'USD' }],
      },
    ],
  },
})

export const NO_SCANS = {
  output: { completeTrackResults: [{ trackResults: [{ scanEvents: [] }] }] },
}

export function fedexStub(options: StubOptions = {}): FedexStub {
  const { service = 'FEDEX_EXPRESS_SAVER', charge = 18.5, tracking = '794600000001' } = options
  const calls: Record<StubStage, number> = { rates: 0, label: 0, pickup: 0, cancel: 0, tracking: 0 }
  const requests: Record<StubStage, unknown[]> = {
    rates: [],
    label: [],
    pickup: [],
    cancel: [],
    tracking: [],
  }
  const defaults: Record<StubStage, StubReply> = {
    rates: answers(ratesBody(service, charge)),
    label: answers(labelBody(tracking)),
    pickup: answers({ output: { pickupConfirmationCode: PICKUP_CONFIRMATION, location: 'MEM' } }),
    cancel: answers({ output: { cancelledShipment: true } }),
    tracking: answers(NO_SCANS),
  }

  const replyFor = (stage: StubStage, at: number): StubReply => {
    const given = options.replies?.[stage]
    const list = given === undefined ? [defaults[stage]] : Array.isArray(given) ? given : [given]
    return list[Math.min(at - 1, list.length - 1)]!
  }

  const handle = (stage: StubStage) => async (_uri: string, body: unknown) => {
    const at = ++calls[stage]
    requests[stage].push(body)
    await options.onCall?.(stage, at)
    const reply = replyFor(stage, at)
    if ('fails' in reply) {
      const err: Error & { code?: string } = new Error(`the carrier did not answer: ${reply.fails}`)
      err.code = reply.fails
      throw err
    }
    return [reply.status, reply.body] as [number, unknown]
  }

  const saved = Object.fromEntries(Object.keys(ENV).map((name) => [name, process.env[name]]))
  for (const [name, value] of Object.entries(ENV)) process.env[name] = value

  const scope = nock(HOST).persist()
  scope.post(FEDEX_OAUTH_TOKEN_PATH).reply(200, {
    access_token: 'stub-token',
    token_type: 'bearer',
    expires_in: 3599,
  })
  scope.post(FEDEX_RATE_QUOTES_PATH).reply(handle('rates'))
  scope.post(FEDEX_CREATE_SHIPMENT_PATH).reply(handle('label'))
  scope.post(FEDEX_CREATE_PICKUP_PATH).reply(handle('pickup'))
  scope.put(FEDEX_CANCEL_SHIPMENT_PATH).reply(handle('cancel'))
  scope.post(FEDEX_TRACKING_PATH).reply(handle('tracking'))

  return {
    calls,
    requests,
    stop: () => {
      nock.cleanAll()
      for (const [name, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
      }
    },
  }
}
