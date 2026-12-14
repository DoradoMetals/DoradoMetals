export type ErrorKind = 'not_found' | 'forbidden' | 'conflict' | 'invalid' | 'bad_request'

export const STATUS_OF_KIND: Record<ErrorKind, number> = {
  not_found: 404,
  forbidden: 403,
  conflict: 409,
  invalid: 422,
  bad_request: 400,
}

export class DomainError extends Error {
  readonly kind: ErrorKind

  constructor(kind: ErrorKind, message: string) {
    super(message)
    this.kind = kind
    this.name = new.target.name
  }
}

export class NotFound extends DomainError {
  constructor(message: string) {
    super('not_found', message)
  }
}

export class Forbidden extends DomainError {
  constructor(message: string) {
    super('forbidden', message)
  }
}

// Ruling 155: an employee reaching a row not assigned to them. Existence is
// not a secret among staff, so this is 403, never 404.
export class NotAssigned extends Forbidden {
  constructor(message: string) {
    super(message)
  }
}

export class Conflict extends DomainError {
  constructor(message: string) {
    super('conflict', message)
  }
}

export class StaleWrite extends Conflict {
  constructor(message: string) {
    super(message)
  }
}

export class Invalid extends DomainError {
  constructor(message: string) {
    super('invalid', message)
  }
}

// A value in the request that the database does not read (a time it has no form
// for). 400, as a body that fails its contract is.
export class BadRequest extends DomainError {
  constructor(message: string) {
    super('bad_request', message)
  }
}

export function statusOfDomainError(err: unknown): number | null {
  return err instanceof DomainError ? STATUS_OF_KIND[err.kind] : null
}
