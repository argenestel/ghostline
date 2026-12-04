import { PublicKey } from '@solana/web3.js'

export const isDevnet = (import.meta.env.VITE_CLUSTER || 'devnet') === 'devnet'
export const CLUSTER = isDevnet ? 'devnet' : 'mainnet'
const validCluster = isDevnet || import.meta.env.VITE_CLUSTER === 'mainnet'
export const RPC_URL: string = import.meta.env.VITE_RPC_URL || (isDevnet ? 'https://api.devnet.solana.com' : 'https://api.mainnet-beta.solana.com')
/** Used when RPC_URL rate-limits or is down (see rpc.ts). */
export const RPC_FALLBACK_URL: string = import.meta.env.VITE_RPC_FALLBACK_URL || ''
export const API_BASE: string = (import.meta.env.VITE_API_BASE || (isDevnet ? '/api' : '')).replace(/\/+$/, '')
export const ARCIUM_CLUSTER_OFFSET = Number(import.meta.env.VITE_ARCIUM_CLUSTER_OFFSET || (isDevnet ? '456' : 'NaN'))

const venueAddress: string = import.meta.env.VITE_VENUE_PROGRAM_ID || (isDevnet ? '3YiPvueWE6VSDdyxvqhXmJneNQB8U7omAia4gb2J75Cj' : '')
const shroudAddress: string = import.meta.env.VITE_GHOSTLINE_PROGRAM_ID || (isDevnet ? '27sevugC52iB78yAoskeNWJXT24Y1ZjoURQktBiHn4ej' : '')
// Missing mainnet addresses allow a build, but never start polling or enable trading.
export const deploymentConfigured = validCluster && (isDevnet || (!!venueAddress && !!shroudAddress && !!API_BASE)) &&
  Number.isInteger(ARCIUM_CLUSTER_OFFSET) && ARCIUM_CLUSTER_OFFSET >= 0 && ARCIUM_CLUSTER_OFFSET <= 0xffff_ffff
export const PAPER_PERPS_ID = venueAddress ? new PublicKey(venueAddress) : PublicKey.default
export const GHOSTLINE_ID = shroudAddress ? new PublicKey(shroudAddress) : PublicKey.default
export const PRIVATE_STOPS_UNAVAILABLE = isDevnet ? 'Private stops are being upgraded.' : 'Private stops are currently unavailable.'

/** Units used by paper_perps. */
export const MICRO = 1_000_000 // micro-USD per USD
export const LOTS_PER_UNIT = 1_000 // 1 lot = 0.001 of the base asset, in every market

const explorerCluster = isDevnet ? '?cluster=devnet' : ''
export const explorerTx = (sig: string) => `https://explorer.solana.com/tx/${sig}${explorerCluster}`
export const explorerAddr = (addr: string) => `https://explorer.solana.com/address/${addr}${explorerCluster}`

export const usd = (micro: number | bigint) => '$' + (Number(micro) / MICRO).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** Size in base units of the traded asset (1 lot = 0.001). */
export const units = (lots: number) => (lots / LOTS_PER_UNIT).toLocaleString('en-US', { maximumFractionDigits: 3 })
