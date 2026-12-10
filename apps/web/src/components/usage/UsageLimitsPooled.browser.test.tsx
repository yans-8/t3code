import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  UsageLimitSourceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { CHATGPT_USAGE_URL, type LimitPresentations } from "@t3tools/shared/usageLimits";
import { Atom, AtomRegistry } from "effect/reactivity";
import type { AnyRouter } from "@tanstack/react-router";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";

import "~/index.css";

import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";

import { fakeTimers, render, stubGlobal } from "../../../test/render";
import {
  __resetClientSettingsPersistenceForTests,
  __setClientSettingsForTests,
} from "../../hooks/useSettings";
import { page } from "vite-plus/test/browser";
import { UsageLimitsPooled } from "./UsageLimitsPooled";

import { ToastProvider } from "../ui/toast";
import { startUsageResetNotifications } from "./usageResetNotifications";

// Kept alive: effect 4.2 drops an unobserved node, and its seeded initial value with it.
const presentationsAtom = Atom.make<LimitPresentations>(new Map()).pipe(Atom.keepAlive);
vi.mock(import("../../state/presentation"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    environmentPresentations: {
      ...actual.environmentPresentations,
      get presentationsWithProvidersAtom() {
        return presentationsAtom as never;
      },
    },
  };
});

const checkedAt = "2026-10-25T16:00:00.000Z";

function managedChatGpt(instanceId: string, displayName: string): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make("codex"),
    displayName,
    enabled: true,
    installed: true,
    version: "0.164.0",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits: {
      checkedAt,
      windows: [],
      unavailable: { reason: "unsupported", message: "Track usage in ChatGPT." },
      externalUsage: { label: "ChatGPT usage", url: CHATGPT_USAGE_URL },
    },
  };
}

describe("UsageLimitsPooled ChatGPT usage card", () => {
  it("names the managed connections it covers", async () => {
    const presentations = new Map([
      [
        EnvironmentId.make("desk"),
        {
          entry: { target: { label: "Desk" } },
          serverConfig: {
            providers: [
              managedChatGpt("chatgpt_work", "ChatGPT Work"),
              managedChatGpt("chatgpt_personal", "ChatGPT Personal"),
            ],
          },
        },
      ],
    ]);
    await using screen = await render(
      <UsageLimitsPooled presentations={presentations} now={Date.parse(checkedAt)} />,
    );

    await expect
      .element(screen.getByText("ChatGPT Work on Desk, ChatGPT Personal on Desk"))
      .toBeVisible();
    await expect
      .element(screen.getByText("View usage in ChatGPT with your connected account."))
      .toBeVisible();
  });
});

it("compares Codex, Claude Max and Gemini weekly tracks on the same scale", async () => {
  function account(name: string, plan: string, usedPercent: number): ServerProvider {
    return {
      ...managedChatGpt(name.toLowerCase(), name),
      auth: { status: "authenticated", label: plan },
      usageLimits: {
        checkedAt,
        windows: [
          {
            id: "weekly",
            label: "Weekly",
            kind: "weekly",
            usedPercent,
            resetsAt: "2026-10-29T04:00:00.000Z",
            windowDurationMins: 10_080,
          },
        ],
      },
    };
  }
  const claude = account("Claude", "Max", 89);
  const presentations = new Map([
    [
      EnvironmentId.make("desk"),
      {
        entry: { target: { label: "Desk" } },
        serverConfig: {
          providers: [
            account("Yan", "ChatGPT Pro 200 Subscription", 89),
            account("Sonam", "ChatGPT Pro 100 Subscription", 78),
            {
              ...claude,
              driver: ProviderDriverKind.make("claudeAgent"),
              usageLimits: {
                checkedAt,
                windows: [{ ...claude.usageLimits!.windows[0]!, id: "seven_day" }],
              },
            },
          ],
          usageLimitSources: [
            {
              id: UsageLimitSourceId.make("agy"),
              label: "Antigravity",
              kind: "agy" as const,
              checkedAt,
              accounts: [],
              quotaAccounts: [
                {
                  id: "gemini-models",
                  label: "Gemini Models",
                  windows: [
                    { id: "weekly", label: "Weekly", kind: "weekly" as const, usedPercent: 50 },
                  ],
                },
              ],
            },
          ],
        },
      },
    ],
  ]);
  await using screen = await render(
    <UsageLimitsPooled presentations={presentations} now={Date.parse(checkedAt)} />,
  );
  const yan = screen.getByRole("button", { name: /Yan: 11% left.*50% of the window left/ });
  const sonam = screen.getByRole("button", { name: /Sonam: 22% left.*50% of the window left/ });
  await expect.element(yan).toBeVisible();
  await expect.element(sonam).toBeVisible();

  const yanTrack = yan.getByTestId("quota-track").element();
  const sonamTrack = sonam.getByTestId("quota-track").element();
  const width = (element: Element) => element.getBoundingClientRect().width;
  const fill = (track: Element) => track.querySelector(".opacity-35")!;
  const claudeTrack = screen
    .getByRole("button", { name: /Claude: 11% left/ })
    .getByTestId("quota-track")
    .element();
  const geminiTrack = screen
    .getByRole("meter", { name: "Gemini Models Weekly quota remaining" })
    .element();
  expect(width(claudeTrack)).toBeCloseTo(width(yanTrack), 0);
  expect(width(geminiTrack)).toBeCloseTo(width(yanTrack) / 10, 0);
  expect(width(sonamTrack)).toBeCloseTo(width(yanTrack) / 2, 0);
  expect(width(fill(sonamTrack))).toBeCloseTo(width(fill(yanTrack)), 0);
  const tickPosition = (track: Element) =>
    track.querySelector(".bg-foreground")!.getBoundingClientRect().x -
    track.getBoundingClientRect().x;
  expect(tickPosition(sonamTrack) + 0.5).toBeCloseTo((tickPosition(yanTrack) + 0.5) / 2, 0);
});

