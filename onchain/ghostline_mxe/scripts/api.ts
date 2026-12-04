// Shroud devnet indexer + read-only HTTP API.
//
// Follows the venue program's events (Fill, Liquidation, MarkUpdated) over a websocket, backfills
// gaps from transaction history, keeps them on disk, and serves what a trading UI needs:
//   GET /api/stats    24h change/high/low/volume, open interest by side, trader counts, service health
//   GET /api/candles  ?tf=60|300|900|3600&limit=N  OHLC from on-chain marks, volume from on-chain fills
//   GET /api/trades   ?limit=N  recent fills, labelled order / private stop / public stop / liquidation
//   GET /api/bots     the labelled bot accounts
// Candles older than the first indexed mark come from Coinbase SOL-USD (the relayer's own source)
// and are flagged `ref: true` with zero devnet volume.
import * as anchor from "@anchor-lang/core";
import { Connection, PublicKey } from "@solana/web3.js";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { getMarketAddress, getPaperPerpsProgram } from "./client";

export type Via = "order" | "private-stop" | "public-stop" | "liquidation";
export type FillRec = { t: number; sig: string; trader: string; side: 0 | 1; lots: number; price: number; remaining: number; pnl: number; via: Via };
export type MarkRec = { t: number; price: number };
type LiqRec = { t: number; sig: string; trader: string; badDebt: number };
type Candle = { t: number; o: number; h: number; l: number; c: number; v: number; vb: number; vs: number; n: number; first?: number; ref?: true };

/** Written by the other operator roles so /api/stats can report whether the devnet services are alive. */
export const health = { relayer: 0, keeper: 0, bots: 0, botCount: 0, keeperChecks: 0 };

const DAY = 86_400_000;
const LOTS_PER_SOL = 1_000;
const log = (...args: unknown[]) => console.log(new Date().toISOString().slice(11, 19), "api    ", ...args);

