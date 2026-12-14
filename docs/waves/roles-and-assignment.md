# Roles and assignment (rulings 155, 156)

Owners see everything. An employee sees only what is assigned to them. New
work is auto-assigned by rules an owner configures. Written 2026-10-16; the
lane runs test-first under ruling 153.

## What exists today

- One ladder in `api/src/shared/middleware/authMiddleware.ts`: `user` (1),
  `verified_user` (2), `admin` (3). `requireAdmin` guards 212 routes,
  `requireUser` 62, `requireOwnOrder*` 15. Dev holds 75 `user`, 3 `admin`.
- `auth.employees (user_id, role, enabled)` exists, 2 rows on dev, read by
  nothing.
- `assigned_to_id` exists on `auth.users`, `leads.leads`, `orders.orders`,
  `refining.orders`, and `crm.assignments (user_id, lead_id, assigned_to_id,
  assigned_at)` records lead and customer assignments through
  `domains/crm/assignments/service.ts` `record`.
- `db/orders/sql/list.sql` and `db/leads/sql/get_all.sql` take
  `assigned_to_id` as an optional admin filter. The orders controller lets an
  admin choose it; it is never forced.
- 59 `isAdmin` / `role === 'admin'` checks across 12 domain files decide view
  shape and permissions.

## The model

- Roles: `user` < `verified_user` < `employee` < `owner`. `admin` becomes
  `owner`. Guards: `requireEmployee` replaces `requireAdmin` everywhere;
  `requireOwner` guards the owner-only set below. `isAdmin` becomes
  `isStaff`; a new `isOwner` where the owner-only set needs it in a view.
- Viewer scoping: every staff list repo call takes `viewer: { id, role }`
  and passes `$viewer_id` into SQL; the statement applies
  `AND ($viewer_id IS NULL OR assigned_to_id = $viewer_id)` with `NULL` for an
  owner. Rows reached through a parent (lots, documents, notes, activity,
  transactions, messages, calls) filter on the parent's `assigned_to_id`.
  A single-row read of something not assigned to the employee is refused
  by `rules.ts` with 403 (`NotAssigned`).
- Owner-only endpoints: assign and reassign (every subject), employees
  (enable, disable, role), `GET /api/users/admins` (the staff list with
  contact details), assignment rules, the bank reveal, pricing configuration
  (rates, adjustments, methods), user role changes. `GET /api/employees`
  (the list of names) is open to staff and carries the keys `id`, `user_id`,
  `role`, `enabled` and `name`.
- Auto-assign: `crm.assignment_rules (id, subject_kind, strategy,
  enabled, …)` with `subject_kind in ('lead','order','customer')`, `strategy
  in ('round_robin','least_open','fixed')`, and
  `crm.assignment_rule_members (rule_id, employee_user_id, weight)`. The
  owning service (`leads`, `orders`, `accounts`) calls
  `crm.assignments.autoAssign(kind, subject_id, tx)` after the insert, in the
  same transaction; it inherits the parent's assignee when there is one
  (lead → customer on conversion, customer → order), otherwise picks by
  strategy, writes `assigned_to_id` through the
  owning repo, and records a `crm.assignments` row with `rule_id`. Manual
  assignment goes through the same service with `rule_id` null.
  `crm.assignments` gains `order_id`, `refining_order_id`, `rule_id`
  (nullable, one subject per row, CHECK).
- Migrations (written as 296-298, renumbered 311-313 when the lane was
  brought onto dev, whose genesis covers 002-310): 311 `auth.users.role`
  `admin` → `owner` (data, in `migrate` order; read-only count on production
  first; refuses, changing nothing, on a role value it does not know), CHECK
  on the role set; 312 `crm.assignment_rules` and members; 313
  `crm.assignments` subject columns and `rule_id`.

## Tests first (ruling 153)

The test agent writes these before any implementation and proves each fails:

1. HTTP: an employee listing orders, refiner orders, leads and customers
   receives only rows assigned to them; an owner receives all, including
   unassigned.
