import { expect, it } from "vite-plus/test";
import { usageCapacityPlan } from "@t3tools/shared/usageLimits";

const firstExpiry = "2026-12-12T22:49:00Z";
const secondExpiry = "2026-12-26T06:21:43Z";
const limits = (checkedAt: string, usedPercent: number, refill: string, expiries: string[]) => ({
  checkedAt,
  windows: [
    { id: "primary", kind: "weekly" as const, label: "Weekly", usedPercent, resetsAt: refill },
  ],
  resetCredits: { availableCount: expiries.length, expiresAt: expiries },
});

it("preserves the scheduled refill in Yan's December 6 reading", () => {
  const now = "2026-12-06T07:11:45Z";
  const refill = "2026-12-12T09:22:44Z";
  const plan = usageCapacityPlan(
    limits(now, 2, refill, [secondExpiry, firstExpiry]),
    Date.parse(now),
  );
  expect(plan).toMatchObject({
    deadline: Date.parse(refill),
    expiries: [Date.parse(firstExpiry), Date.parse(secondExpiry)],
    opportunityUntil: null,
  });
});

it("uses the real December 12 expiry after the overnight global refill", () => {
  const now = "2026-12-12T05:47:00Z";
  const plan = usageCapacityPlan(
    limits(now, 7, "2026-12-19T04:00:00Z", [firstExpiry, secondExpiry]),
    Date.parse(now),
  );
  expect(plan).toMatchObject({
    deadline: Date.parse(firstExpiry),
    opportunityUntil: null,
  });
});

it("suggests using the fresh allowance early on Dec 19 without moving the Dec 26 expiry", () => {
  const refill = "2026-12-26T22:48:00Z";
  const reading = "2026-12-19T22:51:00Z";
  const snapshot = limits(reading, 0, refill, [secondExpiry]);
  const plan = usageCapacityPlan(snapshot, Date.parse(reading));
  expect(plan).toMatchObject({
    deadline: Date.parse(secondExpiry),
    nextRefill: Date.parse(refill),
    opportunityUntil: Date.parse("2026-12-21T22:48:00Z"),
  });
  expect(
    usageCapacityPlan(snapshot, Date.parse("2026-12-21T22:48:00Z"))?.opportunityUntil,
  ).toBeNull();
});

it("keeps separate credits with the same expiry", () => {
  const now = "2026-12-06T07:11:45Z";
  const plan = usageCapacityPlan(
    limits(now, 3, "2026-12-12T09:22:44Z", [firstExpiry, firstExpiry]),
    Date.parse(now),
  );
  expect(plan?.expiries).toEqual([Date.parse(firstExpiry), Date.parse(firstExpiry)]);
});

it("preserves a free refill even if it coincides with expiry", () => {
  const now = "2026-12-06T07:11:45Z";
  const plan = usageCapacityPlan(limits(now, 3, firstExpiry, [firstExpiry]), Date.parse(now));
  expect(plan).toMatchObject({
    nextRefill: Date.parse(firstExpiry),
    deadline: Date.parse(firstExpiry),
    opportunityUntil: null,
  });
});
