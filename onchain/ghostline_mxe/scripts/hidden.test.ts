import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyDark, hiddenSummary, type HiddenRec } from "./hiddenIndex";
import { nextOrder } from "./dark-bots";

const logs = (...names: string[]) => names.map((n) => `Program log: Instruction: ${n}`);

test("classifies Shroud Dark transactions by instruction", () => {
  assert.equal(classifyDark(logs("Execute", "QueueComputation")), "order");
  assert.equal(classifyDark(logs("ExecuteSession", "QueueComputation")), "order");
  assert.equal(classifyDark(logs("CallbackComputation", "DarkExecuteV2Callback")), null);
  assert.equal(classifyDark(logs("Check", "QueueComputation")), null);
  assert.equal(classifyDark(logs("OpenAccount")), "open");
  assert.equal(classifyDark(logs("Deposit")), "deposit");
  assert.equal(classifyDark(logs("Withdraw", "QueueComputation")), "withdraw");
  assert.equal(classifyDark(logs("DarkWithdrawV2Callback")), null);
  assert.equal(classifyDark(logs("Claim")), "claim");
});

test("summarizes hidden activity by window and day", () => {
  const day = 86_400_000;
  const now = 10 * day + 3_600_000;
  const rec = (t: number, kind: HiddenRec["kind"]): HiddenRec => ({ t, sig: `${t}${kind}`, kind });
  const s = hiddenSummary([rec(now - 1000, "order"), rec(now - 2 * day, "order"), rec(now - 8 * day, "order"), rec(now - 1000, "deposit")], now);
  assert.equal(s.orders24h, 1);
  assert.equal(s.orders7d, 2);
  assert.equal(s.deposits7d, 1);
  assert.equal(s.daily.length, 7);
  assert.equal(s.daily.at(-1)!.orders, 1);
  assert.equal(s.daily.reduce((n, d) => n + d.orders, 0), 2);
});

test("hidden bots open within the margin, close or reduce later, and hold on stale marks", () => {
  const marks = [58_000_000n, null, 3_000_000_000n];
  const seq = (...values: number[]) => { let i = 0; return () => values[i++ % values.length]; };
  const open = nextOrder(null, marks, [0, 2], seq(0.1, 0.9, 1, 0.1, 0.1, 0.1))!;
  assert.equal(open.kind, 0);
  assert.equal(open.market, 0);
  // $150-$2,500 notional against $2,000 of collateral.
  const usd = Number(open.lots * 58_000_000n / 1000n) / 1e6;
  assert.ok(usd >= 150 && usd <= 2_500, String(usd));
  assert.ok(open.stop > 0n && open.take > 0n);
  assert.ok(open.isLong ? open.stop < marks[0]! && open.take > marks[0]! : open.stop > marks[0]! && open.take < marks[0]!);
  assert.equal(nextOrder(null, marks, [], Math.random), null);
  const view = { collateral: 2_000_000_000n, market: 0, isLong: true, lots: 500n, entry: 58_000_000n, stop: 0n, take: 0n, status: "filled", event: "nothing", fill: 0n } as const;
  assert.equal(nextOrder(view, marks, [0], () => 0.1)!.kind, 2);
  const reduce = nextOrder(view, marks, [0], () => 0.5)!;
  assert.equal(reduce.kind, 0);
  assert.equal(reduce.isLong, false);
  assert.equal(reduce.lots, 250n);
  assert.equal(nextOrder(view, marks, [0], () => 0.9), null);
  assert.equal(nextOrder({ ...view, market: 1 }, marks, [0], () => 0.1), null);
});