it("splits the Codex and Claude bars into Plan details and keeps Antigravity in the summary", async () => {
  const presentations = new Map([
    [
      EnvironmentId.make("desk"),
      {
        entry: { target: { label: "Desk" } },
        serverConfig: {
          providers: [
            {
              ...managedChatGpt("yan", "Yan"),
              usageLimits: {
                checkedAt,
                windows: [
                  {
                    id: "weekly",
                    label: "Weekly",
                    kind: "weekly" as const,
                    usedPercent: 40,
                    resetsAt: "2026-10-29T04:00:00.000Z",
                    windowDurationMins: 10_080,
                  },
                ],
                resetCredits: { availableCount: 1, nextExpiresAt: "2026-10-26T04:00:00.000Z" },
              },
            },
          ],
          usageLimitSources: [
            {
              id: UsageLimitSourceId.make("agy"),
              label: "Antigravity",
              kind: "agy" as const,
              checkedAt,
              accounts: [],
              quotaAccounts: [
                {
                  id: "gemini-models",
                  label: "Gemini Models",
                  windows: [
                    { id: "weekly", label: "Weekly", kind: "weekly" as const, usedPercent: 50 },
                  ],
                },
              ],
            },
          ],
        },
      },
    ],
  ]);
  const props = {
    presentations,
    now: Date.parse(checkedAt),
    onHiddenLimitsChange: () => {},
    inlineAlerts: false,
  };
  {
    await using screen = await render(<UsageLimitsPooled {...props} part="summary" />);
    await expect
      .element(screen.getByRole("meter", { name: "Gemini Models Weekly quota remaining" }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: /Yan: 60% left/ }))
      .not.toBeInTheDocument();
    await expect
      .element(screen.getByRole("button", { name: "Visible limits" }))
      .not.toBeInTheDocument();
  }
  await using screen = await render(<UsageLimitsPooled {...props} part="details" />);
  await expect.element(screen.getByRole("button", { name: /Yan: 60% left/ })).toBeVisible();
  // The banked reset chip stays with the bars.
  await expect.element(screen.getByText("Reset expires in 12h 0m", { exact: true })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Visible limits" })).toBeVisible();
  await expect
    .element(screen.getByRole("meter", { name: "Gemini Models Weekly quota remaining" }))
    .not.toBeInTheDocument();
});

