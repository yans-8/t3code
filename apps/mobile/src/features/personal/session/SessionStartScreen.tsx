import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { listSessionCoordinators } from "@t3tools/client-runtime/personal/session-mode";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { RelativeTime } from "../../../components/RelativeTime";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import * as Dialog from "../../../components/ui/Dialog";
import { ListSection } from "../../../components/ui/ListSection";
import { RadioIndicator } from "../../../components/ui/RadioIndicator";
import { ScreenScrollView as ScrollView } from "../../../components/ui/ScreenScrollView";
import { uuidv4 } from "../../../lib/uuid";
import { NativeStackScreenOptions } from "../../../native/StackHeader";
import { useProjects } from "../../../state/entities";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../../state/preferences";
import { enqueueThreadOutboxMessage } from "../../../state/thread-outbox";
import { environmentThreadShells } from "../../../state/threads";
import { useAtomCommand } from "../../../state/use-atom-command";
import { useAtomValueWhileVisible, useHomeRouteVisible } from "../../home/home-route-visibility";
import { useAdaptiveWorkspaceLayout } from "../../layout/AdaptiveWorkspaceLayout";
import { useWorkspaceTabs } from "../../layout/workspace/WorkspaceTabsContext";
import { usePersonalClientSetting } from "../host-client-settings";
import { buildSessionStartMessage, listSessionStartProjects } from "./sessionStart";
import { setSessionCoordinator } from "./sessionState";

const RECENT_SESSION_LIMIT = 20;
const START_PROJECT_LIMIT = 6;

/**
 * Session home: 1-tap Resume hero at top, compact recent sessions, and a streamlined 1-tap
 * "Start a new session" card with expandable project & prompt overrides.
 */
