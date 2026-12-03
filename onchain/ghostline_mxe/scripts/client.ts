import * as anchor from "@anchor-lang/core";
import {
  getArciumProgram,
  getCircuitState,
  getClusterAccAddress,
  getCompDefAccAddress,
  getCompDefAccOffset,
  getComputationAccAddress,
  getExecutingPoolAccAddress,
  getLookupTableAddress,
  getMXEAccAddress,
  getMempoolAccAddress,
  getRawCircuitAccAddress,
  uploadCircuit,
} from "@arcium-hq/client";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { GhostlineMxe } from "../target/types/ghostline_mxe";
import type { PaperPerps } from "../../paper-perps/target/types/paper_perps";

const GHOSTLINE_IDL =
  require("../target/idl/ghostline_mxe.json") as GhostlineMxe;
const PAPER_PERPS_IDL =
  require("../../paper-perps/target/idl/paper_perps.json") as PaperPerps;
const CIRCUIT = "check_stop_reveal";
const COMP_DEF_OFFSET = Buffer.from(
  getCompDefAccOffset(CIRCUIT)
).readUInt32LE();
const MARKET_SYMBOL = Buffer.from("SOL-PERP");
const COMMITMENT = "confirmed";
const UPLOAD_BATCH_SIZE = Number(process.env.UPLOAD_BATCH_SIZE ?? 8);

export const HALF_SPREAD_BPS = 25;
const MAINTENANCE_MARGIN_BPS = 500;
/** Orders need a mark newer than this (~60 s at 400 ms slots). */
export const MAX_STALENESS_SLOTS = 150;
export const USDC = 1_000_000;

export function getProvider(): anchor.AnchorProvider {
  const url = process.env.RPC_URL || "http://127.0.0.1:8899";
  const keypairPath =
    process.env.KEYPAIR || join(homedir(), ".config/solana/id.json");
  const secretKey = JSON.parse(
    readFileSync(keypairPath.replace(/^~(?=\/)/, homedir()), "utf8")
  );
  const wallet = new anchor.Wallet(
    Keypair.fromSecretKey(Uint8Array.from(secretKey))
  );
  return new anchor.AnchorProvider(new Connection(url, COMMITMENT), wallet, {
    commitment: COMMITMENT,
    preflightCommitment: COMMITMENT,
  });
}

export function getGhostlineProgram(provider: anchor.AnchorProvider) {
  return new anchor.Program<GhostlineMxe>(GHOSTLINE_IDL, provider);
}

export function getPaperPerpsProgram(provider: anchor.AnchorProvider) {
  return new anchor.Program<PaperPerps>(PAPER_PERPS_IDL, provider);
}

export function getConfigAddress(programId: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("config_v2")],
    programId
  )[0];
}

export function getStopAddress(
  programId: PublicKey,
  trader: PublicKey
): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("stop"), trader.toBuffer()],
    programId
  )[0];
}

export function getDelegateAddress(
  programId: PublicKey,
  trader: PublicKey
): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("delegate"), trader.toBuffer()],
    programId
  )[0];
}

export function getMarketAddress(venueProgramId: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("market"), Buffer.from("v2"), MARKET_SYMBOL],
    venueProgramId
  )[0];
}

export function getTraderAddress(venueProgramId: PublicKey, market: PublicKey, owner: PublicKey, index = 0): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("trader"), market.toBuffer(), owner.toBuffer(), Buffer.from([index])],
    venueProgramId
  )[0];
}

export function getMintAddress(venueProgramId: PublicKey, market: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from("mint"), market.toBuffer()], venueProgramId)[0];
}

export function getVaultAddress(venueProgramId: PublicKey, market: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from("vault"), market.toBuffer()], venueProgramId)[0];
}

const TOKEN_PROGRAM_ID = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const ASSOCIATED_TOKEN_PROGRAM_ID = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
export function getAtaAddress(owner: PublicKey, mint: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([owner.toBuffer(), TOKEN_PROGRAM_ID.toBuffer(), mint.toBuffer()], ASSOCIATED_TOKEN_PROGRAM_ID)[0];
}

export function getProofAddress(programId: PublicKey, index: anchor.BN | number): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("proof"), new anchor.BN(index).toArrayLike(Buffer, "le", 8)],
    programId
  )[0];
}

