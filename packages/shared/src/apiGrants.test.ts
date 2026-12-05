import { describe, expect, it } from "vite-plus/test";

import {
  apiGrantProjection as grantProjection,
  earlierApiGrantReading as earlierReading,
  recordApiGrantReading,
  apiGrantRows,
  apiGrantBar,
} from "./apiGrants.ts";

const grant = {
  remainingUsd: 53.3,
  totalUsd: 200,
  startsOn: "2026-11-08",
  expiresOn: "2026-12-08",
  checkedAt: "2026-12-04T02:30:00Z",
};
const now = Date.parse(grant.checkedAt);

describe("API grant pacing", () => {
  it("projects lapsing credit from the rate since the earlier reading", () => {
    const projection = grantProjection(
      { ...grant, earlier: { remainingUsd: 62.34, checkedAt: "2026-12-01T08:16:00Z" } },
      now,
    )!;
    expect(projection.perDayUsd).toBeCloseTo(3.27, 1);
    expect(projection.unusedUsd).toBeCloseTo(40.5, 0);
    expect(projection.neededPerDayUsd).toBeCloseTo(13.7, 0);
  });

  it("stays quiet on pace, and before there is enough history", () => {
    const earlier = { remainingUsd: 93.3, checkedAt: "2026-12-02T02:30:00Z" };
    expect(grantProjection({ ...grant, earlier }, now)).toBeNull();
    expect(
      grantProjection({ ...grant, remainingUsd: 200, startsOn: "2026-12-03" }, now),
    ).toBeNull();
  });

  it("keeps the older reading through quick refreshes and drops it for a new grant", () => {
    const earlier = { remainingUsd: 62.34, checkedAt: "2026-12-01T08:16:00Z" };
    const previous = { ...grant, earlier };
    expect(earlierReading(previous, { ...grant, checkedAt: "2026-12-04T03:00:00Z" })).toBe(earlier);
    expect(
      earlierReading(previous, { ...grant, startsOn: "2026-12-08", remainingUsd: 200 }),
    ).toBeUndefined();
  });

  it("records a reading with the earlier one and draws the bar on the shared dollar scale", () => {
    const earlier = { remainingUsd: 62.34, checkedAt: "2026-12-01T08:16:00Z" };
    const recorded = recordApiGrantReading({ yan: { ...grant, earlier } }, "yan", {
      ...grant,
      remainingUsd: 50,
      checkedAt: "2026-12-04T05:00:00Z",
    });
    expect(recorded.yan?.earlier).toEqual(earlier);
    const [yan, sonam] = apiGrantRows(
      { ...recorded, sonam: { ...grant, totalUsd: 65, remainingUsd: 58.78 } },
      now,
    );
    expect(apiGrantBar(yan!, 200, now)).toMatchObject({ remaining: 25, trackShare: 1 });
    expect(apiGrantBar(sonam!, 200, now).trackShare).toBe(0.325);
  });
});
