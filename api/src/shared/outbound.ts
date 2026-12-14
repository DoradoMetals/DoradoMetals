import { logger } from '#shared/logging/logger.ts'

// An error from a provider call. `provider_status` is the HTTP status the
// provider answered with, or null when there was no answer: a dropped
// connection, a timeout, a body that did not parse. It is the provider's status
// and never the status of our own answer, so it is not named `status`. The
// message holds the method, the path and the status, and no part of a body.
export class ProviderError extends Error {
  readonly provider_status: number | null

  constructor(message: string, provider_status: number | null) {
    super(message)
    this.name = 'ProviderError'
    this.provider_status = provider_status
  }
}

// The three ways an outbound call ends:
//   sent     the provider answered, and `value` is the answer
//   refused  the provider gave a definite 4xx, so it holds no request
//   unknown  anything else, so the provider may already hold the request
export type Outbound<T> =
  | { outcome: 'sent'; value: T }
  | { outcome: 'refused'; error: ProviderError }
  | { outcome: 'unknown'; error: unknown }

// A 408, a 409 and a 429 are 4xx answers that do not say the request was left
// unmade: the provider may have taken it and answered late or twice.
const UNDECIDED = new Set([408, 409, 429])

const isRefusal = (error: unknown): error is ProviderError =>
  error instanceof ProviderError &&
  error.provider_status !== null &&
  error.provider_status >= 400 &&
  error.provider_status < 500 &&
  !UNDECIDED.has(error.provider_status)

// Runs one outbound call, once, and says how it ended. A failed call is logged
// here and returned as an answer, never thrown, so the caller decides what the
// row it holds becomes.
export async function outbound<T>(what: string, fn: () => Promise<T>): Promise<Outbound<T>> {
  try {
    return { outcome: 'sent', value: await fn() }
  } catch (err) {
    logger.error({ err, what }, `${what} failed`)
    return isRefusal(err) ? { outcome: 'refused', error: err } : { outcome: 'unknown', error: err }
  }
}

// Runs the part of a provider request that talks to the network. A throw that
// is not already a ProviderError becomes one with no status.
export async function providerCall<T>(what: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    if (err instanceof ProviderError) throw err
    // A parse error quotes the start of the body it could not read, so it is not repeated.
    const reason =
      err instanceof SyntaxError
        ? 'the answer did not parse'
        : err instanceof Error
          ? err.message
          : 'no answer'
    throw new ProviderError(`${what}: ${reason}`, null)
  }
}
