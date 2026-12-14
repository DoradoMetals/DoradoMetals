import axios from 'axios'
import type { AxiosError } from 'axios'
import { requestUrlOf } from '#shared/logging/path.ts'

// A cause is written to this many levels under the logged error.
const CAUSE_DEPTH = 3
const THROWN_TEXT_LENGTH = 200

type Fields = Record<string, unknown>

const DATABASE_KEYS = ['constraint', 'schema', 'table', 'column', 'routine']
const PAYMENT_TEXT_KEYS = ['requestId', 'decline_code']

// The code of an HTTP client error for a URL the client refuses. Its message holds the
// text of that URL, so the line holds a fixed message in its place.
const INVALID_URL = 'ERR_INVALID_URL'

// The one read. A getter or a proxy that throws reads as undefined, so the property
// is left out and the rest of the line is written.
function read<T>(get: () => T): T | undefined {
  try {
    return get()
  } catch {
    return undefined
  }
}

function prop(source: unknown, key: string): unknown {
  return read(() => (source as Fields)[key])
}

function textOf(value: unknown): string {
  return read(() => String(value)) ?? read(() => Object.prototype.toString.call(value)) ?? ''
}

function nameOf(error: Error): string {
  const named = prop(prop(error, 'constructor'), 'name')
  if (typeof named === 'string' && named !== '') return named
  const label = prop(error, 'name')
  return typeof label === 'string' && label !== '' ? label : 'Error'
}

// The frame lines of a stack: from the first line that starts with white space and
// `at `, looked for after the text of the message the stack opens with.
function framesOf(stack: string, message: unknown): string | undefined {
  const at = typeof message === 'string' && message !== '' ? stack.indexOf(message) : -1
  const body = at < 0 ? stack : stack.slice(at + String(message).length)
  return /(?:^|\n)([ \t]+at [\s\S]*)$/.exec(body)?.[1]
}

function copyText(from: Error, keys: readonly string[], into: Fields) {
  for (const key of keys) {
    const value = prop(from, key)
    if (typeof value === 'string') into[key] = value
  }
}

// What an HTTP client error adds: the status, the method, and the URL without its
// query string or user-info part. No header, body, parameter or response body.
function copyHttp(error: AxiosError<unknown, unknown>, out: Fields) {
  const status = prop(prop(error, 'response'), 'status') ?? prop(error, 'status')
  if (typeof status === 'number') out.status = status
  const config = prop(error, 'config')
  const method = prop(config, 'method')
  if (typeof method === 'string') out.method = method.toUpperCase()
  const url = requestUrlOf({ url: prop(config, 'url'), baseURL: prop(config, 'baseURL') })
  if (url !== undefined) out.url = url
}

function write(value: unknown, depth: number): Fields {
  const isError = read(() => value instanceof Error)
  if (isError === undefined) return { type: 'unreadable', message: '' }
  if (!isError) {
    return { type: typeof value, message: textOf(value).slice(0, THROWN_TEXT_LENGTH) }
  }
  const error = value as Error
  const type = nameOf(error)
  const out: Fields = { type }
  const message = prop(error, 'message')
  const stack = prop(error, 'stack')
  const code = prop(error, 'code')
  if (typeof code === 'string' || typeof code === 'number') out.code = code
  const http = read(() => axios.isAxiosError<unknown, unknown>(error)) === true
  if (http && code === INVALID_URL) {
    out.message = 'Invalid URL'
    if (typeof stack === 'string') {
      const frames = framesOf(stack, message)
      out.stack = `${type}: Invalid URL${frames === undefined ? '' : `\n${frames}`}`
    }
  } else {
    if (message !== undefined) out.message = textOf(message)
    if (typeof stack === 'string') out.stack = stack
  }
  if (http) copyHttp(error as AxiosError<unknown, unknown>, out)
  if (typeof prop(error, 'routine') === 'string') copyText(error, DATABASE_KEYS, out)
  if (typeof prop(error, 'requestId') === 'string') {
    copyText(error, PAYMENT_TEXT_KEYS, out)
    const statusCode = prop(error, 'statusCode')
    if (typeof statusCode === 'number') out.statusCode = statusCode
  }
  const cause = prop(error, 'cause')
  if (depth < CAUSE_DEPTH && cause !== undefined) out.cause = write(cause, depth + 1)
  return out
}

// The one `err` serializer. A logged error holds a named list of fields and nothing
// else: an own property that is not on the list is not written.
export const serializeError = (value: unknown): Fields => write(value, 0)
