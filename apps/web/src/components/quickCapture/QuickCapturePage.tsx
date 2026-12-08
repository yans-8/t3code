import { resolveNewChatDefault } from "../../lib/newChatDefault";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { deriveThreadTitleSeed } from "@t3tools/client-runtime/operations";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  DEFAULT_SERVER_SETTINGS,
  type QuickCaptureTarget,
  type QuickCaptureThreadRef,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { msg, useGT, useMessages } from "gt-react";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";

import {
  getClientSettings,
  mergeEnvironmentSettings,
  useClientSettings,
} from "~/hooks/useSettings";
import { m } from "~/i18n/messages";
import { newMessageId, newThreadId } from "~/lib/utils";
import { resolveEffectiveDefaultModelSelection } from "~/modelSelection";
import { resolveProjectDefaultProviderModelSelection } from "~/providerInstances";
import { SpeechTextField } from "~/speech/useTextFieldSpeech";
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

import { ChevronDownIcon, FolderIcon, XIcon } from "lucide-react";
import { QuickCaptureSurface } from "./QuickCaptureSurface";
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
  | { readonly kind: "sent"; readonly name: string; readonly retryOpen?: QuickCaptureThreadRef }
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
      <div className="relative flex min-w-0 items-center rounded-md border border-border bg-muted/30 text-muted-foreground hover:bg-muted/70 focus-within:ring-2 focus-within:ring-inset focus-within:ring-ring/40">
        <FolderIcon
          className="pointer-events-none absolute left-2.5 size-3.5 shrink-0"
          aria-hidden
        />
        <select
          className="h-7 min-w-0 max-w-52 appearance-none truncate bg-transparent pr-7 pl-8 text-xs font-medium outline-none"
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
              {voice ? option.title : gt`New thread in ${{ name: option.title }}`}
            </option>
          ))}
          {options.threads.map((option) => (
            <option key={option.key} value={option.key}>
              {option.projectTitle} · {option.title}
            </option>
          ))}
        </select>
        <ChevronDownIcon className="pointer-events-none absolute right-2.5 size-3.5" aria-hidden />
      </div>
      {source && (
        <button
          type="button"
          disabled={locked}
          aria-label={gt`Remove source link`}
          className="flex max-w-32 min-w-0 items-center gap-1 truncate rounded-md bg-muted px-2 py-1"
          onClick={() => {
            setSource("");
            saveDraft(draftKey + ".source", "");
          }}
        >
          <span className="truncate">{source}</span>
          <XIcon aria-hidden className="size-3 shrink-0" />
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
        voice={voice}
        text={text}
        onTextChange={changeText}
        textareaRef={textareaRef}
        speech={null}
        locked={false}
        canSend={false}
        onSubmit={() => undefined}
        onClose={closeCaptureWindow}
        destination={targetControl(false)}
        status={null}
        statusTone="muted"
      />
    );
  }
  return (
    <QuickCaptureEditor
      key={quickCaptureTargetKey(target)}
      voice={voice}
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
  voice,
  target,
  targetControl,
  source,
  text,
  onTextChange,
  textareaRef,
  autoStartRef,
}: {
  readonly voice: boolean;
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
    const capture = window.desktopBridge?.quickCapture;
    if (voice && capture?.openThread) {
      const ref = { environmentId, threadId: input.threadId };
      try {
        await capture.openThread(ref);
      } catch {
        // The message is already committed. Retrying the handoff must never resend it.
        setStatus({ kind: "sent", name, retryOpen: ref });
      }
      return;
    }
    window.setTimeout(() => {
      if (window.desktopBridge?.quickCapture) closeCaptureWindow();
      else setStatus({ kind: "idle" });
    }, SENT_CONFIRMATION_MS);
  };

  const statusText =
    status.kind === "sending"
      ? gt`Sending…`
      : status.kind === "sent"
        ? status.retryOpen
          ? gt`Message sent. Open the conversation to continue.`
          : gt`Sent to ${{ name: status.name }}`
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
          voice={voice}
          text={text}
          onTextChange={onTextChange}
          textareaRef={textareaRef}
          speech={speech}
          locked={locked}
          canSend={canSend}
          destination={targetControl(locked || speech.freezesEditor)}
          submitLabel={
            status.kind === "sent" && status.retryOpen
              ? gt`Open conversation`
              : voice
                ? gt`Send & open`
                : target.kind === "project"
                  ? gt`Start in background`
                  : gt`Send`
          }
          retryOpen={status.kind === "sent" && !!status.retryOpen}
          onClose={closeCaptureWindow}
          onSubmit={() => {
            if (status.kind === "sent" && status.retryOpen) {
              void window.desktopBridge?.quickCapture
                ?.openThread?.(status.retryOpen)
                .catch(() => undefined);
              return;
            }
            speech.submitAfterDictation((latest) => void send(latest));
          }}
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
