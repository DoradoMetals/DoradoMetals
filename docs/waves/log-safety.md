# log-safety

One rule for what a logged error holds. API only. No migration.

## Context

`attempt()` and `observe()` log `{ err, what }`, and `httpLogger` logs
`err` for a request that ends with an error. `httpLogger` logs the path
alone (`shared/logging/http.ts`, `pathOf`), and the error handler builds
a narrow shape for an HTTP client error (`toAxiosSafe`). This wave gives
the logger one serializer for `err`, with a named list of fields.

## The rule

**A logged error holds a named list of fields and nothing else.**

1. `shared/logging/logger.ts` gets one `err` serializer, and the logger
   and `httpLogger` both use it. A caller keeps writing
   `logger.error({ err, what }, ...)`.
2. For every error the line holds `type` (the constructor name),
   `message`, `stack`, and `code` when it is a string or a number.
3. For an HTTP client error (`axios.isAxiosError`) the line also holds
   `status`, `method` in upper case, and `url`: the scheme, the host
   and the path of the request URL joined to its base URL, with no
   query string, no fragment and no user-info part. It holds no header,
   no body, no parameter and no part of the response body.
4. For a database error (it has a `routine`) the line also holds
   `constraint`, `schema`, `table`, `column` and `routine`. It does not
   hold `detail`, `where`, `hint` or the statement.
5. For a Stripe error (it has a `requestId`) the line also holds
   `requestId`, `statusCode` and `decline_code`. It does not hold `raw`,
   `headers`, `payment_intent`, `payment_method` or `setup_intent`.
6. A `cause` is written by the same rule, to a depth of three.
7. A thrown value that is not an `Error` is written as
   `{ type: typeof value, message: String(value) }` cut to 200
   characters.
8. `pathOf` moves to a place both files import (it stays exported from
   `http.ts` if a test imports it from there).
9. The logger options are built by one function that takes an optional
   destination stream, so a test can read the lines the real options
   write. The exported `logger` is that function called with no stream.

10. **Readings the tests fix.** The function of rule 9 is
    `buildLogger(stream?: pino.DestinationStream): pino.Logger`; with a
    stream it sets no pretty transport. In rule 3 `url` keeps the scheme
    and the host and holds no query string, no fragment and no user-info
    part. In rule 6 "a depth of three" is three causes under the logged
    error; an error that is its own cause stops at the same depth.
    `httpLogger` names the same `err` function and hands it the error
    itself, not a copy another serializer made first. The `err` object
    holds the keys this section names and no other key.

11. **The access line is under test.** `http.ts` builds its middleware
    with one function, `buildHttpLogger(log: pino.Logger)`; the exported
    `httpLogger` is that function called with `logger`. A test sends
    requests through the built middleware on a plain node `http` server
    on the loopback address and reads the lines: `req` is
    `{ method, url }` with the path alone (a query string that holds a
    marker is not in the line, and not in the message), `res` is
    `{ status }`, the line holds no request header, and a request that
    ends with an error writes `err` by the rules above.

12. **A URL that is not a web URL is written as its scheme.** `url`
    holds a host and a path only when the scheme is `http` or `https`
    and the URL has a host. Any other URL that parses is written as its
    scheme alone (`svc:`).

13. **The serializer does not throw.** A property whose read throws is
    left out and the rest of the line is written. A value that cannot
    be read at all is written as `{ type: 'unreadable', message: '' }`.
    So `attempt()` returns `undefined` for such an error, as for any
    other. `type` is the name of the constructor; when that cannot be
    read or is empty it is the `name` of the error, and when that
    cannot be read it is `Error`. A thrown value that is not an error
    and has no text of its own is written with the text of its kind
    (`[object Object]`).

14. **A label names the action and ids.** The `what` text handed to
    `attempt()` or `observe()` holds no email address and no phone
    number. `recordEmail` labels its write
    `record <status> <kind> email`; the row it writes holds the address.

15. **A conversation key in a path is written by its kind.** `pathOf`
    writes a path segment that starts with `phone:` (or `phone%3A`, in
    any case) as `phone:*`. So `req.url` and the message of the access
    line, and the `path` the error handler prints, hold the kind of the
    key and not the number. A `user:<id>` segment is written whole,
    and so is a segment that only holds the word (`telephone:42`).

