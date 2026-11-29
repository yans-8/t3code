import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { listSessionCoordinators } from "@t3tools/client-runtime/personal/session-mode";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { useGT, useMessages } from "gt-react-native";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { RelativeTime } from "../../../components/RelativeTime";
import * as Dialog from "../../../components/ui/Dialog";
import { AppText as Text, AppTextInput } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { RadioIndicator } from "../../../components/ui/RadioIndicator";
import { uuidv4 } from "../../../lib/uuid";
import { useProjects, useThreadShells } from "../../../state/entities";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../../state/preferences";
import { enqueueThreadOutboxMessage } from "../../../state/thread-outbox";
import { useAtomCommand } from "../../../state/use-atom-command";
import { buildSessionStartMessage, listSessionStartProjects } from "./sessionStart";
import { usePersonalClientSetting } from "../host-client-settings";
import { setSessionCoordinator } from "./sessionState";

const RECENT_SESSION_LIMIT = 20;
const START_PROJECT_LIMIT = 6;

/**
 * No session open: the recent coordinators (threads whose lanes name them), and a new session
 * in a recent project that sends the start prompt as the coordinator's first message.
 */
export function SessionStartScreen() {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const shells = useThreadShells();
  const projects = useProjects();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences, { reportFailure: false });
  // A prompt edited on this phone, else the desktop app's (Yan's "start atlas in session mode").
  const hostPrompt = usePersonalClientSetting("sessionModeStartPrompt");
  const storedPrompt = AsyncResult.isSuccess(preferences)
    ? (preferences.value.sessionModeStartPrompt ?? hostPrompt)
    : hostPrompt;
  const [prompt, setPrompt] = useState<string | null>(null);
  const shownPrompt = prompt ?? storedPrompt;
  const coordinators = listSessionCoordinators(shells).slice(0, RECENT_SESSION_LIMIT);
  const starts = listSessionStartProjects(projects, shells).slice(0, START_PROJECT_LIMIT);
  const [pickedKey, setPickedKey] = useState<string | null>(null);
  const startKey = (start: (typeof starts)[number]) =>
    `${start.project.environmentId}:${start.project.id}`;
  const picked = starts.find((start) => startKey(start) === pickedKey) ?? starts[0] ?? null;
  const [starting, setStarting] = useState(false);

  const start = async () => {
    const text = shownPrompt.trim();
    if (picked === null || text.length === 0 || starting) return;
    setStarting(true);
    const message = buildSessionStartMessage({
      project: picked.project,
      template: picked.template,
      prompt: text,
      threadId: uuidv4(),
      messageId: uuidv4(),
      commandId: uuidv4(),
      createdAt: new Date().toISOString(),
    });
    try {
      await enqueueThreadOutboxMessage(message);
    } catch (error) {
      setStarting(false);
      Dialog.alert(
        gt("Could not start the session"),
        errorDisplayMessage(error, m) ?? gt("The first message could not be queued."),
      );
      return;
    }
    if (text !== storedPrompt) void savePreferences({ sessionModeStartPrompt: text });
    setStarting(false);
    setSessionCoordinator(scopeThreadRef(message.environmentId, message.threadId));
  };

  return (
    <ScrollView
      className="flex-1 bg-screen"
      contentContainerClassName="gap-6 px-4"
      contentContainerStyle={{ paddingTop: insets.top + 12, paddingBottom: insets.bottom + 96 }}
      keyboardShouldPersistTaps="handled"
    >
      <Text textRole="largeTitle" className="font-t3-bold">
        {gt("Session")}
      </Text>

      <View className="gap-3 rounded-[22px] border border-border bg-card p-4">
        <Text textRole="headline" className="font-t3-bold">
          {gt("Start a session")}
        </Text>
        {starts.length === 0 ? (
          <Text textRole="footnote" className="text-foreground-muted">
            {gt("Start a thread in a project first; the coordinator uses its model.")}
          </Text>
        ) : (
          <View>
            {starts.map((entry) => {
              const selected = picked !== null && startKey(entry) === startKey(picked);
              return (
                <Pressable
                  key={startKey(entry)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  onPress={() => setPickedKey(startKey(entry))}
                  className="min-h-11 flex-row items-center gap-3"
                >
                  <Text numberOfLines={1} textRole="body" className="min-w-0 flex-1">
                    {entry.project.title}
                  </Text>
                  <View className="w-5 items-center">
                    <RadioIndicator selected={selected} />
                  </View>
                </Pressable>
              );
            })}
          </View>
        )}
        <AppTextInput
          value={shownPrompt}
          onChangeText={setPrompt}
          placeholder={gt("First message, for example: start atlas in session mode")}
          accessibilityLabel={gt("First message")}
          multiline
        />
        <Button
          tone="primary"
          label={gt("Start session")}
          loading={starting}
          disabled={picked === null || shownPrompt.trim().length === 0}
          onPress={() => {
            void start();
          }}
        />
      </View>

      <View className="gap-2">
        <Text textRole="headline" className="font-t3-bold">
          {gt("Recent sessions")}
        </Text>
        {coordinators.length === 0 ? (
          <Text textRole="footnote" className="text-foreground-muted">
            {gt("A coordinator shows here once it opens a lane.")}
          </Text>
        ) : (
          coordinators.map((summary) => (
            <Pressable
              key={`${summary.thread.environmentId}:${summary.thread.id}`}
              accessibilityRole="button"
              onPress={() =>
                setSessionCoordinator(
                  scopeThreadRef(summary.thread.environmentId, summary.thread.id),
                )
              }
              className="min-h-14 justify-center gap-0.5 rounded-2xl border border-border bg-card px-4 py-2.5"
            >
              <Text numberOfLines={1} textRole="body" className="font-t3-bold">
                {summary.thread.title}
              </Text>
              <Text textRole="footnote" className="text-foreground-muted">
                {gt(
                  "{count, plural, =0 {No open lanes} one {1 open lane} other {{count} open lanes}}",
                  {
                    count: summary.openLaneCount,
                  },
                )}
                {" · "}
                <RelativeTime timestamp={summary.lastActivityAt} />
              </Text>
            </Pressable>
          ))
        )}
      </View>
    </ScrollView>
  );
}
