import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { keys } from '../keys'
import { useLocations } from './queries'

const ORGANIZATION = '00000000-0000-4000-8000-0000000000a1'

const wrapperFor = (client: QueryClient) =>
  function Wrapper({ children }: { children: ReactNode }) {
    return createElement(QueryClientProvider, { client }, children)
  }

const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } })

const respond = (body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status: 200 }))

const urlOf = (fetchMock: ReturnType<typeof respond>, call = 0) =>
  new URL(String((fetchMock.mock.calls[call] as unknown[])[0]), 'http://api.test')

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('useLocations', () => {
  it('reads the locations with no organization_id when none is given', async () => {
    const fetchMock = respond([])
    vi.stubGlobal('fetch', fetchMock)
    const hook = renderHook(() => useLocations(), { wrapper: wrapperFor(newClient()) })
    await waitFor(() => expect(hook.result.current.isSuccess).toBe(true))

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const url = urlOf(fetchMock)
    expect(url.pathname.endsWith('/locations')).toBe(true)
    expect(url.search).toBe('')
    expect(hook.result.current.data).toEqual([])
  })

  it('reads the locations with no organization_id when null is given', async () => {
    const fetchMock = respond([])
    vi.stubGlobal('fetch', fetchMock)
    const hook = renderHook(() => useLocations({ organization_id: null }), {
      wrapper: wrapperFor(newClient()),
    })
    await waitFor(() => expect(hook.result.current.isSuccess).toBe(true))

    expect(urlOf(fetchMock).search).toBe('')
  })

  it('names the organization_id when one is given', async () => {
    const fetchMock = respond([])
    vi.stubGlobal('fetch', fetchMock)
    const hook = renderHook(() => useLocations({ organization_id: ORGANIZATION }), {
      wrapper: wrapperFor(newClient()),
    })
    await waitFor(() => expect(hook.result.current.isSuccess).toBe(true))

    expect(urlOf(fetchMock).searchParams.get('organization_id')).toBe(ORGANIZATION)
  })

  it('keeps one cache entry for the unnarrowed list and one per organization', () => {
    expect(keys.places.locations()).toEqual(['places', 'locations', null])
    expect(keys.places.locations(ORGANIZATION)).toEqual(['places', 'locations', ORGANIZATION])
  })
})
