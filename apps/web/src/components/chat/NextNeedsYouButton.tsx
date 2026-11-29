import { useAtomValue } from "@effect/atom-react";
import { useGT } from "gt-react";

import { shortcutLabelForCommand } from "../../keybindings";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { goToNextNeedsYou, useNextNeedsYouCount } from "../nextNeedsYou";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useTouchLayout } from "../../touch/touchLayout";

/** Opens the next thread that needs the user; hidden while no other thread does. */
export function NextNeedsYouButton({ threadKey }: { threadKey: string }) {
  const gt = useGT();
  const count = useNextNeedsYouCount(threadKey);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const { touch } = useTouchLayout();
  if (count === 0) return null;
  const label = gt("Next thread that needs you ({count})", { count });
  const shortcutLabel = shortcutLabelForCommand(keybindings, "thread.nextNeedsYou");
  return (
    <SharedTooltipTrigger
      render={
        <Button
          aria-label={label}
          className="shrink-0"
          onClick={goToNextNeedsYou}
          // A finger-sized target in the touch layout.
          size={touch ? "sm-touch" : "xs"}
          variant="ghost-muted"
        />
      }
      label={
        <>
          {label}
          {shortcutLabel ? ` (${shortcutLabel})` : ""}
        </>
      }
      side="bottom"
    >
      {gt("Next · {count}", { count, $context: "button: open the next thread that needs you" })}
    </SharedTooltipTrigger>
  );
}
