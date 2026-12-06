// Shroud Dark trading bots: a few devnet wallets that trade the hidden venue like people do (open, sometimes with a
// take-profit and stop-loss, adjust, close), so hidden mode has live activity. Like a person, each bot encrypts its
// orders with its own viewing key; nobody else, the operator's API included, learns their positions. Every order is
// an Arcium computation (~0.003 SOL), so the pace is set by a budget: `ordersPerHour` across all bots.
import * as anchor from "@anchor-lang/core";
import { getMXEPublicKey, x25519 } from "@arcium-hq/client";
import { Keypair, PublicKey } from "@solana/web3.js";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  ataAddress, configAddress, createAtaIx, darkAccountAddress, decryptView, encryptOrder, getDarkProgram, marketAccounts,
  mintAddress, ORDER, queueAccounts, randomOffset, vaultAddress, type Order, type View,
} from "../../shroud_dark/scripts/dark";

const USD = 1_000_000n;
const LOTS = 1_000n;
const DEPOSIT = 2_000n * USD;

export type DarkBotsOpts = {
  count: number;
  ordersPerHour: number;
  clusterOffset: number;
  keyFor: (index: number) => Keypair;
  provider: (key: Keypair) => anchor.AnchorProvider;
  /** Current marks of the dark config's markets (micro-USD), null where stale. */
  marks: (markets: PublicKey[]) => Promise<(bigint | null)[]>;
  topUp: (wallet: PublicKey) => Promise<unknown>;
  dataDir: string;
  log: (...args: unknown[]) => void;
  errText: (e: unknown) => string;
  onOrder: () => void;
};

/** The bot's viewing key, derived from its wallet so a restart can still read its account. */
export const viewingSecret = (key: Keypair) =>
  new Uint8Array(createHash("sha256").update(key.secretKey).update("shroud-dark-bot-viewing-key").digest());

const pick = <T,>(list: readonly T[]) => list[Math.floor(Math.random() * list.length)];
const between = (low: number, high: number) => low + Math.random() * (high - low);

/** The bot's next order, or null to hold. Pure, for tests: `open` lists the indexes of markets with a fresh mark. */
export function nextOrder(view: View | null, marks: (bigint | null)[], open: number[], random = Math.random): Order | null {
  const flat = !view || view.lots === 0n;
  if (flat) {
    if (!open.length) return null;
    // Mostly SOL (index 0), else any open market.
    const market = random() < 0.5 && open.includes(0) ? 0 : open[Math.floor(random() * open.length)];
    const mark = marks[market]!;
    const isLong = random() < 0.5;
    // $150-$2,500 of notional against $2,000 collateral: 0.1-1.25x.
    const usd = BigInt(Math.round(150 + random() * 2_350));
    const lots = usd * USD * LOTS / mark;
    if (lots <= 0n) return null;
    let stop = 0n, take = 0n;
    if (random() < 0.6) {
      const away = (pct: number, up: boolean) => mark * BigInt(Math.round((up ? 100 + pct : 100 - pct) * 100)) / 10_000n;
      take = away(1.5 + random() * 4, isLong);
      stop = away(1 + random() * 2.5, !isLong);
    }
    return { kind: ORDER.trade, market, isLong, lots, stop, take };
  }
  if (!marks[view.market]) return null;
  const roll = random();
  if (roll < 0.45) return { kind: ORDER.close, market: view.market, isLong: view.isLong, lots: 0n, stop: 0n, take: 0n };
  if (roll < 0.6) {
    // Reduce by half, keeping the levels.
    const lots = view.lots / 2n;
    if (lots <= 0n) return null;
    return { kind: ORDER.trade, market: view.market, isLong: !view.isLong, lots, stop: view.stop, take: view.take };
  }
  return null;
}

