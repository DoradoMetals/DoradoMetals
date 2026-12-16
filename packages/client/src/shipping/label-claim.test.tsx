import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import * as client from '../index'
import * as shipping from './queries'

const SHIPMENT = '00000000-0000-4000-8000-0000000005a1'
const ORDER = '00000000-0000-4000-8000-00000000000a'
const ROW = { id: SHIPMENT, shipping_status: null, tracking_number: null }

type Release = (orderId: string) => {
  mutateAsync: (shipment_id: string) => Promise<unknown>
}

const releaseNames = (entries: object) =>
  Object.keys(entries).filter((name) => /release/i.test(name))

const releaseCall = (): Release => {
  const [name] = releaseNames(shipping)
  if (!name) throw new Error('the client exports no release call')
  return (shipping as unknown as Record<string, Release>)[name]!
}

const wrapper = ({ children }: { children: ReactNode }) =>
  createElement(
    QueryClientProvider,
    { client: new QueryClient({ defaultOptions: { queries: { retry: false } } }) },
    children
  )

const respond = (body: unknown, status = 200) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status }))

type Call = [string, { method: string; body?: unknown }]

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the package entry', () => {
  it('exports one release call beside the label buy', () => {
    expect(typeof client.useBuyLabel).toBe('function')
    expect(releaseNames(shipping)).toHaveLength(1)
    expect(releaseNames(client)).toEqual(releaseNames(shipping))
  })
})

describe('releasing the label claim of a shipment', () => {
  it('posts to the release path of that shipment with no body and resolves with the shipment row', async () => {
    const fetchMock = respond(ROW)
    vi.stubGlobal('fetch', fetchMock)
    const useRelease = releaseCall()
    const result = renderHook(() => useRelease(ORDER), { wrapper })

    await expect(result.result.current.mutateAsync(SHIPMENT)).resolves.toEqual(ROW)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as Call
    expect(init.method).toBe('POST')
    expect(String(url)).toBe(`/shipments/${SHIPMENT}/label/release`)
    expect(init.body).toBeUndefined()
  })

  it('rejects with the API status when there is no claim to release', async () => {
    vi.stubGlobal('fetch', respond({ message: 'shipment has no claim' }, 409))
    const useRelease = releaseCall()
    const result = renderHook(() => useRelease(ORDER), { wrapper })

    await expect(result.result.current.mutateAsync(SHIPMENT)).rejects.toMatchObject({
      status: 409,
      message: 'shipment has no claim',
    })
  })
})
