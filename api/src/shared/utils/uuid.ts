// One reading of an id. A uuid is the hyphenated form, in either case. The
// database also reads an id with its hyphens removed, or in braces, so a
// guard and the handler behind it must not each decide for themselves what an
// id looks like: both take it from here.
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const isUuid = (value: unknown): value is string =>
  typeof value === 'string' && UUID_RE.test(value)

// The lower-case form every lookup compares, or null when the value is not an id.
export const canonicalUuid = (value: unknown): string | null =>
  isUuid(value) ? value.toLowerCase() : null
