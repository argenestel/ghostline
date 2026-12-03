import { BN } from "@anchor-lang/core";
import {
  getConfigAddress,
  getGhostlineProgram,
  getMarketAddress,
  getPaperPerpsProgram,
  getProvider,
  initCheckStopCompDef,
  initMarket,
} from "./client";

async function main() {
  const mark = process.argv[2];
  if (process.argv.length !== 3 || !/^\d+$/.test(mark)) {
    throw new Error(
      "Usage: yarn ts-node scripts/setup.ts <initial-mark-in-micro-USD>"
    );
  }
  const initialMark = new BN(mark);
  if (initialMark.isZero() || initialMark.bitLength() > 64) {
    throw new Error("The initial mark must be a positive u64 in micro-USD");
  }

  const provider = getProvider();
  const ghostline = getGhostlineProgram(provider);
  const venue = getPaperPerpsProgram(provider);
  const admin = provider.wallet.publicKey;
  const market = getMarketAddress(venue.programId);
  const config = getConfigAddress(ghostline.programId);
  const [existingMarket, existingConfig] = await Promise.all([
    venue.account.market.fetchNullable(market),
    ghostline.account.config.fetchNullable(config),
  ]);

  if (
    existingConfig &&
    (!existingConfig.market.equals(market) ||
      !existingConfig.venueProgram.equals(venue.programId))
  ) {
    throw new Error(
      "The existing Ghostline config serves a different venue or market"
    );
  }

  if (!existingMarket) await initMarket(venue, market, admin, initialMark);
  if (!existingConfig) {
    await ghostline.methods
      .initConfig()
      .accountsPartial({ admin, config, market, venueProgram: venue.programId })
      .rpc({ commitment: "confirmed" });
  }

  await initCheckStopCompDef(ghostline, provider);
  console.log(`SOL-PERP market ${market.toBase58()}`);
  console.log(`Ghostline config ${config.toBase58()}`);
  console.log("check_stop circuit ready");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