16. **More readings the tests fix.** `buildHttpLogger` over a logger
    that has no `err` serializer of its own still writes `err` with the
    named keys only. The `url` of the case 3 request is exactly
    `https://host.example/a/b`. A fragment is not written. A URL that
    starts with `//` and holds a user-info part, with no base URL, is
    written without that part. The database case and the payment case
    also run with the real classes (`DatabaseError` of `pg`, an error
    built by the installed `stripe` package with no network call). An
    error that the HTTP client itself builds from a request to a closed
    port on the loopback address, with a basic-auth pair, headers,
    parameters and a body, is written with none of them, and its
    `cause` is written by the same rule.

17. **A URL that does not parse is written by its scheme or its path.**
    A text that does not parse as a URL and starts with a scheme (a
    letter, then letters, digits, `+`, `.` or `-`, then `:`) is written
    as that scheme alone, in lower case (`https:`). For any other text
    that does not parse: when an `@` stands before the first `/` (a
    leading `//` does not count), the text up to and including the last
    such `@` is left out; then the text is written up to its first `?`
    or `#`. The same holds for a relative URL joined to its base URL.
    Before these tests the text is read as a URL parser reads it:
    leading spaces and control characters are cut, and each tab and
    line break inside the text is removed.

18. **A key is found the way the router reads it.** This adds to rule
    15. `pathOf` reads a path segment by segment and tests each segment
    after one percent-decoding; a segment that cannot be decoded is
    tested as written, with `%3A` in any case read as `:`. A segment
    whose text, read this way, starts with
    `phone:`, in any case, is written `phone:*`, so `%70hone%3A<number>`
    is written `phone:*` too. Every such segment of a path is written
    this way, not the first alone. A segment that is not a key is
    written as it came.

19. **An HTTP client error for a URL the client refuses names no URL.**
    The client puts the text of the URL into the message of that error.
    So for an HTTP client error with the code `ERR_INVALID_URL`,
    `message` is written as `Invalid URL`, and `stack` is written as
    the heading `<type>: Invalid URL` and then its frame lines (from
    the first line that starts with white space and `at `). The frame
    lines are looked for after the text of the message inside the
    stack, so a line of the message is not read as a frame. An HTTP
    client error with any other code keeps its message and its stack,
    and so does an error with this code that is not an HTTP client
    error.

`observe()` returns `err.message` to its caller as before.

## Out of scope

`REDACT` and its list. The error handler's response shape and what it
prints. Rate limits. The place of a conversation key in a URL.

## Tests (`shared/logging/tests/error-shape.test.ts`, no database)

Each case writes through the real options into a stream at level
`info` and reads the JSON line.

1. An HTTP client error whose request has a basic-auth password, an
   `Authorization` header, a body, a `params` value and a response body,
   each a distinct marker string: the line holds none of the markers.
2. The same error: the line holds `status`, `method` and `url`.
3. A request URL `https://host.example/a/b?key=<marker>`: `url` ends
   with `/a/b` and the line does not hold the marker.
4. A request URL with a user-info part (`https://u:<marker>@host/...`):
   the line does not hold the marker.
5. A relative URL with a base URL: `url` is the joined path.
6. A plain `Error` with an own property `config` that holds a marker:
   the line holds `type`, `message`, `stack` and not the marker.
7. A database-shaped error with `detail` that holds a marker, and
   `constraint`, `table`, `code`: the line holds the three and not the
   marker.
8. A Stripe-shaped error with `raw` and `payment_intent` that hold a
   marker: the line holds `requestId` and not the marker.
9. An `Error` whose `cause` is the error of case 1: no marker; the
   cause's `status` is there.
10. Causes nested five deep: the line stops at three.
11. A thrown string of 500 characters: `message` is 200 long.
12. `attempt()` with a function that rejects with the error of case 1
    returns `undefined` and calls `logger.error` with the error under
    the key `err`. The same for `observe()`, which returns
    `{ ok: false, message }`.
13. `httpLogger` logs a request error through the same serializer (the
    option object names the same function).
14. The cases of `redaction.test.ts` still pass unchanged.
15. The access line (rule 11): a 200 with a query string that holds a
    marker and a `Cookie` and an `Authorization` header that hold
    markers; a 404; a 500 whose error carries a marker in an own
    property. The line holds `req.method`, `req.url` as the path alone,
    `res.status`, and none of the markers.

