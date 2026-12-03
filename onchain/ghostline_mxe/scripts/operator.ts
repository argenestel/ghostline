// Shroud devnet operator: one process, one RPC budget.
//
//  - relayer: posts the real SOL/USD price (median of public exchange tickers) as the venue mark.
//  - keeper:  runs private-stop checks (Arcium MPC), executes fired stops (writing public proofs),
//             liquidates unhealthy traders and cranks public stops. All of these are permissionless.
//  - bots:    labelled trading bots that open and close positions with private and public stops,
//             so the devnet market has activity. They are listed in app/public/bots.json and the
//             app marks them "Bot". Their PnL is real on-chain PnL against the venue.
//
// Usage (from onchain/ghostline_mxe):
//   RPC_URL=<dedicated devnet RPC> yarn ts-node scripts/operator.ts
// Env: ADMIN_KEYPAIR (funds bots), ORACLE_KEYPAIR, KEEPER_KEYPAIR, BOTS (default 8), CLUSTER_OFFSET (456),
//      ROLES (comma list of relayer,keeper,bots; default all).
import * as anchor from "@anchor-lang/core";
import { deserializeLE, getMXEPublicKey, RescueCipher, x25519 } from "@arcium-hq/client";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  getCheckStopAccounts,
  getConfigAddress,
  getDelegateAddress,
  getGhostlineProgram,
  getMarketAddress,
  getMintAddress,
  getPaperPerpsProgram,
  getProofAddress,
  getStopAddress,
  getTraderAddress,
  getVaultAddress,
  USDC,
} from "./client";

const RPC_URL = process.env.RPC_URL || "https://api.devnet.solana.com";
const CLUSTER_OFFSET = Number(process.env.CLUSTER_OFFSET ?? "456");
const PACE = Number(process.env.PACE ?? (RPC_URL.includes("api.devnet.solana.com") ? 3 : 1)); // >1 slows everything for the shared public RPC
const ROLES = new Set((process.env.ROLES || "relayer,keeper,bots").split(","));
const KEYS = join(__dirname, "../../../.keys");
const OPTS = { commitment: "confirmed", preflightCommitment: "confirmed" } as const;
const ARMED = 1, PENDING = 2, FIRED = 3;
const REDUCE_ONLY = 128;
const LOTS_PER_SOL = 1_000;
const TOKEN_PROGRAM = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const ATA_PROGRAM = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");

const log = (role: string, ...args: unknown[]) => console.log(new Date().toISOString().slice(11, 19), role.padEnd(7), ...args);
const short = (k: PublicKey) => `${k.toBase58().slice(0, 4)}…${k.toBase58().slice(-4)}`;
const errText = (e: unknown) => {
  const s = String((e as { message?: string })?.message ?? e);
  const m = s.match(/Error Message: ([^.]+)/);
  return m ? m[1] : s.split("\n")[0].slice(0, 160);
};

function loadKeypair(path: string, create = false): Keypair {
  const p = path.replace(/^~(?=\/)/, homedir());
  if (!existsSync(p)) {
    if (!create) throw new Error(`Missing keypair ${p}`);
    const kp = Keypair.generate();
    writeFileSync(p, JSON.stringify(Array.from(kp.secretKey)), { mode: 0o600 });
    return kp;
  }
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(p, "utf8"))));
}

const ata = (owner: PublicKey, mint: PublicKey) =>
  PublicKey.findProgramAddressSync([owner.toBuffer(), TOKEN_PROGRAM.toBuffer(), mint.toBuffer()], ATA_PROGRAM)[0];

const connection = new Connection(RPC_URL, { commitment: "confirmed", disableRetryOnRateLimit: false });
const provider = (kp: Keypair) => new anchor.AnchorProvider(connection, new anchor.Wallet(kp), OPTS);

// ---------------------------------------------------------------- relayer
async function fetchPrice(): Promise<number | null> {
  const sources: [string, (j: any) => number][] = [
    ["https://api.coinbase.com/v2/prices/SOL-USD/spot", (j) => Number(j.data.amount)],
    ["https://api.binance.com/api/v3/ticker/price?symbol=SOLUSDT", (j) => Number(j.price)],
    ["https://api.kraken.com/0/public/Ticker?pair=SOLUSD", (j) => Number(Object.values<any>(j.result)[0].c[0])],
  ];
  const prices = (
    await Promise.all(
      sources.map(async ([url, pick]) => {
        try {
          const r = await fetch(url, { signal: AbortSignal.timeout(4_000) });
          const v = pick(await r.json());
          return Number.isFinite(v) && v > 0 ? v : null;
        } catch {
          return null;
        }
      })
    )
  ).filter((v): v is number => v !== null).sort((a, b) => a - b);
  if (!prices.length) return null;
  const mid = prices[Math.floor(prices.length / 2)];
  return prices.length % 2 ? mid : (prices[prices.length / 2 - 1] + mid) / 2;
}

