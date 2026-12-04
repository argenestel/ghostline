import type { ConnectionConfig } from '@solana/web3.js'

import { RPC_FALLBACK_URL, RPC_URL } from './config'

const FALLBACK_FOR_MS = 60_000
let fallbackUntil = 0

/**
 * Sends JSON-RPC calls to RPC_URL. When it rate-limits (429) or is unreachable, the same call is retried on
 * RPC_FALLBACK_URL, which then serves every call for a minute before the primary is tried again.
 */
const fetchWithFallback: typeof fetch = async (input, init) => {
  if (!RPC_FALLBACK_URL) return fetch(input, init)
  if (Date.now() < fallbackUntil) return fetch(RPC_FALLBACK_URL, init)
  try {
    const response = await fetch(input, init)
    if (response.status !== 429) return response
  } catch (e) {
    if (init?.signal?.aborted) throw e
  }
  fallbackUntil = Date.now() + FALLBACK_FOR_MS
  return fetch(RPC_FALLBACK_URL, init)
}

export const CONNECTION_CONFIG: ConnectionConfig = {
  commitment: 'confirmed',
  disableRetryOnRateLimit: true,
  ...(RPC_FALLBACK_URL && RPC_FALLBACK_URL !== RPC_URL ? { fetch: fetchWithFallback } : {}),
}
