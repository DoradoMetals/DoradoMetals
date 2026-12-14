# untrusted-text

Three readers of text that a person outside the business wrote. Each
gets a bound or reads the text as text. API only. No migration.

## A. The PDF text reader is bounded

`shared/text/pdf-text.ts` is called by `refining/settlement-parse` on a
file staff upload (25 MB limit). This wave gives the reader a bound on
what it decodes and a single pass for each of its scans, so the time it
takes grows with the size of the file and no faster.

1. One stream decodes at most 32 MB. A stream that would decode to
   more is an unreadable stream, as a stream the decoder refuses is.
   The decoder is stopped at the bound: it decodes nothing after it.
2. The text-block scan is an `indexOf` walk: find `BT`, find `ET` from
   that point, and stop when no `ET` follows. `BT` and `ET` count only
   as whole words.
3. The stream loop stops when `endstream` is missing, and looks for
   `obj` only back to the end of the stream before. A `stream` word
   inside a body starts no read of its own. The filter of a stream is
   found in one pass over its dictionary, whatever the dictionary
   holds.
4. The total of decoded bytes for one document is at most 64 MB; the
   reader stops there and returns the text it has. Every byte a stream
   decodes counts against that total, whether the stream is then read
   or not: a stream that passes the bound of rule 1 and a stream that
   stops decoding part way count what they decoded. The decode of a
   stream stops at the smaller of 32 MB and what is left of the 64 MB.
   The bytes of a stream with no filter count too, and such a stream
   is read only when it fits in what is left.
5. The reader reads at most 4,096 streams of one document. Every
   stream it finds counts as one: an image, a cross-reference stream
   and a stream it does not decode too. After that number the read
   ends and the text read up to that point is returned.
6. The reader scans at most 4 MB of text blocks for one document. The
   bytes of a block run from its `BT` to its `ET`. Blocks are scanned
   in file order; the block that would pass the total is cut at it,
   the read ends and the text read up to that point is returned.
7. The reader gives the event loop a turn after each stream it scans
   for text, so another request is served between two streams.
8. The text a real settlement gives does not change: the existing
   fixtures and cases stay green unchanged.

## B. A wire's name is matched as text

`db/payments/inbound/sql/candidates.sql` ranks an unmatched wire as
`heuristic` when the amount is within 0.50 and the customer's name is
inside the wire's counterparty name. This wave makes that test a plain
text search: no character of a name is a pattern character.

1. The test is `position(lower(btrim(s.customer)) IN
   lower(i.counterparty_name)) > 0`.
2. A name shorter than three characters after `btrim` never gives
   `heuristic`.
3. The `reference` rung is unchanged (its pattern is built from the
   order number, which the database creates).
4. The rung only orders the list. Staff confirm by hand.

## C. The leads export writes a cell as text

`db/leads/sql/export.sql` writes eight cells for each lead. This wave
writes each text cell so that a spreadsheet shows it as text.

1. A text cell (`number`, `name`, `phone`, `email`, `source`,
   `assigned_to`) that starts with `=`, `+`, `-`, `@`, a tab or a
   carriage return gets a `'` in front.
2. A cell that is `+` and digits only (`^\+[0-9]+$`) is written
   unchanged, so a phone number stays a phone number.
3. `status` and `created_at` are written by the database and are
   unchanged.
4. The rule is one SQL expression used six times in the statement (a
   `LATERAL` or a CTE column), not six copies.

## Out of scope

The supplier email templates with no caller (a deletion list for Jacob,
ruling "delete, do not neuter").

## Tests

`shared/text/tests/pdf-text.test.ts` (no database):
1. 2 MB of `BT ` with no `ET` returns in less than 1 s and does not
   throw.
2. 2 MB of `stream\n` with no `endstream` returns in less than 1 s.
3. A deflate stream that decodes to 200 MB (a text block, then spaces)
   returns in less than 2 s, does not throw, and the reader's result
   holds no text from that stream.
4. Three streams of 30 MB each of decoded text: the reader reads the
   first two and stops at the 64 MB total, so the text of the third is
   not in the result. Two streams of 40 MB each: neither is read (each
   is over the bound of one stream), so the count of each is 0.
