import type { EnvironmentId, ServerSettings } from "@t3tools/contracts";
import { DEFAULT_NTFY_SERVER_URL, MIN_NTFY_TOPIC_LENGTH } from "@t3tools/contracts/settings";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { msg, useGT } from "gt-react";
import { useState } from "react";

import { m } from "../../i18n/messages";
import { generateNtfyTopic } from "../../ntfy/ntfyTopic";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { serverEnvironment } from "../../state/server";
import { Button } from "../ui/button";
import { DraftInput } from "../ui/draft-input";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";
import { useSettingsScope } from "./SettingsScopeContext";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

type NtfyToggleKey = "ntfyNeedsYou" | "ntfyFinished" | "ntfyGenericText";

/** Phone alerts this machine posts to an ntfy topic, for phones that cannot get push. */
export function NtfySettings() {
  const scope = useSettingsScope();
  const enabled = useScopedSettings((settings) => settings.ntfyEnabled);
  const isProjectScope = scope.scope.kind === "project" || scope.scope.kind === "checkout";
  const supported =
    scope.connectedEnvironments.length > 0 &&
    scope.connectedEnvironments.every(
      (target) => target.serverConfig?.environment.capabilities.ntfyAlerts === true,
    );
  if (isProjectScope || !supported) return null;
  const environmentId = scope.target?.environmentId ?? null;
  return (
    <>
      <NtfyEnabledRow />
      {enabled ? (
        <>
          <NtfyTopicRow environmentId={environmentId} />
          <NtfyServerRow />
          <NtfyToggleRow settingKey="ntfyNeedsYou" />
          <NtfyToggleRow settingKey="ntfyFinished" />
          <NtfyToggleRow settingKey="ntfyGenericText" />
        </>
      ) : null}
    </>
  );
}

function NtfyEnabledRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const enabled = useScopedSettings((settings) => settings.ntfyEnabled);
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      serverScoped
      settingKeys={["ntfyEnabled"]}
      {...setting("ntfy-alerts")}
      description={gt(
        "This machine posts an alert to an ntfy topic when a thread needs you or finishes. Install the free ntfy app on your phone and subscribe to the topic below. Alerts carry the thread title and the reason, never message content.",
      )}
      control={
        <Switch
          checked={enabled}
          onCheckedChange={(checked) => {
            updateSettings({ ntfyEnabled: Boolean(checked) });
          }}
          aria-label={gt("Phone alerts through ntfy")}
        />
      }
    />
  );
}

async function sendNtfyTest(environmentId: EnvironmentId): Promise<string | null> {
  const result = await runAtomCommand(
    appAtomRegistry,
    serverEnvironment.sendNtfyTest,
    { environmentId, input: {} },
    { reportFailure: false },
  );
  if (result._tag === "Success") return result.value.sent ? null : result.value.detail;
  if (isAtomCommandInterrupted(result)) return null;
  return (
    thrownErrorMessage(squashAtomCommandFailure(result), m) ??
    m(msg("The test alert was not sent."))
  );
}

function NtfyTopicRow({ environmentId }: { readonly environmentId: EnvironmentId | null }) {
  const gt = useGT();
  const topic = useScopedSettings((settings) => settings.ntfyTopic);
  const updateSettings = useUpdateScopedSettings();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const tooShort = topic.length > 0 && topic.length < MIN_NTFY_TOPIC_LENGTH;
  return (
    <SettingsRow
      serverScoped
      settingKeys={["ntfyTopic"]}
      title={gt("ntfy topic")}
      description={
        problem ??
        (topic.length === 0
          ? gt("Generate a topic, then subscribe to it in the ntfy app.")
          : tooShort
            ? gt("Use at least {count} characters so nobody can guess the topic.", {
                count: MIN_NTFY_TOPIC_LENGTH,
              })
            : gt(
                "Anyone who knows this topic can read the alerts, so keep it secret. Subscribe to it in the ntfy app.",
              ))
      }
      control={
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <DraftInput
            size="sm"
            className="w-full sm:w-72"
            value={topic}
            onCommit={(next) => updateSettings({ ntfyTopic: next.trim() })}
            placeholder={gt("No topic")}
            spellCheck={false}
            autoComplete="off"
            aria-label={gt("ntfy topic")}
          />
          <Button
            size="xs"
            variant="outline"
            onClick={() => {
              setProblem(null);
              updateSettings({ ntfyTopic: generateNtfyTopic() });
            }}
          >
            {topic.length === 0 ? gt("Generate") : gt("New topic")}
          </Button>
          {environmentId !== null && topic.length >= MIN_NTFY_TOPIC_LENGTH ? (
            <Button
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                setProblem(null);
                void sendNtfyTest(environmentId).then((failure) => {
                  setBusy(false);
                  setProblem(failure);
                  if (failure === null) {
                    toastManager.add({ type: "success", title: gt("Test alert sent") });
                  }
                });
              }}
            >
              {gt("Send test")}
            </Button>
          ) : null}
        </div>
      }
    />
  );
}

function NtfyServerRow() {
  const gt = useGT();
  const serverUrl = useScopedSettings((settings) => settings.ntfyServerUrl);
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      serverScoped
      settingKeys={["ntfyServerUrl"]}
      title={gt("ntfy server")}
      description={gt(
        "ntfy.sh is a free public server run by a third party. A self-hosted ntfy server works too.",
      )}
      control={
        <DraftInput
          size="sm"
          className="w-full sm:w-72"
          value={serverUrl}
          onCommit={(next) =>
            updateSettings({ ntfyServerUrl: next.trim() || DEFAULT_NTFY_SERVER_URL })
          }
          placeholder={DEFAULT_NTFY_SERVER_URL}
          spellCheck={false}
          inputMode="url"
          aria-label={gt("ntfy server URL")}
        />
      }
    />
  );
}

function NtfyToggleRow({ settingKey }: { readonly settingKey: NtfyToggleKey }) {
  const gt = useGT();
  const checked = useScopedSettings((settings: ServerSettings) => settings[settingKey]);
  const updateSettings = useUpdateScopedSettings();
  const copy = {
    ntfyNeedsYou: {
      title: gt("Alert when a thread needs you"),
      description: gt("An approval or a question is waiting."),
    },
    ntfyFinished: {
      title: gt("Alert when a thread finishes"),
      description: gt("A run completed. Snoozed threads stay quiet."),
    },
    ntfyGenericText: {
      title: gt("Hide thread titles"),
      description: gt('Send "A thread needs you" or "A thread finished" instead of the title.'),
    },
  }[settingKey];
  return (
    <SettingsRow
      serverScoped
      settingKeys={[settingKey]}
      title={copy.title}
      description={copy.description}
      control={
        <Switch
          checked={checked}
          onCheckedChange={(next) => {
            updateSettings({ [settingKey]: Boolean(next) });
          }}
          aria-label={copy.title}
        />
      }
    />
  );
}