2. HTTP: an employee reading an order, lead or customer not assigned to them
   gets 403; one assigned, 200; their lots, documents, notes and activity
   follow the parent.
3. HTTP: every owner-only endpoint returns 403 to an employee.
4. Service: `autoAssign` round robin rotates over enabled members; least_open
   picks the member with the fewest open subjects of that kind; fixed picks
   the one member; a disabled rule assigns nothing; every assignment writes
   `crm.assignments` with the actor id and rule id.
5. Service: creating a lead, an order and a customer with an enabled rule
   leaves them assigned; reassign by an owner writes a new row.
6. Migration 311 replay: no `admin` remains; `verify:replay` green.
7. Contracts: `Role`, `AssignmentRule`, `AssignmentRuleMember` composed from
   generated rows; `lint:contracts-derived` green.

## Frontend (after Figma)

- People > Employees list: Auto-assign drawer (strategy per kind). Employee
  screen 37:2092 with Viewer=Owner | Employee (ruling 156): the view's
  `actions` decide what the Entity Header renders.
- Admin "Assigned to" filter: owner chooses, employee fixed to self.
- Admin Uncontacted leads card: owner sees all with Assign/Reassign, employee
  sees theirs with Contact.
- Playwright: one spec per viewer for the employee screen and the leads card.

## Decided (Jacob, 2026-10-16: "whatever is best practice")

- An employee reading a row not assigned to them gets 403 (`NotAssigned`).
  Employees are trusted staff and ids are uuids, so existence is not a
  secret; 403 tells them to ask the owner. Customers keep 404 on anything
  not their own.
- Assignment follows the relationship. A lead converted into a customer
  keeps the lead's assignee; an order placed by a customer who has an
  assignee gets that assignee; only a subject with no parent assignee goes
  through its own rule (customer rule, order rule). Reassigning a customer
  does not move their existing orders.
- The owner-only set stands as listed above.

## Rules added in the fourth round

Each rule is a test first (ruling 153).

1. **An id has one meaning at the guard.** A guard that reads an id (a path
   parameter, a query value, a body value, one of a list, one of a comma
   list) accepts the hyphenated uuid form in either case and judges it as
   the same id the handler will read. Any other value in a uuid-keyed place
   answers 400 from the guard; the guard never skips a value. The lookup
   compares uuids, not text. The handlers that took an id with
   `requiredParam` take it with `uuidParam`. An inbox key whose id part is
   not a uuid answers 400. Test: every probe of
   `crm/assignments/tests/child-scoping.test.ts` runs again with the id in
   upper case (403 for an employee on a colleague's subject, the same answer
   as lower case) and with the hyphens removed (400); the leads routes and
   `GET /api/images/:id/url` are in the probe list; no probe answers 2xx.
2. **A bank link named on a payout or a charge request belongs to the
   order's customer**, for every role (`assertOwned` in
   `transactions/rails/rules.ts`, called by both paths, answer 404 as that
   rule gives). An employee naming a link also needs the link's customer to
   be theirs (403, a `bank_link` parent kind on both routes). Test: neither
   request writes a `payments.transfers` row; the charge request is refused
   before the provider is called (the provider is a recorder; no live call).
3. **Every way to name an assignee is checked in the one write path**
   (`crm/assignments` service): the assignee is staff, and enabled when the
   role is `employee`; else 422. This covers create and `PATCH` on an order,
   a refiner order and a lead, `POST /api/leads`, `POST /api/leads/assign`,
   `PATCH /api/users/:id` with `assigned_to_id`, and
   `POST /api/crm/assignments`. An employee with no `auth.employees` row is
   enabled (the session read says the same). A customer is never assigned
   to their own id (422).
4. **There is always an owner.** A role change that leaves no owner is
   refused (409), on `PATCH /api/employees/:id` and on `PATCH /api/users/:id`.
   The count is read inside the write's transaction.
5. **The open sell order is read `FOR UPDATE` inside the transaction** that
   adds the lots, and the rule runs there.
