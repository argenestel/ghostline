import { BN, Program, type AnchorProvider } from '@anchor-lang/core'
import { PublicKey } from '@solana/web3.js'
import {
  RescueCipher, x25519, deserializeLE, getMXEPublicKey,
  getMXEAccAddress, getMempoolAccAddress, getExecutingPoolAccAddress, getComputationAccAddress,
  getCompDefAccAddress, getCompDefAccOffset, getClusterAccAddress,
} from '@arcium-hq/client'
import idl from './idl/ghostline_mxe.json'
import type { GhostlineMxe } from './idl/ghostline_mxe'
import { ARCIUM_CLUSTER_OFFSET, PAPER_PERPS_ID } from './config'
import type { Venue } from './venue'

/** Client for the Ghostline Arcium program: encrypted stops, permissionless checks and execution. */
export const STATUS = { 1: 'Armed', 2: 'Checking', 3: 'Fired', 4: 'Executed', 5: 'Canceled', 6: 'Retired' } as Record<number, string>
export const GHOSTLINE_ID = new PublicKey((idl as { address: string }).address)

export type GhostStopState = {
  address: PublicKey; owner: PublicKey; trader: PublicKey; status: number; slippageBps: number
  clientPubkey: Uint8Array; nonce: bigint; ctPrice: Uint8Array; ctIsTp: Uint8Array
  checks: number; lastCheckSlot: number; lastCheckMark: number; lowChecked: number; highChecked: number
  pendingMark: number; pendingSince: number; pendingIsLong: boolean
  firedMark: number; firedSlot: number; execPrice: number; execSlot: number; createdSlot: number
}

const enc = new TextEncoder()
export const configPda = () => PublicKey.findProgramAddressSync([enc.encode('config')], GHOSTLINE_ID)[0]
export const stopPda = (trader: PublicKey) => PublicKey.findProgramAddressSync([enc.encode('stop'), trader.toBytes()], GHOSTLINE_ID)[0]
export const delegatePda = (trader: PublicKey) => PublicKey.findProgramAddressSync([enc.encode('delegate'), trader.toBytes()], GHOSTLINE_ID)[0]
const compDefOffset = () => new DataView(Uint8Array.from(getCompDefAccOffset('check_stop')).buffer).getUint32(0, true)

const n = (x: BN | number) => (typeof x === 'number' ? x : Number(x.toString()))
const randomOffset = () => new BN(crypto.getRandomValues(new Uint8Array(8)), 'le')

/** The owner's private receipt: the plaintext level, kept only in this browser. */
export type Receipt = { stop: string; price: number; isTp: boolean; secret: number[]; createdAt: number }
const RKEY = (stop: PublicKey) => `ghostline.receipt.${stop.toBase58()}`
export function loadReceipt(stop: PublicKey): Receipt | null {
  try { const r = localStorage.getItem(RKEY(stop)); return r ? (JSON.parse(r) as Receipt) : null } catch { return null }
}
function saveReceipt(r: Receipt) { try { localStorage.setItem(`ghostline.receipt.${r.stop}`, JSON.stringify(r)) } catch { /* storage unavailable */ } }

export class Ghost {
  program: Program<GhostlineMxe>
  provider: AnchorProvider
  venue: Venue
  constructor(provider: AnchorProvider, venue: Venue) {
    this.provider = provider
    this.venue = venue
    this.program = new Program<GhostlineMxe>(idl as GhostlineMxe, provider)
  }
  get trader() { return this.venue.trader }
  get stop() { return stopPda(this.trader) }
  get delegate() { return delegatePda(this.trader) }

  async configExists() { return !!(await this.program.account.config.fetchNullable(configPda())) }

  decodeStop(addr: PublicKey, data: Uint8Array | null | undefined) { return data ? toState(addr, this.program.coder.accounts.decode('ghostStop', Buffer.from(data))) : null }

  async fetchStop(addr = this.stop): Promise<GhostStopState | null> {
    const s = await this.program.account.ghostStop.fetchNullable(addr)
    return s ? toState(addr, s) : null
  }
  /** Every Ghost Stop on chain: what a watcher sees (ciphertext, never the level). */
  async fetchAllStops(): Promise<GhostStopState[]> {
    const all = await this.program.account.ghostStop.all()
    return all.map(({ publicKey, account }) => toState(publicKey, account))
  }