describe("UsageLimitsPooled next refill", () => {
  it("shows an expiring banked reset separately from the automatic refill on a lightly used account", async () => {
    const checkedAt = "2026-12-01T01:50:00Z";
    const sonam = {
      ...managedChatGpt("sonam", "Sonam"),
      usageLimits: {
        checkedAt,
        windows: [
          {
            id: "weekly",
            label: "Weekly",
            kind: "weekly" as const,
            usedPercent: 2,
            resetsAt: "2026-12-07T20:24:02Z",
            windowDurationMins: 10_080,
          },
        ],
        resetCredits: { availableCount: 3, nextExpiresAt: "2026-12-01T22:55:22Z" },
      },
    };
    const presentations = new Map([
      [
        EnvironmentId.make("desk"),
        {
          entry: { target: { label: "Desk" } },
          serverConfig: {
            providers: [
              sonam,
              {
                ...managedChatGpt("yan", "Yan"),
                usageLimits: {
                  checkedAt,
                  windows: [{ ...sonam.usageLimits.windows[0]!, usedPercent: 50 }],
                },
              },
            ],
          },
        },
      ],
    ]);
    await using screen = await render(
      <UsageLimitsPooled presentations={presentations} now={Date.parse(checkedAt)} />,
    );
    await expect.element(screen.getByText("85% spare", { exact: true })).toBeVisible();
    await expect.element(screen.getByRole("button", { name: /Yan: 50% left/ })).toBeVisible();
    await expect.element(screen.getByText("74% left", { exact: true })).not.toBeInTheDocument();
    await screen
      .getByRole("button", { name: /Sonam: 98% left.*13% pace to banked reset expiry/ })
      .click();
    await expect.element(page.getByText("Auto refill", { exact: true })).toBeVisible();
    await expect.element(page.getByText(/of pool/)).not.toBeInTheDocument();
    await expect.element(page.getByText("Banked resets", { exact: true })).toBeVisible();
    await expect.element(page.getByText(/3 banked · expires in 21h 5m/)).toBeVisible();
  });

  it("shows spare weekly capacity through the first banked reset expiry", async () => {
    const now = Date.parse("2026-11-30T07:25:00Z");
    const sonam = {
      ...managedChatGpt("sonam", "Sonam"),
      usageLimits: {
        checkedAt: "2026-11-30T07:25:00Z",
        windows: [
          {
            id: "weekly",
            label: "Weekly",
            kind: "weekly" as const,
            usedPercent: 60,
            resetsAt: "2026-12-07T01:04:59Z",
            windowDurationMins: 10_080,
          },
        ],
        resetCredits: { availableCount: 2, nextExpiresAt: "2026-11-30T20:25:42Z" },
      },
    };
    const presentations = new Map([
      [
        EnvironmentId.make("desk"),
        {
          entry: { target: { label: "Desk" } },
          serverConfig: { providers: [sonam] },
        },
      ],
    ]);
    await using screen = await render(
      <UsageLimitsPooled presentations={presentations} now={now} />,
    );
    await expect.element(screen.getByText("32% spare", { exact: true })).toBeVisible();
    await expect
      .element(screen.getByText("Reset expires in 13h 0m", { exact: true }))
      .toBeVisible();
    await expect
      .element(
        screen.getByRole("button", { name: /Sonam: 40% left.*8% pace to banked reset expiry/ }),
      )
      .toBeVisible();
  });

  it("tags an announced global reset with its time and countdown", async () => {
    const now = Date.parse("2026-11-30T07:25:00Z");
    const yan = {
      ...managedChatGpt("codex", "Yan"),
      usageLimits: {
        checkedAt: "2026-11-30T07:25:00Z",
        windows: [
          {
            id: "weekly",
            label: "Weekly",
            kind: "weekly" as const,
            usedPercent: 60,
            resetsAt: "2026-12-07T01:04:59Z",
            windowDurationMins: 10_080,
          },
        ],
        announcedWeeklyResetAt: "2026-11-30T17:25:00.000Z",
      },
    };
    const presentations = new Map([
      [
        EnvironmentId.make("desk"),
        { entry: { target: { label: "Desk" } }, serverConfig: { providers: [yan] } },
      ],
    ]);
    await using screen = await render(
      <UsageLimitsPooled presentations={presentations} now={now} />,
    );
    await expect.element(screen.getByText(/^Global reset .+ · 10h 0m left$/)).toBeVisible();
  });

  it("skips elapsed resets while waiting for refreshed account data", async () => {
    function account(instanceId: string, usedPercent: number, resetsAt: string): ServerProvider {
      return {
        ...managedChatGpt(instanceId, `${instanceId} Account`),
        usageLimits: {
          checkedAt,
          windows: [{ id: "weekly", label: "Weekly", kind: "weekly", usedPercent, resetsAt }],
          resetCredits: {
            availableCount: 2,
            expiresAt: [
              "2026-10-25T17:29:00.000Z",
              instanceId === "Work" ? "2026-11-01T17:30:00.000Z" : "2026-11-01T18:01:00.000Z",
            ],
          },
        },
      };
    }
    const presentations = new Map([
      [
        EnvironmentId.make("desk"),
        {
          entry: { target: { label: "Desk" } },
          serverConfig: {
            providers: [
              account("Work", 20, "2026-10-25T17:00:00.000Z"),
              account("Personal", 60, "2026-10-25T18:00:00.000Z"),
            ],
          },
        },
      ],
    ]);
    await using screen = await render(
      <UsageLimitsPooled presentations={presentations} now={Date.parse("2026-10-25T17:30:00Z")} />,
    );
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    try {
      for (const width of [760, 390]) {
        await page.viewport(width, 800);
        const work = screen.getByRole("button", { name: /^Work Account: 80% left/ });
        const personal = screen.getByRole("button", { name: /^Personal Account: 40% left/ });
        const workName = work.getByText("Work Account", { exact: true });
        const personalName = personal.getByText("Personal Account", { exact: true });
        await expect.element(work.getByText("80%", { exact: true })).toBeVisible();
        await expect.element(personal.getByText("40%", { exact: true })).toBeVisible();
        await expect.element(work.getByText("Reset expires in 7d 0h")).toBeVisible();
        await expect.element(personal.getByText(/Reset expires in/)).not.toBeInTheDocument();
        for (const name of [workName, personalName]) {
          await expect.element(name).toBeVisible();
          const label = name.element();
          expect(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth);
        }
      }
    } finally {
      await page.viewport(viewport.width, viewport.height);
    }
    await expect
      .element(screen.getByRole("button", { name: /^Personal Account: 40% left.*30m/ }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: /^Work Account: 80% left.*30m/ }))
      .not.toBeInTheDocument();

    await screen.rerender(
      <UsageLimitsPooled presentations={presentations} now={Date.parse("2026-10-25T18:00:00Z")} />,
    );
    await expect
      .element(screen.getByRole("button", { name: /^Personal Account: 40% left.*30m/ }))
      .not.toBeInTheDocument();
  });
});

