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
import { useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";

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
import { readProject, readThreadShell, useProject, useThreadShell } from "~/state/entities";
import { readEnvironmentProviders, useEnvironment, useEnvironments } from "~/state/environments";
import { serverEnvironment } from "~/state/server";
import { environmentShell, useEnvironmentShellHasSnapshot } from "~/state/shell";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { waitForAtomValue } from "~/state/waitForAtomValue";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { DEFAULT_INTERACTION_MODE } from "~/types";

import { Button } from "../ui/button";
import { quickCaptureTargetKey, resolveQuickCaptureDestination } from "./quickCapture.logic";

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

export function QuickCapturePage() {
  const gt = useGT();
  const target = useClientSettings((settings) => settings.quickCaptureTarget);
  const [text, setText] = useState(() => {
    try {
      return window.localStorage.getItem(DRAFT_KEY) ?? "";
    } catch {
      return "";
    }
  });
  const changeText = (value: string) => {
    setText(value);
    try {
      if (value) window.localStorage.setItem(DRAFT_KEY, value);
      else window.localStorage.removeItem(DRAFT_KEY);
    } catch {
      // Keep editing in memory when storage is unavailable.
    }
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
        status={gt("Choose a quick capture destination in Settings → General.")}
        statusTone="muted"
      />
    );
  }
  return (
    <QuickCaptureEditor
      key={quickCaptureTargetKey(target)}
      target={target}
      text={text}
      onTextChange={changeText}
      textareaRef={textareaRef}
    />
  );
}

function QuickCaptureEditor({
  target,
  text,
  onTextChange,
  textareaRef,
}: {
  readonly target: QuickCaptureTarget;
  readonly text: string;
  readonly onTextChange: (text: string) => void;
  readonly textareaRef: RefObject<HTMLTextAreaElement | null>;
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
  const targetLabel =
    destination.kind === "thread"
      ? gt("To {name}", { name: destination.thread.title })
      : destination.kind === "project"
        ? gt("New thread in {name}", { name: destination.project.title })
        : null;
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
      text: message,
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
      ).settings;
      const defaultSelection =
        projectSettings.defaultModelSelection ??
        resolveProjectDefaultProviderModelSelection(providers, settings, destinationProject.id);
      if (defaultSelection === null) {
        setStatus({
          kind: "error",
          message: m(
            msg("No provider is ready to start a thread in {project}.", {
              project: destinationProject.title,
            }),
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
        runtimeMode: projectSettings.defaultRuntimeMode,
        interactionMode: DEFAULT_INTERACTION_MODE,
        bootstrap: {
          createThread: {
            projectId: destinationProject.id,
            title,
            modelSelection,
            runtimeMode: projectSettings.defaultRuntimeMode,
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
      ? gt("Sending…")
      : status.kind === "sent"
        ? gt("Sent to {name}", { name: status.name })
        : status.kind === "error"
          ? status.message
          : unknownEnvironment || destination.kind === "missing"
            ? messages(MISSING_DESTINATION_MESSAGE)
            : offline
              ? gt("{name} is offline. Your capture is kept as a draft.", {
                  name: environment?.label ?? gt("The destination"),
                })
              : !loaded
                ? gt("Connecting…")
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
    >
      {(speech) => (
        <QuickCaptureSurface
          text={text}
          onTextChange={onTextChange}
          textareaRef={textareaRef}
          speech={speech}
          locked={locked}
          canSend={canSend}
          destination={targetLabel}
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
  readonly destination?: string | null;
  readonly onSubmit: () => void;
  readonly status: ReactNode;
  readonly statusTone: "muted" | "error" | "success";
}) {
  const gt = useGT();
  const dictating =
    speech !== null && speech.state.phase !== "idle" && speech.state.phase !== "error";
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape" && !event.defaultPrevented && !dictating) {
      event.preventDefault();
      closeCaptureWindow();
    }
  };
  return (
    <div className="flex h-dvh flex-col gap-1.5 bg-background p-3" onKeyDown={onKeyDown}>
      {destination ? (
        <p className="truncate text-xs font-medium text-muted-foreground">{destination}</p>
      ) : null}
      <textarea
        ref={textareaRef}
        autoFocus
        value={text}
        readOnly={locked || speech?.freezesEditor === true}
        placeholder={gt("Capture a thought…")}
        aria-label={gt("Quick capture")}
        className="min-h-0 flex-1 resize-none bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
        onChange={(event) => onTextChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (event.key === "Enter" && !event.shiftKey && !event.altKey) {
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
          {gt("Send")}
        </Button>
      </div>
    </div>
  );
}