5. Every existing case passes unchanged.
5a. A stream that decodes to 200 MB and then a small text stream: the
    text of the small stream is in the result.
5b. Two flate streams that each decode to more than 32 MB, then a
    small text stream: its text is not in the result. Three flate
    streams that each decode 31.9 MB and then stop part way, then a
    small text stream: its text is not in the result.
5c. Three flate streams that each stop decoding after a few bytes, and
    then a text stream: the text of that stream is in the result.
5d. 4 MB of `/Filter [` in the dictionary of one stream returns in
    less than 1 s.
5e. 2 MB of `<< >>\nstream\nBT (n) Tj ET\nendstream\n` with no `obj`
    in the file returns in less than 1 s.
5f. A stream with the text `ABT (one) Tj ETA BT (two) Tj ET`: the
    result holds `two` and not `one`.
5g. One stream with no filter whose body is `BT (a) Tj ET`, a line
    with the word `stream`, and `BT (b) Tj ET`: the result holds `a`
    once and `b` once.
5h. A 26 MB file that is one flate stream of 25 GB of zeros: a process
    that reads it ends in less than 3 s.
5i. A dictionary `/FilterX 1 /Filter /FlateDecode` over a flate text
    stream: the text is in the result.
5j. Two flate streams of 30 MB each, then a 5 MB stream with no
    filter: the text of the third is not in the result. A 20 MB
    stream with no filter, then two flate streams of 30 MB each: the
    text of the last is not in the result.
5k. 4,096 streams with no text, then a text stream: its text is not
    in the result. 4,095 such streams, then the text stream: its text
    is in the result. The same two with image streams in front.
5l. One block `BT (first) Tj`, 4 MB of `T* `, `(last) Tj ET`, and a
    second stream `BT (next) Tj ET`: the result holds `first` and
    holds neither `last` nor `next`. Blocks that total less than 4 MB,
    then a small block: its text is in the result.
5m. A document of 40 streams with no filter, each with a small text
    block: a `setImmediate` chain started before the read runs at
    least 40 times before the read resolves, and the text of every
    stream is in the result.
5n. Blocks of exactly 16 bytes (`BT (abcde) Tj ET`) that total 4 MB,
    then a small block: its text is not in the result.
5o. A stream with the body `9BT (nine) Tj ET _BT (under) Tj ET 0BT
    (zero) Tj ET BT (ok) Tj ET9 (tail) Tj ET`: a digit or an
    underscore that touches `BT` or `ET` makes it no keyword, so the
    text is `oktail`.

In every case that holds a decode bound (3, 4, 5a, 5b, 5j) the text
blocks are a few bytes and the rest of the stream is filler outside a
block, so the bound of rule 6 takes no part.

`db/payments/inbound/tests/repo.test.ts`:
6. A customer named `%`: a wire from `ACME LLC` within 0.50 is `manual`.
   The same for a customer named `A%E`.
7. A customer with an empty name: `manual`. A customer named `ab` and
   a wire from `ABC TRADING` within 0.50: `manual`, and the same for
   a customer named `  ab  ` (two characters after the trim). A
   customer with a name of three characters gives `heuristic`.
8. A customer named `A_ME`: a wire from `ACME LLC` is `manual`.
9. A customer named `Acme`: a wire from `ACME LLC` within 0.50 is
   `heuristic` (unchanged behaviour); outside 0.50 it is `manual`.
10. A customer named `  Acme  `: `heuristic`.

`db/leads/tests/repo.test.ts`:
11. A lead named `=1+1` exports as `"'=1+1"`.
12. One case for each of `+`, `-`, `@`, tab and carriage return at the
    start of `name`.
13. Phone `+15125550134` exports unchanged; phone `+1 (512) 555-0134`
    gets the `'`.
14. An email `=x@y.example`, a source label `@here` and an assigned
    name that starts with `-` get the `'`.
15. A name `Smith-Jones` and a name `a=b` export unchanged.
16. A `"` in a name is doubled, with and without the `'`.

## Gate

`typecheck`, the three test files, `lint:db`, `lint:no-column-arrays`,
`audit:query-paths` (the candidate statement changes its predicate),
prettier.
