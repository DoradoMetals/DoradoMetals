// This scan finds a troy ounce that a document still prints as "oz". It reports
// a text that holds one of these:
//   - a figure followed by "oz" or "t oz", in any letter case ("0.429 oz",
//     "10 OZ", "10 T OZ");
//   - a figure followed by a slash and "oz" ("$4,012.50/oz", "10 / oz");
//   - "per oz" or "per troy oz".
// White space can be one space, many spaces or a no-break space. "toz" is the
// right spelling and is never reported.
//
// A product name is catalog data: "1 oz Gold American Eagle" holds a figure and
// "oz" too, so a pattern alone cannot tell it from a printed weight. The caller
// lists the product names it put into its rows, and the scan takes each one out
// of the text before it looks for a figure.
//
// The scan reads one text at a time. A figure and its unit in two separate
// elements are not seen here; the rendered tests of the screens hold that case.

// A figure, white space or none, an optional "t" with white space after it,
// then "oz" as a whole word. "toz" does not match: a "t" with no white space
// after it is not the "t oz" form.
const FIGURE_OZ = /\d\s*(?:t\s+)?oz\b/i
// A figure, a slash, optional white space, an optional "t", then "oz".
const SLASH_OZ = /\d\s*\/\s*(?:t\s+)?oz\b/i
// "per", white space, an optional "troy", then "oz".
const PER_OZ = /\bper\s+(?:troy\s+)?oz\b/i

const withoutNames = (text: string, names: readonly string[]): string =>
  names.reduce((rest, name) => rest.split(name).join(''), text)

export function ozFindings(texts: string[], names: readonly string[] = []): string[] {
  return texts
    .map((text) => withoutNames(text, names))
    .filter((text) => FIGURE_OZ.test(text) || SLASH_OZ.test(text) || PER_OZ.test(text))
}

// Each text node of a page, one entry each, with the style block left out.
export function pageTexts(html: string): string[] {
  return html
    .replace(/<style[\s\S]*?<\/style>/g, '')
    .replace(/<[^>]*>/g, '\n')
    .split('\n')
    .map((text) => text.trim())
    .filter(Boolean)
}
