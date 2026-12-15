import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import * as client from '../index'
import { keys } from '../keys'
import {
  downloadOrderImport,
  orderImportUrl,
  useSendOrderImport,
  useShareOrderImport,
} from './queries'

const A = '00000000-0000-4000-8000-00000000000a'
const IMPORT = '00000000-0000-4000-8000-0000000000c1'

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
  it('exports the import share, send and download calls', () => {
    expect(typeof client.useShareOrderImport).toBe('function')
    expect(typeof client.useSendOrderImport).toBe('function')
    expect(typeof client.orderImportUrl).toBe('function')
    expect(typeof client.downloadOrderImport).toBe('function')
  })
})

describe('order import calls', () => {
  it.each([true, false])(
    'share with shared %s patches the import with that flag alone',
    async (shared) => {
      const fetchMock = respond({})
      vi.stubGlobal('fetch', fetchMock)
      const result = renderHook(() => useShareOrderImport(A), { wrapper: wrapperFor(newClient()) })
      await result.result.current.mutateAsync({ pdf_id: IMPORT, shared })
      const { url, method, body } = callOf(fetchMock)
      expect(method).toBe('PATCH')
      expect(url).toBe(`/orders/${A}/imports/${IMPORT}`)
      expect(body).toEqual({ shared })
      expect(Object.keys(body)).toEqual(['shared'])
    }
  )

  it('send posts to the send path of the import', async () => {
    const fetchMock = respond({})
    vi.stubGlobal('fetch', fetchMock)
    const result = renderHook(() => useSendOrderImport(A), { wrapper: wrapperFor(newClient()) })
    await result.result.current.mutateAsync(IMPORT)
    const { url, method } = callOf(fetchMock)
    expect(method).toBe('POST')
    expect(url).toBe(`/orders/${A}/imports/${IMPORT}/send`)
  })

  it('download builds the url and fetches the bytes as a blob', async () => {
    expect(orderImportUrl(A, IMPORT)).toBe(`/orders/${A}/imports/${IMPORT}`)
    const fetchMock = vi.fn(async () => new Response('%PDF', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const blob = await downloadOrderImport(A, IMPORT)
    expect(await blob.text()).toBe('%PDF')
    const { url, method } = callOf(fetchMock)
    expect(method).toBe('GET')
    expect(url).toBe(`/orders/${A}/imports/${IMPORT}`)
  })

  it('rejects with the API status', async () => {
    vi.stubGlobal('fetch', respond({ message: 'no such import' }, 404))
    const result = renderHook(() => useShareOrderImport(A), { wrapper: wrapperFor(newClient()) })
    await expect(
      result.result.current.mutateAsync({ pdf_id: IMPORT, shared: true })
    ).rejects.toMatchObject({ status: 404, message: 'no such import' })
  })
})

describe('order import invalidations', () => {
  it('share refreshes the document list of the order', async () => {
    vi.stubGlobal('fetch', respond({}))
    const queryClient = newClient()
    const spy = vi.spyOn(queryClient, 'invalidateQueries')
    const result = renderHook(() => useShareOrderImport(A), { wrapper: wrapperFor(queryClient) })
    await result.result.current.mutateAsync({ pdf_id: IMPORT, shared: true })
    await waitFor(() =>
      expect(spy).toHaveBeenCalledWith({ queryKey: [...keys.orders.documents(A)] })
    )
  })

  it('send refreshes the document list of the order', async () => {
    vi.stubGlobal('fetch', respond({}))
    const queryClient = newClient()
    const spy = vi.spyOn(queryClient, 'invalidateQueries')
    const result = renderHook(() => useSendOrderImport(A), { wrapper: wrapperFor(queryClient) })
    await result.result.current.mutateAsync(IMPORT)
    await waitFor(() =>
      expect(spy).toHaveBeenCalledWith({ queryKey: [...keys.orders.documents(A)] })
    )
  })
})
