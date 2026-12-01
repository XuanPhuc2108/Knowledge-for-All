import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

interface VercelConfig {
  headers: Array<{
    source: string
    headers: Array<{ key: string; value: string }>
  }>
  rewrites: Array<{
    source: string
    destination: string
    has?: Array<{ type: string; key: string; value: string }>
  }>
}

interface FetchEventLike {
  request: Request
  respondWith: (response: Promise<Response>) => void
  waitUntil: (promise: Promise<unknown>) => void
}

type WorkerListener = (event: unknown) => void

async function createWorkerHarness(fetchResponse: (request: Request) => Promise<Response>) {
  const listeners = new Map<string, WorkerListener>()
  const storedResponses = new Map<string, Response>()
  const cacheNames = new Set([
    'knowledge-for-all-shell-v2',
    'knowledge-for-all-shell-v3',
  ])
  const deletedCacheNames: string[] = []
  let cacheLookupCount = 0
  const cache = {
    async addAll() {},
    async put(request: Request, response: Response) {
      storedResponses.set(request.url, response)
    },
  }
  const cachesApi = {
    async open(name: string) {
      cacheNames.add(name)
      return cache
    },
    async match(request: Request | string) {
      cacheLookupCount += 1
      const key = typeof request === 'string' ? new URL(request, 'https://booki.test').href : request.url
      return storedResponses.get(key) ?? null
    },
    async keys() {
      return [...cacheNames]
    },
    async delete(name: string) {
      deletedCacheNames.push(name)
      cacheNames.delete(name)
      return true
    },
  }
  const self = {
    location: new URL('https://booki.test/'),
    clients: { async claim() {} },
    addEventListener(type: string, listener: WorkerListener) {
      listeners.set(type, listener)
    },
    async skipWaiting() {},
  }

  const serviceWorker = await readFile(new URL('../public/sw.js', import.meta.url), 'utf8')
  runInNewContext(serviceWorker, { self, caches: cachesApi, fetch: fetchResponse, URL })

  return {
    storedResponses,
    cacheNames,
    deletedCacheNames,
    get cacheLookupCount() {
      return cacheLookupCount
    },
    async activate() {
      const listener = listeners.get('activate')
      assert.ok(listener, 'service worker activate listener is registered')

      let activationPromise: Promise<unknown> | undefined
      listener({
        waitUntil(promise: Promise<unknown>) {
          activationPromise = promise
        },
      })
      assert.ok(activationPromise, 'service worker extends its activation lifetime')
      await activationPromise
    },
    async dispatchFetch(request: Request) {
      const listener = listeners.get('fetch')
      assert.ok(listener, 'service worker fetch listener is registered')

      const waitUntilPromises: Promise<unknown>[] = []
      let responsePromise: Promise<Response> | undefined
      const event: FetchEventLike = {
        request,
        respondWith(response) {
          responsePromise = response
        },
        waitUntil(promise) {
          waitUntilPromises.push(promise)
        },
      }

      listener(event)
      assert.ok(responsePromise, 'service worker handles this request')
      const response = await responsePromise
      await Promise.all(waitUntilPromises)
      return response
    },
  }
}

test('Vercel only rewrites HTML navigations and revalidates the service worker', async () => {
  const config = JSON.parse(
    await readFile(new URL('../vercel.json', import.meta.url), 'utf8'),
  ) as VercelConfig
  const rewrite = config.rewrites.find(({ destination }) => destination === '/index.html')
  const condition = rewrite?.has?.find(({ key }) => key.toLowerCase() === 'accept')
  const serviceWorkerHeader = config.headers.find(({ source }) => source === '/sw.js')
    ?.headers.find(({ key }) => key.toLowerCase() === 'cache-control')

  assert.equal(rewrite?.source, '/(.*)')
  assert.equal(condition?.type, 'header')
  assert.match(condition?.value ?? '', /text\/html/i)
  assert.equal(new RegExp(condition?.value ?? '').test('text/html,application/xhtml+xml'), true)
  assert.equal(new RegExp(condition?.value ?? '').test('text/css,*/*;q=0.1'), false)
  assert.equal(serviceWorkerHeader?.value, 'public, max-age=0, must-revalidate')
})

test('service worker does not cache an HTML fallback returned for a CSS asset', async () => {
  const harness = await createWorkerHarness(async () =>
    new Response('<!doctype html><html></html>', {
      headers: { 'content-type': 'text/html; charset=utf-8' },
    }),
  )

  const response = await harness.dispatchFetch(new Request('https://booki.test/assets/missing.css'))

  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type') ?? '', /^text\/html/i)
  assert.equal(harness.storedResponses.size, 0)
})

test('service worker caches a stylesheet only when its response has CSS MIME type', async () => {
  const harness = await createWorkerHarness(async () =>
    new Response('body { color: black; }', {
      headers: { 'content-type': 'text/css; charset=utf-8' },
    }),
  )

  await harness.dispatchFetch(new Request('https://booki.test/assets/index-abc.css'))

  assert.equal(harness.storedResponses.size, 1)
  assert.match(
    harness.storedResponses.get('https://booki.test/assets/index-abc.css')?.headers.get('content-type') ?? '',
    /^text\/css/i,
  )
})

test('service worker activation deletes old caches while preserving v3', async () => {
  const harness = await createWorkerHarness(async () => new Response())

  await harness.activate()

  assert.deepEqual(harness.deletedCacheNames, ['knowledge-for-all-shell-v2'])
  assert.deepEqual([...harness.cacheNames], ['knowledge-for-all-shell-v3'])
})

test('service worker does not serve a cached app shell when a route navigation is offline', async () => {
  const harness = await createWorkerHarness(async () => {
    throw new TypeError('Network unavailable')
  })
  harness.storedResponses.set(
    'https://booki.test/',
    new Response('<!doctype html><html></html>', {
      headers: { 'content-type': 'text/html' },
    }),
  )

  const request = new Request('https://booki.test/app/moderation')
  Object.defineProperty(request, 'mode', { value: 'navigate' })

  await assert.rejects(harness.dispatchFetch(request), /Network unavailable/)
  assert.equal(harness.cacheLookupCount, 0)
})