  /** Encrypt the level in this browser for the Arcium MXE, then delegate + create in one transaction. */
  async arm(priceMicro: number, isTp: boolean, slippageBps: number) {
    const mxePub = await getMXEPublicKey(this.provider, GHOSTLINE_ID)
    if (!mxePub) throw new Error('The Arcium MXE key is not available yet on devnet. Try again in a minute.')
    const secret = x25519.utils.randomSecretKey()
    const pub = x25519.getPublicKey(secret)
    const cipher = new RescueCipher(x25519.getSharedSecret(secret, mxePub))
    const nonce = crypto.getRandomValues(new Uint8Array(16))
    const [ctPrice, ctIsTp] = cipher.encrypt([BigInt(Math.round(priceMicro)), isTp ? 1n : 0n], nonce)
    const delegateIx = await this.venue.delegateIx(this.delegate)
    const sig = await this.program.methods
      .createStop(Array.from(ctPrice), Array.from(ctIsTp), Array.from(pub), new BN(deserializeLE(nonce).toString()), slippageBps)
      .accountsPartial({ owner: this.provider.wallet.publicKey, config: configPda(), trader: this.trader, delegate: this.delegate, stop: this.stop })
      .preInstructions([delegateIx])
      .rpc()
    saveReceipt({ stop: this.stop.toBase58(), price: priceMicro, isTp, secret: Array.from(secret), createdAt: Date.now() })
    return sig
  }

  /** Anyone may call this. The program reads the mark itself; the caller supplies no price. */
  async check(trader = this.trader) {
    const offset = randomOffset()
    const c = ARCIUM_CLUSTER_OFFSET
    return this.program.methods.checkStop(offset).accountsPartial({
      payer: this.provider.wallet.publicKey,
      config: configPda(), market: this.venue.market, trader, stop: stopPda(trader),
      mxeAccount: getMXEAccAddress(GHOSTLINE_ID), mempoolAccount: getMempoolAccAddress(c), executingPool: getExecutingPoolAccAddress(c),
      computationAccount: getComputationAccAddress(c, offset), compDefAccount: getCompDefAccAddress(GHOSTLINE_ID, compDefOffset()),
      clusterAccount: getClusterAccAddress(c),
    }).rpc()
  }

  /** Anyone may call this once the stop has fired. Reduce-only, bounded, must leave the position flat. */
  async execute(trader = this.trader) {
    return this.program.methods.executeFired().accountsPartial({
      config: configPda(), market: this.venue.market, trader, delegate: delegatePda(trader), stop: stopPda(trader), venueProgram: PAPER_PERPS_ID,
    }).rpc()
  }
  async cancel() { return this.program.methods.cancelStop().accountsPartial({ owner: this.provider.wallet.publicKey, stop: this.stop }).rpc() }
  async close() { return this.program.methods.closeStop().accountsPartial({ owner: this.provider.wallet.publicKey, stop: this.stop }).rpc() }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toState(address: PublicKey, s: any): GhostStopState {
  return {
    address, owner: s.owner, trader: s.trader, status: s.status, slippageBps: s.slippageBps,
    clientPubkey: Uint8Array.from(s.clientPubkey), nonce: BigInt(s.nonce.toString()), ctPrice: Uint8Array.from(s.ctPrice), ctIsTp: Uint8Array.from(s.ctIsTp),
    checks: s.checks, lastCheckSlot: n(s.lastCheckSlot), lastCheckMark: n(s.lastCheckMark), lowChecked: n(s.lowCheckedMark), highChecked: n(s.highCheckedMark),
    pendingMark: n(s.pendingMark), pendingSince: n(s.pendingSinceSlot), pendingIsLong: s.pendingIsLong,
    firedMark: n(s.firedMark), firedSlot: n(s.firedSlot), execPrice: n(s.execPrice), execSlot: n(s.execSlot), createdSlot: n(s.createdSlot),
  }
}

export const hex = (b: Uint8Array, len = 32) => Array.from(b.slice(0, len)).map((x) => x.toString(16).padStart(2, '0')).join('').replace(/(.{4})/g, '$1 ').trim()
