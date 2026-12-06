// Shroud Dark activity for the public API: when encrypted orders, account openings, deposits and withdrawals
// happened. That is all the chain shows: order market, side and size are ciphertext. Deposit and withdrawal amounts
// are public token transfers; the vault balance (hidden TVL) and the number of hidden accounts are read directly.
import * as anchor from "@anchor-lang/core";
import { Connection, PublicKey } from "@solana/web3.js";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export type HiddenKind = "order" | "open" | "deposit" | "withdraw" | "claim";
/** `usd`: the vault balance change (public token transfer) for deposits and claims. */
export type HiddenRec = { t: number; sig: string; kind: HiddenKind; signer?: string; usd?: number };

const DAY = 86_400_000;

/** What a Shroud Dark transaction did, from its logs; null for keeper checks, callbacks and admin calls. */
export function classifyDark(logs: string[]): HiddenKind | null {
  const text = logs.join("\n");
  // Callbacks log "Instruction: DarkExecuteV2Callback", which this does not match.
  if (/Instruction: Execute(Session)?\b/.test(text)) return "order";
  if (/Instruction: OpenAccount\b/.test(text)) return "open";
  if (/Instruction: Deposit\b/.test(text)) return "deposit";
  if (/Instruction: Withdraw\b/.test(text)) return "withdraw";
  if (/Instruction: Claim\b/.test(text)) return "claim";
  return null;
}

/** Counts by kind since `from`, and daily order counts for the last `days` UTC days (oldest first). */
export function hiddenSummary(recs: HiddenRec[], now: number, days = 7) {
  const since = (ms: number, kind: HiddenKind) => recs.filter((r) => r.kind === kind && r.t >= now - ms).length;
  const today = Math.floor(now / DAY) * DAY;
  const daily = Array.from({ length: days }, (_, i) => {
    const start = today - (days - 1 - i) * DAY;
    return { day: start, orders: recs.filter((r) => r.kind === "order" && r.t >= start && r.t < start + DAY).length };
  });
  const flow = (kind: HiddenKind) => recs.filter((r) => r.kind === kind && r.t >= now - 7 * DAY).reduce((total, r) => total + Math.abs(r.usd ?? 0), 0);
  return {
    depositedUsd7d: flow("deposit"), claimedUsd7d: flow("claim"),
    orders24h: since(DAY, "order"), orders7d: since(7 * DAY, "order"),
    opens7d: since(7 * DAY, "open"), deposits7d: since(7 * DAY, "deposit"), withdrawals7d: since(7 * DAY, "withdraw"),
    daily,
  };
}

type Opts = { connection: Connection; dataDir: string; darkId: PublicKey; accountDiscriminator: number[]; pace: number; log: (...args: unknown[]) => void };

export function createHiddenIndex({ connection, dataDir, darkId, accountDiscriminator, pace, log }: Opts) {
  const file = join(dataDir, "hidden.jsonl");
  const horizon = Date.now() - 7 * DAY;
  const recs: HiddenRec[] = existsSync(file)
    ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as HiddenRec).filter((r) => r.t > horizon).sort((a, b) => a.t - b.t)
    : [];
  const seen = new Set(recs.map((r) => r.sig));
  const vault = PublicKey.findProgramAddressSync([Buffer.from("dark_vault")], darkId)[0];
  const state = { tvl: null as number | null, accounts: null as number | null, at: 0 };

  function add(rec: HiddenRec) {
    if (seen.has(rec.sig)) return;
    seen.add(rec.sig);
    let i = recs.length;
    while (i > 0 && recs[i - 1].t > rec.t) i--;
    recs.splice(i, 0, rec);
    appendFileSync(file, JSON.stringify(rec) + "\n");
  }

  async function read(sig: string, fallbackT: number) {
    const tx = await connection.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    if (!tx || tx.meta?.err || !tx.meta?.logMessages) return;
    const kind = classifyDark(tx.meta.logMessages);
    if (!kind) return;
    const keys = tx.transaction.message.staticAccountKeys;
    const signer = keys[0]?.toBase58();
    const index = keys.findIndex((k) => k.equals(vault));
    const amount = (list?: { accountIndex: number; uiTokenAmount: { amount: string } }[] | null) =>
      Number(list?.find((b) => b.accountIndex === index)?.uiTokenAmount.amount ?? 0) / 1e6;
    const usd = index >= 0 && (kind === "deposit" || kind === "claim") ? amount(tx.meta.postTokenBalances) - amount(tx.meta.preTokenBalances) : undefined;
    add({ t: (tx.blockTime ?? fallbackT / 1000) * 1000, sig, kind, signer, ...(usd !== undefined ? { usd } : {}) });
  }

  async function refresh() {
    try {
      const [balance, accounts] = await Promise.all([
        connection.getTokenAccountBalance(vault, "confirmed").then((r) => Number(r.value.amount) / 1e6, () => null),
        connection.getProgramAccounts(darkId, {
          commitment: "confirmed", dataSlice: { offset: 0, length: 0 },
          filters: [{ memcmp: { offset: 0, bytes: anchor.utils.bytes.bs58.encode(Buffer.from(accountDiscriminator)) } }],
        }).then((list) => list.length, () => null),
      ]);
      if (balance !== null) state.tvl = balance;
      if (accounts !== null) state.accounts = accounts;
      state.at = Date.now();
    } catch (e) {
      log("hidden refresh failed", String((e as Error).message ?? e).slice(0, 100));
    }
  }

  async function backfill() {
    const sigs = await connection.getSignaturesForAddress(darkId, { limit: 1000 }, "confirmed");
    const todo = sigs.filter((s) => !s.err && !seen.has(s.signature) && (s.blockTime ?? Infinity) * 1000 > horizon).reverse();
    if (todo.length) log(`hidden: reading ${todo.length} transactions`);
    for (const s of todo) {
      try { await read(s.signature, (s.blockTime ?? Date.now() / 1000) * 1000); } catch { /* next round */ }
      await delay(300 * pace);
    }
  }

  async function start() {
    // Live: logs name the instruction; the signer (to label bots) needs the transaction, read shortly after.
    connection.onLogs(darkId, ({ signature, logs, err }) => {
      if (err || seen.has(signature) || !classifyDark(logs)) return;
      void delay(4_000).then(() => read(signature, Date.now())).catch(() => undefined);
    }, "confirmed");
    await refresh();
    for (let round = 0; ; round++) {
      if (round % 10 === 0) { try { await backfill(); } catch (e) { log("hidden backfill failed", String(e).slice(0, 100)); } }
      await delay(60_000);
      await refresh();
    }
  }

  return {
    start,
    /** Newest first, with `bot` set for signers in `bots`. Amounts are left out: only order times matter here. */
    recent(limit: number, bots: Set<string>) {
      return recs.slice(-limit).reverse().map(({ t, sig, kind, signer }) => ({ t, sig, kind, bot: !!signer && bots.has(signer) }));
    },
    summary(now: number) {
      return { tvl: state.tvl, accounts: state.accounts, ...hiddenSummary(recs, now) };
    },
  };
}
