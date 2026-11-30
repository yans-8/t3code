import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, PlaybookMutation } from "@t3tools/contracts";
import { msg } from "gt-react-native";

import { m } from "../../../i18n/messages";
import { appAtomRegistry } from "../../../state/atom-registry";
import { serverEnvironment } from "../../../state/server";
import { readConnectedServerConfigs } from "../personalSettings";

export interface PlaybookSaveTarget {
  readonly environmentId: EnvironmentId;
  readonly label: string;
}

export async function writePlaybookMutation(
  targets: ReadonlyArray<PlaybookSaveTarget>,
  mutation: PlaybookMutation,
) {
  const connected = new Map(readConnectedServerConfigs().map((host) => [host.environmentId, host]));
  return (
    await Promise.all(
      targets.map(async (target) => {
        const host = connected.get(target.environmentId);
        if (!host) return { target, message: m(msg("The computer is disconnected.")) };
        if (host.config.environment.capabilities.playbookSettingsMutation !== true) {
          return {
            target,
            message: m(msg("Update this computer to edit playbooks from your phone.")),
          };
        }
        const result = await runAtomCommand(
          appAtomRegistry,
          serverEnvironment.updateSettings,
          { environmentId: target.environmentId, input: { patch: { playbookMutation: mutation } } },
          { reportFailure: false },
        );
        if (result._tag === "Failure") {
          return {
            target,
            message:
              errorDisplayMessage(squashAtomCommandFailure(result), m) ??
              m(msg("An error occurred.")),
          };
        }
        if (
          mutation.kind !== "remove" &&
          !result.value.playbooks.some((playbook) => playbook.id === mutation.id)
        ) {
          return { target, message: m(msg("This playbook is no longer available.")) };
        }
        return null;
      }),
    )
  ).filter((entry) => entry !== null);
}
