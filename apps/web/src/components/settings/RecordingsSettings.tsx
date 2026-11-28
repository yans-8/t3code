import { DEFAULT_RECORDINGS_FOLLOW_UP_PROMPT } from "@t3tools/contracts";
import { resolvePastedPath } from "@t3tools/shared/path";
import { useGT } from "gt-react";
import { useRef } from "react";

import { useProjects } from "../../state/entities";
import { DraftInput } from "../ui/draft-input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { SettingResetButton, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSettingsScope } from "./SettingsScopeContext";
import { useSearchableSetting } from "./settingsSearch";
import {
  useScopedSettings,
  useScopedSettingsMixed,
  useUpdateScopedSettings,
} from "./useScopedSettings";

const NO_PROJECT = "none";

export function RecordingsSettings() {
  const gt = useGT();
  const setting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const { connectedEnvironments, targets } = useSettingsScope();
  const projects = useProjects();
  const mixedCommand = useScopedSettingsMixed(["recordingsCommand"]);
  const mixedPrompt = useScopedSettingsMixed(["recordingsFollowUpPrompt"]);
  const promptEdited = useRef(false);
  if (
    connectedEnvironments.length === 0 ||
    connectedEnvironments.some(
      (environment) => environment.serverConfig?.environment.capabilities.recordings !== true,
    )
  ) {
    return null;
  }
  const scopeKey = targets.map((target) => target.environmentId).join(",");
  // A project belongs to one machine, so the picker needs exactly one in scope.
  const onlyEnvironment = connectedEnvironments.length === 1 ? connectedEnvironments[0] : null;
  const projectChoices = onlyEnvironment
    ? projects.filter(
        (project) =>
          project.environmentId === onlyEnvironment.environmentId &&
          (project.archivedAt ?? null) === null &&
          project.isScratch !== true,
      )
    : [];
  const selectedProject = projectChoices.find(
    (project) => project.id === settings.recordingsProject,
  );
  // Turning the command off forgets where imports reached, so turning it on again starts fresh.
  const setCommand = (command: string) =>
    updateSettings(
      command === ""
        ? { recordingsCommand: "", recordingsSince: "" }
        : { recordingsCommand: command },
    );

  return (
    <SettingsSection id="recordings" title={gt("Recordings")}>
      <SettingsRow
        serverScoped
        settingKeys={["recordingsCommand"]}
        {...setting("recordings-command")}
        description={gt(
          "A program on this machine that lists your voice memos and call recordings. Each new recording opens a thread with its transcript and a Draft follow-up button. Leave empty to turn it off.",
        )}
        resetAction={
          mixedCommand || settings.recordingsCommand !== "" ? (
            <SettingResetButton
              ariaLabel={gt("Clear recordings command")}
              onClick={() => setCommand("")}
            />
          ) : null
        }
        control={
          <DraftInput
            size="sm"
            className="w-full sm:w-72"
            value={mixedCommand ? "" : settings.recordingsCommand}
            onCommit={(next) => setCommand(next.trim())}
            normalizeDraft={resolvePastedPath}
            placeholder={mixedCommand ? gt("Mixed") : gt("Off")}
            spellCheck={false}
            aria-label={gt("Recordings command")}
          />
        }
      />
      {onlyEnvironment ? (
        <SettingsRow
          serverScoped
          settingKeys={["recordingsProject"]}
          {...setting("recordings-project")}
          description={gt("New recording threads open in this project.")}
          control={
            <Select
              value={selectedProject ? selectedProject.id : NO_PROJECT}
              onValueChange={(value) =>
                updateSettings({ recordingsProject: value === NO_PROJECT ? "" : String(value) })
              }
            >
              <SelectTrigger
                size="sm"
                className="w-full sm:w-72"
                aria-label={gt("Recordings project")}
              >
                <SelectValue>
                  {selectedProject ? selectedProject.title : gt("Choose a project")}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                <SelectItem hideIndicator value={NO_PROJECT}>
                  {gt("None")}
                </SelectItem>
                {projectChoices.map((project) => (
                  <SelectItem hideIndicator key={project.id} value={project.id}>
                    {project.title}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          }
        />
      ) : null}
      <SettingsRow
        serverScoped
        settingKeys={["recordingsFollowUpPrompt"]}
        {...setting("recordings-follow-up-prompt")}
        description={gt(
          "Sent as the first message when you choose Draft follow-up. {placeholders} are filled in from the recording.",
          { placeholders: "{title}, {recordedAt}, {people}, {source}, {transcriptPath}" },
        )}
        resetAction={
          mixedPrompt ||
          settings.recordingsFollowUpPrompt !== DEFAULT_RECORDINGS_FOLLOW_UP_PROMPT ? (
            <SettingResetButton
              ariaLabel={gt("Reset recording follow-up prompt to default")}
              onClick={() =>
                updateSettings({ recordingsFollowUpPrompt: DEFAULT_RECORDINGS_FOLLOW_UP_PROMPT })
              }
            />
          ) : null
        }
      >
        <div className="mt-3 max-w-2xl pb-3.5">
          <Textarea
            key={`${scopeKey}:${mixedPrompt}:${settings.recordingsFollowUpPrompt}`}
            aria-label={gt("Recording follow-up prompt")}
            onChange={() => {
              promptEdited.current = true;
            }}
            rows={5}
            defaultValue={mixedPrompt ? "" : settings.recordingsFollowUpPrompt}
            placeholder={mixedPrompt ? gt("Mixed") : DEFAULT_RECORDINGS_FOLLOW_UP_PROMPT}
            onBlur={(event) => {
              const value = event.target.value.trim() || DEFAULT_RECORDINGS_FOLLOW_UP_PROMPT;
              if (
                promptEdited.current &&
                (mixedPrompt || value !== settings.recordingsFollowUpPrompt)
              )
                updateSettings({ recordingsFollowUpPrompt: value });
              promptEdited.current = false;
            }}
          />
        </div>
      </SettingsRow>
    </SettingsSection>
  );
}