16. A request URL `svc:<marker>@host/x`: `url` is `svc:` and the line
    does not hold the marker (rule 12). The same for `ftp://u:<marker>@host/x`
    (`url` is `ftp:`).
17. An error whose `code` getter throws: the line holds `type` and
    `message` and no `code`, and `attempt()` returns `undefined`. The
    same for a getter on `routine`, on `requestId` and on
    `isAxiosError`. A value whose every read throws is written as
    `{ type: 'unreadable', message: '' }` (rule 13).
18. `recordEmail` with an executor whose insert fails: the logged
    `what` and `msg` do not hold the recipient's address (rule 14).
19. `pathOf('/api/inbox/phone:+15550100/read')` is
    `/api/inbox/phone:*/read`; the same for `phone%3A` and `PHONE%3a`;
    `/api/inbox/user:<id>/read` is unchanged. Through the access line:
    a `PATCH` to that path writes no digit of the number in `req.url`
    or in the message (rule 15).
20. The readings of rule 16, one test each.
21. Rule 17. A request URL
    `https:u:<marker>@host.example:abc/a?k=<marker>`: `url` is `https:`
    and the line does not hold the marker. The same
    for a base URL `https:u:<marker>@host.example:abc` with the URL
    `/a`. `publicUrlOf('1svc:<marker>@host/x')` is `host/x`.
    `publicUrlOf('/a/b?k=<marker>#f')` is `/a/b`.
    `publicUrlOf('//u:<marker>?x@host.example/a')` and the same with
    `#` for `?` are `host.example/a`.
22. Rule 13, one test for each read. A getter that throws on `message`,
    on `stack`, on `cause`, on `constructor`, and on the `config` of an
    error the HTTP client builds: the line is written without that
    part, and `attempt()` returns `undefined`. `attempt()` with a
    function that throws `Object.create(null)` returns `undefined` and
    the line holds `{ type: 'object', message: '[object Object]' }`. An
    error whose constructor name and `name` cannot be read is written
    with `type: 'Error'`.
23. Rule 18. `pathOf('/api/inbox/%70hone%3A%2B15550100/read')` and
    `pathOf('/api/inbox/phon%65%3A15550100/read')` are
    `/api/inbox/phone:*/read`. A path with two `phone:` segments writes
    both as `phone:*`. A segment that cannot be decoded (`%E0%A4%A`) is
    unchanged. Through the access line: a `PATCH` to the first path
    writes no digit of the number in `req.url` or in the message.
24. Rule 17, more readings. `publicUrlOf('//u:p@<marker>@host.example/a')`
    is `host.example/a`. The text `https:u:<marker>@host.example:abc/a`
    with a space in front, with a tab in front, with U+0000 in front
    and with a tab inside the scheme (`h<tab>ttps:`) is `https:` each
    time; the same as a base URL with the URL `/a`.
25. Rule 18, more readings. `pathOf('/api/inbox/phone:+15550100%/read')`
    and `pathOf('/api/inbox/phone%3A%2B15550100%/read')` are
    `/api/inbox/phone:*/read`.
26. Rule 19. The error the HTTP client itself builds for
    `https:u:pa/<marker>@127.0.0.1/a` (no request leaves the process):
    `code` is `ERR_INVALID_URL`, `message` is `Invalid URL`, `url` is
    `https:`, `stack` starts with `<type>: Invalid URL` and holds frame
    lines, and the whole line does not hold the marker. An HTTP client
    error with the code `ERR_BAD_REQUEST` keeps its message.
27. Rule 19, more readings. The error the HTTP client builds for
    `https:u:pa/x at <marker>@127.0.0.1/a`, with a text put in front of
    its message after it was built: the line does not hold the marker.
    An error built with a message that holds a line break and then
    `    at <marker>`: the line does not hold the marker. An error that
    is not an HTTP client error and has the code `ERR_INVALID_URL`
    keeps its message and its stack.

## Gate

`pnpm --filter @dorado/api typecheck`, the `shared/logging` and
`shared/tests` files, `lint:one-catch`, `lint:type-homes`, prettier.
