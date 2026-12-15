import { z } from 'zod/v4'

export const Uuid = z.string().uuid().toLowerCase()
