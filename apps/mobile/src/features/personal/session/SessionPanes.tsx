import { readSessionView, saveSessionView } from "./sessionReadingPosition";
import { SessionPlateCard } from "./SessionPlateCard";
import { useAtomValue } from "@effect/atom-react";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import type { ScopedThreadRef } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { RelativeTime } from "../../../components/RelativeTime";
import { AppText as Text } from "../../../components/ui/AppText";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { Button } from "../../../components/ui/Button";
import { IconButton } from "../../../components/ui/IconButton";
import { cn } from "../../../lib/cn";
import { scopedThreadKey } from "../../../lib/scopedEntities";
import { useQuietThreadShell } from "../../../state/entities";
import { threadOutboxManager } from "../../../state/thread-outbox";
import { type SessionPinnedCardComponent, SessionPinnedCard } from "./SessionPinnedCard";
import {
  laneArtifactSummary,
  SessionThreadBody,
  useLaneArtifact,
  useOpenLaneThread,
} from "./SessionThreadPane";

function useConversationView(threadRef: ScopedThreadRef) {
  const key = scopedThreadKey(threadRef.environmentId, threadRef.threadId);
  const [open, setOpen] = useState(() => readSessionView(key) === "conversation");
  return [
    open,
    (next: boolean) => {
      saveSessionView(key, next ? "conversation" : "pinned");
      setOpen(next);
    },
  ] as const;
}

function MissingThread(props: { readonly state: "starting" | "loading" | "gone" }) {
  const gt = useGT();
  return (
    <View className="flex-1 items-center justify-center p-6">
      <Text textRole="footnote" className="text-center text-foreground-muted">
        {props.state === "starting"
          ? gt("Starting the session. The coordinator's first message is on its way.")
          : props.state === "loading"
            ? gt("Loading the thread…")
            : gt("This thread is no longer there.")}
      </Text>
    </View>
  );
}

/** The coordinator: the plate (its newest reply with a table) over its last exchange. */
export function SessionCoordinatorPane(props: {
  readonly threadRef: ScopedThreadRef;
  /** False until its environment has synchronized, so a missing thread may still arrive. */
  readonly settled: boolean;
  readonly compact?: boolean;
  readonly compactApproval?: boolean;
  readonly showApprovalEntry?: boolean;
  readonly className?: string;
}) {
  const shell = useQuietThreadShell(props.threadRef);
  const key = scopedThreadKey(props.threadRef.environmentId, props.threadRef.threadId);
  const creating = useAtomValue(threadOutboxManager.queuedMessagesByThreadKeyAtom, (byKey) =>
    (byKey[key] ?? []).some((message) => message.creation !== undefined),
  );
  return (
    <View className={cn("min-h-0 flex-1", props.className)}>
      {/* A coordinator still in the outbox has no thread to load yet. */}
      {shell === null ? (
        <MissingThread state={creating ? "starting" : props.settled ? "gone" : "loading"} />
      ) : (
        <CoordinatorContent
          key={key}
          threadRef={props.threadRef}
          compact={props.compact === true}
          compactApproval={props.compactApproval}
          showApprovalEntry={props.showApprovalEntry}
        />
      )}
    </View>
  );
}

