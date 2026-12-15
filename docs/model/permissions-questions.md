# Permissions: the questions that wait

What an employee may see and change is not decided route by route. Jacob,
2026-12-14: *"a general perms configuration so this whole roles thing
doesn't become a minefield"*, and *"we'll have to think about this whole
employee access and roles and config thing later. I'll have to talk to my
business partner as well."* This file holds the questions until that
talk. It is a write-up with no code.

## Decided (ruling 194)

- Reviews are shared by all staff.
- The driver schedule is shared by all staff. It is built, and it is not
  a fulfilment option at the start.
- An employee attaches a customer's own upload to a lot when the order or
  the customer is assigned to them.
- A lead an employee creates stays unassigned.
- An employee puts a stock lot (no order behind it) on their own order.
- A refiner gets bank links of its own, and a refiner order names only
  those.

## In force until a permission model exists

Each line is what the code does, or what the next lane builds, with no
owner decision behind it.

- A product's `bid_premium` and `ask_premium`, the spot freeze and the
  spot refresh are the owner's (ruling 155).
- A stock lot sent to a refiner with no order behind it is the owner's.
- On a refiner order, only an owner names or uses a bank link, until a
  refiner holds links of its own.
- The inventory summary and the refining pool are the owner's. Unmatched
  inbound payments are shared by all staff.

## Open

1. **The model.** One permission configuration that an owner edits: a
   list of named permissions on a role, or on a person? Which screen
   holds it? Who may change it besides an owner?
2. **Business-wide totals.** May an employee see the inventory summary,
   the refining pool entries (order id, lock price, gain) and unmatched
   inbound payments? *"If we give them perms for it yeah."*
3. **Pricing settings.** May an employee change a product premium, freeze
   the spot or refresh it? *"If owners give them the perms for it."*
4. **Stock to a refiner.** May an employee send a stock lot, with no
   order, to a refiner?
5. **Unassigned work.** A lead an employee creates is unassigned. Who
   sees unassigned leads: every employee, or owners only?
6. **Refiner bank links.** Which table ties a bank link to a refiner, and
   who may add one?

Each answer becomes a ruling in `docs/rulings.md`.
