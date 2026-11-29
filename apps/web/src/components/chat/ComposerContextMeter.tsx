import { msg, useGT, useLocale, useMessages } from "gt-react";
import { MessageSquarePlusIcon } from "lucide-react";
import { memo } from "react";

import { m, type MessageResolver } from "../../i18n/messages";
import { formatContextWindowTokens } from "../../lib/contextWindow";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { formatContextWindowCompactionMessage } from "./compaction.logic";
import { ComposerControl } from "./ComposerControl";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";
import { useComposerMenuProps } from "./composerEventScope";
import {
  contextMeterTone,
  contextUsedPercent,
  type ContextMeterTone,
} from "./contextContinue.logic";
import { useComposerMenuState } from "./useComposerMenuState";

const RING_RADIUS = 5;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

function ContextRing({
  percent,
  tone,
}: {
  readonly percent: number;
  readonly tone: ContextMeterTone;
}) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 14 14"
      className="size-3.5 -rotate-90"
      data-composer-control-icon
    >
      <circle
        cx="7"
        cy="7"
        r={RING_RADIUS}
        fill="none"
        strokeWidth="2"
        className="stroke-current opacity-25"
      />
      {percent > 0 ? (
        <circle
          cx="7"
          cy="7"
          r={RING_RADIUS}
          fill="none"
          strokeWidth="2"
          strokeLinecap="round"
          strokeDasharray={`${(Math.max(percent, 4) / 100) * RING_CIRCUMFERENCE} ${RING_CIRCUMFERENCE}`}
          className={cn(
            tone === "error"
              ? "stroke-error"
              : tone === "warning"
                ? "stroke-warning"
                : "stroke-current",
          )}
        />
      ) : null}
    </svg>
  );
}

/**
 * How full the thread's context window is, beside the send button. Its menu continues the work
 * in a new thread that starts from a summary. Callers render it only when the provider reports a
 * context limit.
 */
export const ComposerContextMeter = memo(function ComposerContextMeter(props: {
  readonly usedTokens: number;
  readonly maxTokens: number;
  readonly autoCompactThreshold: number | null;
  /** Null hides the menu where the server cannot continue a thread in a new one. */
  readonly onContinueInNewThread: (() => void) | null;
  readonly continueDisabledReason: string | null;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const composerFloatingLayerProps = useComposerMenuProps();
  const [open, setOpen] = useComposerMenuState();
  const used = contextUsedPercent(props) ?? 0;
  const tone = contextMeterTone(used);
  const label = gt("Context: {used}% used", { used });
  const content = (
    <>
      <ContextRing percent={used} tone={tone} />
      <span
        data-composer-control-label
        className={cn(
          "tabular-nums max-sm:sr-only",
          tone === "error"
            ? "text-error-foreground"
            : tone === "warning"
              ? "text-warning-foreground"
              : undefined,
        )}
      >
        {gt("{used}%", { used, $context: "context window percent used, compact" })}
      </span>
    </>
  );
  const tooltip = (
    <div className="flex flex-col gap-0.5">
      <span className="text-foreground">{label}</span>
      <span className="text-muted-foreground">
        {gt("{used} of {max} tokens", {
          used: props.usedTokens.toLocaleString(locale),
          max: props.maxTokens.toLocaleString(locale),
        })}
      </span>
      {props.autoCompactThreshold !== null && props.autoCompactThreshold > 0 ? (
        <span className="text-muted-foreground">
          {formatContextWindowCompactionMessage(props.autoCompactThreshold, messages)}
        </span>
      ) : null}
    </div>
  );
  if (props.onContinueInNewThread === null) {
    return (
      <Tooltip>
        <TooltipTrigger
          render={
            <ComposerControl
              size="xs"
              aria-label={label}
              data-chat-composer-context-meter="true"
              className="cursor-default"
            />
          }
        >
          {content}
        </TooltipTrigger>
        <TooltipPopup side="top">{tooltip}</TooltipPopup>
      </Tooltip>
    );
  }
  const onContinue = props.onContinueInNewThread;
  return (
    <Menu open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger
          render={
            <MenuTrigger
              render={
                <ComposerControl
                  size="xs"
                  aria-label={label}
                  data-chat-composer-context-meter="true"
                />
              }
            />
          }
        >
          {content}
        </TooltipTrigger>
        <TooltipPopup side="top">{tooltip}</TooltipPopup>
      </Tooltip>
      <MenuPopup align="end" side="top" {...composerFloatingLayerProps}>
        <div className="px-2 pt-1 pb-1.5 text-muted-foreground text-xs">
          {gt("{used} of {max} tokens", {
            used: formatContextWindowTokens(props.usedTokens),
            max: formatContextWindowTokens(props.maxTokens),
          })}
        </div>
        <MenuItem disabled={props.continueDisabledReason !== null} onClick={onContinue}>
          <MessageSquarePlusIcon />
          {gt("Continue in new thread")}
        </MenuItem>
        {props.continueDisabledReason !== null ? (
          <div className="max-w-64 px-2 pb-1 text-muted-foreground text-xs">
            {props.continueDisabledReason}
          </div>
        ) : null}
      </MenuPopup>
    </Menu>
  );
});

/** The quiet notice at a natural stopping point; continuing never interrupts a running turn. */
export function contextContinueBannerItem(
  input: {
    readonly usedPercent: number;
    readonly continuing: boolean;
    readonly onContinue: () => void;
    readonly onDismiss: () => void;
  },
  resolve: MessageResolver = m,
): ComposerBannerStackItem {
  return {
    id: "context-continue",
    variant: "info",
    icon: <MessageSquarePlusIcon />,
    title: resolve(
      msg("Context is {percent}% full. Continue in a new thread?", {
        percent: input.usedPercent,
      }),
    ),
    description: resolve(
      msg(
        "The new thread starts from a summary. This thread is archived after project context is reviewed and any updates are saved.",
      ),
    ),
    actions: (
      <Button size="xs" variant="ghost" disabled={input.continuing} onClick={input.onContinue}>
        {input.continuing ? resolve(msg("Continuing…")) : resolve(msg("Continue in new thread"))}
      </Button>
    ),
    dismissLabel: resolve(msg("Dismiss new thread suggestion")),
    onDismiss: input.onDismiss,
  };
}
