import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";

import {
  importHostClientSettings,
  readHostClientSettingsEnvironment,
} from "../../hostClientSettings";
import { usePrimaryEnvironment } from "../../state/environments";
import { Button } from "../ui/button";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Shown in a browser served by a machine whose desktop app has settings to hand over. */
export function HostClientSettingsSection() {
  const gt = useGT();
  // Re-renders when the primary environment connects or changes.
  usePrimaryEnvironment();
  const environmentId = readHostClientSettingsEnvironment();
  if (environmentId === null) return null;
  return (
    <SettingsSection id="this-device" title={gt("This device")}>
      <CopyHostClientSettingsRow environmentId={environmentId} />
    </SettingsSection>
  );
}

/** Redoes the first-visit copy of the desktop app's settings into this browser. */
function CopyHostClientSettingsRow({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const setting = useSearchableSetting();
  const gt = useGT();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  return (
    <SettingsRow
      {...setting("copy-host-client-settings")}
      description={
        message ??
        gt(
          "Replaces this browser's settings with the ones the desktop app on this machine uses. Touch mode, microphones, voices and shortcuts stay as they are on this device.",
        )
      }
      control={
        <Button
          size="xs"
          variant="outline"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setMessage(null);
            const outcome = await importHostClientSettings(environmentId, {
              onlyIfUnwritten: false,
            }).catch((error: unknown) => errorText(error));
            setBusy(false);
            if (outcome === "none") {
              setMessage(gt("The desktop app has not saved any settings on this machine."));
            } else if (outcome !== "imported" && outcome !== "skipped") {
              setMessage(outcome);
            }
          }}
        >
          {gt("Copy settings")}
        </Button>
      }
    />
  );
}