it("hides and restores quota windows, model groups, and providers independently", async () => {
  const quota = {
    id: UsageLimitSourceId.make("agy"),
    kind: "agy",
    label: "Antigravity · agy CLI sign-in",
    checkedAt,
    accounts: [],
    quotaAccounts: [
      {
        id: "gemini",
        label: "Gemini Models",
        windows: [
          { id: "weekly", kind: "weekly", label: "Weekly", usedPercent: 90 },
          { id: "session", kind: "session", label: "5-hour", usedPercent: 50 },
        ],
      },
    ],
  } as const;
  const presentations = new Map([
    [
      EnvironmentId.make("desk"),
      {
        entry: { target: { label: "Desk" } },
        serverConfig: { providers: [], usageLimitSources: [quota] },
      },
    ],
  ]);
  function Limits() {
    const [hiddenLimits, setHiddenLimits] = useState<readonly string[]>([]);
    return (
      <UsageLimitsPooled
        presentations={presentations}
        now={Date.parse(checkedAt)}
        hiddenLimits={hiddenLimits}
        onHiddenLimitsChange={setHiddenLimits}
      />
    );
  }

  await using screen = await render(<Limits />);
  const weekly = screen.getByRole("meter", { name: "Gemini Models Weekly quota remaining" });
  const session = screen.getByRole("meter", { name: "Gemini Models 5-hour quota remaining" });
  await expect
    .element(screen.getByRole("heading", { name: "Antigravity", exact: true }))
    .toBeVisible();
  await expect.element(weekly).toBeVisible();
  await expect.element(screen.getByRole("heading", { name: "Watch" })).toBeVisible();
  await screen.getByRole("button", { name: "Visible limits" }).click();
  await page.getByRole("menuitemcheckbox", { name: "5-hour" }).click();
  await expect.element(session).not.toBeInTheDocument();
  await expect.element(weekly).toBeVisible();
  await page.getByRole("menuitemcheckbox", { name: "Gemini Models" }).click();
  await expect.element(weekly).not.toBeInTheDocument();
  await page.getByRole("menuitemcheckbox", { name: "Gemini Models" }).click();
  await expect.element(weekly).toBeVisible();
  await expect.element(session).not.toBeInTheDocument();
  await page.getByRole("menuitemcheckbox", { name: "Antigravity", exact: true }).click();
  await expect.element(screen.getByRole("heading", { name: "Watch" })).not.toBeInTheDocument();
  await page.getByRole("menuitem", { name: "Show all limits" }).click();
  await expect.element(session).toBeVisible();
});

