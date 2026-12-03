import { PublicKey } from '@solana/web3.js'

/** Solana devnet + Arcium devnet cluster 456. Set VITE_RPC_URL to use a dedicated devnet RPC (the public one rate-limits). */
export const RPC_URL: string = import.meta.env.VITE_RPC_URL ?? 'https://api.devnet.solana.com'
export const CLUSTER = 'devnet'
export const ARCIUM_CLUSTER_OFFSET: number = Number(import.meta.env.VITE_ARCIUM_CLUSTER_OFFSET ?? 456)

export const PAPER_PERPS_ID = new PublicKey('3YiPvueWE6VSDdyxvqhXmJneNQB8U7omAia4gb2J75Cj')
export const MARKET_SYMBOL = 'SOL-PERP'

/** Units used by paper_perps. */
export const MICRO = 1_000_000 // micro-USD per USD
export const LOTS_PER_SOL = 1_000 // 1 lot = 0.001 SOL

export const explorerTx = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`
export const explorerAddr = (addr: string) => `https://explorer.solana.com/address/${addr}?cluster=devnet`

export const usd = (micro: number | bigint) => '$' + (Number(micro) / MICRO).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const sol = (lots: number) => (lots / LOTS_PER_SOL).toLocaleString(undefined, { maximumFractionDigits: 3 })
