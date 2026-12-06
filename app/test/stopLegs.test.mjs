import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assignSlots, buildLegs, pendingStopsAt, stopMatches } from '../src/stopLegs.ts'

const leg = (slot, live, kind) => ({ slot, live, kind })
const address = (name) => ({ name, equals: (other) => other?.name === name, toBase58: () => name })
const stop = (name, status, extra = {}) => ({
  address: address(name), status, firedSlot: 0, revealedPrice: 0, revealedIsTp: false, createdSlot: 1,
  armedIsLong: true, armedEpoch: 3n, ctHash: Uint8Array.of(0xab, 0x01), ...extra,
})

test('a new take-profit and stop-loss take both slots, stop-loss first', () => {
  assert.deepEqual(assignSlots([leg(0, false, null), leg(1, false, null)], ['tp', 'sl']), { sl: 0, tp: 1 })
  assert.deepEqual(assignSlots([leg(0, false, null), leg(1, false, null)], ['tp']), { tp: 0 })
})

test('a leg replaces its own kind and otherwise takes the free slot', () => {
  // Slot 0 holds a take-profit (from the single-stop era): a stop-loss goes to slot 1, a new take-profit replaces slot 0.
  const legs = [leg(0, true, 'tp'), leg(1, false, null)]
  assert.deepEqual(assignSlots(legs, ['sl']), { sl: 1 })
  assert.deepEqual(assignSlots(legs, ['tp']), { tp: 0 })
  assert.deepEqual(assignSlots(legs, ['sl', 'tp']), { tp: 0, sl: 1 })
})

test('an unreadable live leg is replaced only when no slot is free', () => {
  assert.deepEqual(assignSlots([leg(0, true, null), leg(1, false, null)], ['sl']), { sl: 1 })
  assert.deepEqual(assignSlots([leg(0, true, null), leg(1, true, 'tp')], ['sl']), { sl: 0 })
  // Both slots hold the other kind: nothing to take.
  assert.equal(assignSlots([leg(0, true, 'tp'), leg(1, true, 'tp')], ['sl']), null)
  // A slot canceled in the same transaction is free.
  assert.deepEqual(assignSlots([leg(0, false, 'tp'), leg(1, true, 'tp')], ['sl']), { sl: 0 })
})

test('legs read their type from an arm in flight, the revealed level, or the receipt', () => {
  const receipts = new Map([['b', { price: 90, isTp: false }]])
  const legs = buildLegs(
    [stop('a', 4, { firedSlot: 9, revealedPrice: 120, revealedIsTp: true }), stop('b', 1)],
    undefined, (s) => receipts.get(s.address.name) ?? null,
  )
  assert.deepEqual(legs.map((item) => [item.slot, item.live, item.kind, item.trigger?.price, item.trigger?.revealed]),
    [[0, false, 'tp', 120, true], [1, true, 'sl', 90, false]])

  const pending = buildLegs([null, stop('b', 1)], { 0: { kind: 'arming', price: 150, isTp: true, ctHash: 'ff' }, 1: { kind: 'canceling' } }, () => null)
  assert.deepEqual(pending.map((item) => [item.live, item.kind, item.stop?.address.name ?? null]), [[true, 'tp', null], [false, null, null]])
})

test('pending changes clear once the accounts catch up', () => {
  const arming = { kind: 'arming', price: 1, isTp: false, ctHash: 'ab01' }
  const canceling = { kind: 'canceling' }
  assert.deepEqual(pendingStopsAt({ 0: arming, 1: canceling }, [null, stop('b', 1)]), { 0: arming, 1: canceling })
  assert.equal(pendingStopsAt({ 0: arming, 1: canceling }, [stop('a', 1), stop('b', 5)]), undefined)
  assert.deepEqual(pendingStopsAt({ 0: arming }, [stop('a', 1, { ctHash: Uint8Array.of(1) })]), { 0: arming })
})

test('a leg matches only the position and delegate it was armed for', () => {
  const delegate = address('d')
  const trader = { baseLots: 5, positionEpoch: 3n, positionAuthority: delegate }
  assert.equal(stopMatches(stop('a', 1), trader, delegate), true)
  // The other leg closed the position, or a later position has a new epoch: the leg can never execute.
  assert.equal(stopMatches(stop('a', 1), { ...trader, baseLots: 0 }, delegate), false)
  assert.equal(stopMatches(stop('a', 1), { ...trader, positionEpoch: 4n }, delegate), false)
  assert.equal(stopMatches(stop('a', 1), { ...trader, baseLots: -5 }, delegate), false)
  assert.equal(stopMatches(stop('a', 1), { ...trader, positionAuthority: address('owner') }, delegate), false)
})
