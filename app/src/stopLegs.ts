import type { GhostStopState, StopSlot } from './ghost'

/**
 * A trader's private stop has two legs, one per on-chain stop slot: typically a take-profit and a stop-loss on the
 * same position. Whichever fires first closes the whole position; the other then no longer matches the position
 * (it is flat, or a later position has a new epoch), so it can never execute and is retired.
 *
 * Slots are not typed on chain (the type is encrypted). This browser learns a leg's type from its private receipt,
 * an arm in flight, or the level revealed when it fired.
 */
export type StopKind = 'tp' | 'sl'
export type StopChange = { kind: 'arming'; price: number; isTp: boolean; ctHash: string } | { kind: 'canceling' }
export type StopChanges = Partial<Record<StopSlot, StopChange>>
export type LegTrigger = { price: number; isTp: boolean; revealed: boolean }
export type StopLeg = {
  slot: StopSlot
  /** The account (null when absent, or while a cancel is confirming). */
  stop: GhostStopState | null
  pending?: StopChange
  /** Armed, checking or fired (or arming). */
  live: boolean
  trigger: LegTrigger | null
  /** Null when the type is unknown to this browser. */
  kind: StopKind | null
}

export const LIVE = [1, 2, 3]
export const SLOTS: readonly StopSlot[] = [0, 1]
/** Stop-loss first: with both slots free it takes slot 0, the slot the single-stop program already had. */
export const KINDS: readonly StopKind[] = ['sl', 'tp']
export const kindLabel = (kind: StopKind) => kind === 'tp' ? 'Take-profit' : 'Stop-loss'
export const kindShort = (kind: StopKind) => kind === 'tp' ? 'TP' : 'SL'
export const isLiveStop = (stop: GhostStopState | null | undefined) => !!stop && LIVE.includes(stop.status)
export const stopKey = (stop: GhostStopState) => `${stop.address.toBase58()}:${stop.createdSlot}`

/** The legs of one trader, by slot. `receiptOf` reads this browser's plaintext copy of a live stop's level. */
export function buildLegs(
  stops: readonly (GhostStopState | null)[], pending: StopChanges | undefined,
  receiptOf: (stop: GhostStopState) => { price: number; isTp: boolean } | null,
): StopLeg[] {
  return SLOTS.map((slot) => {
    const change = pending?.[slot]
    const stop = change?.kind === 'canceling' ? null : stops[slot] ?? null
    const live = change ? change.kind === 'arming' : isLiveStop(stop)
    const fired = !!stop && (stop.firedSlot > 0 || stop.status === 3 || stop.status === 4)
    const receipt = !change && live && stop ? receiptOf(stop) : null
    const trigger: LegTrigger | null = change?.kind === 'arming' ? { price: change.price, isTp: change.isTp, revealed: false }
      : fired && stop.revealedPrice > 0 ? { price: stop.revealedPrice, isTp: stop.revealedIsTp, revealed: true }
      : receipt ? { price: receipt.price, isTp: receipt.isTp, revealed: false } : null
    return { slot, stop, pending: change, live, trigger, kind: trigger ? trigger.isTp ? 'tp' : 'sl' : null }
  })
}

/** Pending changes that the polled accounts have not caught up with yet (undefined when none remain). */
export function pendingStopsAt(changes: StopChanges | undefined, stops: readonly (GhostStopState | null)[]): StopChanges | undefined {
  if (!changes) return
  let left: StopChanges | undefined
  for (const slot of SLOTS) {
    const change = changes[slot]
    if (!change) continue
    const stop = stops[slot] ?? null
    // A confirmed arm supersedes any intermediate stop account, including a canceled one.
    const waiting = change.kind === 'arming' ? !stop || hexBytes(stop.ctHash) !== change.ctHash.replace(/ /g, '') : isLiveStop(stop)
    if (waiting) (left ??= {})[slot] = change
  }
  return left
}

const hexBytes = (bytes: Uint8Array) => Array.from(bytes).map((byte) => byte.toString(16).padStart(2, '0')).join('')

/** Whether the arm/cancel bookkeeping for one slot is identical (to keep React state stable). */
export const sameChanges = (a: StopChanges | undefined, b: StopChanges | undefined) => SLOTS.every((slot) => a?.[slot] === b?.[slot])

/**
 * The slot each kind is armed in. A kind that already has a live leg replaces it; otherwise it takes a free slot,
 * then a live leg of unknown type (this browser has no copy of its level). Null when no slot is available: both
 * hold live legs of the other type. Pass `live: false` for slots that are canceled earlier in the same transaction.
 */
export function assignSlots(legs: readonly Pick<StopLeg, 'slot' | 'live' | 'kind'>[], kinds: readonly StopKind[]): Partial<Record<StopKind, StopSlot>> | null {
  const taken = new Set<StopSlot>()
  const slots: Partial<Record<StopKind, StopSlot>> = {}
  const ordered = KINDS.filter((kind) => kinds.includes(kind))
  for (const kind of ordered) {
    const leg = legs.find((item) => item.live && item.kind === kind && !taken.has(item.slot))
    if (leg) { slots[kind] = leg.slot; taken.add(leg.slot) }
  }
  for (const kind of ordered) {
    if (slots[kind] !== undefined) continue
    const leg = legs.find((item) => !item.live && !taken.has(item.slot))
      ?? legs.find((item) => item.live && item.kind === null && !taken.has(item.slot))
    if (!leg) return null
    slots[kind] = leg.slot
    taken.add(leg.slot)
  }
  return slots
}

/** The live leg holding `kind`, if this browser knows it. */
export const legOf = (legs: readonly StopLeg[], kind: StopKind) => legs.find((leg) => leg.live && leg.kind === kind)

/** Whether a leg's stop belongs to the trader's current position and delegate. */
export function stopMatches(stop: GhostStopState | null, trader: { baseLots: number; positionEpoch: bigint; positionAuthority: { equals(other: unknown): boolean } } | null | undefined, delegate: unknown) {
  return !!stop && !!trader?.baseLots && trader.positionAuthority.equals(delegate)
    && (trader.baseLots > 0) === stop.armedIsLong && trader.positionEpoch === stop.armedEpoch
}