it("shows live reset warnings and opens Limits from a timed pop-up", async () => {
  using _timers = fakeTimers();
  const now = Date.parse("2026-11-30T20:00:00Z");
  vi.setSystemTime(now);
  const systemAlerts: { title: string; body: string | undefined }[] = [];
  using _notification = stubGlobal(
    "Notification",
    class extends EventTarget {
      static readonly permission = "granted";
      constructor(title: string, options: NotificationOptions) {
        super();
        systemAlerts.push({ title, body: options.body });
      }
    },
  );
  const at = new Date(now + 38 * 60_000).toISOString();
  // A model's weekly window and the five-hour window must add no pop-ups of their own.
  const modelAt = new Date(now + 38 * 60_000 - 200).toISOString();
  const provider = {
    ...managedChatGpt("sonam", "Sonam"),
    usageLimits: {
      checkedAt: new Date(now).toISOString(),
      windows: [
        { id: "weekly", label: "Weekly", kind: "weekly" as const, usedPercent: 90, resetsAt: at },
        {
          id: "weekly_model",
          label: "Weekly · Model",
          kind: "weekly" as const,
          usedPercent: 40,
          resetsAt: modelAt,
        },
        {
          id: "session",
          label: "Session",
          kind: "session" as const,
          usedPercent: 50,
          resetsAt: at,
        },
      ],
      resetCredits: { availableCount: 4, nextExpiresAt: at, expiresAt: [at] },
    },
  };
  const presentations = new Map([
    [
      EnvironmentId.make("desk"),
      {
        entry: { target: { label: "Desk" } },
        serverConfig: { providers: [provider] },
      },
    ],
  ]);
  const registry = AtomRegistry.make({
    initialValues: [[presentationsAtom, presentations]],
  });
  const navigate = vi.fn();
  await using screen = await render(
    <ToastProvider>
      <UsageLimitsPooled presentations={presentations} now={now} />
    </ToastProvider>,
  );
  const stop = startUsageResetNotifications(registry, { navigate } as unknown as AnyRouter);
  try {
    const banner = screen.getByRole("group", { name: "Upcoming usage resets" });
    await expect.element(banner.getByText("Banked reset expires in 38 min")).toBeVisible();
    // The Limits countdown starts at 38 minutes; the first pop-up waits until 30.
    expect(document.querySelectorAll('[data-slot="toast-title"]')).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(8 * 60_000);
    const action = screen.getByRole("button", { name: "View limits" });
    await expect.element(action.first()).toBeVisible();
    await action.first().click();
    expect(navigate).toHaveBeenCalledWith({ to: "/usage", search: { view: "limits" } });
    // "Sound only" keeps reminders inside the app.
    expect(systemAlerts).toEqual([]);
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      notificationMode: "notifications",
    });
    const focus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    try {
      await vi.advanceTimersByTimeAsync(25 * 60_000);
      await expect.element(banner.getByText("Banked reset expires in 5 min")).toBeVisible();
      expect(systemAlerts).toEqual([
        { title: "Banked reset expires in 5 min", body: "Codex · Sonam" },
      ]);
    } finally {
      focus.mockRestore();
      __resetClientSettingsPersistenceForTests();
    }
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    await expect.element(banner).not.toBeInTheDocument();
  } finally {
    stop();
    registry.dispose();
  }
});

it("shows each dated reset and the natural refill opportunity from Yan's December 6 usage", async () => {
  const now = Date.parse("2026-12-06T07:11:45Z");
  const provider: ServerProvider = {
    ...managedChatGpt("codex", "Yan"),
    usageLimits: {
      checkedAt: new Date(now).toISOString(),
      windows: [
        {
          id: "primary",
          label: "Weekly",
          kind: "weekly" as const,
          usedPercent: 2,
          resetsAt: "2026-12-12T09:22:44Z",
          windowDurationMins: 10_080,
        },
      ],
      resetCredits: {
        availableCount: 2,
        expiresAt: ["2026-12-12T22:49:00Z", "2026-12-26T06:21:43Z"],
      },
    },
  };
  const presentations = new Map([
    [
      EnvironmentId.make("desk"),
      {
        entry: { target: { label: "Desk" } },
        serverConfig: {
          providers: [
            provider,
            {
              ...managedChatGpt("codex_codex_sonam", "Sonam"),
              usageLimits: {
                checkedAt: new Date(now).toISOString(),
                windows: [
                  {
                    id: "primary",
                    label: "Weekly",
                    kind: "weekly" as const,
                    usedPercent: 32,
                    resetsAt: "2026-12-10T11:15:44Z",
                    windowDurationMins: 10_080,
                  },
                ],
                resetCredits: {
                  availableCount: 2,
                  expiresAt: ["2026-12-12T22:52:08Z", "2026-12-26T06:23:24Z"],
                },
              },
            },
          ],
        },
      },
    ],
  ]);
  await using screen = await render(<UsageLimitsPooled presentations={presentations} now={now} />);
  await expect.element(screen.getByText(/Yan banked reset.*Dec 12/)).toBeVisible();
  await expect.element(screen.getByText(/Sonam banked reset.*Dec 12/)).toBeVisible();
});
