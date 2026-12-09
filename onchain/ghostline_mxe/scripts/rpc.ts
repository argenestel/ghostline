import { Commitment, Connection, ConnectionConfig } from "@solana/web3.js";

const COOL_FOR_MS = 60_000;
const ROTATE_MS = Number(process.env.RPC_ROTATE_MS ?? 30_000);
const TIMEOUT_MS = Number(process.env.RPC_TIMEOUT_MS ?? 20_000);

/** `RPC_URL` may list several endpoints, comma-separated: they share the load in turns. */
export function rpcList(value: string): string[] {
  return value.split(",").map((s) => s.trim()).filter(Boolean);
}

export const rpcHosts = (value: string) => rpcList(value).map((u) => new URL(u).host).join(", ");

/** Which primary serves now: the slot's turn, skipping endpoints that are cooling down. Null when all are. */
export function pickPrimary(primaries: string[], coolUntil: Map<string, number>, now: number, rotateMs = ROTATE_MS): string | null {
  const start = Math.floor(now / rotateMs) % primaries.length;
  for (let i = 0; i < primaries.length; i++) {
    const url = primaries[(start + i) % primaries.length];
    if ((coolUntil.get(url) ?? 0) <= now) return url;
  }
  return null;
}

/**
 * A Connection over one or more primary endpoints (`RPC_URL`, comma-separated) and RPC_FALLBACK_URL.
 * - Primaries take turns in time slices of RPC_ROTATE_MS (30 s), so a burst of related calls (blockhash, send,
 *   confirm) stays on one provider while the load is shared over time.
 * - A primary that rate-limits (429), times out or is unreachable cools down for a minute; the call is retried on
 *   the next primary, and on the fallback once every primary is cooling down.
 * - Calls a primary refuses as unsupported by its plan (e.g. getProgramAccounts on a free tier) go to the fallback,
 *   for that call only.
 * Subscriptions (logs, signatures) go to RPC_WS_URL when set: some providers serve HTTP well but not logsSubscribe.
 */
export function connectionWithFallback(
  primary: string,
  config: Commitment | ConnectionConfig = "confirmed",
  fallback = process.env.RPC_FALLBACK_URL,
): Connection {
  const ws = process.env.RPC_WS_URL;
  const base: ConnectionConfig = { ...(typeof config === "string" ? { commitment: config } : config), ...(ws ? { wsEndpoint: ws } : {}) };
  const primaries = rpcList(primary);
  if (!primaries.length) throw new Error("RPC_URL is empty");
  if (primaries.length === 1 && (!fallback || fallback === primaries[0])) return new Connection(primaries[0], base);
  const coolUntil = new Map<string, number>();
  const cool = (url: string) => {
    if ((coolUntil.get(url) ?? 0) <= Date.now()) console.warn(`[rpc] ${new URL(url).host} rate-limited or down; skipping it for ${COOL_FOR_MS / 1000}s`);
    coolUntil.set(url, Date.now() + COOL_FOR_MS);
  };
  const toFallback = (init?: RequestInit) => {
    if (!fallback) throw new Error("every RPC endpoint is rate-limited or down");
    return fetch(fallback, init);
  };
  const rotatingFetch: typeof fetch = async (_input, init) => {
    for (;;) {
      const url = pickPrimary(primaries, coolUntil, Date.now());
      if (!url) return toFallback(init);
      try {
        const signal = init?.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(TIMEOUT_MS)]) : AbortSignal.timeout(TIMEOUT_MS);
        const response = await fetch(url, { ...init, signal });
        if (response.status === 400 || response.status === 403) {
          const body = await response.clone().text().catch(() => "");
          if (fallback && /not available|not supported|-32601|method not found/i.test(body)) return fetch(fallback, init);
          return response;
        }
        if (response.status !== 429 && response.status < 500) return response;
      } catch (e) {
        if (init?.signal?.aborted) throw e;
      }
      cool(url);
    }
  };
  return new Connection(primaries[0], { ...base, fetch: rotatingFetch as ConnectionConfig["fetch"] });
}
