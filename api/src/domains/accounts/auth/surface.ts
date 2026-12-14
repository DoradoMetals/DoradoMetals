import type { TLSSocket } from 'node:tls'
import type { Request, RequestHandler } from 'express'

// The (method, path) pairs under /api/auth that the product calls. The path is
// what follows `/api/auth`. Anything else answers 404 before better-auth sees
// it. A pair is added here only with a caller named on its line.
export const AUTH_SURFACE = [
  // frontend/shared/hooks/auth/authClient.ts (useSession), frontend/app/auth/verify/page.tsx, the e2e harness
  ['GET', '/get-session'],
  // frontend/shared/hooks/auth/queries.ts (useSignOut)
  ['POST', '/sign-out'],
  // frontend/shared/hooks/auth/queries.ts (useGoogleSignIn)
  ['POST', '/sign-in/social'],
  // Google, after sign-in/social
  ['GET', '/callback/google'],
  // the browser, sent there by the callback on an OAuth error
  ['GET', '/error'],
] as const

const ALLOWED = new Set<string>(AUTH_SURFACE.map(([method, path]) => `${method} /api/auth${path}`))

// The request target as better-auth's node adapter reads it: under a mount it
// is the base URL and the rest, otherwise the target as it arrived.
function adapterTarget(req: Request): string {
  const { baseUrl, originalUrl, url } = req
  if (!baseUrl || !originalUrl) return baseUrl ? baseUrl + url : url
  if (baseUrl + url === originalUrl) return baseUrl + url
  return (originalUrl.split('?')[0] ?? '').endsWith('/') ? baseUrl + url : baseUrl
}

// The URL the adapter builds from the same three parts: the forwarded protocol
// or the socket's, the Host header, and the request target.
function adapterUrl(req: Request): URL | null {
  const proto =
    req.headers['x-forwarded-proto'] || ((req.socket as TLSSocket).encrypted ? 'https' : 'http')
  const host = req.headers[':authority'] || req.headers.host
  const target = adapterTarget(req)
  return target.startsWith('/') ? URL.parse(`${proto}://${host}${target}`) : null
}

// better-auth routes on the path of that URL. The URL must parse, carry no user
// info and a host, and have the request's own path.
const routesOwnPath = (req: Request): boolean => {
  const url = adapterUrl(req)
  return (
    url !== null &&
    url.hostname !== '' &&
    url.username === '' &&
    url.password === '' &&
    url.pathname === req.path
  )
}

// An allow list, not better-auth's deny list: the match is exact on the raw
// method and path, so case, a trailing slash, a doubled slash and an encoded
// character each fall outside it. The query string is not part of `req.path`.
export const authHttpSurface: RequestHandler = (req, res, next) =>
  ALLOWED.has(`${req.method} ${req.path}`) && routesOwnPath(req) ? next() : res.status(404).end()
