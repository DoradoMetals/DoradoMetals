# auth-surface

One lane, three rules about what the API answers before a caller has signed
in. Tests first (ruling 153). No migration. No frontend screen changes, so no
Figma node (ruling 154 does not apply: nothing a person sees is added).

## A. The auth router answers only what the product calls

better-auth is mounted at `/api/auth/*` (`api/src/app.ts`). The product
calls a short list of its paths. The rule: **a request under `/api/auth/` whose method and path are not
on the list gets 404 before better-auth sees it.**

- The list lives in one file, `api/src/domains/accounts/auth/surface.ts`, as
  `(method, path)` pairs, with one line of comment per entry that names the
  caller (a frontend file, or the provider that calls back).
- The match is exact on the path after `/api/auth` (a path with a parameter
  is listed with its pattern); the query string is not part of the match.
- The list is the table in **The list** below. A path is added to it only
  with a caller named.
- In-process calls (`auth.api.*` from a service, a seed or a test) do not go
  through HTTP and are not affected.
- The e2e harness and the seed use the product's own routes
  (`/api/account/send_code`, `/api/account/verify_code`) or in-process calls.
  No test depends on a path that is not on the list.

### The list

| method | path | caller |
|---|---|---|
| GET | `/get-session` | `frontend/shared/hooks/auth/authClient.ts` (`useSession`), `frontend/app/auth/verify/page.tsx`, the e2e harness |
| POST | `/sign-out` | `frontend/shared/hooks/auth/queries.ts` (`useSignOut`) |
| POST | `/sign-in/social` | `frontend/shared/hooks/auth/queries.ts` (`useGoogleSignIn`) |
| GET | `/callback/google` | Google, after `sign-in/social` |
| GET | `/error` | the browser, sent there by the callback on an OAuth error |

Five entries. Notes:

- `POST /api/auth/stripe/webhook` is the app's own handler, mounted before the
  auth router. It is not part of this list and does not move.
- `POST /sign-in/anonymous` has no caller today, so it is not on the list
  (the rule above: a path is listed only with a caller named). The lane that
  brings checkout back adds it with its caller (ruling 63).
- The guard sits in front of the auth handler in `app.ts`:
  `app.all('/api/auth/*splat', authHttpSurface, toNodeHandler(auth))`. It
  compares `` `${req.method} ${req.path}` `` with a fixed `Set` and answers
  404 with an empty body for any other value. It is not better-auth's
  `disabledPaths` option: that option is a deny list, and this rule is an
  allow list.
- **The guard compares the path better-auth routes with the path Express
  parsed.** better-auth's node adapter builds its URL from the forwarded
  protocol, the `Host` header and the request target. The guard builds the
  same URL from the same parts and answers 404 unless the request target is
  a path (it starts with `/`), the URL parses, has a host, carries no user
  info, and its path is the request's own path. A request whose headers are
  those of a plain proxy (`X-Forwarded-Proto: https`, a bare host) passes as
  before. The test puts a recorder on the real handler and asserts, for each
  listed request and each header shape, that the handler receives the
  request's own listed path or nothing. Because the test records what the
  handler received, it also holds across a library upgrade that changes how
  the adapter builds its URL.
- **The test that holds the rule** walks `Object.values(auth.api)`: for each
  entry that has a `path` and a method, it sends that method to
  `/api/auth<path>` (parameters filled with a placeholder) and expects 404
  with an empty body unless the pair is on the list; for a listed pair it
  expects any status other than 404. Because the walk reads `auth.api`, a
  path that a later plugin or upgrade adds fails the test until someone
  lists it or leaves it closed. Also: an upper-case path, a trailing slash
  and a doubled prefix each answer 404.
- **Frontend hooks with no screen are deleted in this lane** (delete, do not
  neuter): `useUpdateUser`, `useCreateUser`, `useImpersonateUser`,
  `useStopImpersonation`, `useListSessions`, `useRevokeSession` in
  `frontend/shared/hooks/auth/queries.ts`, their re-exports, and the
  `adminClient()` and `stripeClient` plugins in `authClient.ts`. The two
  `vi.mock('@/shared/hooks/auth/authClient')` factories
  (`app/auth/tests/authRoutes.test.tsx`, `shared/tests/sessionRetry.test.tsx`)
  follow. `configureSession` and `ensureSession` stay: checkout needs them.
- `FOLLOWUPS.md` says the e2e harness calls `phone-number/send-otp`. It does
  not; the lane corrects the line.

## B. Reading a code back needs the read-back key

When a provider is a fake, the API keeps the last code and the last messages
it "sent", and three routes read them back so that a person can sign in on a
machine that sends nothing: `GET /api/account/last_code`,
`GET /api/account/messages` and `GET /api/account/messages/:message_id`.
`GET /api/account/auth_fakes` tells the frontend which channels are fakes.

The rule: **off loopback, a browser reads a code back only after it has shown
the read-back key.**

1. **The key.** `READBACK_KEY` in the environment. If it is set and shorter
   than 32 characters, the process refuses to start (`shared/env/validate.ts`,
   the same shape as the other refusals).
