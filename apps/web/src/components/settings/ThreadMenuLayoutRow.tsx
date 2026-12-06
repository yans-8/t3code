import { msg, useGT, useMessages, type Msg } from "gt-react";
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  GripVerticalIcon,
  EyeOffIcon,
  EyeIcon,
  SearchIcon,
  MessageSquareIcon,
  MessageSquarePlusIcon,
  PinIcon,
  CircleCheckIcon,
  ClockIcon,
  FolderIcon,
  PencilIcon,
  RefreshCwIcon,
  MailOpenIcon,
  UserPlusIcon,
  FolderTreeIcon,
  MonitorUpIcon,
  FolderPlusIcon,
  TimerIcon,
  CopyIcon,
  SettingsIcon,
  ArchiveIcon,
  TrashIcon,
} from "lucide-react";

import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import {
  isThreadMenuSlotHidden,
  resolveThreadMenuSlotOrder,
  THREAD_MENU_ESSENTIAL_SLOTS,
  type ThreadMenuSlot,
} from "../threadActionMenu.logic";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { cn } from "~/lib/utils";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

const SLOT_LABELS = {
  find: msg("Find in thread"),
  "open-session-mode": msg("Open in session mode"),
  "new-thread-on-branch": msg("New thread on branch"),
  "continue-in-new-thread": msg("Continue in new thread"),
  pin: msg("Pin thread"),
  settle: msg("Settle thread"),
  snooze: msg({ context: "verb, snooze the thread" })`Snooze`,
  "move-to-folder": msg("Move to folder"),
  rename: msg("Rename thread"),
  "regenerate-title": msg("Regenerate title"),
  "mark-unread": msg("Mark unread"),
  "share-guest": msg("Share with guest"),
  "move-workspace": msg("Move to project…"),
  "continue-elsewhere": msg("Continue on another machine…"),
  "filter-by-project": msg("Filter by project"),
  "turn-into-project": msg("Turn into project"),
  "auto-settle": msg("Auto-settle behavior"),
  copy: msg({ context: "submenu of things to copy" })`Copy`,
  "project-settings": msg("Project settings"),
  archive: msg("Archive thread"),
  delete: msg({ context: "verb, delete the thread" })`Delete`,
} satisfies Record<ThreadMenuSlot, string | Msg>;

const SLOT_ICONS = {
  find: SearchIcon,
  "open-session-mode": MessageSquareIcon,
  "new-thread-on-branch": MessageSquarePlusIcon,
  "continue-in-new-thread": MessageSquarePlusIcon,
  pin: PinIcon,
  settle: CircleCheckIcon,
  snooze: ClockIcon,
  "move-to-folder": FolderIcon,
  rename: PencilIcon,
  "regenerate-title": RefreshCwIcon,
  "mark-unread": MailOpenIcon,
  "share-guest": UserPlusIcon,
  "move-workspace": FolderIcon,
  "continue-elsewhere": MonitorUpIcon,
  "filter-by-project": FolderTreeIcon,
  "turn-into-project": FolderPlusIcon,
  "auto-settle": TimerIcon,
  copy: CopyIcon,
  "project-settings": SettingsIcon,
  archive: ArchiveIcon,
  delete: TrashIcon,
} satisfies Record<ThreadMenuSlot, typeof SearchIcon>;

