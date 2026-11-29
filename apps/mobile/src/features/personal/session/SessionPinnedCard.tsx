import { splitEmailFences } from "@t3tools/client-runtime/personal/session-mode";
import type { ScopedThreadRef } from "@t3tools/contracts";
import type { ComponentType } from "react";
import { View } from "react-native";

import { LaneEmailCard } from "./LaneEmailCard";
import { LaneMarkdown } from "./LaneMarkdown";

export interface SessionPinnedCardProps {
  readonly threadRef: ScopedThreadRef;
  /** The pinned reply's markdown, email fences included. */
  readonly text: string;
  readonly streaming: boolean;
  /** Posts a user message into the pinned reply's thread; null when the connection cannot. */
  readonly send: ((text: string) => Promise<void>) | null;
}

/**
 * The seam for a pinned reply. Lanes render it through this one component type, so the native
 * email card can take its place by passing its own component as `PinnedCard`, or by replacing
 * this default.
 */
export type SessionPinnedCardComponent = ComponentType<SessionPinnedCardProps>;

/** The default pinned reply: its prose as markdown and each email fence as a lane email card. */
export function SessionPinnedCard(props: SessionPinnedCardProps) {
  return (
    <View>
      {splitEmailFences(props.text).map((segment) =>
        segment.kind === "markdown" ? (
          <LaneMarkdown key={`markdown:${segment.line}`} markdown={segment.text} />
        ) : (
          <LaneEmailCard
            key={`email:${segment.line}`}
            source={segment.body}
            streaming={props.streaming}
            send={props.send}
          />
        ),
      )}
    </View>
  );
}
