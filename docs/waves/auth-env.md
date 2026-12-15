# auth-env

The API reads its own public address from `BETTER_AUTH_URL`: the auth
library takes its base URL and its trusted origin from it, and
`auth/cookies.ts` takes the cookie domain and the `Secure` flag from it.
The process does not start without it.

## Rules

1. **`BETTER_AUTH_URL` is required.** It stands in `REQUIRED_ENV_NAMES`
   in `api/src/shared/env/validate.ts`. A process without it prints the
   name in the list of missing variables and exits 1, like every other
   required name.
2. **The value is an origin, spelled plainly.** The text of the value,
   as it stands, is: `http://` or `https://` in lower case; a host; an
   optional `:` and a port of one to five digits; an optional single
   `/`. The host is ASCII letters, digits, `.` and `-`, or an IPv6
   address in square brackets (hex digits, `:` and `.`). Nothing else:
   no white space or other character outside that list anywhere, no
   path, query, fragment or user info. The host is read without regard
   to case. The text must also parse as a URL (a port out of range
   does not). Anything else refuses to start with one line that names
   the variable and holds no part of its value. `authUrlNotAnOrigin` is
   false for an unset or empty value: rule 1 names that fault.
3. **Production is `https:`.** With `NODE_ENV=production` a value whose
   protocol is `http:` refuses to start. `NODE_ENV` is compared the way
   the checks beside it compare it (`=== 'production'`).
   `authUrlNotHttpsInProduction` is false for a value rule 1 or rule 2
   refuses, so one fault prints one line.
4. **Each check is a function of `env`** beside the ones there
   (`mailRedirectUnsafe`, `readbackKeyTooShort`): it takes
   `env: NodeJS.ProcessEnv = process.env`, returns a boolean, and
   `validateEnv` prints and exits. No check reads a request.
5. **Every place that starts the API names the variable.**
   `api/.env.example` holds it. Any workflow under `.github/`, any
   script and any test set-up that starts the server or calls
   `validateEnv` with a full environment gives it a value.

## Test cases

1. `missingEnvNames` of a full environment without `BETTER_AUTH_URL`
   names it; with it, the list is empty.
2. An empty value counts as missing.
3. Accepted: `http://localhost:5000`, `https://api.example.com`,
   `https://api.example.com/`, `https://api.example.com:8443`.
4. Refused by rule 2: `api.example.com` (no protocol),
   `ftp://api.example.com`, `https://api.example.com/api`,
   `https://api.example.com?x=1`, `https://api.example.com#x`,
   `https://user:pass@api.example.com`, a value with a space inside.
5. Rule 3: `http://api.example.com` with `NODE_ENV=production` is
   refused; the same value with `NODE_ENV=development` is accepted;
   `https://api.example.com` with `NODE_ENV=production` is accepted.
6. `validateEnv` on a refused value calls `process.exit(1)` and prints a
   line that holds `BETTER_AUTH_URL` and does not hold the value.
7. `.env.example` names every entry of `REQUIRED_ENV_NAMES`, and its
   `BETTER_AUTH_URL` value passes rule 2.
8. Refused by rule 2: `' https://api.example.com'`,
   `'https://api.example.com '`, `https://api.example.com?`,
   `https://api.example.com#`, `https://api.example.com/.`,
   `https://api.example.com/..`, `https://api.example.com\`,
   `https:\\api.example.com`.
9. Both functions return false for an unset value and for `''`;
   `authUrlNotHttpsInProduction` returns false in production for
   `ftp://api.example.com` and for `api.example.com`.
10. `NODE_ENV=Production` with `http://api.example.com` starts.
11. A value that breaks rule 2 and is `http:` in production prints one
    line.
12. Refused by rule 2, in development and in production:
    `HTTPS://api.example.com`, `HtTpS://api.example.com`,
    `HTTP://api.example.com`; a tab, a newline, a non-breaking space,
    a zero-width space, a soft hyphen and each of U+0001 and U+001F,
    inside the host and at the end; `https://api.example.com:` (empty
    port); `https://api.example.com:123456`; `https://api.exa%2Emple.com`;
    `https://api.example.com|x`; `https://api_example.com`;
    `https://api.example.com:000443` (six digits that parse as a port);
    a tab, a line feed and a letter that is not a hex digit inside the
    brackets of an IPv6 host; `ws://api.example.com` and
    `wss://api.example.com`.
13. Refused by the parse and not by the text: `https://api.example.com:99999`,
    `https://[::1::]`, `https://1.2.3.4.5`.
14. Accepted: `https://API.Example.com`, `http://[::1]:5000`,
    `https://xn--bcher-kva.example`, `https://api.example.com:443`.
15. No refusal line of rule 2 or rule 3 holds the host, the port or
    any other part of the value.

## Out of scope

The read-back routes and `READBACK_KEY`. The values on any deployment.