export function getCheckStopAccounts(
  programId: PublicKey,
  clusterOffset: number,
  computationOffset: anchor.BN,
  trader: PublicKey,
  market: PublicKey
) {
  return {
    config: getConfigAddress(programId),
    stop: getStopAddress(programId, trader),
    trader,
    market,
    mxeAccount: getMXEAccAddress(programId),
    mempoolAccount: getMempoolAccAddress(clusterOffset),
    executingPool: getExecutingPoolAccAddress(clusterOffset),
    computationAccount: getComputationAccAddress(
      clusterOffset,
      computationOffset
    ),
    compDefAccount: getCompDefAccAddress(programId, COMP_DEF_OFFSET),
    clusterAccount: getClusterAccAddress(clusterOffset),
  };
}

export async function initMarket(
  venue: anchor.Program<PaperPerps>,
  market: PublicKey,
  admin: PublicKey,
  initialMark: anchor.BN,
  oracleAuthority: PublicKey
): Promise<string> {
  return venue.methods
    .initMarket(
      Array.from(MARKET_SYMBOL),
      initialMark,
      HALF_SPREAD_BPS,
      MAINTENANCE_MARGIN_BPS,
      new anchor.BN(MAX_STALENESS_SLOTS),
      oracleAuthority
    )
    .accountsPartial({
      market,
      admin,
      collateralMint: getMintAddress(venue.programId, market),
      vault: getVaultAddress(venue.programId, market),
    })
    .rpc({ commitment: COMMITMENT });
}

export async function initCheckStopCompDef(
  program: anchor.Program<GhostlineMxe>,
  provider: anchor.AnchorProvider
): Promise<void> {
  const arcium = getArciumProgram(provider);
  const compDefAccount = getCompDefAccAddress(
    program.programId,
    COMP_DEF_OFFSET
  );
  let definition =
    await arcium.account.computationDefinitionAccount.fetchNullable(
      compDefAccount
    );
  if (!definition) {
    const mxeAccount = getMXEAccAddress(program.programId);
    const mxe = await arcium.account.mxeAccount.fetch(mxeAccount);
    await program.methods
      .initCheckStopRevealCompDef()
      .accountsPartial({
        compDefAccount,
        payer: provider.wallet.publicKey,
        mxeAccount,
        addressLookupTable: getLookupTableAddress(
          program.programId,
          mxe.lutOffsetSlot
        ),
      })
      .rpc({ commitment: COMMITMENT });
    definition = await arcium.account.computationDefinitionAccount.fetch(
      compDefAccount
    );
  }

  if (definition.deactivationSlot !== null) {
    throw new Error(`${CIRCUIT} computation definition is deactivated`);
  }
  if (getCircuitState(definition.circuitSource) !== "OnchainPending") return;

  const circuit = readFileSync(join(__dirname, `../build/${CIRCUIT}.arcis`));
  if (circuit.length !== definition.definition.circuitLen) {
    throw new Error(
      `The local ${CIRCUIT} circuit length differs from the on-chain definition`
    );
  }
  await resumeAllocatedCircuitBuffers(
    arcium,
    provider,
    program.programId,
    compDefAccount,
    circuit
  );
  await uploadCircuit(
    provider,
    CIRCUIT,
    program.programId,
    circuit,
    false,
    UPLOAD_BATCH_SIZE,
    {
      skipPreflight: true,
      preflightCommitment: COMMITMENT,
      commitment: COMMITMENT,
    }
  );
}

async function resumeAllocatedCircuitBuffers(
  arcium: ReturnType<typeof getArciumProgram>,
  provider: anchor.AnchorProvider,
  programId: PublicKey,
  compDef: PublicKey,
  circuit: Buffer
): Promise<void> {
  // Arcium 0.16's uploader skips preallocated buffers based on size alone.
  // Restore any missing writes left by an interrupted upload before it finalizes.
  const headerSize = 9;
  const maxBufferBytes = 10 * 1024 * 1024 - headerSize;
  const uploadBytes = 814;
  for (let start = 0; start < circuit.length; start += maxBufferBytes) {
    const index = start / maxBufferBytes;
    const part = circuit.subarray(start, start + maxBufferBytes);
    const account = await provider.connection.getAccountInfo(
      getRawCircuitAccAddress(compDef, index)
    );
    if (!account || account.data.length < headerSize + part.length) continue;
    for (let offset = 0; offset < part.length; offset += uploadBytes) {
      const bytes = part.subarray(offset, offset + uploadBytes);
      const existing = account.data.subarray(
        headerSize + offset,
        headerSize + offset + bytes.length
      );
      if (bytes.equals(existing)) continue;

      const payload = Buffer.alloc(uploadBytes);
      payload.set(bytes);
      await arcium.methods
        .uploadCircuit(
          COMP_DEF_OFFSET,
          programId,
          index,
          Array.from(payload),
          offset
        )
        .accountsPartial({ signer: provider.wallet.publicKey })
        .rpc({ commitment: COMMITMENT });
    }
  }
}
