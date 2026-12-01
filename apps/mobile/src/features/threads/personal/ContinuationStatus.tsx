import { useAtomValue } from "@effect/atom-react";
import { connectionAtomRuntime } from "../../../connection/runtime";
import { serverEnvironment } from "../../../state/server";
import { useProject } from "../../../state/entities";
import {
  type EnvironmentId,
  type ThreadId,
  CommandId,
  type ProjectId,
  AuthFilesystemWriteScope,
  AuthSettingsWriteScope,
  WS_METHODS,
  AuthOrchestrationOperateScope,
} from "@t3tools/contracts";
import {
  createEnvironmentRpcCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { useMessages, useGT } from "gt-react-native";
import { useState } from "react";
import { ScrollView, View } from "react-native";
import { AppText } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { Menu } from "../../../components/ui/Menu";
import { Sheet } from "../../../components/ui/Sheet";
import { uuidv4 } from "../../../lib/uuid";
import { useEnvironmentScope } from "../../../state/session";
import { threadEnvironment } from "../../../state/threads";
import { useAtomCommand } from "../../../state/use-atom-command";
import {
  defaultContextPatch,
  dismissJob,
  saveContinuationContext,
  saving,
  useJob,
  type ContextJob,
} from "./continuationContext";

const readSettings = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: WS_METHODS.serverGetSettings,
  label: "mobile:continuation:read-settings",
});

export function ContinuationStatus(props: { environmentId: EnvironmentId; target: ThreadId }) {
  const job = useJob(props.environmentId, props.target);
  return job ? <SaveStatus key={job.target} env={props.environmentId} job={job} /> : null;
}

function SaveStatus({ env, job }: { env: EnvironmentId; job: ContextJob }) {
  const gt = useGT();
  const messages = useMessages();
  const [open, setOpen] = useState(false);
  const [choices, setChoices] = useState<readonly (ProjectId | null)[]>([]);
  const command = useAtomCommand(threadEnvironment.continueWithContextReview, {
    reportFailure: false,
  });
  const write = useEnvironmentScope(env, AuthFilesystemWriteScope);
  const operate = useEnvironmentScope(env, AuthOrchestrationOperateScope);
  const settingsWrite = useEnvironmentScope(env, AuthSettingsWriteScope);
  const project = useProject({ environmentId: env, projectId: job.projectId });
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(env));
  const getSettings = useAtomCommand(readSettings, { reportFailure: false });
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const offerDefault =
    job.needsConfiguration &&
    settingsWrite &&
    !!project?.workspaceRoot &&
    !!settings &&
    !settings.projectSettingsOverrides[job.projectId]?.projectContextPath;
  const busy = saving(env, job.target);
  const selected = job.assignments ?? choices;
  const valid =
    job.review &&
    job.review.updates.length === selected.length &&
    selected.every((choice): choice is ProjectId =>
      job.review!.destinations.some((d) => d.projectId === choice),
    );
  const submit = (assignments?: readonly ProjectId[]) => {
    if (!write || !operate) return;
    void saveContinuationContext(
      env,
      { ...job, ...(assignments && { assignments }) },
      async () => {
        if (offerDefault && !assignments && project) {
          const current = await getSettings({ environmentId: env, input: {} });
          if (current._tag !== "Success") throw squashAtomCommandFailure(current);
          const patch = defaultContextPatch(
            job.projectId,
            project.workspaceRoot,
            current.value.projectSettingsOverrides[job.projectId],
          );
          if (patch) {
            const updated = await updateSettings({ environmentId: env, input: { patch } });
            if (updated._tag !== "Success") throw squashAtomCommandFailure(updated);
            if (!updated.value.projectSettingsOverrides[job.projectId]?.projectContextPath) {
              throw new Error(gt("The host did not save the project context path."));
            }
          }
        }
        const result = await command({
          environmentId: env,
          input: {
            threadId: job.source,
            targetThreadId: job.target,
            commandId: CommandId.make(uuidv4()),
            retryContextOnly: true,
            reviewProjectDestinations: true,
            ...(assignments && { contextDestinations: assignments }),
          },
        });
        if (result._tag !== "Success") throw squashAtomCommandFailure(result);
        return result.value;
      },
      (error) => errorDisplayMessage(error, messages) ?? gt("Could not save project context."),
    );
  };
  const status = busy
    ? gt("Saving project context…")
    : job.message === "not_configured"
      ? gt("The project has no context file configured.")
      : job.message === "updated"
        ? gt("Project context saved")
        : job.message === "unchanged"
          ? gt("Project context unchanged")
          : job.message === "failed" || !job.message
            ? gt("Project context was not updated")
            : job.message;
  return (
    <View className="gap-1 px-3 py-2">
      <AppText textRole="footnote">
        {job.archived
          ? gt("New thread ready · original archived")
          : gt("New thread ready · original still active")}
      </AppText>
      <AppText textRole="footnote">
        {job.review && !busy ? gt("Review project updates") : status}
      </AppText>
      {job.finished ? (
        <Button label={gt("Dismiss")} onPress={() => dismissJob(env, job.target)} size="compact" />
      ) : (
        !busy && (
          <Button
            disabled={!operate || !write}
            size="compact"
            label={
              job.review
                ? gt("Review updates")
                : offerDefault
                  ? gt("Use project CONTEXT.md")
                  : gt("Retry context save")
            }
            onPress={() => {
              if (!job.review) return submit();
              setChoices(
                job.review.updates.map((_, i) => job.review?.recommendedDestinations?.[i] ?? null),
              );
              setOpen(true);
            }}
          />
        )
      )}
      {open && job.review && (
        <Sheet
          title={gt("Review project updates")}
          onClose={() => setOpen(false)}
          dismissDisabled={busy}
        >
          <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1 px-4">
            {job.review.updates.map((update, i) => {
              const destination = job.review!.destinations.find((d) => d.projectId === selected[i]);
              return (
                // oxlint-disable-next-line react/no-array-index-key -- the host addresses each immutable review item by its ordinal, including repeated text
                <View key={i} className="gap-2 py-3">
                  <AppText>{update}</AppText>
                  <Menu
                    accessibilityLabel={gt("Project for update {number}", { number: i + 1 })}
                    actions={job.review!.destinations.map((d) => ({
                      id: d.projectId,
                      title: d.title,
                      subtitle: d.path,
                      attributes: { disabled: busy || !!job.assignments },
                    }))}
                    onPressAction={({ nativeEvent }) => {
                      if (busy || job.assignments) return;
                      const choice = job.review!.destinations.find(
                        (d) => d.projectId === nativeEvent.event,
                      );
                      if (choice)
                        setChoices((old) => old.map((v, n) => (i === n ? choice.projectId : v)));
                    }}
                  >
                    <AppText className="min-h-11 text-primary-text">
                      {destination
                        ? [
                            destination.title,
                            destination.path,
                            destination.createProject ? gt("Create project") : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")
                        : gt("Choose project")}
                    </AppText>
                  </Menu>
                </View>
              );
            })}
            {job.assignments && !busy && <AppText>{status}</AppText>}
            <Button
              disabled={!operate || !write || !valid || busy}
              loading={busy}
              label={job.assignments ? gt("Retry context save") : gt("Save project context")}
              onPress={() => {
                if (valid) submit(selected as readonly ProjectId[]);
              }}
            />
          </ScrollView>
        </Sheet>
      )}
    </View>
  );
}
