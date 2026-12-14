'use client'

import { createAuthClient } from 'better-auth/react'
import { anonymousClient, inferAdditionalFields } from 'better-auth/client/plugins'
import { configureSession } from '@dorado/client'

export const auth = createAuthClient({
  baseURL: process.env.NEXT_PUBLIC_AUTH_URL,
  plugins: [
    inferAdditionalFields({
      user: {
        role: { type: 'string' },
        dorado_funds: { type: 'number', required: false },
        phone_number: { type: 'string', required: false },
        phone_number_verified: { type: 'boolean', required: false },
      },
    }),
    anonymousClient(),
  ],
})

export const { useSession, getSession, signIn, signOut } = auth

configureSession(async () => {
  const { data } = await auth.getSession()
  if (!data) await auth.signIn.anonymous()
})

export const useUser = () => {
  const { data, error, isPending } = useSession()
  return {
    user: data?.user,
    session: data?.session,
    error,
    isPending,
  }
}
