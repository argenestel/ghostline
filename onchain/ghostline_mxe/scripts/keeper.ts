import { BN } from "@anchor-lang/core";
import { getArciumProgram, getMXEAccAddress } from "@arcium-hq/client";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import {
  getCheckStopAccounts,
  getConfigAddress,
  getDelegateAddress,
  getGhostlineProgram,
  getPaperPerpsProgram,
  getProvider,
} from "./client";

const ARMED = 1;
const PENDING = 2;
const FIRED = 3;
const HEARTBEAT_MS = 30_000;
const POLL_INTERVAL_MS = 1_000;

async function main() {
  const offset = process.env.CLUSTER_OFFSET ?? "0";
  const clusterOffset = Number(offset);
  if (!/^\d+$/.test(offset) || clusterOffset > 0xffffffff) {
    throw new Error("CLUSTER_OFFSET must be a u32");
  }

  const provider = getProvider();
  const ghostline = getGhostlineProgram(provider);
  const venue = getPaperPerpsProgram(provider);
  const config = getConfigAddress(ghostline.programId);
  const [settings, mxe] = await Promise.all([
    ghostline.account.config.fetch(config),
    getArciumProgram(provider).account.mxeAccount.fetch(
      getMXEAccAddress(ghostline.programId)
    ),
  ]);
  if (!settings.venueProgram.equals(venue.programId)) {
    throw new Error(
      "Ghostline config serves a venue that this keeper cannot read"
    );
  }
  if (mxe.cluster !== clusterOffset) {
    throw new Error(
      `CLUSTER_OFFSET=${clusterOffset} differs from the MXE cluster ${mxe.cluster}`
    );
  }

  const { market, checkCooldownSlots, pendingTimeoutSlots } = settings;
  const lastCheckTimes = new Map<number, number>();
  console.log(
    `Watching market ${market.toBase58()} on cluster ${clusterOffset}`
  );

  for (;;) {
    try {
      const [{ markPrice }, stops, currentSlot] = await Promise.all([
        venue.account.market.fetch(market),
        ghostline.account.ghostStop.all(),
        provider.connection.getSlot("confirmed"),
      ]);
      const slot = new BN(currentSlot);
      const activeCheckSlots = new Set<number>();

      for (const { publicKey, account: stop } of stops) {
        if (!stop.market.equals(market)) continue;

        try {
          if (stop.status === FIRED) {
            const signature = await ghostline.methods
              .executeFired()
              .accountsPartial({
                config,
                market,
                stop: publicKey,
                trader: stop.trader,
                delegate: getDelegateAddress(ghostline.programId, stop.trader),
                venueProgram: venue.programId,
              })
              .rpc();
            console.log(`Execute ${publicKey.toBase58()} ${signature}`);
            continue;
          }

          const expired =
            stop.status === PENDING &&
            slot.gt(stop.pendingSinceSlot.add(pendingTimeoutSlots));
          if (stop.status !== ARMED && !expired) continue;
          if (slot.lt(stop.lastCheckSlot.add(checkCooldownSlots))) continue;

          const outsideBand =
            stop.checks === 0 ||
            markPrice.lt(stop.lowCheckedMark) ||
            markPrice.gt(stop.highCheckedMark);
          if (!expired && !outsideBand) {
            const lastCheckSlot = stop.lastCheckSlot.toNumber();
            activeCheckSlots.add(lastCheckSlot);
            let lastCheckTime = lastCheckTimes.get(lastCheckSlot);
            if (lastCheckTime === undefined) {
              // Restarting recovers the heartbeat from the last on-chain sample when available.
              const blockTime = await provider.connection
                .getBlockTime(lastCheckSlot)
                .catch(() => null);
              lastCheckTime =
                blockTime === null ? Date.now() : blockTime * 1_000;
              lastCheckTimes.set(lastCheckSlot, lastCheckTime);
            }
            if (Date.now() - lastCheckTime < HEARTBEAT_MS) continue;
          }

          const computationOffset = new BN(randomBytes(8), "le");
          const signature = await ghostline.methods
            .checkStop(computationOffset)
            .accountsPartial({
              ...getCheckStopAccounts(
                ghostline.programId,
                clusterOffset,
                computationOffset,
                stop.trader,
                market
              ),
              payer: provider.wallet.publicKey,
            })
            .rpc();
          console.log(`Check ${publicKey.toBase58()} ${signature}`);
        } catch (error) {
          console.error(`Stop ${publicKey.toBase58()}`, error);
        }
      }

      for (const checkSlot of lastCheckTimes.keys()) {
        if (!activeCheckSlots.has(checkSlot)) lastCheckTimes.delete(checkSlot);
      }
    } catch (error) {
      console.error("Keeper poll failed", error);
    }
    await delay(POLL_INTERVAL_MS);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
