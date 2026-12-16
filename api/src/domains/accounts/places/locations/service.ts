import * as locations from '#db/places/locations/repo.ts'
import type { Executor } from '#shared/db/executor.ts'
import type { LocationView } from '@dorado/contracts'

export async function list(
  organization_id: string | null,
  is_staff: boolean,
  executor?: Executor
): Promise<LocationView[]> {
  return await locations.getAll(is_staff ? organization_id : null, !is_staff, executor)
}

export async function isOffice(id: string, executor?: Executor): Promise<boolean> {
  return await locations.isOffice(id, executor)
}
