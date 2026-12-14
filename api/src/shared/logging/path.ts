const KEY_SEGMENT = /^phone:/i
const SCHEME = /^([a-z][a-z0-9+.-]*):/i
const ABSOLUTE = /^([a-z][a-z0-9+.-]*:)?\/\//i

// A path segment as the router reads it: percent-decoded once. A segment that cannot
// be decoded is read as written, with each `%3A` read as a colon.
function decodedSegment(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment.replace(/%3a/gi, ':')
  }
}

// The path alone. A query string can hold a value that must never be logged: the
// read-back key, a phone number, an email address. A path segment whose decoded text
// starts with `phone:` is a conversation key that holds a phone number, and it is
// written by its kind, `phone:*`. Every other segment is written as it came.
export const pathOf = (url: string | undefined): string | undefined =>
  url
    ?.split('?')[0]
    ?.split('/')
    .map((segment) => (KEY_SEGMENT.test(decodedSegment(segment)) ? 'phone:*' : segment))
    .join('/')

// The text of a URL that does not parse. When an `@` stands before the first `/` (a
// leading `//` does not count), the text up to and including the last such `@` is
// left out; the rest is cut at its first `?` or `#`.
function withoutUserInfo(text: string): string {
  const rest = text.startsWith('//') ? text.slice(2) : text
  const slash = rest.indexOf('/')
  const at = (slash < 0 ? rest : rest.slice(0, slash)).lastIndexOf('@')
  const kept = at < 0 ? text : rest.slice(at + 1)
  return kept.split(/[?#]/)[0] ?? ''
}

// The scheme, the host and the path of a web URL. The user-info part, the query
// string and the fragment are not kept. A URL that parses and is not an http or https
// URL with a host is written as its scheme alone. A text that does not parse is
// written as its scheme alone, in lower case, when it starts with one, and as its
// path without any user-info part otherwise. The text is read as a URL parser reads
// it: leading spaces and control characters are cut and each tab and line break is
// removed.
export function publicUrlOf(rawUrl: string): string {
  const url = rawUrl.replace(/^[\x00-\x20]+/, '').replace(/[\t\n\r]/g, '')
  if (URL.canParse(url)) {
    const parsed = new URL(url)
    if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.host !== '') {
      return `${parsed.protocol}//${parsed.host}${parsed.pathname}`
    }
    return parsed.protocol
  }
  const scheme = SCHEME.exec(url)?.[1]
  return scheme === undefined ? withoutUserInfo(url) : `${scheme.toLowerCase()}:`
}

// The URL an HTTP client sent a request to: a relative URL is joined to its base URL
// the way the client joins them, then written by `publicUrlOf`.
export function requestUrlOf(request: { url?: unknown; baseURL?: unknown }): string | undefined {
  const { url, baseURL } = request
  const base = typeof baseURL === 'string' && baseURL !== '' ? baseURL : undefined
  if (typeof url !== 'string' || url === '')
    return base === undefined ? undefined : publicUrlOf(base)
  if (base === undefined || ABSOLUTE.test(url)) return publicUrlOf(url)
  return publicUrlOf(`${base.replace(/\/+$/, '')}/${url.replace(/^\/+/, '')}`)
}
