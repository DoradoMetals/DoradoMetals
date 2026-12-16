import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import * as client from '../index'
import { keys } from '../keys'
import { useTrackCancelledLabel } from './queries'

const SHIPMENT = '00000000-0000-4000-8000-0000000005a1'
const LABEL = '00000000-0000-4000-8000-0000000000c1'
const ORDER = '00000000-0000-4000-8000-00000000000a'

const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } })

const wrapperFor = (queryClient: QueryClient) =>
  function Wrapper({ children }: { children: ReactNode }) {
    return createElement(QueryClientProvider, { client: queryClient }, children)
  }

const respond = (body: unknown = {}, status = 200) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status }))

type Call = [string, { method: string; body?: unknown }]

const callOf = (mock: ReturnType<typeof vi.fn>, index = 0) => {
  const [url, init] = mock.mock.calls[index] as unknown as Call
  return {
    url: String(url),
    method: init.method,
    body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body,
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the package entry', () => {
  it('exports the cancelled label tracking call', () => {
    expect(typeof client.useTrackCancelledLabel).toBe('function')
  })
})

describe('tracking a cancelled label', () => {
  it('posts to the tracking path of that label on that shipment, with no body fields', async () => {
    const fetchMock = respond({})
    vi.stubGlobal('fetch', fetchMock)
    const result = renderHook(() => useTrackCancelledLabel(SHIPMENT), {
      wrapper: wrapperFor(newClient()),
    })
    await result.result.current.mutateAsync(LABEL)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const { url, method, body } = callOf(fetchMock)
    expect(method).toBe('POST')
    expect(url).toBe(`/shipments/${SHIPMENT}/cancelled_labels/${LABEL}/tracking`)
    expect(body ?? {}).toEqual({})
  })

  it('rejects with the API status', async () => {
    vi.stubGlobal('fetch', respond({ message: 'no such cancelled label' }, 404))
    const result = renderHook(() => useTrackCancelledLabel(SHIPMENT), {
      wrapper: wrapperFor(newClient()),
    })
    await expect(result.result.current.mutateAsync(LABEL)).rejects.toMatchObject({
      status: 404,
      message: 'no such cancelled label',
    })
  })

  it("refreshes the shipment and the order's shipments", async () => {
    vi.stubGlobal('fetch', respond({}))
    const queryClient = newClient()
    queryClient.setQueryData([...keys.shipping.tracking(SHIPMENT)], [])
    queryClient.setQueryData([...keys.orders.shipments(ORDER)], [])
    const result = renderHook(() => useTrackCancelledLabel(SHIPMENT), {
      wrapper: wrapperFor(queryClient),
    })
    await result.result.current.mutateAsync(LABEL)
    await waitFor(() => {
      expect(queryClient.getQueryState([...keys.shipping.tracking(SHIPMENT)])?.isInvalidated).toBe(
        true
      )
      expect(queryClient.getQueryState([...keys.orders.shipments(ORDER)])?.isInvalidated).toBe(true)
    })
  })
})