function CoordinatorContent(props: {
  readonly threadRef: ScopedThreadRef;
  readonly compact: boolean;
  readonly compactApproval?: boolean | undefined;
  readonly showApprovalEntry?: boolean | undefined;
}) {
  const gt = useGT();
  const { items, artifact } = useLaneArtifact(props.threadRef, "plate");
  const [collapsed, setCollapsed] = useConversationView(props.threadRef);
  const canToggle = artifact !== null;
  const latestResponse =
    props.compact && canToggle
      ? items.findLast(
          ({ item }) =>
            item.type === "assistant_message" && item.phase !== "commentary" && !item.delivery,
        )?.item
      : null;

  const latestConversationReply =
    latestResponse?.type === "assistant_message" && latestResponse.id !== artifact?.id
      ? latestResponse
      : null;

  return (
    <>
      {props.compact && artifact ? (
        <View accessibilityRole="tablist" className="flex-row border-b border-border px-2">
          {[
            {
              title: gt("Plate"),
              open: !collapsed,
              timestamp: latestConversationReply
                ? null
                : (artifact.completedAt ?? artifact.updatedAt),
            },
            {
              title: gt("Conversation"),
              open: collapsed,
              timestamp: latestConversationReply?.completedAt ?? latestConversationReply?.updatedAt,
            },
          ].map((tab, index) => (
            <Pressable
              key={tab.title}
              accessibilityRole="tab"
              accessibilityState={{ selected: tab.open }}
              onPress={() => setCollapsed(index === 1)}
              className={cn(
                "min-h-11 flex-row items-center gap-1.5 border-b-2 px-3",
                tab.open ? "border-primary" : "border-transparent",
              )}
            >
              <Text
                textRole="footnote"
                className={tab.open ? "font-t3-bold" : "text-foreground-muted"}
              >
                {tab.title}
              </Text>
              {tab.timestamp ? (
                <Text textRole="caption" className="text-foreground-muted">
                  <RelativeTime timestamp={DateTime.formatIso(tab.timestamp)} />
                </Text>
              ) : null}
            </Pressable>
          ))}
        </View>
      ) : (
        <Pressable
          accessibilityRole={canToggle ? "button" : undefined}
          accessibilityState={canToggle ? { expanded: !collapsed } : undefined}
          disabled={!canToggle}
          onPress={() => setCollapsed(!collapsed)}
          className="h-11 flex-row items-center gap-2 border-b border-border px-4"
        >
          {canToggle ? (
            <SymbolView
              name={collapsed ? "chevron.right" : "chevron.down"}
              size={13}
              tintColorClassName="accent-icon-subtle"
            />
          ) : null}
          <Text textRole="footnote" className="font-t3-bold text-foreground">
            {gt("Plate")}
          </Text>
          {artifact === null ? null : (
            <Text textRole="caption" className="text-foreground-muted">
              <RelativeTime
                timestamp={DateTime.formatIso(artifact.completedAt ?? artifact.updatedAt)}
              />
            </Text>
          )}
        </Pressable>
      )}
      <SessionThreadBody
        threadRef={props.threadRef}
        items={items}
        artifact={artifact}
        PinnedCard={SessionPlateCard}
        pinCollapsed={collapsed}
        pinMaxHeight="55%"
        prioritizePin={props.compact}
        emptyPin={gt("The plate shows here when the coordinator posts a table.")}
        composerPlaceholder={gt("Ask the coordinator")}
        compactApproval={props.compactApproval}
        showApprovalEntry={props.showApprovalEntry}
      />
    </>
  );
}

/**
 * One item's lane: its pinned email card (else its newest reply) over its last exchange, with
 * Done to close it. `PinnedCard` is the seam for the native email card.
 */
export function SessionLanePane(props: {
  readonly threadRef: ScopedThreadRef;
  readonly onDone: () => void;
  readonly closing?: boolean;
  /** On a phone the pinned card folds into the header to give the conversation room. */
  readonly compact: boolean;
  readonly compactApproval?: boolean;
  readonly showApprovalEntry?: boolean;
  /** On phones, SessionModeView hosts the lane actions. */
  readonly hideHeader?: boolean;
  readonly PinnedCard?: SessionPinnedCardComponent;
  readonly className?: string;
}) {
  const shell = useQuietThreadShell(props.threadRef);
  return (
    <View className={cn("min-h-0 min-w-0 flex-1", props.className)}>
      {shell === null ? (
        <MissingThread state="gone" />
      ) : (
        <LaneContent
          key={scopedThreadKey(props.threadRef.environmentId, props.threadRef.threadId)}
          {...props}
          title={shell.title}
          working={threadRuntimeIsActive(shell.runtime)}
        />
      )}
    </View>
  );
}

