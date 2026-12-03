import { assert, it } from "@effect/vitest";

import { ProviderInstanceId } from "@t3tools/contracts";
import { createModelSelection } from "@t3tools/shared/model";

import {
  getCodexExecutionServiceTierOptionValue,
  getCodexServiceTierOptionValue,
} from "./codexModelOptions.ts";

it("keeps legacy persisted fast mode selections working", () => {
  const selection = createModelSelection(ProviderInstanceId.make("codex"), "gpt-5.4", [
    { id: "fastMode", value: true },
  ]);

  assert.equal(getCodexServiceTierOptionValue(selection), "fast");
});

it("uses Fast for future Codex turns while retaining the recorded legacy tier", () => {
  const selection = createModelSelection(ProviderInstanceId.make("codex"), "gpt-6.2-sol", [
    { id: "serviceTier", value: "ultrafast" },
  ]);

  assert.equal(getCodexExecutionServiceTierOptionValue(selection), "priority");
  assert.equal(getCodexServiceTierOptionValue(selection), "ultrafast");
});
