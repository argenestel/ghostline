// Devnet status: mark freshness, private stops (status, checks), proofs.
// Usage: RPC_URL=... yarn ts-node scripts/status.ts
import { getConfigAddress, getGhostlineProgram, getMarketAddress, getPaperPerpsProgram, getProvider } from "./client";

const STATUS: Record<number, string> = { 1: "Armed", 2: "Checking", 3: "Fired", 4: "Executed", 5: "Canceled", 6: "Retired" };
const usd = (micro: { toNumber(): number }) => `$${(micro.toNumber() / 1e6).toFixed(2)}`;

(async () => {
  const p = getProvider();
  const g = getGhostlineProgram(p);
  const v = getPaperPerpsProgram(p);
  const market = getMarketAddress(v.programId);
  const [m, slot, stops, cfg] = await Promise.all([
    v.account.market.fetch(market),
    p.connection.getSlot(),
    g.account.ghostStop.all([{ memcmp: { offset: 8 + 64, bytes: market.toBase58() } }]),
    g.account.config.fetch(getConfigAddress(g.programId)),
  ]);
  console.log(`mark ${usd(m.markPrice)} age ${slot - m.markUpdatedSlot.toNumber()} slots; proofs ${cfg.proofCount.toString()}`);
  for (const { publicKey, account: s } of stops.filter((x) => x.account.market.equals(market))) {
    console.log(publicKey.toBase58().slice(0, 6), STATUS[s.status], `checks ${s.checks}`, `band ${usd(s.lowCheckedMark)}-${usd(s.highCheckedMark)}`);
  }
})();
