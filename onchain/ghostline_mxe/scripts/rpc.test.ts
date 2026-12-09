// Offline test: npx tsx scripts/rpc.test.ts
import assert from "node:assert/strict";
import { pickPrimary, rpcList } from "./rpc";

const a = "https://a.example/k", b = "https://b.example/k";
assert.deepEqual(rpcList(` ${a}, ,${b} `), [a, b]);

const cool = new Map<string, number>();
// Turns follow the time slice.
assert.equal(pickPrimary([a, b], cool, 0, 30_000), a);
assert.equal(pickPrimary([a, b], cool, 30_000, 30_000), b);
assert.equal(pickPrimary([a, b], cool, 60_000, 30_000), a);
// A cooling endpoint is skipped, and comes back when its cooldown ends.
cool.set(a, 70_000);
assert.equal(pickPrimary([a, b], cool, 60_000, 30_000), b);
assert.equal(pickPrimary([a, b], cool, 70_000, 30_000), a);
// All cooling: null, so the caller uses the fallback.
cool.set(b, 70_000);
assert.equal(pickPrimary([a, b], cool, 65_000, 30_000), null);
// One endpoint behaves like before.
assert.equal(pickPrimary([a], new Map(), 12_345, 30_000), a);
console.log("rpc: ok");
