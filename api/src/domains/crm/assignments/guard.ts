import type { NextFunction, Request, Response } from 'express'
import * as assignments from '#db/crm/assignments/repo.ts'
import * as images from '#db/media/images/repo.ts'
import * as rules from '#crm/assignments/rules.ts'
import { parseKey } from '#crm/inbox/rules.ts'
import { textValue, uuidValue } from '#shared/http/validate.ts'
import type { AssignmentParentKind, AssignmentSubject } from '@dorado/contracts'

// Every value the request carries under `name`: the route parameter, or, for
// a route that names its subject in the query or the body, EVERY value in
// both (an array is each of its items, and the query's `name[]` spelling
// counts as the same name), so a decoy in one cannot stand in for
// the id the handler reads from the other. A string holding a comma list
// (`?lead_ids=a,b`) is each of its items, with the space a list may carry
// after its comma dropped, whether or not the handler splits it: an item the
// handler would not read is only one more check. A value that is absent (not
// there, null, or empty) names nothing; any other value is judged.
function valuesOf(req: Request, name: string, where: 'param' | 'query-and-body'): unknown[] {
  const named =
    where === 'param'
      ? [req.params[name]]
      : [req.query?.[name], req.query?.[`${name}[]`], req.body?.[name]].flat()
  return named
    .flatMap((v) =>
      typeof v === 'string' && where !== 'param' && v.includes(',')
        ? v.split(',').map((item) => item.trim())
        : [v]
    )
    .filter((v) => v !== undefined && v !== null && v !== '')
}

// The ids a guard judges: each value is a uuid, in either case, and is looked
// up as the lower-case id the handler reads; any other value is a 400 here,
// never skipped.
const idsOf = (req: Request, name: string, where: 'param' | 'query-and-body'): string[] =>
  valuesOf(req, name, where).map((v) => uuidValue(v, name))

// A child kind whose key is not always an id: a phone number, or a payment
// intent named by the provider's own reference.
const TEXT_KEYED: ReadonlySet<AssignmentParentKind> = new Set(['phone', 'payment_intent'])

const keysOf = (
  kind: AssignmentParentKind,
  req: Request,
  name: string,
  where: 'param' | 'query-and-body'
): string[] =>
  TEXT_KEYED.has(kind)
    ? valuesOf(req, name, where).map((v) => textValue(v, name))
    : idsOf(req, name, where)

// Ruling 155, mounted after the role guard: an employee reaches a subject,
// and every row reached through it, only when the subject is assigned to
// them. An owner and a customer pass; the customer's own-row guards scope them.
export const requireAssigned =
  (kind: AssignmentSubject, name = 'id', where: 'param' | 'query-and-body' = 'param') =>
  async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    if (req.user?.role !== 'employee') return next()
    for (const id of idsOf(req, name, where)) {
      rules.assertAssigned(await assignments.assigneeOf(kind, id), req.user.id, kind, id)
    }
    next()
  }

// The same rule for a row that is not itself assigned (a note, a text, a lot,
// a payout, a shipment ...), named by its own id: it follows its parent.
export const requireParentAssigned =
  (kind: AssignmentParentKind, name = 'id', where: 'param' | 'query-and-body' = 'param') =>
  async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    if (req.user?.role !== 'employee') return next()
    for (const key of keysOf(kind, req, name, where)) {
      rules.assertParentAssigned(
        await assignments.parentAssigneeOf(kind, key),
        req.user.id,
        kind,
        key
      )
    }
    next()
  }

// A stored image is reached through what it hangs off (ruling 155): an employee
// reads their own upload, or one on a subject assigned to them.
export const requireImageHeld =
  (name = 'id', where: 'param' | 'query-and-body' = 'param') =>
  async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    if (req.user?.role !== 'employee') return next()
    for (const id of idsOf(req, name, where)) {
      rules.assertImageHeld(await assignments.imageHeldBy(id, req.user.id), id)
    }
    next()
  }

// An image an employee links to a lot or a lead item is their own upload.
export const requireOwnUpload =
  (name = 'image_id', where: 'param' | 'query-and-body' = 'query-and-body') =>
  async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    if (req.user?.role !== 'employee') return next()
    for (const id of idsOf(req, name, where)) {
      rules.assertOwnUpload(await images.getOne(id), req.user.id, id)
    }
    next()
  }

// A conversation key is `user:<id>` (a customer) or `phone:<number>` (a lead, or
// a customer found by their number): an employee reaches the conversation only
// when that customer or lead is assigned to them (ruling 155).
export const requireConversationAssigned =
  (name = 'key') =>
  async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    if (req.user?.role !== 'employee') return next()
    for (const key of valuesOf(req, name, 'param')) {
      if (typeof key !== 'string') continue
      const { user_id, phone } = parseKey(key)
      if (user_id) {
        const id = uuidValue(user_id, name)
        rules.assertAssigned(
          await assignments.assigneeOf('customer', id),
          req.user.id,
          'customer',
          id
        )
      } else if (phone) {
        rules.assertParentAssigned(
          await assignments.parentAssigneeOf('phone', phone),
          req.user.id,
          'phone',
          phone
        )
      }
    }
    next()
  }
