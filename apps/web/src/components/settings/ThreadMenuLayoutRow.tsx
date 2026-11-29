import { msg, useGT, useMessages } from "gt-react";
import { ArrowDownIcon, ArrowUpIcon } from "lucide-react";

import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import {
  isThreadMenuSlotHidden,
  resolveThreadMenuSlotOrder,
  THREAD_MENU_ESSENTIAL_SLOTS,
  type ThreadMenuSlot,
} from "@t3tools/client-runtime/personal/thread-menu-layout";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

const SLOT_LABELS = {
  find: msg("Find in thread"),
  "open-session-mode": msg("Open in session mode"),
  "new-thread-on-branch": msg("New thread on branch"),
  "continue-in-new-thread": msg("Continue in new thread"),
  pin: msg("Pin thread"),
  settle: msg("Settle thread"),
  snooze: msg("Snooze", { $context: "verb, snooze the thread" }),
  "move-to-folder": msg("Move to folder"),
  rename: msg("Rename thread"),
  "regenerate-title": msg("Regenerate title"),
  "mark-unread": msg("Mark unread"),
  "share-guest": msg("Share with guest"),
  "filter-by-project": msg("Filter by project"),
  "turn-into-project": msg("Turn into project"),
  "auto-settle": msg("Auto-settle behavior"),
  copy: msg("Copy", { $context: "submenu of things to copy" }),
  "project-settings": msg("Project settings"),
  archive: msg("Archive thread"),
  delete: msg("Delete", { $context: "verb, delete the thread" }),
} satisfies Record<ThreadMenuSlot, ReturnType<typeof msg>>;

export function ThreadMenuLayoutRow() {
  const gt = useGT();
  const m = useMessages();
  const searchableSetting = useSearchableSetting();
  const layout = useClientSettings((settings) => settings.threadMenuLayout);
  const slots = resolveThreadMenuSlotOrder(layout);
  const isDefault = layout.order.length === 0 && layout.hidden.length === 0;

  const move = (index: number, steps: number) => {
    const next = [...slots];
    const [slot] = next.splice(index, 1);
    if (slot === undefined) return;
    next.splice(index + steps, 0, slot);
    updateClientSettings({ threadMenuLayout: { order: next, hidden: layout.hidden } });
  };
  const setShown = (slot: ThreadMenuSlot, shown: boolean) => {
    const hidden = layout.hidden.filter((id) => id !== slot);
    updateClientSettings({
      threadMenuLayout: { order: layout.order, hidden: shown ? hidden : [...hidden, slot] },
    });
  };

  return (
    <SettingsRow
      {...searchableSetting("thread-menu-layout")}
      description={gt(
        "Reorder or hide items in the thread right-click menu. Items that do not apply to a thread stay out of its menu. Rename, Archive and Delete can move but not hide. The command palette keeps every action.",
      )}
      resetAction={
        isDefault ? null : (
          <SettingResetButton
            ariaLabel={gt("Reset thread menu order and visibility")}
            onClick={() => updateClientSettings({ threadMenuLayout: { order: [], hidden: [] } })}
          />
        )
      }
    >
      <ol
        aria-label={gt("Thread menu items, top first")}
        className="mt-3 divide-y divide-border/60 rounded-lg border border-border/60"
      >
        {slots.map((slot, index) => {
          const name = m(SLOT_LABELS[slot]);
          const essential = THREAD_MENU_ESSENTIAL_SLOTS.has(slot);
          return (
            <li key={slot} className="flex items-center gap-2 py-1.5 ps-3 pe-1.5">
              <span className="w-5 text-xs tabular-nums text-muted-foreground">{index + 1}</span>
              <span className="min-w-0 flex-1 text-sm leading-5 break-words">{name}</span>
              <Switch
                checked={!isThreadMenuSlotHidden(layout, slot)}
                disabled={essential}
                onCheckedChange={(checked) => setShown(slot, Boolean(checked))}
                aria-label={gt("Show {name} in the menu", { name })}
              />
              <Button
                type="button"
                size="icon-xs"
                variant="ghost-muted"
                disabled={index === 0}
                aria-label={gt("Move {name} up", { name })}
                onClick={() => move(index, -1)}
              >
                <ArrowUpIcon />
              </Button>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost-muted"
                disabled={index === slots.length - 1}
                aria-label={gt("Move {name} down", { name })}
                onClick={() => move(index, 1)}
              >
                <ArrowDownIcon />
              </Button>
            </li>
          );
        })}
      </ol>
    </SettingsRow>
  );
}