async function relayer(oracle: Keypair) {
  const venue = getPaperPerpsProgram(provider(oracle));
  const market = getMarketAddress(venue.programId);
  let lastPublish = 0;
  let lastPost = 0;
  for (;;) {
    try {
      const price = await fetchPrice();
      const m = await venue.account.market.fetch(market);
      if (price !== null) {
        let next = Math.round(price * 1e6);
        const cur = m.markPrice.toNumber();
        // Stay inside the on-chain 10% per-update sanity bound.
        const bound = Math.floor(cur * 0.09);
        next = Math.max(cur - bound, Math.min(cur + bound, next));
        const moved = Math.abs(next - cur) * 10_000 >= cur; // ≥ 1 bp
        if (moved || Date.now() - lastPost > 20_000) {
          const publishTs = Math.max(Math.floor(Date.now() / 1000), lastPublish + 1, m.markPublishTs.toNumber() + 1);
          await venue.methods.updateMark(new anchor.BN(next), new anchor.BN(publishTs)).accountsPartial({ market, oracleAuthority: oracle.publicKey }).rpc(OPTS);
          lastPublish = publishTs;
          lastPost = Date.now();
          if (moved) log("relayer", `mark $${(next / 1e6).toFixed(3)}`);
        }
      }
    } catch (e) {
      log("relayer", "error", errText(e));
    }
    await delay(4_000 * Math.min(PACE, 2));
  }
}

