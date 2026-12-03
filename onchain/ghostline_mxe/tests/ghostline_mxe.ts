import * as anchor from "@anchor-lang/core";
import { strict as assert } from "assert";
import { randomBytes } from "crypto";
import { expect } from "chai";
import {
  awaitComputationFinalization,
  deserializeLE,
  getArciumEnv,
  getComputationAccAddress,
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
  getStopAddress,
  HALF_SPREAD_BPS,
  initCheckStopCompDef,
  initMarket,
} from "../scripts/client";

const INITIAL_MARK = 150_000_000;
const TRIGGER_MARK = 145_000_000;
const POSITION_LOTS = 10_000;
const SLIPPAGE_BPS = 200;
const ARMED = 1;
const FIRED = 3;
const EXECUTED = 4;
const CANCELED = 5;
const options = {
  commitment: "confirmed",
  preflightCommitment: "confirmed",
} as const;

describe("Ghostline encrypted stop-loss", () => {
  const provider = anchor.AnchorProvider.env();
  const program = getGhostlineProgram(provider);
  const venue = getPaperPerpsProgram(provider);
  const clusterOffset = getArciumEnv().arciumClusterOffset;
  const market = getMarketAddress(venue.programId);
  const config = getConfigAddress(program.programId);
  const owner = provider.wallet.publicKey;
  const keeper = anchor.web3.Keypair.generate();
  const keeperProvider = new anchor.AnchorProvider(
    provider.connection,
    new anchor.Wallet(keeper),
    options
  );
  const keeperProgram = getGhostlineProgram(keeperProvider);
  const traderIndex = 0;
  const [trader] = anchor.web3.PublicKey.findProgramAddressSync(
    [Buffer.from("trader"), owner.toBuffer(), Buffer.from([traderIndex])],
    venue.programId
  );
  const stop = getStopAddress(program.programId, trader);
  const delegate = getDelegateAddress(program.programId, trader);
  const eventParser = new anchor.EventParser(program.programId, program.coder);
  const executeAccounts = {
    config,
    market,
    trader,
    delegate,
    stop,
    venueProgram: venue.programId,
  };
  let mxePublicKey: Uint8Array;

  before(async () => {
    await initMarket(venue, market, owner, new anchor.BN(INITIAL_MARK));
    await venue.methods
      .registerTrader(traderIndex)
      .accountsPartial({ market, trader, authority: owner })
      .rpc(options);
    await venue.methods
      .demoDeposit(new anchor.BN(1_000_000_000))
      .accountsPartial({ trader, authority: owner })
      .rpc(options);
    await openLong();

    await provider.sendAndConfirm(
      new anchor.web3.Transaction().add(
        anchor.web3.SystemProgram.transfer({
          fromPubkey: owner,
          toPubkey: keeper.publicKey,
          lamports: anchor.web3.LAMPORTS_PER_SOL,
        })
      ),
      [],
      options
    );

    await program.methods
      .initConfig()
      .accountsPartial({
        admin: owner,
        config,
        market,
        venueProgram: venue.programId,
      })
      .rpc(options);
    const settings = await program.account.config.fetch(config, "confirmed");
    expect(settings.checkCooldownSlots.toNumber()).to.equal(2);
    expect(settings.pendingTimeoutSlots.toNumber()).to.equal(150);
    expect(settings.maxSlippageBps).to.equal(SLIPPAGE_BPS);
    await initCheckStopCompDef(program, provider);
    mxePublicKey = await waitForMxePublicKey(provider, program.programId);
  });

  it("rejects an impersonator and arms the owner's atomically delegated stop", async () => {
    await expectProgramError(
      createStop(keeperProgram, keeper.publicKey).rpc(options),
      "UnauthorizedOwner"
    );
    expect(
      await program.account.ghostStop.fetchNullable(stop, "confirmed")
    ).to.equal(null);

    await armStop();
    const armed = await program.account.ghostStop.fetch(stop, "confirmed");
    const position = await venue.account.trader.fetch(trader, "confirmed");
    expect(armed.status).to.equal(ARMED);
    expect(armed.owner.equals(owner)).to.equal(true);
    expect(position.baseLots.toNumber()).to.equal(POSITION_LOTS);
    expect(position.positionAuthority.equals(delegate)).to.equal(true);
  });

  it("checks the venue mark privately and lets an independent keeper execute the fired stop", async () => {
    await expectProgramError(
      keeperProgram.methods
        .executeFired()
        .accountsPartial(executeAccounts)
        .rpc(options),
      "StopNotFired"
    );

    const safeOffset = randomComputationOffset();
    await checkStop(keeperProgram, safeOffset).rpc(options);
    expect(await callbackEvents(safeOffset)).to.be.empty;

    const armed = await program.account.ghostStop.fetch(stop, "confirmed");
    expect(armed.status).to.equal(ARMED);
    expect(armed.checks).to.equal(1);
    expect(armed.lastCheckMark.toNumber()).to.equal(INITIAL_MARK);
    expect(armed.lowCheckedMark.toNumber()).to.equal(INITIAL_MARK);
    expect(armed.highCheckedMark.toNumber()).to.equal(INITIAL_MARK);

    for (const mark of [148_000_000, 146_000_000, TRIGGER_MARK]) {
      await venue.methods
        .demoMoveMark(new anchor.BN(mark))
        .accountsPartial({ market })
        .rpc(options);
    }
    const settings = await program.account.config.fetch(config, "confirmed");
    await waitForSlot(
      armed.lastCheckSlot.add(settings.checkCooldownSlots).toNumber()
    );

    const firedOffset = randomComputationOffset();
    await checkStop(keeperProgram, firedOffset).rpc(options);
    const events = await callbackEvents(firedOffset);
    const fired = await program.account.ghostStop.fetch(stop, "confirmed");

    expect(fired.status).to.equal(FIRED);
    expect(fired.firedMark.toNumber()).to.equal(TRIGGER_MARK);
    expect(fired.firedSlot.toNumber()).to.be.greaterThan(0);
    const firedEvent = events.find(({ name }) => name === "stopFired");
    assert.ok(firedEvent, "StopFired event missing from callback");
    expect(firedEvent.data.stop.toBase58()).to.equal(stop.toBase58());
    expect(firedEvent.data.trader.toBase58()).to.equal(trader.toBase58());
    expect(firedEvent.data.mark.toString()).to.equal(String(TRIGGER_MARK));
    expect(firedEvent.data.slot.toString()).to.equal(
      fired.firedSlot.toString()
    );

    const executeSignature = await keeperProgram.methods
      .executeFired()
      .accountsPartial(executeAccounts)
      .rpc(options);
    const executed = await program.account.ghostStop.fetch(stop, "confirmed");
    const position = await venue.account.trader.fetch(trader, "confirmed");
    const expectedFill = Math.floor(
      (TRIGGER_MARK * (10_000 - HALF_SPREAD_BPS)) / 10_000
    );

    expect(position.baseLots.isZero()).to.equal(true);
    expect(executed.status).to.equal(EXECUTED);
    expect(executed.execPrice.toNumber()).to.equal(expectedFill);
    const executeEvents = await transactionEvents(
      executeSignature,
      "ExecuteFired"
    );
    const executedEvent = executeEvents.find(
      ({ name }) => name === "stopExecuted"
    );
    assert.ok(executedEvent, "StopExecuted event missing from execution");
    expect(executedEvent.data.stop.toBase58()).to.equal(stop.toBase58());
    expect(executedEvent.data.trader.toBase58()).to.equal(trader.toBase58());
    expect(executedEvent.data.price.toString()).to.equal(String(expectedFill));
    expect(executedEvent.data.slot.toString()).to.equal(
      executed.execSlot.toString()
    );
  });

  it("re-arms a terminal stop, ignores a late firing callback after cancellation, and closes the stop", async () => {
    await openLong();
    await armStop();
    const armed = await program.account.ghostStop.fetch(stop, "confirmed");
    expect(armed.status).to.equal(ARMED);
    expect(armed.checks).to.equal(0);

    // Queue and cancel atomically. The MPC nodes can only see the queue after
    // both instructions commit, so any successful callback is necessarily late.
    const offset = randomComputationOffset();
    const cancel = await program.methods
      .cancelStop()
      .accountsPartial({ owner, stop })
      .instruction();
    await checkStop(program, offset).postInstructions([cancel]).rpc(options);
    const canceled = await program.account.ghostStop.fetch(stop, "confirmed");
    expect(canceled.status).to.equal(CANCELED);

    expect(await callbackEvents(offset)).to.be.empty;
    const afterCallback = await program.account.ghostStop.fetch(
      stop,
      "confirmed"
    );
    expect(afterCallback).to.deep.equal(canceled);

    await program.methods
      .closeStop()
      .accountsPartial({ owner, stop })
      .rpc(options);
    expect(
      await program.account.ghostStop.fetchNullable(stop, "confirmed")
    ).to.equal(null);
  });

  function createStop(client: typeof program, signer: anchor.web3.PublicKey) {
    const privateKey = x25519.utils.randomSecretKey();
    const clientPublicKey = x25519.getPublicKey(privateKey);
    const cipher = new RescueCipher(
      x25519.getSharedSecret(privateKey, mxePublicKey)
    );
    const nonce = randomBytes(16);
    const [price, isTakeProfit] = cipher.encrypt(
      [BigInt(TRIGGER_MARK), BigInt(0)],
      nonce
    );

    return client.methods
      .createStop(
        Array.from(price),
        Array.from(isTakeProfit),
        Array.from(clientPublicKey),
        new anchor.BN(deserializeLE(nonce).toString()),
        SLIPPAGE_BPS
      )
      .accountsPartial({ owner: signer, config, trader, delegate, stop });
  }

  async function armStop() {
    const delegateTrader = await venue.methods
      .delegateTrader(delegate)
      .accountsPartial({ trader, authority: owner })
      .instruction();
    await createStop(program, owner)
      .preInstructions([delegateTrader])
      .rpc(options);
  }

  async function openLong() {
    await venue.methods
      .placeMarketOrder(
        0,
        new anchor.BN(POSITION_LOTS),
        new anchor.BN(200_000_000),
        false
      )
      .accountsPartial({ market, trader, signer: owner })
      .rpc(options);
  }

  function checkStop(client: typeof program, offset: anchor.BN) {
    return client.methods.checkStop(offset).accountsPartial({
      ...getCheckStopAccounts(
        program.programId,
        clusterOffset,
        offset,
        trader,
        market
      ),
      payer: client.provider.publicKey,
    });
  }

  async function callbackEvents(offset: anchor.BN) {
    await awaitComputationFinalization(
      provider,
      offset,
      program.programId,
      "confirmed"
    );
    const computation = getComputationAccAddress(clusterOffset, offset);
    // Both Arx nodes can submit callbacks. The newest signature may belong
    // to a redundant transaction that failed after the successful callback.
    for (let attempt = 0; attempt < 20; attempt++) {
      const signatures = await provider.connection.getSignaturesForAddress(
        computation,
        { limit: 10 },
        "confirmed"
      );
      for (const { err, signature } of signatures) {
        if (err) continue;
        const metadata = (await fetchTransaction(signature))?.meta;
        const logs = metadata?.logMessages;
        if (
          metadata?.err === null &&
          logs?.includes("Program log: Instruction: CheckStopCallback")
        ) {
          return [...eventParser.parseLogs(logs)];
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error(
      `No successful callback transaction found for ${computation}`
    );
  }

  function fetchTransaction(signature: string) {
    return provider.connection.getTransaction(signature, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 0,
    });
  }

  async function transactionEvents(signature: string, instruction: string) {
    const transaction = await fetchTransaction(signature);
    const logs = transaction?.meta?.logMessages;
    if (!logs) {
      throw new Error(`Missing logs for transaction ${signature}`);
    }
    expect(transaction.meta.err, `transaction ${signature}`).to.equal(null);
    expect(logs).to.include(`Program log: Instruction: ${instruction}`);
    return [...eventParser.parseLogs(logs)];
  }

  async function waitForSlot(minimum: number) {
    for (let attempt = 0; attempt < 100; attempt++) {
      if ((await provider.connection.getSlot("confirmed")) >= minimum) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`Local validator did not reach slot ${minimum}`);
  }
});

function randomComputationOffset() {
  return new anchor.BN(randomBytes(8), "hex");
}

async function expectProgramError(transaction: Promise<string>, code: string) {
  await assert.rejects(
    transaction,
    (error: unknown) =>
      error instanceof anchor.AnchorError && error.error.errorCode.code === code
  );
}

async function waitForMxePublicKey(
  provider: anchor.AnchorProvider,
  programId: anchor.web3.PublicKey
) {
  let lastError: unknown;
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      const key = await getMXEPublicKey(provider, programId);
      if (key) {
        return key;
      }
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  throw new Error(`MXE public key is unavailable: ${lastError}`);
}
