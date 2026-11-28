import { ChevronRightIcon, EyeIcon, EyeOffIcon, StarIcon } from "lucide-react";
import { useGT } from "gt-react";
import { createContext, type ReactNode, useContext, useState, useSyncExternalStore } from "react";

import {
  getClientSettings,
  updateClientSettings,
  useClientSettings,
} from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SettingsGroup } from "./SettingsGroup";
import { isKnownSettingsRowId, toggleSettingsId } from "./settingsDeclutter.logic";

export function toggleStarredSetting(id: string): void {
  void updateClientSettings({
    settingsStarred: toggleSettingsId(getClientSettings().settingsStarred, id),
  });
}

function toggleHiddenSetting(id: string): void {
  void updateClientSettings({
    settingsHiddenRows: toggleSettingsId(getClientSettings().settingsHiddenRows, id),
  });
}

export function toggleHiddenSettingsPage(path: string): void {
  void updateClientSettings({
    settingsHiddenPages: toggleSettingsId(getClientSettings().settingsHiddenPages, path),
  });
}

/** Hidden rows mounted on the page, counted from their own refs so the header matches what opens. */
function createHiddenRowRegistry() {
  const ids = new Set<string>();
  const listeners = new Set<() => void>();
  const publish = () => {
    for (const listener of listeners) listener();
  };
  return {
    register(id: string) {
      ids.add(id);
      publish();
      return () => {
        ids.delete(id);
        publish();
      };
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    count: () => ids.size,
  };
}

type HiddenRowRegistry = ReturnType<typeof createHiddenRowRegistry>;

interface HiddenSettingsContextValue {
  readonly container: HTMLElement | null;
  readonly registry: HiddenRowRegistry;
}

const HiddenSettingsContext = createContext<HiddenSettingsContextValue | null>(null);
// Apart from the registry, so the compiler does not read the registry as a ref.
const HiddenSettingsContainerRefContext = createContext<
  ((container: HTMLElement | null) => void) | null
>(null);

/** A settings page: hidden rows inside it move to its Hidden settings section. */
export function HiddenSettingsProvider({ children }: { children: ReactNode }) {
  const [container, setContainer] = useState<HTMLElement | null>(null);
  const [registry] = useState(createHiddenRowRegistry);
  const value = { container, registry };
  return (
    <HiddenSettingsContext value={value}>
      <HiddenSettingsContainerRefContext value={setContainer}>
        {children}
      </HiddenSettingsContainerRefContext>
    </HiddenSettingsContext>
  );
}

const NOT_DECLUTTERABLE = { starred: false, hidden: false } as const;

/**
 * How a settings row is starred or hidden. A hidden row renders into `portalTarget`, or nothing
 * while the page's hidden section mounts; outside a settings page it stays where it is.
 */
export function useSettingsRowDeclutter(id: string | undefined) {
  const knownId = isKnownSettingsRowId(id) ? id : undefined;
  const state = useClientSettings((settings) =>
    knownId === undefined
      ? NOT_DECLUTTERABLE
      : {
          starred: settings.settingsStarred.includes(knownId),
          hidden: settings.settingsHiddenRows.includes(knownId),
        },
  );
  const page = useContext(HiddenSettingsContext);
  const moved = state.hidden && page !== null;
  return {
    id: knownId,
    starred: state.starred,
    hidden: state.hidden,
    moved,
    portalTarget: moved ? page.container : null,
    register: moved ? page.registry.register : null,
  };
}

/** Whether any row is hidden, so a section emptied by hiding can drop out. */
export function useAnySettingsRowHidden(): boolean {
  return useClientSettings((settings) => settings.settingsHiddenRows.length > 0);
}

export function SettingsRowActions({
  id,
  title,
  starred,
  hidden,
}: {
  readonly id: string;
  readonly title: ReactNode;
  readonly starred: boolean;
  readonly hidden: boolean;
}) {
  const gt = useGT();
  const named = typeof title === "string";
  const starLabel = starred
    ? named
      ? gt("Unstar {title}", { title })
      : gt("Unstar setting")
    : named
      ? gt("Star {title}", { title })
      : gt("Star setting");
  const hideLabel = hidden
    ? named
      ? gt("Unhide {title}", { title })
      : gt("Unhide setting")
    : named
      ? gt("Hide {title}", { title })
      : gt("Hide setting");
  // Unset actions wait for hover or focus; a star or a hidden row's way back always shows.
  const revealed =
    "opacity-0 group-hover/settings-row:opacity-100 group-focus-within/settings-row:opacity-100";
  return (
    <span className="inline-flex shrink-0 items-center gap-0.5">
      <span className={cn("inline-flex", !starred && revealed)}>
        <SharedTooltipTrigger
          label={starred ? gt("Unstar") : gt("Star: mark it as one you use")}
          render={
            <Button
              size="icon-micro"
              variant="ghost-muted"
              aria-label={starLabel}
              aria-pressed={starred}
              onClick={(event) => {
                event.stopPropagation();
                toggleStarredSetting(id);
              }}
            >
              <StarIcon className={cn("size-3", starred && "fill-current text-primary")} />
            </Button>
          }
        />
      </span>
      <span className={cn("inline-flex", !hidden && revealed)}>
        <SharedTooltipTrigger
          label={hidden ? gt("Unhide") : gt("Hide: move it to Hidden settings")}
          render={
            <Button
              size="icon-micro"
              variant="ghost-muted"
              aria-label={hideLabel}
              onClick={(event) => {
                event.stopPropagation();
                toggleHiddenSetting(id);
              }}
            >
              {hidden ? <EyeIcon className="size-3" /> : <EyeOffIcon className="size-3" />}
            </Button>
          }
        />
      </span>
    </span>
  );
}

/** The collapsed section at the bottom of a settings page that holds its hidden rows. */
export function HiddenSettingsSection({ targetId }: { readonly targetId: string | null }) {
  const gt = useGT();
  const page = useContext(HiddenSettingsContext);
  const containerRef = useContext(HiddenSettingsContainerRefContext);
  const hiddenIds = useClientSettings((settings) => settings.settingsHiddenRows);
  const count = useSyncExternalStore(
    page?.registry.subscribe ?? subscribeNothing,
    page?.registry.count ?? countNothing,
    countNothing,
  );
  const [open, setOpen] = useState(false);
  // A search jump to a hidden row opens the section before the row mounts to scroll to.
  const [openedForTarget, setOpenedForTarget] = useState<string | null>(null);
  if (targetId !== null && hiddenIds.includes(targetId) && openedForTarget !== targetId) {
    setOpenedForTarget(targetId);
    if (!open) setOpen(true);
  }
  if (containerRef === null || hiddenIds.length === 0) return null;

  return (
    <section hidden={count === 0} aria-label={gt("Hidden settings")}>
      <Collapsible open={open} onOpenChange={setOpen}>
        <div className="space-y-2.5">
          <h2 className="flex min-h-7 items-center px-3 sm:px-4">
            <CollapsibleTrigger className="flex min-h-7 items-center gap-2 rounded-md text-sm font-normal text-foreground/70 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
              <EyeOffIcon aria-hidden className="size-4 shrink-0" />
              {gt("Hidden settings ({count})", { count })}
              <ChevronRightIcon
                aria-hidden
                className={cn(
                  "size-4 shrink-0 transition-transform duration-150 motion-reduce:transition-none",
                  open && "rotate-90",
                )}
              />
            </CollapsibleTrigger>
          </h2>
          <CollapsiblePanel keepMounted>
            <SettingsGroup ref={containerRef} />
          </CollapsiblePanel>
        </div>
      </Collapsible>
    </section>
  );
}

const subscribeNothing = () => () => undefined;
const countNothing = () => 0;
