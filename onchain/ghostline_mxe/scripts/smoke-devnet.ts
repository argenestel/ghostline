// Full round trip against a live cluster: open a long, arm an encrypted stop,
// check it while safe (no fire), walk the mark through the level, check again
// (fires), then execute the reduce-only close as an independent keeper.
//
// Usage: RPC_URL=... KEYPAIR=... CLUSTER_OFFSET=456 yarn ts-node scripts/smoke-devnet.ts
import * as anchor from "@anchor-lang/core";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import {
  awaitComputationFinalization,
  deserializeLE,
  getMXEPublicKey,
  RescueCipher,
  x25519,
} from "@arcium-hq/client";
import {
  getCheckStopAccounts,
  getConfigAddress,
  getDelegateAddress,
  getGhostlineProgram,
  getMarketAddress,
  getPaperPerpsProgram,
  getProvider,
  getStopAddress,
} from "./client";

const opts = { commitment: "confirmed", preflightCommitment: "confirmed" } as const;
const STATUS: Record<number, string> = { 1: "Armed", 2: "Checking", 3: "Fired", 4: "Executed", 5: "Canceled", 6: "Retired" };
const LOTS = 10_000; // 10 SOL
const usd = (m: anchor.BN | number) => `$${(Number(m.toString()) / 1e6).toFixed(2)}`;
const tx = (s: string) => `https://explorer.solana.com/tx/${s}?cluster=devnet`;

