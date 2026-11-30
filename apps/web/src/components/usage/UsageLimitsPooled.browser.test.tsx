import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  UsageLimitSourceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { CHATGPT_USAGE_URL } from "@t3tools/shared/usageLimits";
import { useState } from "react";
import { describe, expect, it } from "vite-plus/test";

import "~/index.css";

import { render } from "../../../test/render";
import { page } from "vite-plus/test/browser";
import { UsageLimitsPooled } from "./UsageLimitsPooled";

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

describe("UsageLimitsPooled next refill", () => {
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
      .element(
        screen.getByRole("button", { name: /Sonam: 40% left.*8% pace to banked reset expiry/ }),
      )
      .toBeVisible();
  });

  it("skips elapsed resets while waiting for refreshed account data", async () => {
    function account(instanceId: string, usedPercent: number, resetsAt: string): ServerProvider {
      return {
        ...managedChatGpt(instanceId, instanceId),
        usageLimits: {
          checkedAt,
          windows: [{ id: "weekly", label: "Weekly", kind: "weekly", usedPercent, resetsAt }],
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
    await expect.element(screen.getByText("↻ +30%", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("↻ +30% in 30m")).toBeVisible();

    await screen.rerender(
      <UsageLimitsPooled presentations={presentations} now={Date.parse("2026-10-25T18:00:00Z")} />,
    );
    await expect.element(screen.getByText(/^↻ \+\d+%$/)).not.toBeInTheDocument();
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
