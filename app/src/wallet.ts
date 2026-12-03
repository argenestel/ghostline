import { Connection, Keypair, LAMPORTS_PER_SOL, Transaction, VersionedTransaction } from '@solana/web3.js'
import { AnchorProvider } from '@anchor-lang/core'
import { RPC_URL } from './config'

/**
 * Devnet test wallet: a throwaway keypair kept in this browser's localStorage.
 * Never send it anything of real value.
 */
const KEY = 'ghostline.burner.v1'

export function loadBurner(): Keypair {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw)))
  } catch { /* fall through and create a new one */ }
  const kp = Keypair.generate()
  try { localStorage.setItem(KEY, JSON.stringify(Array.from(kp.secretKey))) } catch { /* storage unavailable */ }
  return kp
}

export function resetBurner() {
  try { localStorage.removeItem(KEY) } catch { /* ignore */ }
}

export function burnerWallet(kp: Keypair) {
  const sign = <T extends Transaction | VersionedTransaction>(tx: T): T => {
    if (tx instanceof VersionedTransaction) tx.sign([kp])
    else tx.partialSign(kp)
    return tx
  }
  return {
    publicKey: kp.publicKey,
    payer: kp,
    signTransaction: async <T extends Transaction | VersionedTransaction>(tx: T) => sign(tx),
    signAllTransactions: async <T extends Transaction | VersionedTransaction>(txs: T[]) => txs.map(sign),
  }
}

export const connection = new Connection(RPC_URL, 'confirmed')

export function makeProvider(kp: Keypair) {
  return new AnchorProvider(connection, burnerWallet(kp), { commitment: 'confirmed', skipPreflight: false })
}

/** The whole demo costs well under this: two small accounts plus ~20k lamports per MPC check. */
export const MIN_SOL = 0.05

/** Ask the devnet faucet for 1 SOL. It is often rate-limited; the UI then asks for a manual transfer. */
export async function requestDevnetSol(kp: Keypair) {
  const sig = await connection.requestAirdrop(kp.publicKey, LAMPORTS_PER_SOL)
  await connection.confirmTransaction(sig, 'confirmed')
  return connection.getBalance(kp.publicKey)
}