6. **Tests for what has none:** one allow and one refuse per branch of
   `image_held_by.sql` (the lot's own image, the refiner order, the estimate
   item to its lead, the text message to its customer or lead); the comma
   list with a space (`?lead_ids=<mine>,%20<theirs>` is 403).
7. **Frontend.** A non-owner sends no `assigned_to_id` from the refiner
   draft; the order header, the refiner header and the lead header show the
   assignee's name as text to a non-owner (no select); the leads filter bar fixes
   "Assigned to" to the employee (this file, Frontend, second point).
8. **Small.** Migration 314: an index on `inventory.lots (image_id)`. The
   second query of `requireRole` is deleted (the session read already
   answers it); the tests that prove a disabled employee is refused run on
   the real session read and stay green.

Not in this round (each waits on Jacob): who reads `/api/reviews`; whether
an employee may link a customer's photo to a lot of their own order; the
stock-lot case of the refining guard.

## Rules added in the fifth round

Each rule is a test first (ruling 153).

1. **The checkout quote is scoped like the checkout.**
   `GET /api/quotes/checkout` with a `user_id` carries the same guard as
   `/api/checkout/*`. An employee naming a customer who is not theirs answers
   403 (the id in upper case answers the same; with the hyphens removed, 400)
   and no `checkout` row is written. Their own customer answers 200, and so
   does an owner. The route is in the probe list of
   `crm/assignments/tests/child-scoping.test.ts`.
2. **The staff list with contact details is the owner's.**
   `GET /api/users/admins` is `requireOwner` (an employee 403, an owner 200).
   `GET /api/employees` stays open to all staff, because rule 7 of round four
   needs the names, and it carries `id`, `user_id`, `role`, `enabled` and
   `name` only; a test pins that key set.
3. **On a refiner order, a bank link is the owner's to name and to use.** A
   refiner order has no customer, so rule 2 of round four has nothing to
   judge a link by, and no table ties a refiner to a bank link yet. Until
   one does, an employee answers 403 on each of these, no
   `payments.transfers` row is written or changed, and the provider (a
   recorder in tests; no live call) is not called:
   `POST /api/payments/payouts` with a `refining_order_id` and a
   `bank_link_id`; `PATCH /api/payments/payouts/:id` that sets a bank link on
   a refiner-order payout, where the body can carry one;
   `POST /api/payments/payouts/:id/send` on a refiner-order payout that
   holds a bank link; `POST /api/payments/charges/:id/request` on a
   refiner-order charge. An owner's answers do not change. An employee's
   refiner-order payout with no bank link does not change.
4. **The last-owner rule counts owners who can sign in.** A banned owner is
   not counted. Banning the only owner who can sign in answers 409
   (`PATCH /api/users/:id`), and a role change that leaves only banned
   owners answers 409 on both routes. A ban with no expiry, or an expiry still
   ahead, is a ban; an owner whose ban has expired can sign in and is counted.
5. **The last-owner rule holds by itself.** The owner read is `FOR UPDATE`
   and runs between `BEGIN` and the role write on the write's connection (a
   test in the form of `refining/tests/open-sell-lock.test.ts`). The rule
   compares ids without regard to case: a rule-level test names the only
   owner in upper case, and both routes answer 409 for it.
6. **Probes for what has none.** The id spellings of rule 1 of round four
   for the pickup, label and payment-intent kinds (a payment intent is a
   provider key, so it is judged as text); `DELETE /api/images/:id` with the
   hyphens removed (400, nothing deleted); the refiner create's open-sell
   check runs inside the transaction.
7. **Small.** The early return for the caller's own id in `assertAssignable`
   is deleted; the staff lookup gives the same answer and the suite stays
   green.

"The model" above names `GET /api/employees` as open to staff with the keys
`id`, `user_id`, `role`, `enabled` and `name`, and `GET /api/users/admins` as
the owner's.

Not in this round (each waits on Jacob): which bank link a refiner order may
name (a refiner needs links of its own); whether the driver schedule
(`GET /api/fulfillments/schedule`) is shared by all staff, as it is now; and
the three points listed under round four.