// ---------------------------------------------------------------- keeper
async function keeper(keeperKp: Keypair) {
  const p = provider(keeperKp);
  const ghost = getGhostlineProgram(p);
  const venue = getPaperPerpsProgram(p);
  const market = getMarketAddress(venue.programId);
  const config = getConfigAddress(ghost.programId);
  const settings = await ghost.account.config.fetch(config);
  const inflight = new Set<string>();
  const heartbeat = new Map<string, number>();
  let tick = 0;

  const run = (key: string, label: string, fn: () => Promise<string>) => {
    if (inflight.has(key)) return;
    inflight.add(key);
    fn()
      .then((sig) => log("keeper", label, short(new PublicKey(key.split(":")[1])), sig.slice(0, 12)))
      .catch((e) => log("keeper", label, "failed", errText(e)))
      .finally(() => inflight.delete(key));
  };

  for (;;) {
    tick++;
    try {
      const [m, stops, slotNum] = await Promise.all([
        venue.account.market.fetch(market),
        ghost.account.ghostStop.all([{ memcmp: { offset: 8 + 64, bytes: market.toBase58() } }]),
        connection.getSlot("confirmed"),
      ]);
      const slot = new anchor.BN(slotNum);
      for (const { publicKey, account: s } of stops) {
        const id = publicKey.toBase58();
        if (s.status === FIRED) {
          run(`exec:${id}`, "execute", async () => {
            const cfg = await ghost.account.config.fetch(config);
            return ghost.methods.executeFired()
              .accountsPartial({
                payer: keeperKp.publicKey, config, market, trader: s.trader, stop: publicKey,
                delegate: getDelegateAddress(ghost.programId, s.trader), proof: getProofAddress(ghost.programId, cfg.proofCount),
                venueProgram: venue.programId,
              })
              .rpc(OPTS);
          });
          continue;
        }
        const expired = s.status === PENDING && slot.gt(s.pendingSinceSlot.add(settings.pendingTimeoutSlots).addn(5));
        if (s.status !== ARMED && !expired) continue;
        if (slot.lt(s.lastCheckSlot.add(settings.checkCooldownSlots))) continue;
        const outside = s.checks === 0 || m.markPrice.lt(s.lowCheckedMark) || m.markPrice.gt(s.highCheckedMark);
        const last = heartbeat.get(id) ?? 0;
        // A check only matters once the mark leaves the range already proven safe; the heartbeat is a slow backstop.
        if (!expired && !outside && Date.now() - last < 600_000) continue;
        heartbeat.set(id, Date.now());
        run(`check:${id}`, "check", () => {
          const offset = new anchor.BN(randomBytes(8), "le");
          return ghost.methods.checkStopReveal(offset)
            .accountsPartial({ ...getCheckStopAccounts(ghost.programId, CLUSTER_OFFSET, offset, s.trader, market), payer: keeperKp.publicKey })
            .rpc(OPTS);
        });
      }

      // Liquidations and public stops every ~4th tick.
      if (tick % 4 === 1) {
        const [traders, natives] = await Promise.all([
          venue.account.trader.all([{ memcmp: { offset: 8 + 64, bytes: market.toBase58() } }]),
          venue.account.nativeStop.all(),
        ]);
        const mark = BigInt(m.markPrice.toString());
        const byKey = new Map(traders.map((t) => [t.publicKey.toBase58(), t.account]));
        for (const { publicKey, account: t } of traders) {
          const lots = BigInt(t.baseLots.toString());
          if (lots === 0n) continue;
          const equity = BigInt(t.collateral.toString()) * 1000n + lots * (mark - BigInt(t.entryPrice.toString()));
          const required = (lots < 0n ? -lots : lots) * mark * BigInt(m.maintenanceMarginBps) / 10_000n;
          if (equity < required) {
            run(`liq:${publicKey.toBase58()}`, "liquidate", () =>
              venue.methods.liquidate().accountsPartial({ market, trader: publicKey }).rpc(OPTS));
          }
        }
        for (const { publicKey, account: n } of natives) {
          const t = byKey.get(n.trader.toBase58());
          if (!n.active || !t || t.baseLots.isZero()) continue;
          const long = t.baseLots.gtn(0);
          const below = (long && n.kind === 1) || (!long && n.kind === 2);
          const hit = below ? m.markPrice.lte(n.triggerPrice) : m.markPrice.gte(n.triggerPrice);
          // The crank fills at the touch and rejects fills worse than trigger ± slippage, so a gapped stop can never fill.
          const touch = m.markPrice.toNumber() * (below ? 1 - m.halfSpreadBps / 10_000 : 1 + m.halfSpreadBps / 10_000);
          const adverseBps = (Math.abs(touch - n.triggerPrice.toNumber()) / n.triggerPrice.toNumber()) * 10_000;
          if (hit && adverseBps <= n.slippageBps) {
            run(`crank:${publicKey.toBase58()}`, "crank", () =>
              venue.methods.crankNativeStop().accountsPartial({ market, trader: n.trader, nativeStop: publicKey }).rpc(OPTS));
          }
        }
      }
    } catch (e) {
      log("keeper", "poll error", errText(e));
    }
    await delay(3_000 * PACE);
  }
}

// ---------------------------------------------------------------- bots
type Strategy = "momentum" | "contrarian" | "scalper" | "swing";
const PERSONAS: { name: string; strategy: Strategy }[] = [
  { name: "Momentum 1", strategy: "momentum" },
  { name: "Contrarian 1", strategy: "contrarian" },
  { name: "Scalper 1", strategy: "scalper" },
  { name: "Swing 1", strategy: "swing" },
  { name: "Momentum 2", strategy: "momentum" },
  { name: "Contrarian 2", strategy: "contrarian" },
  { name: "Scalper 2", strategy: "scalper" },
  { name: "Swing 2", strategy: "swing" },
  { name: "Momentum 3", strategy: "momentum" },
  { name: "Swing 3", strategy: "swing" },
];

