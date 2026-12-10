import { UsageProviderKind } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import { getLocalStorageItem, setLocalStorageItem } from "../../hooks/useLocalStorage";

const STORAGE_KEY = "t3code:usage-page-preferences:v1";
const UsagePagePreferencesSchema = Schema.Struct({
  metric: Schema.Literals(["cost", "tokens", "limits"]),
  windowDays: Schema.Literals([1, 7, 30, 90]),
  hiddenProviders: Schema.optional(Schema.Array(UsageProviderKind)),
  hiddenLimits: Schema.optional(Schema.Array(Schema.String)),
});
export type UsagePagePreferences = typeof UsagePagePreferencesSchema.Type;

const DEFAULT_PREFERENCES: UsagePagePreferences = { metric: "limits", windowDays: 30 };

export function readUsagePagePreferences(): UsagePagePreferences {
  try {
    return getLocalStorageItem(STORAGE_KEY, UsagePagePreferencesSchema) ?? DEFAULT_PREFERENCES;
  } catch (error) {
    console.error("Could not read Usage page preferences.", error);
    return DEFAULT_PREFERENCES;
  }
}

export function saveUsagePagePreferences(preferences: UsagePagePreferences): void {
  try {
    setLocalStorageItem(STORAGE_KEY, preferences, UsagePagePreferencesSchema);
  } catch (error) {
    console.error("Could not save Usage page preferences.", error);
  }
}

const PLAN_DETAILS_KEY = "t3code:usage-plan-details-open:v1";

/** Whether Limits' Plan details disclosure is open; closed unless the viewer opened it. */
export function readPlanDetailsOpen(): boolean {
  try {
    return getLocalStorageItem(PLAN_DETAILS_KEY, Schema.Boolean) ?? false;
  } catch {
    return false;
  }
}

export function savePlanDetailsOpen(open: boolean): void {
  try {
    setLocalStorageItem(PLAN_DETAILS_KEY, open, Schema.Boolean);
  } catch (error) {
    console.error("Could not save the Plan details state.", error);
  }
}
