import { vercelProxyHeaders } from '../server/starter-proxy.mjs'

const MAX_BODY = 2048

export default async function event(req, res) {
  res.setHeader('cache-control', 'no-store')
  const proxyHeaders = vercelProxyHeaders(req)
  if (!proxyHeaders) return res.status(403).json({ error: 'forbidden' })
  if (req.method !== 'POST') {
    res.setHeader('allow', 'POST')
    return res.status(405).json({ error: 'method not allowed' })
  }

  if (Number(req.headers['content-length']) > MAX_BODY) return res.status(413).json({ error: 'event body too large' })
  let body
  try {
    // sendBeacon sends a string as text/plain. Vercel also parses application/json for us.
    const input = req.body
    body = typeof input === 'string' || Buffer.isBuffer(input) ? input : JSON.stringify(input ?? null)
  } catch {
    return res.status(400).json({ error: 'invalid event body' })
  }
  if (Buffer.byteLength(body) > MAX_BODY) return res.status(413).json({ error: 'event body too large' })

  const disconnected = new AbortController()
  const abort = () => disconnected.abort()
  res.once('close', abort)
  try {
    if (res.destroyed) return
    const url = new URL('/api/event', process.env.SHROUD_API || 'https://shroud-api.tail1be00b.ts.net')
    const result = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...proxyHeaders,
      },
      body,
      redirect: 'error',
      signal: AbortSignal.any([disconnected.signal, AbortSignal.timeout(10_000)]),
    })
    if (result.status === 204) return res.status(204).end()
    const retryAfter = result.headers.get('retry-after')
    if (retryAfter) res.setHeader('retry-after', retryAfter)
    return res.status(result.status).json(await result.json())
  } catch {
    if (!res.destroyed) return res.status(503).json({ error: 'analytics unavailable' })
  } finally {
    res.off('close', abort)
  }
}
