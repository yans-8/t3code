import { resolveNewChatDefault } from "../../lib/newChatDefault";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { deriveThreadTitleSeed } from "@t3tools/client-runtime/operations";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { DEFAULT_SERVER_SETTINGS, type QuickCaptureTarget } from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { msg, useGT, useMessages } from "gt-react";
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";

import {
  getClientSettings,
  mergeEnvironmentSettings,
  useClientSettings,
} from "~/hooks/useSettings";
import { m } from "~/i18n/messages";
import { newMessageId, newThreadId } from "~/lib/utils";
import { resolveEffectiveDefaultModelSelection } from "~/modelSelection";
import { resolveProjectDefaultProviderModelSelection } from "~/providerInstances";
import {
  SpeechTextField,
  TextFieldSpeechControls,
  type TextFieldSpeech,
} from "~/speech/useTextFieldSpeech";
import {
  readProject,
  readThreadShell,
  useProject,
  useProjects,
  useQuietThreadShells,
  useThreadShell,
} from "~/state/entities";
import { readEnvironmentProviders, useEnvironment, useEnvironments } from "~/state/environments";
import { serverEnvironment } from "~/state/server";
import { environmentShell, useEnvironmentShellHasSnapshot } from "~/state/shell";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { waitForAtomValue } from "~/state/waitForAtomValue";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { DEFAULT_INTERACTION_MODE } from "~/types";

import { Button } from "../ui/button";
import {
  quickCaptureTargetKey,
  quickCaptureTargetOptions,
  resolveQuickCaptureDestination,
} from "./quickCapture.logic";

const DRAFT_KEY = "t3.quick-capture-draft";
const SENT_CONFIRMATION_MS = 900;
const CONNECT_TIMEOUT_MS = 15_000;
const MISSING_DESTINATION_MESSAGE = msg(
  "The quick capture destination is no longer available. Choose another in Settings → General.",
);

type SendStatus =
  | { readonly kind: "idle" }
  | { readonly kind: "sending" }
  | { readonly kind: "sent"; readonly name: string }
  | { readonly kind: "error"; readonly message: string };

function closeCaptureWindow() {
  void window.desktopBridge?.quickCapture?.close().catch(() => undefined);
}

