import type { PoolClient } from 'pg'
import { aTag } from '#shared/testing/builders/ids.ts'
import * as addresses from '#db/places/addresses/repo.ts'
import * as userAddresses from '#db/places/user-addresses/repo.ts'
import type { BuiltUser } from '#shared/testing/builders/users.ts'

export type BuiltAddress = {
  id: string
  user_id: string
  line_1: string
  city: string
  state: string
  zip: string
  recipient_name: string
  label: string
}

export type AddressOptions = {
  line_1?: string
  line_2?: string | null
  city?: string
  state?: string
  zip?: string
  country?: string
  country_code?: string
  phone_number?: string | null
  recipient_name?: string
  label?: string
  default_shipping?: boolean
}

export async function anAddress(
  c: PoolClient,
  user: BuiltUser | { id: string },
  options: AddressOptions = {}
): Promise<BuiltAddress> {
  const tag = aTag()
  const row = await addresses.create(
    {
      line_1: options.line_1 ?? `${tag} Test Street`,
      line_2: options.line_2 ?? null,
      city: options.city ?? 'Dallas',
      state: options.state ?? 'TX',
      country: options.country ?? 'United States',
      country_code: options.country_code ?? 'US',
      zip: options.zip ?? '75201',
      phone_number: options.phone_number ?? '2145550100',
    },
    c
  )
  const recipient_name = options.recipient_name ?? `Test Recipient ${tag}`
  const label = options.label ?? `Test Address ${tag}`
  await userAddresses.create(
    row.id,
    user.id,
    {
      recipient_name,
      label,
      default_shipping: options.default_shipping ?? true,
      default_billing: options.default_shipping ?? true,
    },
    c
  )
  return {
    id: row.id,
    user_id: user.id,
    line_1: row.line_1 as string,
    city: row.city as string,
    state: row.state as string,
    zip: row.zip as string,
    recipient_name,
    label,
  }
}

export type BuiltLocation = {
  id: string
  address_id: string
  organization_id: string
  name: string
  type: string
  enabled: boolean
  line_1: string
  line_2: string | null
  city: string
  state: string
  zip: string
}

export type LocationOptions = {
  type?: string
  enabled?: boolean
  name?: string
  organization_id?: string
  line_2?: string | null
  zip?: string
}

const ORGANIZATION_OF: Record<string, string> = {
  DORADO_OFFICE: 'DORADO',
  FEDEX_OFFICE: 'CARRIER',
  REFINER_OFFICE: 'REFINER',
}

async function anOrganizationId(c: PoolClient, locationType: string): Promise<string> {
  const { rows } = await c.query<{ id: string }>(
    `SELECT id FROM organizations.organizations
      WHERE type = $1 OR $1 IS NULL
      ORDER BY name, id LIMIT 1`,
    [ORGANIZATION_OF[locationType] ?? null]
  )
  if (!rows[0]) throw new Error(`organizations.organizations holds none for ${locationType}`)
  return rows[0].id
}

// A location of a type, with its own address, inside the test's transaction.
export async function aLocation(
  c: PoolClient,
  options: LocationOptions = {}
): Promise<BuiltLocation> {
  const tag = aTag()
  const type = options.type ?? 'DORADO_OFFICE'
  const address = await addresses.create(
    {
      line_1: `${tag} Office Street`,
      line_2: options.line_2 ?? null,
      city: 'Dallas',
      state: 'TX',
      country: 'United States',
      country_code: 'US',
      zip: options.zip ?? '75201',
      phone_number: '2145550100',
    },
    c
  )
  const organization_id = options.organization_id ?? (await anOrganizationId(c, type))
  const { rows } = await c.query<{ id: string; name: string; enabled: boolean }>(
    `INSERT INTO places.locations (address_id, organization_id, name, type, enabled)
     VALUES ($1, $2, $3, $4, $5) RETURNING id, name, enabled`,
    [
      address.id,
      organization_id,
      options.name ?? `Test Location ${tag}`,
      type,
      options.enabled ?? true,
    ]
  )
  const row = rows[0]!
  return {
    id: row.id,
    address_id: address.id,
    organization_id,
    name: row.name,
    type,
    enabled: row.enabled,
    line_1: address.line_1 as string,
    line_2: (address.line_2 as string | null) ?? null,
    city: address.city as string,
    state: address.state as string,
    zip: address.zip as string,
  }
}

// The offices: enabled locations of the type DORADO_OFFICE.
export async function officesOf(c: PoolClient): Promise<string[]> {
  const { rows } = await c.query<{ id: string }>(
    `SELECT id FROM places.locations WHERE enabled AND type = 'DORADO_OFFICE' ORDER BY id`
  )
  return rows.map((row) => row.id)
}

// Sets the offices of the test's transaction to exactly `count` new ones.
export async function onlyOffices(c: PoolClient, count: number): Promise<BuiltLocation[]> {
  await c.query(`UPDATE places.locations SET enabled = false WHERE type = 'DORADO_OFFICE'`)
  const built: BuiltLocation[] = []
  for (let i = 0; i < count; i += 1) built.push(await aLocation(c, { type: 'DORADO_OFFICE' }))
  const held = await officesOf(c)
  if (held.length !== count) {
    throw new Error(`the transaction holds ${held.length} offices, and the test needs ${count}`)
  }
  return built
}
