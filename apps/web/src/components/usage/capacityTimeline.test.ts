import { expect, it } from "vite-plus/test";
import { usageCapacityPlan } from "@t3tools/shared/usageLimits";

const now = Date.parse("2026-12-06T07:11:45Z");
const limits = (usedPercent: number, refill: string, expiries: string[]) => ({
  checkedAt: new Date(now).toISOString(),
  windows: [
    { id: "primary", kind: "weekly" as const, label: "Weekly", usedPercent, resetsAt: refill },
  ],
  resetCredits: { availableCount: expiries.length, expiresAt: expiries },
});

it("preserves Yan's natural refill and identifies the 13-hour window before his first credit expires", () => {
  const plan = usageCapacityPlan(
    limits(2, "2026-12-12T09:22:44Z", ["2026-12-26T06:21:43Z", "2026-12-12T22:49:00Z"]),
    now,
  )!;
  expect(plan.remaining).toBe(98);
  expect(plan.deadline).toBe(Date.parse("2026-12-12T09:22:44Z"));
  expect(plan.steps[0]?.hours).toBeCloseTo(13.44, 1);
  expect(plan.steps[0]?.allowance).toBe(100);
  expect(plan.steps[1]?.naturalRefills).toHaveLength(1);
  expect(plan.total).toBe(498);
});

it("preserves Sonam's Thursday refill; projects subsequent refills from redemption", () => {
  const plan = usageCapacityPlan(
    limits(32, "2026-12-10T11:15:44Z", ["2026-12-12T22:52:08Z", "2026-12-26T06:23:24Z"]),
    now,
  )!;
  expect(plan.steps[0]?.hours).toBeCloseTo(21.56, 1);
  expect(plan.steps[1]?.naturalRefills).toHaveLength(2);
  expect(plan.total).toBe(568);
});

it("does not count a natural refill displaced by redemption before it", () => {
  const plan = usageCapacityPlan(
    limits(90, "2026-12-12T09:22:44Z", ["2026-12-08T22:49:00Z"]),
    now,
  )!;
  expect(plan.active).toBe(true);
  expect(plan.steps[0]?.naturalRefills).toEqual([]);
  expect(plan.total).toBe(110);
});

it("gives two credits with the same expiry separate usage windows", () => {
  const expiry = "2026-12-12T22:49:00Z";
  const plan = usageCapacityPlan(limits(3, "2026-12-12T09:22:44Z", [expiry, expiry]), now)!;
  expect(plan.steps.map(({ expiry: at }) => at)).toEqual([Date.parse(expiry), Date.parse(expiry)]);
  expect(plan.steps[0]!.redeemAt).toBeLessThan(plan.steps[1]!.redeemAt);
  expect(plan.steps[1]!.start).toBe(plan.steps[0]!.redeemAt);
  expect(plan.steps[1]!.hours).toBeGreaterThan(0);
});

it("does not count banked capacity when credit expiry exactly matches the preserved refill", () => {
  const refill = "2026-12-12T09:22:44Z";
  const plan = usageCapacityPlan(limits(3, refill, [refill]), now)!;
  expect(plan.steps[0]?.hours).toBe(0);
  expect(plan.steps[0]?.naturalRefills).toEqual([Date.parse(refill)]);
  expect(plan.total).toBe(197);
});
