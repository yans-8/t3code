import type { EnvironmentId } from "@t3tools/contracts";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { msg } from "gt-react-native";

import * as Dialog from "../../../components/ui/Dialog";
import { m } from "../../../i18n/messages";
import { appAtomRegistry } from "../../../state/atom-registry";
import { serverEnvironment } from "../../../state/server";

export async function renameModelPreset(environmentId: EnvironmentId, id: string, name: string) {
  const result = await runAtomCommand(
    appAtomRegistry,
    serverEnvironment.updateSettings,
    { environmentId, input: { patch: { renameModelPreset: { id, name } } } },
    { reportFailure: false },
  );
  if (isAtomCommandInterrupted(result)) return;
  if (result._tag === "Failure") {
    const error = squashAtomCommandFailure(result);
    Dialog.alert(
      m(msg("Could not save settings")),
      errorDisplayMessage(error, m) ?? m(msg("An error occurred.")),
    );
    return;
  }
  const preset = result.value.modelPresets.find((preset) => preset.id === id);
  if (preset?.name !== name) {
    Dialog.alert(
      m(msg("Could not save settings")),
      preset === undefined
        ? m(msg("This preset is not available right now."))
        : m(msg("Update the host to rename model presets.")),
    );
  }
}
