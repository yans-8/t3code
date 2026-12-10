import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { fakeTimers, render } from "../../../test/render";
import { UsageCapacitySummary, type CapacityRow } from "./UsageCapacityOverview";

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 11, 10, 20, 42);
const row = (overrides: Partial<CapacityRow>): CapacityRow => ({
  key: "codex",
  label: "Yan's Codex",
  value: "37% left",
  percent: 37,
  timeLeft: 22,
  when: "Refills Dec 12, 4:22 AM",
  refillAt: NOW + 37 * HOUR,
  planCapacity: 2,
  next: false,
  color: "black",
  ...overrides,
});

it("sizes each track by plan and counts down inside 24 hours", async () => {
  using _timers = fakeTimers();
  vi.setSystemTime(NOW);
  await using screen = await render(
    <div style={{ width: 900 }}>
      <UsageCapacitySummary
        rows={[
          row({}),
          row({
            key: "sonam",
            label: "Sonam's Codex",
            planCapacity: 1,
            refillAt: NOW + 5 * HOUR + 10 * 60_000,
          }),
        ]}
      />
    </div>,
  );
  const tracks = [...screen.container.querySelectorAll<HTMLElement>("li [aria-hidden].relative")];
  expect(tracks.map((track) => track.style.width)).toEqual(["100%", "50%"]);
  const text = screen.container.textContent ?? "";
  expect(text).toContain("Refills Dec 12, 4:22 AM");
  expect(text).toMatch("Refills in 5h 10m");
});