function readDraft(key: string): string {
  try {
    return window.localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}
function saveDraft(key: string, value: string) {
  try {
    if (value) window.localStorage.setItem(key, value);
    else window.localStorage.removeItem(key);
  } catch {
    /* Storage can be unavailable in a web session. */
  }
}

export function QuickCapturePage({ voice = false }: { readonly voice?: boolean }) {
  const draftKey = voice ? DRAFT_KEY + ".voice" : DRAFT_KEY;
  const gt = useGT();
  const defaultTarget = useClientSettings((settings) => settings.quickCaptureTarget);
  const [overrideKey, setOverrideKey] = useState(() => readDraft(draftKey + ".target"));
  const projects = useProjects();
  const threads = useQuietThreadShells();
  const selectedThread =
    defaultTarget?.kind === "thread"
      ? threads.find(
          (thread) =>
            thread.environmentId === defaultTarget.environmentId &&
            thread.id === defaultTarget.threadId,
        )
      : undefined;
  const voiceTarget =
    defaultTarget?.kind === "project"
      ? defaultTarget
      : selectedThread
        ? {
            kind: "project" as const,
            environmentId: selectedThread.environmentId,
            projectId: selectedThread.projectId,
          }
        : null;
  const configuredTarget = voice ? voiceTarget : defaultTarget;
  const options = quickCaptureTargetOptions({
    projects,
    threads: voice ? [] : threads,
    selected: configuredTarget,
    selectedKey: overrideKey,
  });
  const allOptions = [...options.projects, ...options.threads];
  const target = overrideKey
    ? (allOptions.find((option) => option.key === overrideKey)?.target ?? null)
    : configuredTarget;
  const [text, setText] = useState(() => readDraft(draftKey));
  const [source, setSource] = useState(() => readDraft(draftKey + ".source"));
  const isResuming = useRef(Boolean(text));
  const autoStartRef = useRef(voice && !text);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- retrieves the source captured by the native global shortcut for this window
  useEffect(() => {
    if (voice || isResuming.current) return;
    let current = true;
    void window.desktopBridge?.quickCapture
      ?.getSource?.()
      .then((url) => {
        if (current && url) {
          setSource(url);
          if (readDraft(draftKey)) saveDraft(draftKey + ".source", url);
        }
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [voice, draftKey]);
  const targetControl = (locked: boolean) => (
    <div className="flex min-w-0 items-center gap-2 text-xs">
      <select
        className="min-w-0 max-w-[55%] truncate bg-background"
        disabled={locked}
        aria-label={gt`Quick capture destination`}
        value={target ? quickCaptureTargetKey(target) : ""}
        onChange={(event) => {
          const option = [...options.projects, ...options.threads].find(
            (item) => item.key === event.target.value,
          );
          if (option) {
            setOverrideKey(option.key);
            if (text) saveDraft(draftKey + ".target", option.key);
          }
        }}
      >
        <option value="" disabled>
          {gt`Choose destination`}
        </option>
        {target &&
          ![...options.projects, ...options.threads].some(
            (option) => option.key === quickCaptureTargetKey(target),
          ) && <option value={quickCaptureTargetKey(target)}>{gt`Saved destination`}</option>}
        {options.projects.map((option) => (
          <option key={option.key} value={option.key}>
            {gt`New thread in ${{ name: option.title }}`}
          </option>
        ))}
        {options.threads.map((option) => (
          <option key={option.key} value={option.key}>
            {option.projectTitle} · {option.title}
          </option>
        ))}
      </select>
      {source && (
        <button
          type="button"
          disabled={locked}
          aria-label={gt`Remove source link`}
          className="min-w-0 truncate rounded bg-muted px-2 py-0.5"
          onClick={() => {
            setSource("");
            saveDraft(draftKey + ".source", "");
          }}
        >
          ↗ {source} ×
        </button>
      )}
    </div>
  );
  const changeText = (value: string) => {
    setText(value);
    saveDraft(draftKey, value);
    saveDraft(draftKey + ".source", value ? source : "");
    saveDraft(draftKey + ".target", value ? overrideKey : "");
    if (!value) setSource("");
  };
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  if (target === null) {
    return (
      <QuickCaptureSurface
        text={text}
        onTextChange={changeText}
        textareaRef={textareaRef}
        speech={null}
        locked={false}
        canSend={false}
        onSubmit={() => undefined}
        destination={targetControl(false)}
        status={null}
        statusTone="muted"
      />
    );
  }
  return (
    <QuickCaptureEditor
      key={quickCaptureTargetKey(target)}
      target={target}
      targetControl={targetControl}
      source={source}
      text={text}
      onTextChange={changeText}
      textareaRef={textareaRef}
      autoStartRef={autoStartRef}
    />
  );
}

function QuickCaptureEditor({
  target,
  targetControl,
  source,
  text,
  onTextChange,
  textareaRef,
  autoStartRef,
}: {
  readonly target: QuickCaptureTarget;
  readonly targetControl: (locked: boolean) => ReactNode;
  readonly source: string;
  readonly text: string;
  readonly onTextChange: (text: string) => void;
  readonly textareaRef: RefObject<HTMLTextAreaElement | null>;
  readonly autoStartRef: RefObject<boolean>;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { environmentId } = target;
  const loaded = useEnvironmentShellHasSnapshot(environmentId);
  const environment = useEnvironment(environmentId);
  const { isReady } = useEnvironments();
  const unknownEnvironment = isReady && environment === null;
  const connection = environment?.connection.phase;
  const thread = useThreadShell(
    target.kind === "thread" ? scopeThreadRef(environmentId, target.threadId) : null,
  );
  const project = useProject(
    target.kind === "project" ? scopeProjectRef(environmentId, target.projectId) : null,
  );
  const destination = resolveQuickCaptureDestination({ target, loaded, project, thread });
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const [status, setStatus] = useState<SendStatus>({ kind: "idle" });
  const offline =
    unknownEnvironment ||
    connection === "offline" ||
    connection === "error" ||
    connection === "unsupported";
  const canSend = !offline && (destination.kind === "thread" || destination.kind === "project");
  const locked = status.kind === "sending" || status.kind === "sent";

  const send = async (raw: string) => {
    const message = raw.trim();
    if (message.length === 0 || locked || !canSend) return;
    setStatus({ kind: "sending" });
    // Text typed while the window was still connecting waits for the connection.
    const live = await waitForAtomValue({
      registry: appAtomRegistry,
      atom: environmentShell.statusAtom(environmentId),
      predicate: (shellStatus) => shellStatus === "live",
      timeoutMs: CONNECT_TIMEOUT_MS,
    });
    if (!live) {
      setStatus({ kind: "error", message: m(msg("Could not connect. Try again.")) });
      return;
    }
    const current = resolveQuickCaptureDestination({
      target,
      loaded: true,
      thread:
        target.kind === "thread"
          ? readThreadShell(scopeThreadRef(environmentId, target.threadId))
          : null,
      project:
        target.kind === "project"
          ? readProject(scopeProjectRef(environmentId, target.projectId))
          : null,
    });
    const createdAt = new Date().toISOString();
    const content = {
      messageId: newMessageId(),
      role: "user" as const,
      text: source ? message + "\n\n" + source : message,
      attachments: [],
    };
    let name: string;
    let input: Parameters<typeof startTurn>[0]["input"];
    if (current.kind === "thread") {
      name = current.thread.title;
      input = {
        threadId: current.thread.id,
        message: content,
        runtimeMode: current.thread.runtimeMode,
        interactionMode: current.thread.interactionMode,
        createdAt,
      };
    } else if (current.kind === "project") {
      const { project: destinationProject } = current;
      name = destinationProject.title;
      const settings = mergeEnvironmentSettings(
        appAtomRegistry.get(serverEnvironment.settingsValueAtom(environmentId)) ??
          DEFAULT_SERVER_SETTINGS,
        getClientSettings(),
      );
      const providers = readEnvironmentProviders(environmentId) ?? [];
      const projectSettings = resolveProjectSettings(
        settings,
        destinationProject.id,
        destinationProject,
      );
      const defaultSelection =
        resolveNewChatDefault(
          projectSettings,
          providers,
          destinationProject.id,
          Date.parse(createdAt),
        ) ??
        resolveProjectDefaultProviderModelSelection(providers, settings, destinationProject.id);
      if (defaultSelection === null) {
        setStatus({
          kind: "error",
          message: m(
            msg`No provider is ready to start a thread in ${{ project: destinationProject.title }}.`,
          ),
        });
        return;
      }
      const modelSelection = resolveEffectiveDefaultModelSelection(
        settings,
        providers,
        defaultSelection,
      );
      const title = deriveThreadTitleSeed({ text: message, attachments: [] }, m);
      input = {
        threadId: newThreadId(),
        message: content,
        modelSelection,
        titleSeed: title,
        runtimeMode: projectSettings.settings.defaultRuntimeMode,
        interactionMode: DEFAULT_INTERACTION_MODE,
        bootstrap: {
          createThread: {
            projectId: destinationProject.id,
            title,
            modelSelection,
            runtimeMode: projectSettings.settings.defaultRuntimeMode,
            interactionMode: DEFAULT_INTERACTION_MODE,
            branch: null,
            worktreePath: null,
            createdAt,
          },
        },
        createdAt,
      };
    } else {
      setStatus({ kind: "error", message: m(MISSING_DESTINATION_MESSAGE) });
      return;
    }
    const result = await startTurn({ environmentId, input });
    if (result._tag === "Failure") {
      if (isAtomCommandInterrupted(result)) {
        setStatus({ kind: "idle" });
        return;
      }
      setStatus({
        kind: "error",
        message:
          thrownErrorMessage(squashAtomCommandFailure(result), m) ??
          m(msg("Could not send the capture.")),
      });
      return;
    }
    onTextChange("");
    setStatus({ kind: "sent", name });
    window.setTimeout(() => {
      if (window.desktopBridge?.quickCapture) closeCaptureWindow();
      else setStatus({ kind: "idle" });
    }, SENT_CONFIRMATION_MS);
  };

  const statusText =
    status.kind === "sending"
      ? gt`Sending…`
      : status.kind === "sent"
        ? gt`Sent to ${{ name: status.name }}`
        : status.kind === "error"
          ? status.message
          : unknownEnvironment || destination.kind === "missing"
            ? messages(MISSING_DESTINATION_MESSAGE)
            : offline
              ? gt`${{ name: environment?.label ?? gt`The destination` }} is offline. Your capture is kept as a draft.`
              : !loaded
                ? gt`Connecting…`
                : null;

  return (
    <SpeechTextField
      environmentId={environmentId}
      projectId={target.kind === "project" ? target.projectId : (thread?.projectId ?? null)}
      ownerKey="quick-capture"
      text={text}
      textareaRef={textareaRef}
      onTextChange={onTextChange}
      disabled={locked}
      autoStartRef={autoStartRef}
    >
      {(speech) => (
        <QuickCaptureSurface
          text={text}
          onTextChange={onTextChange}
          textareaRef={textareaRef}
          speech={speech}
          locked={locked}
          canSend={canSend}
          destination={targetControl(locked)}
          submitLabel={target.kind === "project" ? gt`Start in background` : gt`Send`}
          onSubmit={() => speech.submitAfterDictation((latest) => void send(latest))}
          status={statusText}
          statusTone={
            status.kind === "error"
              ? "error"
              : status.kind === "sent"
                ? "success"
                : offline || destination.kind === "missing"
                  ? "error"
                  : "muted"
          }
        />
      )}
    </SpeechTextField>
  );
}

function QuickCaptureSurface({
  text,
  onTextChange,
  textareaRef,
  speech,
  locked,
  canSend,
  destination,
  submitLabel,
  onSubmit,
  status,
  statusTone,
}: {
  readonly text: string;
  readonly onTextChange: (text: string) => void;
  readonly textareaRef: RefObject<HTMLTextAreaElement | null>;
  readonly speech: TextFieldSpeech | null;
  readonly locked: boolean;
  readonly canSend: boolean;
  readonly destination?: ReactNode;
  readonly submitLabel?: string;
  readonly onSubmit: () => void;
  readonly status: ReactNode;
  readonly statusTone: "muted" | "error" | "success";
}) {
  const gt = useGT();
  const dictating =
    speech !== null && speech.state.phase !== "idle" && speech.state.phase !== "error";
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229 || event.defaultPrevented) return;
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      if (!event.repeat && canSend && !locked) onSubmit();
      return;
    }
    if (event.key === "Escape" && !event.defaultPrevented && !dictating) {
      event.preventDefault();
      closeCaptureWindow();
    }
  };
  return (
    <div className="flex h-dvh flex-col gap-1.5 bg-background p-3" onKeyDown={onKeyDown}>
      {destination}
      <textarea
        ref={textareaRef}
        autoFocus
        value={text}
        readOnly={locked || speech?.freezesEditor === true}
        placeholder={gt`Capture a thought…`}
        aria-label={gt`Quick capture`}
        className="min-h-0 flex-1 resize-none bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
        onChange={(event) => onTextChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (
            event.key === "Enter" &&
            !event.metaKey &&
            !event.ctrlKey &&
            !event.shiftKey &&
            !event.altKey
          ) {
            event.preventDefault();
            if (!event.repeat) onSubmit();
          }
        }}
      />
      <div className="flex min-h-7 flex-wrap items-center gap-2">
        <p
          role="status"
          className={
            statusTone === "error"
              ? "line-clamp-2 min-w-0 flex-1 text-xs break-words text-destructive-foreground"
              : statusTone === "success"
                ? "min-w-0 flex-1 truncate text-xs text-success-foreground"
                : "min-w-0 flex-1 truncate text-xs text-muted-foreground"
          }
        >
          {status}
        </p>
        {speech ? <TextFieldSpeechControls speech={speech} disabled={locked} /> : null}
        <Button
          size="xs"
          disabled={locked || !canSend || (!dictating && text.trim() === "")}
          onClick={onSubmit}
        >
          {submitLabel ?? gt`Send`}
        </Button>
      </div>
    </div>
  );
}
