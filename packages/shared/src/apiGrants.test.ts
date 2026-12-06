import { describe, expect, it } from "vite-plus/test";

import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts";

import {
  apiGrantBar,
  apiGrantProjection as grantProjection,
  apiGrantRows,
  dueApiGrantAccounts,
  recordApiGrantReading,
  earlierApiGrantReading as earlierReading,
} from "./apiGrants.ts";
import { applyServerSettingsPatch } from "./serverSettings.ts";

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

  it("moves the desktop copy to the host once, then records readings with the earlier one", () => {
    const earlier = { remainingUsd: 62.34, checkedAt: "2026-12-01T08:16:00Z" };
    const migrated = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
      migrateApiGrantSnapshots: { yan: { ...grant, earlier } },
    });
    expect(migrated.apiGrantSnapshots?.yan?.earlier).toEqual(earlier);
    // A second migration never overwrites what the host already has.
    const again = applyServerSettingsPatch(migrated, {
      migrateApiGrantSnapshots: { yan: { ...grant, remainingUsd: 1 } },
    });
    expect(again.apiGrantSnapshots?.yan?.remainingUsd).toBe(53.3);
    const recorded = applyServerSettingsPatch(again, {
      recordApiGrantReading: {
        account: "yan",
        reading: { ...grant, remainingUsd: 50, checkedAt: "2026-12-04T05:00:00Z" },
      },
    });
    expect(recorded.apiGrantSnapshots?.yan).toEqual({
      ...grant,
      remainingUsd: 50,
      checkedAt: "2026-12-04T05:00:00Z",
      earlier,
    });
    expect(recorded.apiGrantSnapshots?.sonam).toBeUndefined();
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

describe("API grant refresh freshness", () => {
  it("checks each account separately on opening Limits, after thirty minutes", () => {
    expect(dueApiGrantAccounts({ yan: grant }, now)).toEqual(["sonam"]);
    expect(dueApiGrantAccounts({ yan: grant, sonam: grant }, now + 29 * 60_000)).toEqual([]);
    expect(dueApiGrantAccounts({ yan: grant, sonam: grant }, now + 30 * 60_000)).toEqual([
      "yan",
      "sonam",
    ]);
  });
  it("does not retry a failed attempt every time the page opens", () => {
    expect(dueApiGrantAccounts({}, now, { yan: now - 1000 })).toEqual(["sonam"]);
    expect(dueApiGrantAccounts({}, now, { yan: now - 30 * 60_000 })).toEqual(["yan", "sonam"]);
  });
  it("keeps the original pace sample on a duplicate or older host reading", () => {
    const earlier = { remainingUsd: 62.34, checkedAt: "2026-12-01T08:16:00Z" };
    const snapshots = { yan: { ...grant, earlier } };
    expect(recordApiGrantReading(snapshots, "yan", grant)).toBe(snapshots);
    expect(
      recordApiGrantReading(snapshots, "yan", { ...grant, checkedAt: earlier.checkedAt }),
    ).toBe(snapshots);
  });
});
