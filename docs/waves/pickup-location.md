# pickup-location: who names the office of a visit

A direct visit (`fulfillments.directs`) happens at one of our offices. On
a sales order the customer chooses the office. On a purchase order the
customer does not (ruling 187).

An **office** is a `places.locations` row that is `enabled` and whose
`type` is `DORADO_OFFICE`. One SQL read says so; the list, the check and
the default all use it.

## Rules

1. **A customer reads the offices.** `GET /api/locations` is guarded by
   `requireUser`. For an employee it answers what it answers for an
   employee: every enabled location, narrowed by `organization_id` when
   given. For anyone else it answers the offices only, whatever the
   query string holds. The row is the same `LocationView` for both, and
   the view gains the address `line_2` and `zip`.
2. **A sale: the customer chooses.** A customer
   `PATCH /api/fulfillments/:id` with `direct.location_id` on a sale
   draft stores it when it names an office, and is refused (422) when it
   names any other location or a location that is not enabled. `null`
   clears it.
3. **A purchase: the customer does not choose.** The same body with a
   `location_id` key (a value or `null`) on a purchase draft is refused
   (403) and writes nothing. `start_time` alone is stored.
4. **A direct starts at the office when there is one.** The statement
   that creates a `fulfillments.directs` row sets `location_id` to the
   office when exactly one office exists, in both directions, and leaves
   it empty otherwise. No TypeScript computes it.
5. **What a draft owes.** A sale direct owes `location_id` and
   `start_time`. A purchase direct owes `start_time` only: with several
   offices staff name the office after placement.
6. **Staff.** A staff write of a direct's `location_id` (the PATCH and
   `POST /api/fulfillments/schedule_direct`) takes any location, in both
   directions.
7. The direction comes from the checkout that holds the draft, read in
   the transaction of the write. The refusals are raised in the domain's
   `rules.ts`.

## Not in the lane

Opening hours and a calendar per office. Any screen. A change to the
pickup (`fulfillments.pickups`) keys.

## Test cases

1. `GET /api/locations` as a customer and as a visitor: 200, the offices
   only; a disabled office, a carrier location and a refiner location are
   absent; `?organization_id=` of another organization changes nothing.
   Each row holds `line_2` and `zip`.
2. `GET /api/locations` as an employee: every enabled location, and the
   `organization_id` narrowing; with no session 401.
3. Sale draft, customer PATCH `direct.location_id` = an office: stored.
   `null`: cleared.
4. Sale draft, customer PATCH with a carrier location, a refiner
   location, a disabled office: 422 each, the row unchanged. An id no
   location holds: 422.
5. Purchase draft, customer PATCH with `location_id` an office: 403, the
   row unchanged. With `location_id: null`: 403. With `start_time` only:
   stored.
6. A direct created (customer `POST /api/fulfillments` with an
   appointment method, both directions; a staff `set_method` to a direct
   method) with exactly one office: the row holds that office. With two
   offices, and with none: the row holds no location.
7. What a draft owes: sale direct with no location owes `location_id`
   and `start_time`; purchase direct with no location owes `start_time`
   only; a purchase direct with a start time and two offices is
   placeable.
8. Staff PATCH and `schedule_direct` with a location that is not an
   office, on a sale and on a purchase: stored.
9. The client: `useLocations` reads `GET /api/locations` with no
   `organization_id` when none is given.
10. Rule 7: a draft whose method is of the other direction than its
    checkout (staff `set_method` allows it). A purchase checkout on a
    sale method: the customer PATCH with an office is refused (403) and
    writes nothing. A sale checkout on a purchase method: an office is
    stored, a carrier location is refused (422).
11. Rule 1: `GET /api/locations?organization_id=` with a value that is
    not a uuid: 200 and the offices for a customer, 400 for an employee.