export function SessionStartScreen() {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const workspace = useWorkspaceTabs();
  const { startNewTask } = useAdaptiveWorkspaceLayout();
  const visible = useHomeRouteVisible();
  const shells = useAtomValueWhileVisible(environmentThreadShells.quietThreadShellsAtom, visible);
  const projects = useProjects();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences, { reportFailure: false });
  const savedPrefs = AsyncResult.isSuccess(preferences) ? preferences.value : undefined;
  // A prompt edited on this phone, else the desktop app's (Yan's "start atlas in session mode").
  const hostPrompt = usePersonalClientSetting("sessionModeStartPrompt");
  const storedPrompt = savedPrefs?.sessionModeStartPrompt ?? hostPrompt;
  const [prompt, setPrompt] = useState<string | null>(null);
  const shownPrompt = prompt ?? storedPrompt;
  const coordinators = listSessionCoordinators(shells).slice(0, RECENT_SESSION_LIMIT);
  const hero = coordinators[0] ?? null;
  const olderCoordinators = coordinators.slice(1);
  const starts = listSessionStartProjects(projects, shells).slice(0, START_PROJECT_LIMIT);
  const startKey = (start: (typeof starts)[number]) =>
    `${start.project.environmentId}:${start.project.id}`;
  const rememberedProject = savedPrefs?.sessionModeStartProject ?? savedPrefs?.lastThreadProject;
  const rememberedKey = rememberedProject
    ? `${rememberedProject.environmentId}:${rememberedProject.projectId}`
    : null;
  const [pickedKey, setPickedKey] = useState<string | null>(null);
  const effectiveKey = pickedKey ?? rememberedKey;
  const picked = starts.find((start) => startKey(start) === effectiveKey) ?? starts[0] ?? null;
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [starting, setStarting] = useState(false);

  const canQuickStart = picked !== null && shownPrompt.trim().length > 0;
  const showOverrideFields = customizeOpen || !canQuickStart;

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
    void savePreferences({
      ...(text !== storedPrompt ? { sessionModeStartPrompt: text } : {}),
      sessionModeStartProject: {
        environmentId: String(picked.project.environmentId),
        projectId: String(picked.project.id),
      },
    });
    setStarting(false);
    setSessionCoordinator(scopeThreadRef(message.environmentId, message.threadId));
  };

  const bottomPadding = Math.max(insets.bottom + 24, (workspace?.bottomClearance ?? 0) + 16);

  return (
    <>
      <NativeStackScreenOptions
        optionsVersion={["session-start"]}
        options={{ headerShown: true }}
      />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1 bg-screen"
        contentContainerClassName="gap-5 px-4 pt-3"
        contentContainerStyle={{ paddingBottom: bottomPadding }}
        keyboardShouldPersistTaps="handled"
      >
        {hero !== null ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Resume {title}", { title: hero.thread.title })}
            onPress={() =>
              setSessionCoordinator(scopeThreadRef(hero.thread.environmentId, hero.thread.id))
            }
            className="gap-3 rounded-[22px] border border-primary/30 bg-card p-4 active:opacity-80"
          >
            <View className="flex-row items-center justify-between gap-2">
              <Text textRole="caption" className="font-t3-semibold uppercase text-primary-text">
                {hero.openLaneCount > 0 ? gt("Active session") : gt("Resume last session")}
              </Text>
              <Text textRole="caption" className="text-foreground-muted">
                <RelativeTime timestamp={hero.lastActivityAt} />
              </Text>
            </View>
            <View className="gap-1">
              <Text numberOfLines={2} textRole="title" className="font-t3-bold text-foreground">
                {hero.thread.title}
              </Text>
              <Text textRole="footnote" className="text-foreground-muted">
                {gt(
                  "{count, plural, =0 {No open lanes} one {1 open lane} other {{count} open lanes}}",
                  { count: hero.openLaneCount },
                )}
              </Text>
            </View>
            <View className="flex-row items-center justify-center gap-2 rounded-full bg-primary py-2.5">
              <SymbolView
                name="play"
                size={15}
                tintColorClassName="accent-primary-foreground"
                type="monochrome"
              />
              <Text textRole="footnote" className="font-t3-semibold text-primary-foreground">
                {gt("Resume session")}
              </Text>
            </View>
          </Pressable>
        ) : null}

        {olderCoordinators.length > 0 ? (
          <ListSection title={gt("Recent sessions")}>
            {olderCoordinators.map((summary, index) => (
              <View
                key={`${summary.thread.environmentId}:${summary.thread.id}`}
                className={index > 0 ? "border-t border-border-subtle" : undefined}
              >
                <Pressable
                  accessibilityRole="button"
                  onPress={() =>
                    setSessionCoordinator(
                      scopeThreadRef(summary.thread.environmentId, summary.thread.id),
                    )
                  }
                  className="min-h-14 flex-row items-center gap-3 bg-grouped-card px-4 py-2.5 active:bg-subtle"
                >
                  <View className="min-w-0 flex-1 gap-0.5">
                    <Text numberOfLines={1} textRole="body" className="font-t3-medium">
                      {summary.thread.title}
                    </Text>
                    <Text textRole="footnote" className="text-foreground-muted">
                      {gt(
                        "{count, plural, =0 {No open lanes} one {1 open lane} other {{count} open lanes}}",
                        { count: summary.openLaneCount },
                      )}
                      {" · "}
                      <RelativeTime timestamp={summary.lastActivityAt} />
                    </Text>
                  </View>
                  <SymbolView
                    name="chevron.right"
                    size={14}
                    tintColorClassName="accent-chevron"
                    type="monochrome"
                    weight="semibold"
                  />
                </Pressable>
              </View>
            ))}
          </ListSection>
        ) : null}

        <View className="gap-3 rounded-[22px] border border-border bg-card p-4">
          <View className="flex-row items-center justify-between gap-2">
            <Text textRole="headline" className="font-t3-bold">
              {gt("Start a new session")}
            </Text>
            {canQuickStart ? (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: showOverrideFields }}
                onPress={() => setCustomizeOpen((current) => !current)}
                className="min-h-9 flex-row items-center gap-1 rounded-full px-2.5 active:opacity-60"
              >
                <Text textRole="footnote" className="font-t3-medium text-primary-text">
                  {showOverrideFields ? gt("Hide") : gt("Customize")}
                </Text>
                <SymbolView
                  name={showOverrideFields ? "chevron.up" : "chevron.down"}
                  size={12}
                  tintColorClassName="accent-primary-text"
                  type="monochrome"
                />
              </Pressable>
            ) : null}
          </View>

          {!showOverrideFields && picked !== null ? (
            <Text numberOfLines={2} textRole="footnote" className="text-foreground-muted">
              {`${picked.project.title} · ${shownPrompt.trim()}`}
            </Text>
          ) : null}

          {showOverrideFields ? (
            <>
              {starts.length === 0 ? (
                <Button label={gt("Start a project thread")} onPress={startNewTask} />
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
            </>
          ) : null}

          <Button
            tone={hero === null ? "primary" : "secondary"}
            fullWidth
            label={gt("Start session")}
            loading={starting}
            disabled={!canQuickStart}
            onPress={() => {
              void start();
            }}
          />
        </View>
      </ScrollView>
    </>
  );
}
