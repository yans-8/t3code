import { useAtomValue } from "@effect/atom-react";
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
        <CoordinatorContent threadRef={props.threadRef} />
      )}
    </View>
  );
}

function CoordinatorContent(props: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const { items, artifact } = useLaneArtifact(props.threadRef, "plate");
  return (
    <>
      <View className="h-11 flex-row items-center gap-2 border-b border-border px-4">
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
      </View>
      <SessionThreadBody
        threadRef={props.threadRef}
        items={items}
        artifact={artifact}
        PinnedCard={SessionPinnedCard}
        pinCollapsed={false}
        pinMaxHeight="55%"
        emptyPin={gt("The plate shows here when the coordinator posts a table.")}
        composerPlaceholder={gt("Ask the coordinator")}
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
  /** On a phone the pinned card folds into the header to give the conversation room. */
  readonly compact: boolean;
  readonly PinnedCard?: SessionPinnedCardComponent;
  readonly className?: string;
}) {
  const shell = useQuietThreadShell(props.threadRef);
  return (
    <View className={cn("min-h-0 min-w-0 flex-1", props.className)}>
      {shell === null ? (
        <MissingThread state="gone" />
      ) : (
        <LaneContent {...props} title={shell.title} />
      )}
    </View>
  );
}

function LaneContent(props: {
  readonly threadRef: ScopedThreadRef;
  readonly title: string;
  readonly onDone: () => void;
  readonly compact: boolean;
  readonly PinnedCard?: SessionPinnedCardComponent;
}) {
  const gt = useGT();
  const openLaneThread = useOpenLaneThread();
  const { items, artifact } = useLaneArtifact(props.threadRef, "item");
  const [pinCollapsed, setPinCollapsed] = useState(false);
  const collapsible = props.compact && artifact !== null;
  const collapsed = collapsible && pinCollapsed;
  const summary = collapsed && artifact !== null ? laneArtifactSummary(artifact) : null;
  const heading = (
    <Text numberOfLines={1} textRole="footnote" className="min-w-0 flex-1 font-t3-bold">
      {props.title}
      {summary === null ? null : (
        <Text textRole="footnote" className="font-sans text-foreground-muted">
          {` · ${summary}`}
        </Text>
      )}
    </Text>
  );
  return (
    <>
      <View className="min-h-12 flex-row items-center gap-1 border-b border-border pe-1">
        {collapsible ? (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: !collapsed }}
            accessibilityLabel={collapsed ? gt("Show the pinned card") : gt("Fold the pinned card")}
            onPress={() => setPinCollapsed((value) => !value)}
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
        <Button tone="text" icon="checkmark" label={gt("Done")} onPress={props.onDone} />
      </View>
      <SessionThreadBody
        threadRef={props.threadRef}
        items={items}
        artifact={artifact}
        PinnedCard={props.PinnedCard ?? SessionPinnedCard}
        pinCollapsed={collapsed}
        pinMaxHeight={props.compact ? "45%" : "50%"}
        emptyPin={null}
        composerPlaceholder={gt("Reply in this lane")}
      />
    </>
  );
}
