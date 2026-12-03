import { Connection, Keypair, Transaction, VersionedTransaction } from '@solana/web3.js'
import { AnchorProvider } from '@anchor-lang/core'
import type { AnchorWallet } from '@solana/wallet-adapter-react'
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

export const connection = new Connection(RPC_URL, { commitment: 'confirmed', disableRetryOnRateLimit: true })

const OPTS = { commitment: 'confirmed', preflightCommitment: 'confirmed', skipPreflight: false } as const
export function makeProvider(kp: Keypair) {
  return new AnchorProvider(connection, burnerWallet(kp), OPTS)
}
/** Provider for a connected browser wallet (Phantom, Solflare, Backpack, Jupiter…). */
export function makeWalletProvider(w: AnchorWallet) {
  return new AnchorProvider(connection, w, OPTS)
}