export async function startApi(connection: Connection, opts: { port: number; dataDir: string; pace: number }) {
  const { port, dataDir, pace } = opts;
  mkdirSync(dataDir, { recursive: true });
  const provider = new anchor.AnchorProvider(connection, new anchor.Wallet(anchor.web3.Keypair.generate()), { commitment: "confirmed" });
  const venue = getPaperPerpsProgram(provider);
  const market = getMarketAddress(venue.programId);
  const parser = new anchor.EventParser(venue.programId, new anchor.BorshCoder(venue.idl));

  const files = { fills: join(dataDir, "fills.jsonl"), marks: join(dataDir, "marks.jsonl"), liqs: join(dataDir, "liquidations.jsonl"), cursor: join(dataDir, "cursor.json"), done: join(dataDir, "processed.txt") };
  const load = <T,>(path: string): T[] => existsSync(path)
    ? readFileSync(path, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as T)
    : [];
  const horizon = Date.now() - 7 * DAY;
  // Files are in arrival order (live events interleave with backfilled history), so sort on load.
  const byTime = (a: { t: number }, b: { t: number }) => a.t - b.t;
  const fills = load<FillRec>(files.fills).filter((f) => f.t > horizon).sort(byTime);
  const marks = [...new Map(load<MarkRec>(files.marks).filter((m) => m.t > horizon).map((m) => [m.t, m])).values()].sort(byTime);
  const liqs = load<LiqRec>(files.liqs).filter((l) => l.t > horizon).sort(byTime);
  const seen = new Set<string>([...fills.map((f) => f.sig), ...liqs.map((l) => l.sig)]);
  // Every transaction already read, so a restart mid-backfill does not fetch it again.
  const seenTx = new Set<string>(existsSync(files.done) ? readFileSync(files.done, "utf8").split("\n").filter(Boolean) : []);
  const markTimes = new Set(marks.map((m) => m.t));
  let newest: string | undefined = existsSync(files.cursor) ? JSON.parse(readFileSync(files.cursor, "utf8")).sig : undefined;
  const startedAt = Date.now();
  log(`loaded ${fills.length} fills, ${marks.length} marks from ${dataDir}`);

  const insertSorted = <T extends { t: number }>(list: T[], rec: T) => {
    let i = list.length;
    while (i > 0 && list[i - 1].t > rec.t) i--;
    list.splice(i, 0, rec);
  };

  /** Turns one transaction's logs into records. Called for live websocket logs and for backfilled transactions. */
  function ingest(sig: string, logs: string[], t: number) {
    if (seenTx.has(sig)) return;
    seenTx.add(sig);
    appendFileSync(files.done, sig + "\n");
    const text = logs.join("\n");
    const via: Via = text.includes("Instruction: ExecuteFired") ? "private-stop"
      : text.includes("Instruction: CrankNativeStop") ? "public-stop"
      : text.includes("Instruction: Liquidate") ? "liquidation" : "order";
    let index = 0;
    for (const event of parser.parseLogs(logs)) {
      const d = event.data as Record<string, any>;
      const name = event.name.toLowerCase();
      if (name === "markupdated") {
        if (d.market.toBase58() !== market.toBase58()) continue;
        const rec = { t: Number(d.publishTs) * 1000, price: Number(d.newMark) };
        if (markTimes.has(rec.t)) continue;
        markTimes.add(rec.t);
        insertSorted(marks, rec);
        appendFileSync(files.marks, JSON.stringify(rec) + "\n");
      } else if (name === "fill") {
        const key = `${sig}:${index++}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const rec: FillRec = {
          t, sig: key, trader: d.trader.toBase58(), side: Number(d.side) as 0 | 1, lots: Number(d.lots), price: Number(d.price),
          remaining: Number(d.remainingBaseLots), pnl: Number(d.realizedPnl), via,
        };
        insertSorted(fills, rec);
        appendFileSync(files.fills, JSON.stringify(rec) + "\n");
      } else if (name === "liquidation") {
        if (d.market.toBase58() !== market.toBase58() || seen.has(sig)) continue;
        seen.add(sig);
        const rec = { t, sig, trader: d.trader.toBase58(), badDebt: Number(d.badDebt) };
        insertSorted(liqs, rec);
        appendFileSync(files.liqs, JSON.stringify(rec) + "\n");
      }
    }
  }

  /** Pulls signatures newer than the cursor (or the latest `cap` on first run) and ingests them oldest first. */
  async function backfill(cap: number) {
    const sigs: { signature: string; blockTime?: number | null; err: unknown }[] = [];
    let before: string | undefined;
    while (sigs.length < cap) {
      const page = await connection.getSignaturesForAddress(market, { before, until: newest, limit: Math.min(1000, cap - sigs.length) }, "confirmed");
      sigs.push(...page);
      if (page.length < 1000) break;
      before = page[page.length - 1].signature;
    }
    const todo = sigs.filter((s) => !s.err && !seenTx.has(s.signature)).reverse();
    if (todo.length > 20) log(`backfilling ${todo.length} transactions`);
    for (const s of todo) {
      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          const tx = await connection.getTransaction(s.signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
          if (tx?.meta?.logMessages) ingest(s.signature, tx.meta.logMessages, (tx.blockTime ?? s.blockTime ?? Date.now() / 1000) * 1000);
          break;
        } catch {
          await delay(1_500 * (attempt + 1));
        }
      }
      await delay(400 * pace);
    }
    if (sigs.length) {
      newest = sigs[0].signature;
      writeFileSync(files.cursor, JSON.stringify({ sig: newest }));
    }
  }

  // Trader accounts: open interest by side and owner lookup, refreshed every 30s.
  let traders: { address: string; authority: string; lots: number; volume: number }[] = [];
  let marketState: { mark: number; insurance: number; badDebt: number; halfSpreadBps: number } | null = null;
  async function refreshAccounts() {
    try {
      const [m, all] = await Promise.all([
        venue.account.market.fetch(market),
        venue.account.trader.all([{ memcmp: { offset: 8 + 64, bytes: market.toBase58() } }]),
      ]);
      marketState = { mark: m.markPrice.toNumber(), insurance: m.insurance.toNumber(), badDebt: m.badDebt.toNumber(), halfSpreadBps: m.halfSpreadBps };
      traders = all.map(({ publicKey, account: a }) => ({
        address: publicKey.toBase58(), authority: a.authority.toBase58(), lots: a.baseLots.toNumber(), volume: a.volumeQuote.toNumber(),
      }));
    } catch (e) {
      log("account refresh failed", String((e as Error).message ?? e).slice(0, 100));
    }
  }

  // Reference candles (Coinbase SOL-USD) for the period before indexed marks exist.
  const refCache = new Map<number, { at: number; candles: Candle[] }>();
  async function reference(tf: number): Promise<Candle[]> {
    const cached = refCache.get(tf);
    if (cached && Date.now() - cached.at < 60_000) return cached.candles;
    try {
      const r = await fetch(`https://api.exchange.coinbase.com/products/SOL-USD/candles?granularity=${tf}`, { signal: AbortSignal.timeout(5_000) });
      const rows = (await r.json()) as number[][];
      const candles = rows.map(([t, l, h, o, c]) => ({ t, o: o * 1e6, h: h * 1e6, l: l * 1e6, c: c * 1e6, v: 0, vb: 0, vs: 0, n: 0, ref: true as const }))
        .sort((a, b) => a.t - b.t);
      refCache.set(tf, { at: Date.now(), candles });
      return candles;
    } catch {
      return cached?.candles ?? [];
    }
  }

  const notional = (f: FillRec) => (f.lots / LOTS_PER_SOL) * (f.price / 1e6);

  async function candles(tf: number, limit: number): Promise<Candle[]> {
    const ms = tf * 1000;
    const now = Date.now();
    const from = Math.floor((now - limit * ms) / ms) * ms;
    const byBucket = new Map<number, Candle>();
    let prev: MarkRec | undefined;
    for (const m of marks) {
      if (m.t < from) { prev = m; continue; }
      const b = Math.floor(m.t / ms) * ms;
      const c = byBucket.get(b);
      if (!c) {
        const open = prev && m.t - prev.t <= 5 * ms ? prev.price : m.price;
        byBucket.set(b, { t: b / 1000, o: open, h: Math.max(open, m.price), l: Math.min(open, m.price), c: m.price, first: m.price, v: 0, vb: 0, vs: 0, n: 0 });
      }
      else { c.h = Math.max(c.h, m.price); c.l = Math.min(c.l, m.price); c.c = m.price; }
      prev = m;
    }
    // Continuous series: flat candles where no mark landed in a bucket.
    const firstIndexed = marks.find((m) => m.t >= from)?.t;
    const out: Candle[] = [];
    if (firstIndexed !== undefined) {
      let last: Candle | undefined;
      for (let b = Math.floor(firstIndexed / ms) * ms; b <= now; b += ms) {
        const c = byBucket.get(b) ?? (last ? { t: b / 1000, o: last.c, h: last.c, l: last.c, c: last.c, v: 0, vb: 0, vs: 0, n: 0 } : undefined);
        if (c) { out.push(c); last = c; }
      }
    }
    // Where no on-chain mark landed for over five minutes (relayer down, or history not yet backfilled), show the
    // reference candle rather than a flat line that pretends the price stood still.
    const refByT = new Map((await reference(tf)).map((c) => [c.t, c]));
    let lastMarkAt = -Infinity;
    for (let i = 0; i < out.length; i++) {
      if (byBucket.has(out[i].t * 1000)) { lastMarkAt = out[i].t * 1000; continue; }
      const ref = refByT.get(out[i].t);
      if (ref && out[i].t * 1000 - lastMarkAt > 5 * 60_000) out[i] = { ...ref };
    }
    const index = new Map(out.map((c) => [c.t, c]));
    for (const f of fills) {
      if (f.t < from) continue;
      const c = index.get(Math.floor(f.t / ms) * ms / 1000);
      if (!c) continue;
      const v = notional(f);
      c.v += v; c.n += 1;
      if (f.side === 0) c.vb += v; else c.vs += v;
    }
    const firstT = out[0]?.t ?? Infinity;
    const refs = (await reference(tf)).filter((c) => c.t < firstT && c.t * 1000 >= from);
    return [...refs, ...out].slice(-limit);
  }

  function botRegistry(): { owner: string; trader: string; name: string; strategy: string }[] {
    const path = join(dataDir, "bots.json");
    try { return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")).bots : []; } catch { return []; }
  }

  function stats() {
    const now = Date.now();
    const day = marks.filter((m) => m.t >= now - DAY);
    const dayFills = fills.filter((f) => f.t >= now - DAY);
    const bots = new Set(botRegistry().map((b) => b.trader));
    const first = day[0]?.price ?? refCache.get(3600)?.candles.find((c) => c.t * 1000 >= now - DAY)?.o ?? null;
    const mark = marketState?.mark ?? marks[marks.length - 1]?.price ?? null;
    const prices = day.map((m) => m.price);
    return {
      market: market.toBase58(),
      mark,
      open24h: first,
      change24h: first && mark ? (mark - first) / first : null,
      high24h: prices.length ? Math.max(...prices) : null,
      low24h: prices.length ? Math.min(...prices) : null,
      volume24h: dayFills.reduce((s, f) => s + notional(f), 0),
      botVolume24h: dayFills.filter((f) => bots.has(f.trader)).reduce((s, f) => s + notional(f), 0),
      trades24h: dayFills.length,
      privateStopFills24h: dayFills.filter((f) => f.via === "private-stop").length,
      liquidations24h: liqs.filter((l) => l.t >= now - DAY).length,
      openInterest: {
        long: traders.filter((t) => t.lots > 0).reduce((s, t) => s + t.lots, 0) / LOTS_PER_SOL,
        short: traders.filter((t) => t.lots < 0).reduce((s, t) => s - t.lots, 0) / LOTS_PER_SOL,
      },
      traders: traders.length,
      activeTraders24h: new Set(dayFills.map((f) => f.trader)).size,
      insurance: marketState?.insurance ?? null,
      badDebt: marketState?.badDebt ?? null,
      halfSpreadBps: marketState?.halfSpreadBps ?? null,
      indexedSince: marks[0]?.t ?? startedAt,
      services: { ...health, now, indexer: startedAt },
    };
  }

  function trades(limit: number) {
    const owners = new Map(traders.map((t) => [t.address, t.authority]));
    const names = new Map(botRegistry().map((b) => [b.trader, b.name]));
    return fills.slice(-limit).reverse().map((f) => ({
      t: f.t, sig: f.sig.split(":")[0], trader: f.trader, owner: owners.get(f.trader) ?? null, bot: names.get(f.trader) ?? null,
      side: f.side === 0 ? "buy" : "sell", size: f.lots / LOTS_PER_SOL, price: f.price, notional: notional(f), pnl: f.pnl,
      via: f.via, closes: Math.abs(f.remaining) < Math.abs(f.remaining + (f.side === 0 ? -f.lots : f.lots)),
    }));
  }

  // HTTP
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    const send = (status: number, body: unknown, maxAge = 2) => {
      res.writeHead(status, {
        "content-type": "application/json", "access-control-allow-origin": "*",
        "cache-control": `public, max-age=${maxAge}`,
      });
      res.end(JSON.stringify(body));
    };
    const int = (name: string, def: number, max: number) => Math.max(1, Math.min(max, Number(url.searchParams.get(name) ?? def) || def));
    try {
      switch (url.pathname.replace(/\/+$/, "")) {
        case "/api/stats": return send(200, stats());
        case "/api/candles": {
          const tf = [60, 300, 900, 3600].includes(Number(url.searchParams.get("tf"))) ? Number(url.searchParams.get("tf")) : 60;
          return send(200, { tf, candles: await candles(tf, int("limit", 300, 1000)) });
        }
        case "/api/trades": return send(200, { trades: trades(int("limit", 60, 300)) });
        case "/api/bots": return send(200, { note: "Shroud devnet trading bots. Activity is automated and labelled in the app.", bots: botRegistry() }, 30);
        case "/api/health": return send(200, { ok: true, ...health, now: Date.now() }, 0);
        default: return send(404, { error: "not found" });
      }
    } catch (e) {
      return send(500, { error: String((e as Error).message ?? e) });
    }
  });
  server.listen(port, () => log(`listening on :${port}`));

  // Live events, then catch up, then keep filling websocket gaps.
  connection.onLogs(venue.programId, ({ signature, logs, err }) => {
    if (!err) ingest(signature, logs, Date.now());
  }, "confirmed");
  await refreshAccounts();
  void (async () => {
    try { await backfill(newest ? 5_000 : 2_500); } catch (e) { log("backfill failed", String(e).slice(0, 120)); }
    for (;;) {
      await delay(45_000);
      try { await backfill(400); } catch { /* next round */ }
    }
  })();
  for (;;) {
    await delay(30_000);
    await refreshAccounts();
  }
}
