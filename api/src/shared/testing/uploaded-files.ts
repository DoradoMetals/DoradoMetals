import { createHash } from 'node:crypto'

const held = new Map<string, Buffer>()

export const checksumOf = (bytes: Uint8Array): string =>
  createHash('sha256').update(bytes).digest('hex')

export function remember(bytes: string | Uint8Array): Buffer {
  const buffer = Buffer.from(bytes)
  held.set(checksumOf(buffer), buffer)
  return buffer
}

export const recall = (checksum: string | null): Buffer | null => held.get(checksum ?? '') ?? null
