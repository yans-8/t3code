import { converter, wcagContrast } from "culori/fn";
import { describe, expect, it } from "vite-plus/test";

import "~/index.css";
import { applyThemePalette, getStandardThemeColors, OCEAN_THEME } from "./themePalette";

const toRgb = converter("rgb");

function paintedChannels(
  variable: string,
  canvas: readonly number[] = [0, 0, 0],
  parent: HTMLElement = document.body,
): number[] {
  const probe = document.createElement("div");
  probe.style.backgroundColor = `var(${variable})`;
  parent.append(probe);
  try {
    const color = toRgb(getComputedStyle(probe).backgroundColor)!;
    const alpha = color.alpha ?? 1;
    return [color.r, color.g, color.b].map(
      (channel, index) => (channel * alpha + (canvas[index]! / 255) * (1 - alpha)) * 255,
    );
  } finally {
    probe.remove();
  }
}

describe("standard painted theme colors", () => {
  it("match the canvas, navigation, and text roles index.css paints", () => {
    const root = document.documentElement;
    try {
      for (const appearance of ["light", "dark"] as const) {
        root.classList.toggle("dark", appearance === "dark");
        const colors = getStandardThemeColors(appearance);
        const canvas = paintedChannels("--background");
        for (const [variable, role] of [
          ["--background", "canvas"],
          ["--card", "surface"],
          ["--surface-raised", "surfaceRaised"],
          ["--popover", "surfaceOverlay"],
          ["--message-surface", "messageSurface"],
          ["--sidebar", "sidebar"],
          ["--sidebar-row-active", "sidebarRowActive"],
          ["--foreground", "text"],
          ["--muted-foreground", "mutedForeground"],
          ["--sidebar-muted-foreground", "sidebarMutedForeground"],
          ["--secondary-label", "secondaryLabel"],
        ] as const) {
          const expected = toRgb(colors[role])!;
          const painted = paintedChannels(variable, canvas);
          [expected.r, expected.g, expected.b].forEach((channel, index) => {
            expect(Math.abs(channel * 255 - painted[index]!), `${appearance} ${role}`).toBeLessThan(
              1.5,
            );
          });
        }
      }
    } finally {
      root.classList.remove("dark");
    }
  });

  it.each(["light", "dark"] as const)(
    "keeps the %s reading and navigation text readable",
    (mode) => {
      const colors = getStandardThemeColors(mode);
      for (const [text, surface] of [
        [colors.text, colors.canvas],
        [colors.textMuted, colors.surface],
        [colors.secondaryLabel, colors.surfaceRaised],
        [colors.messageForeground, colors.messageSurface],
        [colors.sidebarForeground, colors.sidebar],
        [colors.sidebarMutedForeground, colors.sidebar],
        [colors.sidebarMutedForeground, colors.sidebarRowActive],
      ] as const) {
        expect(wcagContrast(text, surface)).toBeGreaterThanOrEqual(4.5);
      }
    },
  );

  it("keeps a chosen palette on the navigation surface", () => {
    const sidebar = document.createElement("nav");
    sidebar.dataset.appSidebar = "";
    document.body.append(sidebar);
    try {
      applyThemePalette(OCEAN_THEME.id, OCEAN_THEME.appearance);
      const expected = toRgb(OCEAN_THEME.colors.sidebar)!;
      const actual = paintedChannels("--sidebar", paintedChannels("--background"), sidebar);
      [expected.r, expected.g, expected.b].forEach((channel, index) => {
        expect(Math.abs(channel * 255 - actual[index]!)).toBeLessThan(1.5);
      });
    } finally {
      sidebar.remove();
      applyThemePalette("system", "light");
    }
  });
});