export async function darkBots(opts: DarkBotsOpts) {
  const { count, log, errText } = opts;
  if (count <= 0) return;
  const admin = opts.provider(opts.keyFor(0));
  const programId = getDarkProgram(admin).programId;
  const config = configAddress(programId);
  const mint = mintAddress(programId);
  const vault = vaultAddress(programId);
  const mxeKey = await getMXEPublicKey(admin, programId);
  if (!mxeKey) throw new Error("dark MXE key unavailable");
  const settings = await getDarkProgram(admin).account.darkConfig.fetch(config);
  const markets = settings.markets.slice(0, settings.marketCount);
  const remaining = marketAccounts(settings.markets, settings.marketCount);

  const crew = Array.from({ length: count }, (_, i) => {
    const key = opts.keyFor(i);
    const program = getDarkProgram(opts.provider(key));
    return { i, key, program, secret: viewingSecret(key), account: darkAccountAddress(programId, key.publicKey, 0), name: `Hidden ${i + 1}` };
  });
  writeFileSync(join(opts.dataDir, "dark-bots.json"), JSON.stringify({
    note: "Shroud Dark devnet bots: wallets that trade the hidden venue. Their positions are encrypted like anyone's.",
    bots: crew.map((b) => ({ owner: b.key.publicKey.toBase58(), name: b.name })),
  }, null, 2) + "\n");
  log("darkbot", `${count} hidden bots, ${opts.ordersPerHour} orders/hour`);

  const opts_ = { commitment: "confirmed" as const };
  async function setup(bot: (typeof crew)[number]) {
    await opts.topUp(bot.key.publicKey);
    const owner = bot.key.publicKey;
    let state = await bot.program.account.darkAccount.fetchNullable(bot.account, "confirmed");
    if (!state) {
      await bot.program.methods.openAccount(0, Array.from(x25519.getPublicKey(bot.secret))).accountsPartial({ owner, config, account: bot.account }).rpc(opts_);
      log("darkbot", `${bot.name} opened its hidden account`);
      state = await bot.program.account.darkAccount.fetch(bot.account, "confirmed");
    }
    const view = decryptView(bot.secret, mxeKey!, state);
    const funds = (view?.collateral ?? 0n) + BigInt(state.uncredited.toString());
    if (funds < DEPOSIT / 4n && state.pending === 0) {
      await bot.program.methods.deposit(new anchor.BN(DEPOSIT.toString()))
        .accountsPartial({ owner, config, account: bot.account, source: ataAddress(owner, mint), vault })
        .preInstructions([
          createAtaIx(owner, owner, mint),
          await bot.program.methods.faucet(new anchor.BN(DEPOSIT.toString())).accountsPartial({ payer: owner, config, mint, destination: ataAddress(owner, mint) }).instruction(),
        ])
        .rpc(opts_);
      log("darkbot", `${bot.name} deposited ${DEPOSIT / USD} dUSDC`);
    }
  }

  const ready = new Set<number>();
  // Mean seconds between orders for the whole crew, so the budget holds whatever the count.
  const gapMs = 3_600_000 / Math.max(1, opts.ordersPerHour);
  for (let round = 0; ; round++) {
    const bot = crew[round % crew.length];
    try {
      if (!ready.has(bot.i) || round % (crew.length * 20) === bot.i) {
        await setup(bot);
        ready.add(bot.i);
      }
      const state = await bot.program.account.darkAccount.fetch(bot.account, "confirmed");
      if (state.pending === 0) {
        const marks = await opts.marks(markets);
        const open = marks.flatMap((m, i) => (m ? [i] : []));
        const order = nextOrder(decryptView(bot.secret, mxeKey, state), marks, open);
        if (order) {
          const offset = randomOffset();
          const enc = encryptOrder(bot.secret, mxeKey, order);
          await bot.program.methods.execute(offset, enc.nonce, enc.order)
            .accountsPartial({ owner: bot.key.publicKey, config, account: bot.account, ...queueAccounts(programId, opts.clusterOffset, offset, "dark_execute_v2") })
            .remainingAccounts(remaining).rpc(opts_);
          opts.onOrder();
          // Only the kind is logged: the operator's logs should not hold the bots' positions either.
          log("darkbot", `${bot.name} sent a hidden ${order.kind === ORDER.close ? "close" : "order"}`);
        }
      }
    } catch (e) {
      log("darkbot", `${bot.name}: ${errText(e)}`);
    }
    await delay(between(0.5, 1.5) * gapMs);
  }
}
