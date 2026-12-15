# choices-gate

A fulfillment's choices (addresses, package, service, times, locations, people, insurance) are written through `PATCH /api/fulfillments/:id`, through `POST /api/fulfillments` where the body carries choices, and through the fulfillment part of a staff placement body. This lane says who writes which choice, and when.

## Rules

1. **A customer changes a draft.** A customer's write is taken for a fulfillment that a checkout of theirs holds. For a fulfillment that an order of theirs holds the answer is `Forbidden` and no row changes. For a fulfillment of another person, or of a refining order, the answer is `NotFound`, the same as for an unknown id. A placed order's address is changed on the order address route (`domains/orders/addresses`), which keeps its own rule.
2. **Staff change any fulfillment they hold.** An owner passes. An employee passes for an order assigned to them (ruling 155) and gets `NotAssigned` otherwise. Draft or placed makes no difference for staff (ruling 189).
3. **Staff fields come from staff.** A body from a caller who is not staff is refused with 400, the way an unknown key is, when it names one of:
   - shipment: `insured`, `additional_coverage`, `bill_return_to_customer` (ruling 187);
   - pickup: `location_id`, `assigned_employee_id` (ruling 187);
   - direct: `assigned_employee_id`;
   - drop-off: every key (a drop-off is a staff method).
   Nothing is stored from a refused body.
4. **The contract says it.** The customer shapes and the staff shapes are separate contracts in `@dorado/contracts`, each composed from the generated row schemas. The controller picks the contract by the caller's role. The service takes the staff shape. No key list stands in a domain file.
5. **Placement keeps its own writes.** What placement stamps on a shipment (`sealForPlacement`) is the same after the lane. No migration. No stored row is rewritten.

## Test cases

1. Customer, own draft, a shipment body with no staff key: 200 and the choices are stored.
2. Customer, own draft, each staff key of rule 3 alone, one case per key and per category: 400 and the row is the same before and after.
3. Customer, the fulfillment of their own placed order, the body of case 1: `Forbidden`, and the shipment row is the same before and after. One case per category (shipment, pickup, direct).
4. Customer, another person's draft, another person's placed order, a refining order's fulfillment, an unknown id: four answers with the same status and the same body shape.
5. Owner, a placed order's fulfillment, a body with every shipment staff key: 200 and stored.
6. Employee who holds the order: 200. Employee who does not: `NotAssigned`.
7. `POST /api/fulfillments` from a customer with a staff key among its choices: 400, and no fulfillment is created. (Only if that body carries choices.)
8. A staff placement body (`AdminOrderCreate`) with staff keys in its fulfillment choices: the order is placed and the keys are stored, except those rule 5 stamps.
9. A visitor session with a draft of its own: the same answers as a customer in cases 1 and 2.
10. Customer, own draft, pickup body with `pickup_address_id` of an address that is theirs and `start_time`: 200. The same with an address that is not theirs: the answer the address rule gives.

## Out of scope

The insurance request and its approval (ruling 187; drawn first). The order address route. The frontend.
