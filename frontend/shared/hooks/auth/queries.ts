'use client'

import { useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { useQueryCache } from '@dorado/client'
import { useAsyncAction } from '@/shared/hooks/useAsyncAction'

import { auth, signIn, signOut, useUser } from '@/shared/hooks/auth/authClient'
import { forgetSession } from '@dorado/client'

const clearClientState = () => {
  forgetSession()
  localStorage.removeItem('dorado_checkout_items')
  localStorage.removeItem('purchase-order-checkout')
  localStorage.removeItem('sales-order-checkout')
}

export const useGetSession = () => {
  const { user, session, error, isPending } = useUser()
  const retry = useCallback(() => auth.$store.notify('$sessionSignal'), [])
  return { user, session, error, isPending, retry }
}

export const useAdoptSession = () => {
  const { clear } = useQueryCache()
  return useCallback(() => {
    forgetSession()
    clear()
    auth.$store.notify('$sessionSignal')
  }, [clear])
}

export const useSignOut = () => {
  const router = useRouter()
  const { removeAll } = useQueryCache()

  return useAsyncAction(
    async () => {
      await signOut()
    },
    {
      onSuccess: () => {
        clearClientState()
        removeAll()
        router.replace('/')
      },
    }
  )
}

export const useGoogleSignIn = () => {
  const router = useRouter()
  const { clear } = useQueryCache()

  return useAsyncAction(
    async () => {
      try {
        return await signIn.social({
          provider: 'google',
          callbackURL: process.env.NEXT_PUBLIC_FRONTEND_URL,
        })
      } finally {
        forgetSession()
        clear()
      }
    },
    { onSuccess: () => router.replace('/') }
  )
}
