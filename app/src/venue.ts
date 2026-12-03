import { BN, Program, type AnchorProvider } from '@anchor-lang/core'
import { PublicKey, SystemProgram } from '@solana/web3.js'
import idl from './idl/paper_perps.json'
import type { PaperPerps } from './idl/paper_perps'
import { MARKET_SYMBOL, PAPER_PERPS_ID } from './config'

/** Client for the paper_perps mock venue (stands in for Phoenix on localnet/devnet). */
export type MarketState = { address: PublicKey; mark: number; markSlot: number; halfSpreadBps: number; maxMoveBps: number; maintenanceBps: number; admin: PublicKey }
export type TraderState = { address: PublicKey; authority: PublicKey; positionAuthority: PublicKey; collateral: number; baseLots: number; entry: number; realizedPnl: number; sequence: number }
export type NativeStopState = { address: PublicKey; trader: PublicKey; trigger: number; kind: number; slippageBps: number; active: boolean }

const enc = new TextEncoder()
export const symbolBytes = (s: string) => { const b = new Uint8Array(8); b.set(enc.encode(s).slice(0, 8)); return b }

export const marketPda = (symbol = MARKET_SYMBOL) => PublicKey.findProgramAddressSync([enc.encode('market'), symbolBytes(symbol)], PAPER_PERPS_ID)[0]
export const traderPda = (authority: PublicKey, index = 0) => PublicKey.findProgramAddressSync([enc.encode('trader'), authority.toBytes(), Uint8Array.of(index)], PAPER_PERPS_ID)[0]
export const nativeStopPda = (trader: PublicKey) => PublicKey.findProgramAddressSync([enc.encode('stop'), trader.toBytes()], PAPER_PERPS_ID)[0]

const n = (x: BN | number) => (typeof x === 'number' ? x : x.toNumber())

export class Venue {
  program: Program<PaperPerps>
  provider: AnchorProvider
  constructor(provider: AnchorProvider) {
    this.provider = provider
    this.program = new Program<PaperPerps>(idl as PaperPerps, provider)
  }
  get me() { return this.provider.wallet.publicKey }
  get market() { return marketPda() }
  get trader() { return traderPda(this.me) }

  async fetchMarket(): Promise<MarketState | null> {
    const m = await this.program.account.market.fetchNullable(this.market)
    return m ? this.toMarket(m) : null
  }
  async fetchTrader(addr = this.trader): Promise<TraderState | null> {
    const t = await this.program.account.trader.fetchNullable(addr)
    return t ? toTrader(addr, t) : null
  }
  /** Decode raw account data (from one batched getMultipleAccountsInfo call). */
  decodeMarket(data: Uint8Array | null | undefined) { return data ? this.toMarket(this.program.coder.accounts.decode('market', Buffer.from(data))) : null }
  decodeTrader(addr: PublicKey, data: Uint8Array | null | undefined) { return data ? toTrader(addr, this.program.coder.accounts.decode('trader', Buffer.from(data))) : null }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private toMarket(m: any): MarketState {
    return { address: this.market, mark: n(m.markPrice), markSlot: n(m.markUpdatedSlot), halfSpreadBps: m.halfSpreadBps, maxMoveBps: m.maxMarkMoveBps, maintenanceBps: m.maintenanceMarginBps, admin: m.admin }
  }
  /** Every public native stop on the venue: this is what a watcher can read today. */
  async fetchAllNativeStops(): Promise<NativeStopState[]> {
    const all = await this.program.account.nativeStop.all()
    return all.map(({ publicKey, account: s }) => ({ address: publicKey, trader: s.trader, trigger: n(s.triggerPrice), kind: s.kind, slippageBps: s.slippageBps, active: s.active }))
  }
  async fetchAllTraders(): Promise<TraderState[]> {
    const all = await this.program.account.trader.all()
    return all.map(({ publicKey, account }) => toTrader(publicKey, account))
  }