async function main() {
  const clusterOffset = Number(process.env.CLUSTER_OFFSET ?? "456");
  const admin = getProvider();
  const venueAdmin = getPaperPerpsProgram(admin);
  const market = getMarketAddress(venueAdmin.programId);

  // A fresh owner and a separate keeper, both funded by the admin wallet.
  const owner = anchor.web3.Keypair.generate();
  const keeper = anchor.web3.Keypair.generate();
  await admin.sendAndConfirm(
    new anchor.web3.Transaction().add(
      anchor.web3.SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: owner.publicKey, lamports: 0.1 * anchor.web3.LAMPORTS_PER_SOL }),
      anchor.web3.SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: keeper.publicKey, lamports: 0.05 * anchor.web3.LAMPORTS_PER_SOL })
    ),
    [],
    opts
  );
  const mk = (kp: anchor.web3.Keypair) => new anchor.AnchorProvider(admin.connection, new anchor.Wallet(kp), opts);
  const ownerP = mk(owner);
  const keeperP = mk(keeper);
  const venue = getPaperPerpsProgram(ownerP);
  const ghost = getGhostlineProgram(ownerP);
  const keeperGhost = getGhostlineProgram(keeperP);
  const keeperVenue = getPaperPerpsProgram(keeperP);
  const config = getConfigAddress(ghost.programId);
  const [trader] = anchor.web3.PublicKey.findProgramAddressSync(
    [Buffer.from("trader"), owner.publicKey.toBuffer(), Buffer.from([0])],
    venue.programId
  );
  const stop = getStopAddress(ghost.programId, trader);
  const delegate = getDelegateAddress(ghost.programId, trader);
  console.log(`owner ${owner.publicKey.toBase58()}\nkeeper ${keeper.publicKey.toBase58()}\ntrader ${trader.toBase58()}\nstop ${stop.toBase58()}`);

  // Reset the shared demo mark to $150 in bounded steps.
  await walkMark(keeperVenue, market, 150_000_000);
  const mark0 = (await venue.account.market.fetch(market)).markPrice.toNumber();
  const level = Math.round(mark0 * 0.97);
  console.log(`mark ${usd(mark0)}; secret stop level ${usd(level)} (only this script knows it)`);

  let s = await venue.methods.registerTrader(0).accountsPartial({ market, trader, authority: owner.publicKey })
    .postInstructions([await venue.methods.demoDeposit(new anchor.BN(1_000_000_000)).accountsPartial({ trader, authority: owner.publicKey }).instruction()])
    .rpc(opts);
  console.log(`register + deposit $1000  ${tx(s)}`);
  s = await venue.methods.placeMarketOrder(0, new anchor.BN(LOTS), new anchor.BN(Math.floor(mark0 * 1.02)), false)
    .accountsPartial({ market, trader, signer: owner.publicKey }).rpc(opts);
  console.log(`open long 10 SOL          ${tx(s)}`);

  // Encrypt in the client, delegate + create in one transaction.
  const mxe = await getMXEPublicKey(ownerP, ghost.programId);
  if (!mxe) throw new Error("MXE key not ready");
  const sk = x25519.utils.randomSecretKey();
  const cipher = new RescueCipher(x25519.getSharedSecret(sk, mxe));
  const nonce = randomBytes(16);
  const [ctPrice, ctTp] = cipher.encrypt([BigInt(level), 0n], nonce);
  s = await ghost.methods
    .createStop(Array.from(ctPrice), Array.from(ctTp), Array.from(x25519.getPublicKey(sk)), new anchor.BN(deserializeLE(nonce).toString()), 200)
    .accountsPartial({ owner: owner.publicKey, config, trader, delegate, stop })
    .preInstructions([await venue.methods.delegateTrader(delegate).accountsPartial({ trader, authority: owner.publicKey }).instruction()])
    .rpc(opts);
  console.log(`arm encrypted stop        ${tx(s)}`);

  const check = async (label: string) => {
    const offset = new anchor.BN(randomBytes(8), "hex");
    const t0 = Date.now();
    const sig = await keeperGhost.methods.checkStop(offset)
      .accountsPartial({ ...getCheckStopAccounts(ghost.programId, clusterOffset, offset, trader, market), payer: keeper.publicKey })
      .rpc(opts);
    const cb = await awaitComputationFinalization(keeperP, offset, ghost.programId, "confirmed");
    const st = await ghost.account.ghostStop.fetch(stop, "confirmed");
    console.log(`${label.padEnd(25)} ${tx(sig)}\n${"".padEnd(25)} callback ${tx(cb)}  -> ${STATUS[st.status]} after ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    return st;
  };

  let st = await check("check @ safe mark");
  if (st.status !== 1) throw new Error("stop fired while safe");

  await walkMark(keeperVenue, market, level - 500_000);
  console.log(`mark walked to ${usd((await venue.account.market.fetch(market)).markPrice)}`);
  const cfg = await ghost.account.config.fetch(config);
  const until = st.lastCheckSlot.add(cfg.checkCooldownSlots).toNumber();
  while ((await admin.connection.getSlot("confirmed")) < until) await delay(200);

  st = await check("check @ through level");
  if (st.status !== 3) throw new Error(`expected Fired, got ${STATUS[st.status]}`);
  console.log(`fired at mark ${usd(st.firedMark)}`);

  s = await keeperGhost.methods.executeFired()
    .accountsPartial({ config, market, trader, delegate, stop, venueProgram: venue.programId }).rpc(opts);
  st = await ghost.account.ghostStop.fetch(stop, "confirmed");
  const t = await venue.account.trader.fetch(trader, "confirmed");
  console.log(`execute (keeper)          ${tx(s)}\n-> ${STATUS[st.status]} @ ${usd(st.execPrice)}; position ${t.baseLots.toString()} lots; realized ${usd(t.realizedPnl)}`);

  await walkMark(keeperVenue, market, 150_000_000);
}

async function walkMark(venue: ReturnType<typeof getPaperPerpsProgram>, market: anchor.web3.PublicKey, target: number) {
  const m = await venue.account.market.fetch(market);
  const maxBps = m.maxMarkMoveBps;
  let cur = m.markPrice.toNumber();
  while (cur !== target) {
    const step = Math.floor((cur * maxBps) / 10_000);
    const next = target > cur ? Math.min(target, cur + step) : Math.max(target, cur - step);
    await venue.methods.demoMoveMark(new anchor.BN(next)).accountsPartial({ market }).rpc(opts);
    cur = next;
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
