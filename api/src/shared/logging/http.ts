import { pinoHttp } from 'pino-http'
import { logger } from '#shared/logging/logger.ts'

let nextRequestId = 0

// The path alone. A query string can hold a value that must never be logged: the
// read-back key, a phone number, an email address.
export const pathOf = (url: string | undefined): string | undefined => url?.split('?')[0]

export const httpLogger = pinoHttp({
  logger,
  autoLogging: logger.level !== 'silent',
  genReqId: (req) => (req.headers['x-request-id'] as string) ?? String(++nextRequestId),
  customLogLevel: (_req, res, err) => {
    if (err || res.statusCode >= 500) return 'error'
    if (res.statusCode >= 400) return 'warn'
    return 'info'
  },
  serializers: {
    req: (req) => ({ method: req.method, url: pathOf(req.url) }),
    res: (res) => ({ status: res.statusCode }),
  },
  customErrorMessage: (_req, res) => `request errored ${res.statusCode}`,
  customSuccessMessage: (req, res) => `${req.method} ${pathOf(req.url)} ${res.statusCode}`,
})