function LaneContent(props: {
  readonly threadRef: ScopedThreadRef;
  readonly title: string;
  readonly working: boolean;
  readonly onDone: () => void;
  readonly closing?: boolean;
  readonly compact: boolean;
  readonly hideHeader?: boolean;
  readonly compactApproval?: boolean;
  readonly showApprovalEntry?: boolean;
  readonly PinnedCard?: SessionPinnedCardComponent;
}) {
  const gt = useGT();
  const openLaneThread = useOpenLaneThread();
  const { items, artifact } = useLaneArtifact(props.threadRef, "item");
  const [conversationOpen, setConversationOpen] = useConversationView(props.threadRef);
  const collapsible = props.compact && artifact !== null;
  const collapsed = collapsible && conversationOpen;
  const summary = collapsed ? laneArtifactSummary(artifact) : null;
  const heading = (
    <View className="min-w-0 flex-1 flex-row items-center gap-1.5">
      {props.working ? <View className="size-2 shrink-0 rounded-full bg-primary" /> : null}
      <Text numberOfLines={1} textRole="footnote" className="min-w-0 flex-1 font-t3-bold">
        {props.title}
        {summary === null ? null : (
          <Text textRole="footnote" className="font-sans text-foreground-muted">
            {` · ${summary}`}
          </Text>
        )}
      </Text>
    </View>
  );
  const toggleConversation = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={collapsed ? gt("Show the pinned card") : gt("Conversation")}
      onPress={() => setConversationOpen(!conversationOpen)}
      className="min-h-11 flex-row items-center gap-1.5 px-4 active:opacity-70"
    >
      <SymbolView
        name={collapsed ? "doc.text" : "bubble.left.and.bubble.right"}
        size={12}
        tintColorClassName="accent-icon-subtle"
      />
      <Text numberOfLines={1} textRole="caption" className="min-w-0 flex-1 text-foreground-muted">
        {collapsed ? gt("Show pinned card") : gt("Conversation")}
      </Text>
    </Pressable>
  );
  return (
    <>
      {props.hideHeader === true ? (
        collapsed ? (
          toggleConversation
        ) : null
      ) : (
        <View className="min-h-12 flex-row items-center gap-1 border-b border-border pe-1">
          {collapsible ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: !collapsed }}
              accessibilityLabel={
                collapsed ? gt("Show the pinned card") : gt("Fold the pinned card")
              }
              onPress={() => setConversationOpen(!conversationOpen)}
              className="min-h-12 min-w-0 flex-1 flex-row items-center gap-1.5 ps-3"
            >
              <SymbolView
                name={collapsed ? "chevron.right" : "chevron.down"}
                size={14}
                tintColorClassName="accent-icon-subtle"
              />
              {heading}
            </Pressable>
          ) : (
            <View className="min-w-0 flex-1 ps-4">{heading}</View>
          )}
          <IconButton
            icon="arrow.up.right"
            accessibilityLabel={gt("Open thread")}
            onPress={() => openLaneThread(props.threadRef)}
          />
          <Button
            tone="text"
            icon="checkmark"
            label={gt("Done")}
            disabled={props.closing === true}
            onPress={props.onDone}
          />
        </View>
      )}
      <SessionThreadBody
        threadRef={props.threadRef}
        items={items}
        artifact={artifact}
        PinnedCard={props.PinnedCard ?? SessionPinnedCard}
        pinCollapsed={collapsed}
        pinMaxHeight="50%"
        prioritizePin={props.compact}
        pinnedFooter={props.hideHeader && collapsible ? toggleConversation : null}
        emptyPin={null}
        composerPlaceholder={gt("Reply in this lane")}
        compactApproval={props.compactApproval}
        showApprovalEntry={props.showApprovalEntry}
      />
    </>
  );
}