export function ThreadMenuLayoutRow() {
  const gt = useGT();
  const m = useMessages();
  const searchableSetting = useSearchableSetting();
  const layout = useClientSettings((settings) => settings.threadMenuLayout);
  const slots = resolveThreadMenuSlotOrder(layout);
  const visible = slots.filter((slot) => !isThreadMenuSlotHidden(layout, slot));
  const hidden = slots.filter((slot) => isThreadMenuSlotHidden(layout, slot));
  const isDefault = layout.order.length === 0 && layout.hidden.length === 0;
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  const save = (next: typeof layout) => {
    updateClientSettings({ threadMenuLayout: next });
    toastManager.add({
      title: gt`Menu updated`,
      timeout: 4000,
      actionProps: {
        children: gt`Undo`,
        onClick: () => updateClientSettings({ threadMenuLayout: layout }),
      },
    });
  };
  const move = (slot: ThreadMenuSlot, target: ThreadMenuSlot) => {
    const from = slots.indexOf(slot),
      to = slots.indexOf(target);
    if (from < 0 || to < 0 || from === to) return;
    const next = [...slots];
    next.splice(from, 1);
    next.splice(to, 0, slot);
    save({ order: next, hidden: layout.hidden });
  };
  const setShown = (slot: ThreadMenuSlot, shown: boolean) => {
    const next = layout.hidden.filter((id) => id !== slot);
    save({ order: layout.order, hidden: shown ? next : [...next, slot] });
  };
  const onDragEnd = (event: DragEndEvent) => {
    if (event.over) move(event.active.id as ThreadMenuSlot, event.over.id as ThreadMenuSlot);
  };
  return (
    <SettingsRow
      {...searchableSetting("thread-menu-layout")}
      resetAction={
        isDefault ? null : (
          <SettingResetButton
            ariaLabel={gt`Reset thread menu order and visibility`}
            onClick={() => save({ order: [], hidden: [] })}
          />
        )
      }
    >
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[restrictToVerticalAxis]}
        onDragEnd={onDragEnd}
      >
        <SortableContext items={visible} strategy={verticalListSortingStrategy}>
          <ol
            aria-label={gt`Thread menu items, top first`}
            className="mt-3 max-w-md rounded-lg border border-border/60 bg-popover p-1 shadow-sm"
          >
            {visible.map((slot, index) => (
              <MenuEditorRow
                key={slot}
                slot={slot}
                name={m(SLOT_LABELS[slot])}
                index={index}
                count={visible.length}
                onMove={(delta) => {
                  const target = visible[index + delta];
                  if (target) move(slot, target);
                }}
                onHide={() => setShown(slot, false)}
              />
            ))}
          </ol>
        </SortableContext>
      </DndContext>
      {hidden.length > 0 && (
        <div className="mt-4 max-w-md">
          <p className="mb-1 text-xs font-medium text-muted-foreground">
            {gt`Hidden items`} ({hidden.length})
          </p>
          <ul className="rounded-lg border border-border/60 p-1">
            {hidden.map((slot) => {
              const Icon = SLOT_ICONS[slot];
              const name = m(SLOT_LABELS[slot]);
              return (
                <li
                  key={slot}
                  className="flex min-h-9 items-center gap-3 px-2 text-sm text-muted-foreground"
                >
                  <Icon className="size-4 shrink-0" />
                  <span className="min-w-0 flex-1">{name}</span>
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost-muted"
                    aria-label={gt`Show ${{ name }} in the menu`}
                    onClick={() => setShown(slot, true)}
                  >
                    <EyeIcon />
                  </Button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </SettingsRow>
  );
}

function MenuEditorRow(props: {
  slot: ThreadMenuSlot;
  name: string;
  index: number;
  count: number;
  onMove: (delta: number) => void;
  onHide: () => void;
}) {
  const gt = useGT();
  const { listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({ id: props.slot });
  const Icon = SLOT_ICONS[props.slot];
  const essential = THREAD_MENU_ESSENTIAL_SLOTS.has(props.slot);
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        "group flex min-h-9 items-center gap-2 rounded-md px-1 text-sm hover:bg-accent focus-within:bg-accent",
        isDragging && "relative z-10 bg-popover shadow-md",
      )}
    >
      <span
        ref={setActivatorNodeRef}
        {...listeners}
        aria-hidden
        className="flex size-6 shrink-0 cursor-grab touch-none items-center justify-center text-muted-foreground active:cursor-grabbing"
      >
        <GripVerticalIcon className="size-4" />
      </span>
      <Icon className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1">{props.name}</span>
      {essential ? (
        <span className="px-2 text-xs text-muted-foreground">{gt`Required`}</span>
      ) : (
        <Button
          type="button"
          size="icon-xs"
          variant="ghost-muted"
          aria-label={gt`Hide ${{ name: props.name }} from the menu`}
          onClick={props.onHide}
        >
          <EyeOffIcon />
        </Button>
      )}
      <span className="flex opacity-0 group-hover:opacity-100 group-focus-within:opacity-100">
        <Button
          type="button"
          size="icon-xs"
          variant="ghost-muted"
          disabled={props.index === 0}
          aria-label={gt`Move ${{ name: props.name }} up`}
          onClick={() => props.onMove(-1)}
        >
          <ArrowUpIcon />
        </Button>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost-muted"
          disabled={props.index === props.count - 1}
          aria-label={gt`Move ${{ name: props.name }} down`}
          onClick={() => props.onMove(1)}
        >
          <ArrowDownIcon />
        </Button>
      </span>
    </li>
  );
}
