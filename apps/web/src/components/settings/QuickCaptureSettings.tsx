import { useAtomValue } from "@effect/atom-react";
import {
  isModifierPairShortcut,
  parseQuickCaptureAccelerator,
  QUICK_CAPTURE_PATH,
  quickCaptureAccelerator,
  type ClientSettingsPatch,
  type DesktopQuickCaptureState,
} from "@t3tools/contracts";
import { T, useGT, useMessages, Var } from "gt-react";
import { useEffect, useState } from "react";

import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import {
  formatSnapShotShortcutLabel,
  snapShotKeybindingConflict,
} from "../../lib/snapShotShortcut";
import { useProjects, useQuietThreadShells } from "../../state/entities";
import { primaryServerKeybindingsAtom } from "../../state/server";
import {
  quickCaptureTargetKey,
  quickCaptureTargetOptions,
} from "../quickCapture/quickCapture.logic";
import {
  Select,
  SelectGroup,
  SelectGroupLabel,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../ui/select";
import { commandLabel } from "./KeybindingsSettings.logic";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useSnapShotShortcutRecorder } from "./useSnapShotShortcutRecorder";

const NO_TARGET = "none";

/** Where captures go; the desktop app adds the global shortcut that opens the capture window. */
export function QuickCaptureSettingsRow() {
  const gt = useGT();
  const messages = useMessages();
  const setting = useSearchableSetting();
  const shortcut = useClientSettings((settings) => settings.quickCaptureShortcut);
  const voiceShortcut = useClientSettings((settings) => settings.quickCaptureVoiceShortcut);
  const target = useClientSettings((settings) => settings.quickCaptureTarget);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const projects = useProjects();
  const threads = useQuietThreadShells();
  const bridge = typeof window === "undefined" ? undefined : window.desktopBridge?.quickCapture;
  const [hostState, setHostState] = useState<DesktopQuickCaptureState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const refresh = async () => {
    if (!bridge) return;
    const next = await bridge.getState().catch(() => null);
    if (next) setHostState(next);
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads whether the desktop host could register the saved shortcut
  useEffect(() => {
    if (!bridge) return;
    let live = true;
    void bridge.getState().then(
      (next) => {
        if (live) setHostState(next);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [bridge]);

  const save = async (patch: ClientSettingsPatch) => {
    setError(null);
    await updateClientSettings(patch);
    await refresh();
  };

  const recorded = parseQuickCaptureAccelerator(shortcut);
  const recorder = useSnapShotShortcutRecorder({
    shortcut: recorded ?? { kind: "both-shift-keys" },
    allowModifierPairs: false,
    disabled: !bridge,
    ariaLabel: recorded
      ? gt`Record quick capture shortcut, currently ${{ shortcut: formatSnapShotShortcutLabel(recorded) }}`
      : gt`Choose a quick capture shortcut`,
    ...(bridge ? { setSuppressed: bridge.setShortcutSuppressed } : {}),
    onRecord: (next) => {
      if (isModifierPairShortcut(next)) return;
      const conflict = snapShotKeybindingConflict(next, keybindings);
      if (conflict) {
        setError(
          gt`${{ command: commandLabel(conflict, messages) }} already uses this shortcut. Choose another one.`,
        );
        return;
      }
      void save({ quickCaptureShortcut: quickCaptureAccelerator(next) });
    },
    onError: setError,
  });

  const recordedVoice = parseQuickCaptureAccelerator(voiceShortcut);
  const voiceRecorder = useSnapShotShortcutRecorder({
    shortcut: recordedVoice ?? { kind: "both-shift-keys" },
    allowModifierPairs: false,
    disabled: !bridge,
    ariaLabel: gt`Choose a voice capture shortcut`,
    ...(bridge ? { setSuppressed: bridge.setShortcutSuppressed } : {}),
    onRecord: (next) => {
      if (isModifierPairShortcut(next)) return;
      const conflict = snapShotKeybindingConflict(next, keybindings);
      if (conflict) {
        setVoiceError(
          gt`${{ command: commandLabel(conflict, messages) }} already uses this shortcut. Choose another one.`,
        );
        return;
      }
      setVoiceError(null);
      void save({ quickCaptureVoiceShortcut: quickCaptureAccelerator(next) });
    },
    onError: setVoiceError,
  });
  const voiceRegistrationMessage =
    hostState?.voice?.accelerator === voiceShortcut && hostState.voice.failure
      ? hostState.voice.failure === "invalid"
        ? gt`This shortcut can't be used. Record another one.`
        : gt`The system or another app already uses this shortcut. Record another one.`
      : null;
  const voiceStatus = voiceError ?? voiceRegistrationMessage;

  const options = quickCaptureTargetOptions({ projects, threads, selected: target });
  const optionsByKey = new Map(
    [...options.projects, ...options.threads].map((option) => [option.key, option]),
  );
  const selectedKey = target ? quickCaptureTargetKey(target) : NO_TARGET;
  const selected = optionsByKey.get(selectedKey);
  const selectedLabel =
    target === null
      ? gt`Choose destination`
      : !selected
        ? gt`Unavailable destination`
        : selected.target.kind === "project"
          ? gt`New thread in ${{ project: selected.title }}`
          : selected.title;

  const registrationMessage =
    hostState === null || hostState.accelerator !== shortcut || hostState.failure === null
      ? null
      : hostState.failure === "invalid"
        ? gt`This shortcut can't be used. Record another one.`
        : gt`The system or another app already uses this shortcut. Record another one.`;
  const status = error ?? registrationMessage;

  return (
    <>
      <SettingsRow
        {...setting("quick-capture")}
        description={
          bridge ? (
            <T>
              Press the shortcut in any app to type or dictate a message and send it to a thread, or
              to a new thread in a project, without switching to this app.
            </T>
          ) : (
            <T>
              Messages typed on the <Var>{QUICK_CAPTURE_PATH}</Var> page go to the chosen thread, or
              to a new thread in the chosen project. The global shortcut needs the desktop app.
            </T>
          )
        }
        status={status ? <span className="text-destructive-foreground">{status}</span> : null}
        resetAction={
          (bridge && shortcut !== "") || target !== null ? (
            <SettingResetButton
              ariaLabel={gt`Turn off quick capture`}
              onClick={() => void save({ quickCaptureShortcut: "", quickCaptureTarget: null })}
            />
          ) : null
        }
        control={
          <div className="flex flex-wrap items-center justify-end gap-2">
            {bridge ? recorder.input : null}
            <Select
              value={selectedKey}
              onValueChange={(value) => {
                if (typeof value !== "string") return;
                if (value === NO_TARGET) {
                  void save({ quickCaptureTarget: null });
                  return;
                }
                const option = optionsByKey.get(value);
                if (option) void save({ quickCaptureTarget: option.target });
              }}
            >
              <SelectTrigger
                size="sm"
                className="w-full sm:w-56"
                aria-label={gt`Quick capture destination`}
              >
                <SelectValue>{selectedLabel}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                <SelectItem hideIndicator value={NO_TARGET}>
                  <T>No destination</T>
                </SelectItem>
                {options.projects.length > 0 ? (
                  <SelectGroup>
                    <SelectGroupLabel>
                      <T>New thread in a project</T>
                    </SelectGroupLabel>
                    {options.projects.map((option) => (
                      <SelectItem hideIndicator key={option.key} value={option.key}>
                        {option.title}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                ) : null}
                {options.threads.length > 0 ? (
                  <SelectGroup>
                    <SelectGroupLabel>
                      <T>Recent threads</T>
                    </SelectGroupLabel>
                    {options.threads.map((option) => (
                      <SelectItem hideIndicator key={option.key} value={option.key}>
                        <span className="flex w-full min-w-0 items-center justify-between gap-4">
                          <span className="truncate">{option.title}</span>
                          {option.projectTitle ? (
                            <span className="shrink-0 text-xs text-muted-foreground">
                              {option.projectTitle}
                            </span>
                          ) : null}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectGroup>
                ) : null}
              </SelectPopup>
            </Select>
          </div>
        }
      />
      {bridge ? (
        <SettingsRow
          {...setting("quick-capture-voice")}
          description={
            <T>
              Open a new conversation capture and start dictation. Review the draft, then press
              Command+Enter to send.
            </T>
          }
          status={
            voiceStatus ? <span className="text-destructive-foreground">{voiceStatus}</span> : null
          }
          resetAction={
            voiceShortcut ? (
              <SettingResetButton
                ariaLabel={gt`Turn off voice capture`}
                onClick={() => {
                  setVoiceError(null);
                  void save({ quickCaptureVoiceShortcut: "" });
                }}
              />
            ) : null
          }
          control={voiceRecorder.input}
        />
      ) : null}
    </>
  );
}
