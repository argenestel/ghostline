import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { isIP, SocketAddress } from "node:net";

export function clientIp(req: IncomingMessage, proxyToken: string | undefined) {
  const token = proxyToken?.trim();
  let raw = req.socket.remoteAddress;
  if (token) {
    const supplied = req.headers["x-shroud-starter-proxy"];
    const forwarded = req.headers["x-forwarded-for"];
    const first = typeof forwarded === "string" ? forwarded.split(",")[0].trim() : undefined;
    // The Funnel is public. Never fall back to its loopback socket when proxy auth is enabled.
    if (typeof supplied !== "string" || Buffer.byteLength(supplied) !== Buffer.byteLength(token)
      || !timingSafeEqual(Buffer.from(supplied), Buffer.from(token)) || !first || !isIP(first) || first.includes("%")) return null;
    raw = first;
  }
  if (!raw || !isIP(raw)) return "unknown";
  if (isIP(raw) === 4) return raw;
  const address = new SocketAddress({ address: raw.split("%")[0], family: "ipv6" }).address;
  const mapped = address.match(/^::ffff:(.+)$/)?.[1];
  if (mapped && isIP(mapped) === 4) return mapped;
  const [left, right] = address.split("::");
  const head = left ? left.split(":") : [];
  if (right !== undefined) {
    const tail = right ? right.split(":") : [];
    head.push(...Array<string>(8 - head.length - tail.length).fill("0"), ...tail);
  }
  return `${head.slice(0, 4).join(":")}::/64`;
}

export class StarterBodyTimeout extends Error {}

export async function readStarterWallet(req: IncomingMessage, timeoutMs = 5_000): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  // Use an absolute timer so a continuously trickling body doesn't hold the request open.
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      req.off("data", data).off("end", end).off("close", close).off("error", close);
    };
    const finish = (wallet?: unknown) => { cleanup(); resolve(wallet); };
    const close = () => finish();
    const end = () => {
      let wallet: unknown;
      try { wallet = JSON.parse(Buffer.concat(chunks).toString("utf8"))?.wallet; } catch { /* invalid JSON */ }
      finish(wallet);
    };
    const data = (chunk: Buffer) => {
      size += chunk.length;
      if (size > 1024) return finish();
      chunks.push(chunk);
    };
    const timer = setTimeout(() => { cleanup(); reject(new StarterBodyTimeout()); }, timeoutMs);
    req.on("data", data).once("end", end).once("close", close).once("error", close);
  });
}
