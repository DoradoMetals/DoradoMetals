// The value exactly as the browser sent it, with no percent-decoding, so a
// malformed escape cannot throw. Use it for a value this process wrote itself
// in a form that needs no encoding.
export function readRawCookie(header: string | string[] | undefined, name: string): string | null {
  const raw = Array.isArray(header) ? header.join('; ') : header
  if (!raw) return null
  for (const part of raw.split(';')) {
    const eq = part.indexOf('=')
    if (eq === -1) continue
    if (part.slice(0, eq).trim() !== name) continue
    const value = part.slice(eq + 1).trim()
    return value ? value : null
  }
  return null
}

// A run of escapes is read as UTF-8 and kept only when the bytes survive the
// round trip, which is what decodeURIComponent accepts: an overlong form, a
// surrogate or a cut-off sequence comes back as replacement characters and fails.
const ESCAPE_RUN = /(?:%[0-9A-Fa-f]{2})+/g
const NOT_AN_ESCAPE = /%(?![0-9A-Fa-f]{2})/

// The value, percent-decoded. A value that is not a valid escape is absent.
export function readCookie(header: string | string[] | undefined, name: string): string | null {
  const value = readRawCookie(header, name)
  if (!value || NOT_AN_ESCAPE.test(value)) return null
  let valid = true
  const text = value.replace(ESCAPE_RUN, (run) => {
    const bytes = Buffer.from(run.replaceAll('%', ''), 'hex')
    const decoded = bytes.toString('utf8')
    if (!Buffer.from(decoded, 'utf8').equals(bytes)) valid = false
    return decoded
  })
  return valid ? text : null
}