  async registerIxs(usdc: number) {
    return [
      await this.program.methods.registerTrader(0).accountsPartial({ market: this.market, trader: this.trader, authority: this.me, systemProgram: SystemProgram.programId }).instruction(),
      await this.program.methods.demoDeposit(new BN(usdc * 1_000_000)).accountsPartial({ trader: this.trader, authority: this.me }).instruction(),
    ]
  }
  /** Market order with a limit 2% through the mark so it always fills in the demo. */
  async orderIx(side: 0 | 1, lots: number, mark: number, reduceOnly = false) {
    const limit = side === 0 ? Math.floor(mark * 1.02) : Math.floor(mark * 0.98)
    return this.program.methods.placeMarketOrder(side, new BN(lots), new BN(limit), reduceOnly)
      .accountsPartial({ market: this.market, trader: this.trader, signer: this.me }).instruction()
  }

  /** Register a trader account and credit mock collateral, in one transaction. */
  async onboard(usdc: number) {
    return this.program.methods.registerTrader(0)
      .accountsPartial({ market: this.market, trader: this.trader, authority: this.me, systemProgram: SystemProgram.programId })
      .postInstructions([await this.program.methods.demoDeposit(new BN(usdc * 1_000_000)).accountsPartial({ trader: this.trader, authority: this.me }).instruction()])
      .rpc()
  }
  async deposit(usdc: number) {
    return this.program.methods.demoDeposit(new BN(usdc * 1_000_000)).accountsPartial({ trader: this.trader, authority: this.me }).rpc()
  }
  /** Market order with a limit 2% through the mark so it always fills in the demo. */
  async order(side: 0 | 1, lots: number, mark: number, reduceOnly = false) {
    const limit = side === 0 ? Math.floor(mark * 1.02) : Math.floor(mark * 0.98)
    return this.program.methods.placeMarketOrder(side, new BN(lots), new BN(limit), reduceOnly)
      .accountsPartial({ market: this.market, trader: this.trader, signer: this.me }).rpc()
  }
  async moveMark(newMark: number) {
    return this.program.methods.demoMoveMark(new BN(Math.round(newMark))).accountsPartial({ market: this.market }).rpc()
  }
  async placeNativeStop(trigger: number, kind: 1 | 2, slippageBps: number) {
    return this.program.methods.placeNativeStop(new BN(trigger), kind, slippageBps)
      .accountsPartial({ trader: this.trader, nativeStop: nativeStopPda(this.trader), signer: this.me, systemProgram: SystemProgram.programId }).rpc()
  }
  async cancelNativeStop() {
    return this.program.methods.cancelNativeStop().accountsPartial({ trader: this.trader, nativeStop: nativeStopPda(this.trader), signer: this.me }).rpc()
  }
  async crankNativeStop(trader: PublicKey) {
    return this.program.methods.crankNativeStop().accountsPartial({ market: this.market, trader, nativeStop: nativeStopPda(trader) }).rpc()
  }
  async delegateIx(to: PublicKey) {
    return this.program.methods.delegateTrader(to).accountsPartial({ trader: this.trader, authority: this.me }).instruction()
  }
  async revoke() {
    return this.program.methods.delegateTrader(this.me).accountsPartial({ trader: this.trader, authority: this.me }).rpc()
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toTrader(address: PublicKey, t: any): TraderState {
  return { address, authority: t.authority, positionAuthority: t.positionAuthority, collateral: n(t.collateral), baseLots: n(t.baseLots), entry: n(t.entryPrice), realizedPnl: n(t.realizedPnl), sequence: n(t.sequence) }
}

/** Long liquidation estimate for display: equity = maintenance margin. */
export function liqPrice(t: TraderState, maintenanceBps: number): number | null {
  if (t.baseLots === 0) return null
  const q = t.baseLots / 1000 // SOL
  const col = t.collateral / 1e6
  const entry = t.entry / 1e6
  const mm = maintenanceBps / 10000
  // equity(P) = col + q*(P-entry); maintenance = |q|*P*mm  ⇒ solve for P
  const p = q > 0 ? (q * entry - col) / (q - q * mm) : (q * entry - col) / (q + q * mm)
  return p > 0 ? p * 1e6 : null
}
