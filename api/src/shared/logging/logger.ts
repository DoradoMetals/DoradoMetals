import pino from 'pino'
import { serializeError } from '#shared/logging/err.ts'

const level = process.env.LOG_LEVEL ?? (process.env.NODE_ENV === 'test' ? 'silent' : 'info')

const SECRETS = [
  'routing_number',
  'account_number',
  'access_token',
  'public_token',
  'provider_token_encrypted',
  'processor_token',
]

export const REDACT = {
  paths: [
    'req.headers.authorization',
    'req.headers.cookie',
    "req.headers['set-cookie']",
    ...SECRETS,
    ...SECRETS.map((key) => `*.${key}`),
  ],
  censor: '[REDACTED]',
}

// The one set of logger options. With a stream the lines go there and no pretty
// transport is set: pino refuses a transport together with a stream.
export function buildLogger(stream?: pino.DestinationStream): pino.Logger {
  const options: pino.LoggerOptions = {
    level,
    redact: REDACT,
    serializers: { err: serializeError },
  }
  if (stream) return pino(options, stream)
  return pino({
    ...options,
    ...(process.env.NODE_ENV !== 'production' && process.stdout.isTTY
      ? {
          transport: {
            target: 'pino-pretty',
            options: { colorize: true, translateTime: 'HH:MM:ss' },
          },
        }
      : {}),
  })
}

export const logger = buildLogger()
