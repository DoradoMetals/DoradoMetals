import { Invalid } from '#shared/errors.ts'
import type { ChargePatch } from '@dorado/contracts'

export function assertNamesExactlyOneField(patch: ChargePatch): void {
  const { override_reason: _reason, ...fields } = patch
  const named = Object.values(fields).filter((value) => value !== undefined).length
  if (named === 0) throw new Invalid('the document names no field to write')
  if (named > 1) throw new Invalid('a charge PATCH names exactly one field to write')
}
