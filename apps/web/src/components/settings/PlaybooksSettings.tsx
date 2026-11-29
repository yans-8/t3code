import { scopedProjectKey } from "@t3tools/client-runtime/environment";
import {
  PLAYBOOK_MESSAGE_MAX_LENGTH,
  PLAYBOOK_NAME_MAX_LENGTH,
  type Playbook,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, TriangleAlertIcon, XIcon } from "lucide-react";
import { useId, useState } from "react";

import {
  PRIMARY_SETTINGS_UNAVAILABLE_MESSAGE,
  useEnvironmentModelPresets,
  usePrimaryPlaybooks,
  useUpdatePrimaryPlaybooks,
} from "../../hooks/useSettings";
import { randomUUID } from "../../lib/utils";
import {
  movePlaybook,
  playbookIssues,
  replacePlaybook,
} from "@t3tools/client-runtime/personal/playbooks";
import { useProjects } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { Button } from "../ui/button";
import { DraftInput } from "../ui/draft-input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

const CURRENT = "current";

function nextPlaybookName(playbooks: ReadonlyArray<Playbook>, base: string): string {
  const taken = new Set(playbooks.map((playbook) => playbook.name));
  let name = base;
  for (let index = 2; taken.has(name); index += 1) name = `${base} ${index}`;
  return name;
}

export function PlaybooksRow() {
  const gt = useGT();
  const m = useMessages();
  const searchableSetting = useSearchableSetting();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const playbooks = usePrimaryPlaybooks();
  const update = useUpdatePrimaryPlaybooks();
  return (
    <SettingsRow
      {...searchableSetting("playbooks")}
      description={
        primaryEnvironmentId === null
          ? m(PRIMARY_SETTINGS_UNAVAILABLE_MESSAGE)
          : gt(
              "One-click starts in the sidebar and the command palette. Each opens a new thread with a model preset and a first message, then sends it or leaves it for you to finish.",
            )
      }
    >
      {primaryEnvironmentId === null ? null : (
        <div className="flex flex-col gap-2 pt-3 pb-2">
          {playbooks.map((playbook, index) => (
            <PlaybookEditor
              key={playbook.id}
              playbook={playbook}
              first={index === 0}
              last={index === playbooks.length - 1}
              onChange={(next) => update((current) => replacePlaybook(current, next))}
              onMove={(direction) =>
                update((current) => movePlaybook(current, playbook.id, direction))
              }
              onRemove={() =>
                update((current) => current.filter((candidate) => candidate.id !== playbook.id))
              }
            />
          ))}
          <div>
            <Button
              variant="ghost-muted"
              size="compact"
              onClick={() =>
                update((current) => [
                  ...current,
                  {
                    id: randomUUID(),
                    name: nextPlaybookName(current, gt("New playbook")),
                    message: "",
                    send: false,
                  },
                ])
              }
            >
              <PlusIcon />
              <T>Add playbook</T>
            </Button>
          </div>
        </div>
      )}
    </SettingsRow>
  );
}

