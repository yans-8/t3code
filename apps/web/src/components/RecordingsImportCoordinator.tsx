import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope, type EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useEffect } from "react";

import { useStableCallback } from "../hooks/useStableCallback";
import { m } from "../i18n/messages";
import { useEnvironments } from "../state/environments";
import { serverEnvironment } from "../state/server";
import { useEnvironmentsWithScope } from "../state/session";
import { useAtomCommand } from "../state/use-atom-command";
import { toastManager } from "./ui/toast";

const IMPORT_INTERVAL_MS = 10 * 60 * 1000;
/** Last import per environment and configuration, so a changed setting imports right away. */
const lastImportAt = new Map<string, number>();

/**
 * Asks each configured environment to open threads for new recordings when the app starts and
 * when its window gains focus, at most once per interval. Nothing runs in the background.
 */
export function RecordingsImportCoordinator() {
  const gt = useGT();
  const { environments } = useEnvironments();
  const configured = environments.flatMap((environment) => {
    const config = environment.serverConfig;
    return environment.connection.phase === "connected" &&
      config?.environment.capabilities.recordings === true &&
      config.settings.recordingsCommand !== "" &&
      config.settings.recordingsProject !== ""
      ? [
          {
            environmentId: environment.environmentId,
            label: environment.label,
            key: `${environment.environmentId}\n${config.settings.recordingsCommand}\n${config.settings.recordingsProject}`,
          },
        ]
      : [];
  });
  const permitted = useEnvironmentsWithScope(configured, AuthOrchestrationOperateScope);
  const targets = configured.filter((target) => permitted.has(target.environmentId));
  const importRecordings = useAtomCommand(serverEnvironment.importRecordings, {
    label: "import recordings",
    reportFailure: false,
  });

  const importDue = (environmentId: EnvironmentId, label: string) =>
    importRecordings({ environmentId, input: {} }).then((result) => {
      if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
      toastManager.add({
        type: "error",
        title:
          targets.length > 1
            ? gt("Recordings from {environment} could not be imported", { environment: label })
            : gt("Recordings could not be imported"),
        description:
          thrownErrorMessage(squashAtomCommandFailure(result), m) ??
          gt("The recordings command failed."),
      });
    });
  const runDueImports = useStableCallback(() => {
    const now = Date.now();
    for (const target of targets) {
      const last = lastImportAt.get(target.key);
      if (last !== undefined && now - last < IMPORT_INTERVAL_MS) continue;
      lastImportAt.set(target.key, now);
      void importDue(target.environmentId, target.label);
    }
  });

  const targetsKey = targets.map((target) => target.key).join("\n\n");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- imports follow app start, window focus and a changed recordings setting; there is no timer
  useEffect(() => {
    if (targetsKey === "") return;
    runDueImports();
    window.addEventListener("focus", runDueImports);
    return () => window.removeEventListener("focus", runDueImports);
  }, [targetsKey, runDueImports]);

  return null;
}