async function bots(admin: Keypair, count: number) {
  mkdirSync(join(KEYS, "bots"), { recursive: true });
  const adminVenue = getPaperPerpsProgram(provider(admin));
  const market = getMarketAddress(adminVenue.programId);
  const mint = getMintAddress(adminVenue.programId, market);
  const vault = getVaultAddress(adminVenue.programId, market);
  const mxeKey = await getMXEPublicKey(provider(admin), getGhostlineProgram(provider(admin)).programId);
  if (!mxeKey) throw new Error("MXE key unavailable");

  const crew = PERSONAS.slice(0, count).map((persona, i) => {
    const kp = loadKeypair(join(KEYS, "bots", `bot-${i}.json`), true);
    const p = provider(kp);
    const venue = getPaperPerpsProgram(p);
    const ghost = getGhostlineProgram(p);
    const trader = getTraderAddress(venue.programId, market, kp.publicKey);
    return { ...persona, kp, venue, ghost, trader, nextAt: Date.now() + i * 7_000 * PACE, closeAt: 0 };
  });

  // Public registry so the app can label bot accounts on the leaderboard and proofs.
  const registry = crew.map((b) => ({ owner: b.kp.publicKey.toBase58(), trader: b.trader.toBase58(), name: b.name, strategy: b.strategy }));
  const registryPath = join(__dirname, "../../../app/public/bots.json");
  writeFileSync(registryPath, JSON.stringify({ note: "Shroud devnet trading bots. Activity is automated and labelled in the app.", bots: registry }, null, 2) + "\n");
  log("bots", `registry written (${crew.length} bots)`);

  const history: number[] = [];
  for (;;) {
    try {
      const m = await adminVenue.account.market.fetch(market);
      const mark = m.markPrice.toNumber();
      history.push(mark);
      if (history.length > 60) history.shift();
      const trend = history.length > 10 ? Math.sign(mark - history[0]) : 0;

      for (const b of crew) {
        if (Date.now() < b.nextAt) continue;
        b.nextAt = Date.now() + (20_000 + Math.random() * 60_000) * PACE;
        try {
          // Fees.
          const lamports = await connection.getBalance(b.kp.publicKey);
          if (lamports < 0.03 * LAMPORTS_PER_SOL) {
            await provider(admin).sendAndConfirm(new Transaction().add(SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: b.kp.publicKey, lamports: 0.1 * LAMPORTS_PER_SOL })), [], OPTS);
            log("bots", b.name, "funded 0.1 SOL");
          }
          let t = await b.venue.account.trader.fetchNullable(b.trader);
          if (!t) {
            await b.venue.methods.registerTrader(0).accountsPartial({ market, trader: b.trader, authority: b.kp.publicKey }).rpc(OPTS);
            t = await b.venue.account.trader.fetch(b.trader);
          }
          if (t.collateral.lt(new anchor.BN(2_000 * USDC)) && t.baseLots.isZero()) {
            try {
              const amount = new anchor.BN(10_000 * USDC);
              const faucet = await b.venue.methods.faucet(amount).accountsPartial({ market, collateralMint: mint, ata: ata(b.kp.publicKey, mint), wallet: b.kp.publicKey }).instruction();
              await b.venue.methods.deposit(amount)
                .accountsPartial({ market, trader: b.trader, authority: b.kp.publicKey, collateralMint: mint, vault, ata: ata(b.kp.publicKey, mint) })
                .preInstructions([faucet]).rpc(OPTS);
              log("bots", b.name, "faucet + deposit 10,000 dUSDC");
            } catch (e) {
              log("bots", b.name, "faucet skipped:", errText(e));
            }
            continue;
          }

          const stop = getStopAddress(b.ghost.programId, b.trader);
          const delegate = getDelegateAddress(b.ghost.programId, b.trader);
          const nativeStop = PublicKey.findProgramAddressSync([Buffer.from("stop"), b.trader.toBuffer()], b.venue.programId)[0];
          // A public stop left active after its position closes could later fire against a new position.
          const cancelPublic = async () => {
            const n = await b.venue.account.nativeStop.fetchNullable(nativeStop);
            return n?.active ? [await b.venue.methods.cancelNativeStop().accountsPartial({ trader: b.trader, nativeStop, signer: b.kp.publicKey }).instruction()] : [];
          };
          if (t.baseLots.isZero()) {
            // Open.
            const dir = b.strategy === "momentum" ? trend : b.strategy === "contrarian" ? -trend : 0;
            const long = dir === 0 ? Math.random() < 0.5 : dir > 0;
            const equity = t.collateral.toNumber() / 1e6;
            const lev = (b.strategy === "scalper" ? 2 + Math.random() * 2 : 1 + Math.random() * 3) * (0.1 + Math.random() * 0.3);
            const lots = Math.max(1_000, Math.floor((equity * lev) / (mark / 1e6) * LOTS_PER_SOL / 100) * 100);
            const limit = Math.floor(mark * (long ? 1.02 : 0.98));
            const order = await b.venue.methods.placeMarketOrder(long ? 0 : 1, new anchor.BN(lots), new anchor.BN(limit), 0)
              .accountsPartial({ market, trader: b.trader, signer: b.kp.publicKey }).instruction();
            const roll = Math.random();
            const ixs = [...(await cancelPublic()), order];
            let note = "";
            if (roll < 0.7) {
              const tp = Math.random() < 0.3;
              const dist = b.strategy === "scalper" ? 0.003 + Math.random() * 0.005 : 0.006 + Math.random() * 0.014;
              const below = long !== tp;
              const level = Math.round(mark * (below ? 1 - dist : 1 + dist));
              const sk = x25519.utils.randomSecretKey();
              const cipher = new RescueCipher(x25519.getSharedSecret(sk, mxeKey));
              const nonce = randomBytes(16);
              const [ctPrice, ctTp] = cipher.encrypt([BigInt(level), tp ? 1n : 0n], nonce);
              ixs.push(await b.venue.methods.delegateTrader().accountsPartial({ authority: b.kp.publicKey, trader: b.trader, newPositionAuthority: delegate }).instruction());
              ixs.push(await b.ghost.methods.createStop(Array.from(ctPrice), Array.from(ctTp), Array.from(x25519.getPublicKey(sk)), new anchor.BN(deserializeLE(nonce).toString()), 150)
                .accountsPartial({ owner: b.kp.publicKey, config: getConfigAddress(b.ghost.programId), trader: b.trader, delegate, stop }).instruction());
              note = `private ${tp ? "TP" : "SL"}`;
            } else if (roll < 0.85) {
              const dist = 0.01 + Math.random() * 0.015;
              const level = Math.round(mark * (long ? 1 - dist : 1 + dist));
              ixs.push(await b.venue.methods.placeNativeStop(new anchor.BN(level), 1, 200)
                .accountsPartial({ market, trader: b.trader, signer: b.kp.publicKey }).instruction());
              note = `public SL $${(level / 1e6).toFixed(2)}`;
            }
            await provider(b.kp).sendAndConfirm(new Transaction().add(...ixs), [], OPTS);
            const holdMin = b.strategy === "scalper" ? 2 + Math.random() * 4 : b.strategy === "swing" ? 15 + Math.random() * 30 : 5 + Math.random() * 15;
            b.closeAt = Date.now() + holdMin * 60_000;
            log("bots", b.name, `${long ? "long" : "short"} ${(lots / LOTS_PER_SOL).toFixed(1)} SOL ${note}`);
          } else if (Date.now() > b.closeAt) {
            // Close (cancelling any live stop in the same transaction).
            const long = t.baseLots.gtn(0);
            const ixs = await cancelPublic();
            const s = await b.ghost.account.ghostStop.fetchNullable(stop);
            if (s && [1, 2, 3].includes(s.status)) {
              ixs.push(await b.ghost.methods.cancelStop().accountsPartial({ owner: b.kp.publicKey, stop }).instruction());
            }
            ixs.push(await b.venue.methods.placeMarketOrder(long ? 1 : 0, new anchor.BN(t.baseLots.abs()), new anchor.BN(Math.floor(mark * (long ? 0.98 : 1.02))), REDUCE_ONLY)
              .accountsPartial({ market, trader: b.trader, signer: b.kp.publicKey }).instruction());
            await provider(b.kp).sendAndConfirm(new Transaction().add(...ixs), [], OPTS);
            log("bots", b.name, "closed");
          }
        } catch (e) {
          log("bots", b.name, "error", errText(e));
        }
      }
    } catch (e) {
      log("bots", "loop error", errText(e));
    }
    await delay(5_000 * PACE);
  }
}

// A shared public RPC throws 429s from places no caller awaits (confirmation polling). Log them and keep running.
process.on("unhandledRejection", (e) => log("operator", "unhandled", errText(e)));
process.on("uncaughtException", (e) => log("operator", "uncaught", errText(e)));

async function main() {
  const tasks: Promise<void>[] = [];
  if (ROLES.has("relayer")) tasks.push(relayer(loadKeypair(process.env.ORACLE_KEYPAIR || join(KEYS, "oracle.json"))));
  if (ROLES.has("keeper")) tasks.push(keeper(loadKeypair(process.env.KEEPER_KEYPAIR || join(KEYS, "keeper.json"))));
  if (ROLES.has("bots")) tasks.push(bots(loadKeypair(process.env.ADMIN_KEYPAIR || "~/.config/solana/id.json"), Number(process.env.BOTS ?? "8")));
  log("operator", `rpc ${new URL(RPC_URL).host}; roles ${[...ROLES].join(",")}`);
  await Promise.all(tasks);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