function PlaybookEditor(props: {
  readonly playbook: Playbook;
  readonly first: boolean;
  readonly last: boolean;
  readonly onChange: (next: Playbook) => void;
  readonly onMove: (direction: -1 | 1) => void;
  readonly onRemove: () => void;
}) {
  const gt = useGT();
  const sendId = useId();
  const { playbook, onChange } = props;
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const projects = useProjects().filter((project) => project.isScratch !== true);
  const presets = useEnvironmentModelPresets(
    playbook.project?.environmentId ?? primaryEnvironmentId,
  );
  const issues = playbookIssues(playbook, projects, presets);
  const liveProjects = projects.filter((project) => project.archivedAt == null);
  const projectValue =
    playbook.project && !issues.projectMissing ? scopedProjectKey(playbook.project) : CURRENT;
  const presetValue = playbook.presetId && !issues.presetMissing ? playbook.presetId : CURRENT;
  const projectItems: Record<string, string> = {
    [CURRENT]: gt("Current project"),
    ...Object.fromEntries(
      liveProjects.map((project) => [
        scopedProjectKey({ environmentId: project.environmentId, projectId: project.id }),
        project.title,
      ]),
    ),
  };
  const presetItems: Record<string, string> = {
    [CURRENT]: gt("Current model"),
    ...Object.fromEntries(presets.map((preset) => [preset.id, preset.name])),
  };

  return (
    <div
      role="group"
      aria-label={playbook.name}
      className="flex flex-col gap-2 rounded-lg border border-border/70 p-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        <DraftInput
          size="sm"
          className="w-full sm:w-48"
          aria-label={gt("Playbook name")}
          maxLength={PLAYBOOK_NAME_MAX_LENGTH}
          value={playbook.name}
          onCommit={(next) => {
            const name = next.trim();
            if (name.length > 0) onChange({ ...playbook, name });
          }}
        />
        <Select
          value={presetValue}
          items={presetItems}
          onValueChange={(value) => {
            if (value === null) return;
            const { presetId: _, ...rest } = playbook;
            onChange(value === CURRENT ? rest : { ...rest, presetId: value });
          }}
        >
          <SelectTrigger size="sm" className="w-full sm:w-44" aria-label={gt("Model preset")}>
            <SelectValue />
          </SelectTrigger>
          <SelectPopup>
            {Object.entries(presetItems).map(([value, label]) => (
              <SelectItem hideIndicator key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
        <Select
          value={projectValue}
          items={projectItems}
          onValueChange={(value) => {
            if (value === null) return;
            const { project: _, ...rest } = playbook;
            const project = liveProjects.find(
              (candidate) =>
                scopedProjectKey({
                  environmentId: candidate.environmentId,
                  projectId: candidate.id,
                }) === value,
            );
            onChange(
              project
                ? {
                    ...rest,
                    project: { environmentId: project.environmentId, projectId: project.id },
                  }
                : rest,
            );
          }}
        >
          <SelectTrigger size="sm" className="w-full sm:w-44" aria-label={gt("Project")}>
            <SelectValue />
          </SelectTrigger>
          <SelectPopup>
            {Object.entries(projectItems).map(([value, label]) => (
              <SelectItem hideIndicator key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
        <div className="ml-auto flex items-center">
          <Button
            variant="ghost-muted"
            size="icon-sm"
            aria-label={gt("Move {name} up", { name: playbook.name })}
            disabled={props.first}
            onClick={() => props.onMove(-1)}
          >
            <ArrowUpIcon />
          </Button>
          <Button
            variant="ghost-muted"
            size="icon-sm"
            aria-label={gt("Move {name} down", { name: playbook.name })}
            disabled={props.last}
            onClick={() => props.onMove(1)}
          >
            <ArrowDownIcon />
          </Button>
          <Button
            variant="ghost-muted"
            size="icon-sm"
            aria-label={gt("Delete {name}", { name: playbook.name })}
            onClick={props.onRemove}
          >
            <XIcon />
          </Button>
        </div>
      </div>
      <PlaybookMessageField
        value={playbook.message}
        onCommit={(message) => onChange({ ...playbook, message })}
      />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <label htmlFor={sendId} className="flex items-center gap-2 text-xs text-muted-foreground">
          <Switch
            id={sendId}
            checked={playbook.send}
            onCheckedChange={(checked) => onChange({ ...playbook, send: Boolean(checked) })}
          />
          <T>Send immediately</T>
        </label>
        {issues.presetMissing || issues.projectMissing ? (
          <span className="flex items-center gap-1 text-xs text-warning-foreground">
            <TriangleAlertIcon className="size-3.5 shrink-0" />
            {issues.presetMissing && issues.projectMissing
              ? gt("Its preset and project were removed, so it uses the current ones.")
              : issues.presetMissing
                ? gt("Its preset was removed, so it uses the current model.")
                : gt("Its project was removed or archived, so it uses the current project.")}
          </span>
        ) : null}
      </div>
    </div>
  );
}

/** Typing stays local until the field loses focus, so each keystroke is not a server write. */
function PlaybookMessageField(props: {
  readonly value: string;
  readonly onCommit: (next: string) => void;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <Textarea
      size="sm"
      rows={2}
      aria-label={gt("First message")}
      placeholder={gt("First message, such as: deal teaser for ")}
      maxLength={PLAYBOOK_MESSAGE_MAX_LENGTH}
      value={draft ?? props.value}
      onFocus={() => setDraft(props.value)}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        if (draft !== null && draft !== props.value) props.onCommit(draft);
        setDraft(null);
      }}
    />
  );
}
