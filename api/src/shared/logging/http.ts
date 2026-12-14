import type { IncomingMessage, ServerResponse } from 'node:http'
import type pino from 'pino'
import { pinoHttp } from 'pino-http'
import { logger } from '#shared/logging/logger.ts'
import { serializeError } from '#shared/logging/err.ts'
import { pathOf } from '#shared/logging/path.ts'

let nextRequestId = 0

// `wrapSerializers: false` hands each serializer the request, the response and the
// error themselves. By default pino-http runs its own standard serializer first and
// hands ours a plain copy, and a copy of an error holds every own property of it.
// The access line is written only when the logger it is built from is not silent.
export function buildHttpLogger(log: pino.Logger) {
  return pinoHttp({
    logger: log,
    wrapSerializers: false,
    autoLogging: log.level !== 'silent',
    genReqId: (req) => (req.headers['x-request-id'] as string) ?? String(++nextRequestId),
    customLogLevel: (_req, res, err) => {
      if (err || res.statusCode >= 500) return 'error'
      if (res.statusCode >= 400) return 'warn'
      return 'info'
    },
    serializers: {
      err: serializeError,
      req: (req: IncomingMessage & { originalUrl?: string }) => ({
        method: req.method,
        url: pathOf(req.originalUrl || req.url),
      }),
      res: (res: ServerResponse) => ({ status: res.headersSent ? res.statusCode : null }),
    },
    customErrorMessage: (_req, res) => `request errored ${res.statusCode}`,
    customSuccessMessage: (req, res) => `${req.method} ${pathOf(req.url)} ${res.statusCode}`,
  })
}

export const httpLogger = buildHttpLogger(logger)