2. **When the gate applies.** `NODE_ENV=production`: the read-back routes are
   not mounted, as today. Otherwise:
   - `READBACK_KEY` is set: the gate is on. Every read-back route needs the
     marker cookie.
   - `READBACK_KEY` is not set and `FRONTEND_URL` is a loopback origin
     (`localhost`, `127.0.0.1`, `::1`): the gate is off. Read-back works as
     today. This is local development and the test suite.
   - `READBACK_KEY` is not set and `FRONTEND_URL` is not loopback: the
     read-back routes are not mounted, and `auth_fakes` reports no fake.
   The decision reads the configuration, never a request header.
3. **Showing the key.** `GET /api/account/readback_key?key=<key>`, mounted
   only when the gate is on. The compare is constant-time
   (`crypto.timingSafeEqual` over equal-length digests). On a match it sets
   the marker cookie and answers 303 to `FRONTEND_URL`. On no match, or no
   `key`, it answers 404 and sets nothing. Both answers carry
   `Cache-Control: no-store` and `Referrer-Policy: no-referrer`.
4. **The marker cookie.** Name `dorado.readback`. Value: the hex
   HMAC-SHA256 of a fixed label, keyed by `READBACK_KEY`; the key itself is
   never in a cookie. `httpOnly`, `sameSite: 'lax'`, `secure` on https, host
   only, 30 days. A route checks it by computing the same value and comparing
   in constant time. A new key makes every old marker worthless.
   The 303 goes to `FRONTEND_URL` and nowhere else: no query value
   (`next`, `redirect`, `returnTo`, `url`) changes it. The marker is
   `secure` whenever `FRONTEND_URL` is https, with or without a forwarded
   protocol header. A cookie whose value is not a valid escape is read as
   absent; it never makes a 500.
5. **What needs the marker when the gate is on.** `last_code` in both forms
   (the cookie form, and the admin query form, which also keeps
   `requireAdmin`), `messages` and `messages/:message_id`. Without the marker
   each answers 404, the same answer as a route that is not mounted. With the
   marker, each behaves exactly as today: the marker adds a condition and
   removes none (a browser still reads only the destination it asked a code
   for, or its own account's messages).
6. **`auth_fakes`.** It reports a channel as a fake only to a caller that
   could read it back: gate off, or gate on with the marker. Otherwise it
   answers `{ sms: false, email: false }`, so the frontend opens no message
   tab.
7. **Logs.** The value of `key` never reaches a log line: the request log
   shows the path with the query removed or the value redacted. A test reads
   the log stream and proves it.
8. **One home.** The gate (is it on, does this request hold the marker, the
   cookie's name and value) lives in `accounts/auth/rules.ts` beside the
   existing `LAST_CODE_COOKIE` helpers; `auth/routes.ts` and
   `messages/routes.ts` use it and do not spell the condition again. The
   documents outbox (`requireAdmin`) is not changed.

## C. The SMS fake refuses production

`providers/twilio/index.ts` picks the fake unless `SMS_PROVIDER=twilio`. The
email and captcha providers refuse to act as a fake under
`NODE_ENV=production`, and SMS follows the same rule: **a production process never
fakes an SMS.**

- `provider()` throws under `NODE_ENV=production` when the fake is selected,
  with a message in the style of the email one.
- `validateEnv` refuses to start a production process whose `SMS_PROVIDER`
  is not `twilio`.
- `api/.env.example` says so on the `SMS_PROVIDER` line.

## Tests (ruling 153)

A test agent writes these first; each is red before the lane agent starts.

- **A.** For every entry on the list: the request reaches better-auth (not
  the 404 of the allow-list). For a sample of better-auth paths that are not
  on the list, across core and each plugin, with GET and POST: 404, and the
  handler was not called. A census test reads better-auth's own endpoint
  table and fails when a path exists that is neither on the list nor on an
  explicit "refused" list, so that a library upgrade cannot widen the surface
  without a decision.
- **B.** Gate on (key set, non-loopback `FRONTEND_URL`): each read-back route
  answers 404 with no marker and behaves as before with it; a wrong, short,
  empty or missing `key` gets 404 and no `Set-Cookie`; the right key gets 303
  to `FRONTEND_URL` and the cookie with its attributes; a marker made with
  another key is refused; `auth_fakes` reports false without the marker and
  the real state with it; the admin query form needs both `requireAdmin` and
  the marker. Gate off on loopback with no key: every route as today. No key
  and non-loopback: routes not mounted, `auth_fakes` false. Production: not
  mounted. `validateEnv` refuses a short key. The log test of rule 7.
- **C.** `provider()` throws in production with the fake selected;
  `validateEnv` refuses production without `SMS_PROVIDER=twilio`; a
  non-production process still gets the fake by default.
- The existing sign-in, sign-up, step-up and e2e-seed tests stay green with
  no change to their assertions.

## Out of scope

The rule for when a new email or phone is written, anonymous sessions on
`requireUser` routes, and rate limits each wait on a decision by Jacob
(`docs/waves/staging-fixes-2026-12-13.md`, item 119).

## After the merge

Staging needs `READBACK_KEY` set on the API service, and each browser opens
`<API origin>/api/account/readback_key?key=<the key>` once. Production needs
`SMS_PROVIDER=twilio`. Both are Jacob's to set.
