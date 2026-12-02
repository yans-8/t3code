import { describe, expect, it } from "vite-plus/test";

import type { ModelOption } from "../../lib/modelOptions";
import {
  modelSheetAccountName,
  modelSheetAccounts,
  modelSheetLabel,
  modelSheetRows,
} from "./model-sheet-models";

const options = (driver: string, slugs: readonly string[]) =>
  slugs.map(
    (slug) =>
      ({
        providerDriver: driver,
        isLegacy: false,
        selection: { instanceId: driver, model: slug },
      }) as unknown as ModelOption,
  );
const slugs = (rows: ReadonlyArray<ModelOption>) => rows.map((row) => row.selection.model);
const none = () => false;

describe("modelSheetRows", () => {
  it("lists the newest of each family in a fixed order", () => {
    const codex = options("codex", [
      "gpt-6.2-sol",
      "gpt-6.2-astra",
      "gpt-6.1-terra",
      "gpt-6.1-sol",
      "gpt-6-astra",
      "gpt-6-luna",
    ]);
    expect(slugs(modelSheetRows(codex, none))).toEqual([
      "gpt-6.2-astra",
      "gpt-6.1-terra",
      "gpt-6.2-sol",
      "gpt-6-luna",
    ]);
    const claude = options("claudeAgent", [
      "claude-opus-5-5",
      "claude-sonnet-5-5",
      "claude-fable-5-2",
      "claude-fable-5-1",
      "claude-haiku-5-5",
    ]);
    expect(slugs(modelSheetRows(claude, none))).toEqual([
      "claude-fable-5-2",
      "claude-opus-5-5",
      "claude-sonnet-5-5",
      "claude-haiku-5-5",
    ]);
  });

  it("offers only Gemini's own three models", () => {
    const gemini = options("antigravity", [
      "gemini-4-neon",
      "gemini-4-carbon",
      "gemini-4-hydrogen",
      "gemini-pro-orchestrator-neon",
      "claude-opus-5-5",
    ]);
    expect(slugs(modelSheetRows(gemini, none))).toEqual([
      "gemini-4-carbon",
      "gemini-4-neon",
      "gemini-4-hydrogen",
    ]);
  });

  it("keeps an older model that is in use", () => {
    const claude = options("claudeAgent", ["claude-opus-5-5", "claude-opus-5"]);
    expect(slugs(modelSheetRows(claude, (row) => row.selection.model === "claude-opus-5"))).toEqual(
      ["claude-opus-5-5", "claude-opus-5"],
    );
  });
});

describe("account tabs", () => {
  it("orders and names the accounts", () => {
    const group = (providerLabel: string, driver: string) => ({
      providerLabel,
      models: options(driver, ["x"]),
    });
    expect(
      modelSheetAccounts([
        group("Gemini", "antigravity"),
        group("Yan's Codex", "codex"),
        group("Claude", "claudeAgent"),
        group("Sonam's Codex", "codex"),
      ]).map((entry) => modelSheetAccountName(entry.providerLabel)),
    ).toEqual(["Claude", "Sonam", "Yan", "Gemini"]);
  });
});

describe("modelSheetLabel", () => {
  it("drops the provider from the name", () => {
    const [claude] = options("claudeAgent", ["claude-opus-5-5"]);
    const [codex] = options("codex", ["gpt-6.1-terra"]);
    const [gemini] = options("antigravity", ["gemini-4-neon"]);
    expect([claude!, codex!, gemini!].map(modelSheetLabel)).toEqual([
      "Opus 5.5",
      "Terra 6.1",
      "Neon 4",
    ]);
  });
});
