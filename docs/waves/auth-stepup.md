# auth-stepup

One lane, five rules in `api/src/domains/accounts/auth`. Tests first (ruling
153). No migration, no screen change, no new endpoint.

## A. A step-up counts only for the session's own factor

`POST /api/account/verify_code` with a session takes the step-up branch only
when the destination it is given is the session user's own step-up
destination (`rules.stepUpDestination(user)`), or when no destination is
given. With any other destination the call is a sign-in for that
destination, and the caller's session is not changed: `stepped_up_at` stays
as it was.

The step-up branch is taken only while a step-up code is outstanding for
that destination; with none, the call is a sign-in for the destination. A
destination given with a session whose row is gone is a sign-in too.

A step-up is checked on the session user's own step-up channel and
destination. The channel the body names takes no part.

The decision is one function in `rules.ts`; `service.ts` loads the session
user and calls it.

## B. A lock ends

- `nextAttempt` starts from zero when `locked_until` is in the past. Five
  misses lock a subject; after the lock passes, the next miss is miss one.
- A miss counts whether or not a code is outstanding for the identifier
  (unchanged). The view of a wrong code holds the same `attempts_remaining`
  and `locked_until` in both cases, so it says nothing about a code.
- The same two rules hold for `confirmChange`, which uses the same
  `checkCode`.

## C. A wrong code gets the same answer for every destination

When `verify_code` does not verify, the `purpose` in its view comes from the
request only: `step_up` for a step-up, `sign_up` when a pending sign-up row
exists for the destination, otherwise `sign_in`. Whether an account exists
takes no part. The verified branch keeps its decision as before.

## D. A factor change ends the other sessions

`confirmChange` deletes every other session of the user inside its
transaction. The session that confirmed the change stays.

## E. A ban ends every session

When `users.patch` sets `banned` to true, the user's sessions are deleted in
the same transaction (ruling 90: a ban bites at once).

D and E use one new statement in `db/auth/sessions`: delete by user id, with
an optional session id to keep. The repo keeps its five verbs; this is its
`remove` over a different key, not a per-column function.

## Tests (red first)

`auth/tests/verify-code.test.ts`:
1. User A's session and user B's outstanding step-up code, verify with B's
   destination: A's `stepped_up_at` stays null and the view is not `step_up`.
2. The owner's own destination with the session steps up as before (stays
   green: the two tests that do this keep their assertions).
3. A known phone and an unknown phone, each with a pending sign-up row, each
   given a wrong code: the two views are equal field by field. The known
   phone holds no outstanding code and the unknown phone holds one.
4. Five misses for an identifier with no code minted lock the subject as
   five misses with a code do; the two views after each miss are equal
   field by field.

`auth/tests/rules.test.ts`:
5. Five misses, the clock moves past `locked_until`, one miss: not locked,
   `attempts_remaining` is 4.

`auth/tests/change-flow.test.ts`:
6. Two sessions for one user; confirm a change on the first: the second gets
   401 from `GET /api/account/session`, the first gets 200.
7. Five wrong change codes lock; the clock moves past `locked_until`; one
   more wrong code is miss one and is not locked.

`accounts/users/tests/` (the file that tests `patch`):
8. Ban a user who holds two sessions: `auth.sessions` holds no row for them.
   A patch that does not touch `banned`, or sets it false, deletes nothing.

## Out of scope

When an email or phone becomes the account's own on sign-up.

## Done

The new tests are green, every older test under `domains/accounts` is green
with no change to its assertions, and the lints and typecheck pass.
