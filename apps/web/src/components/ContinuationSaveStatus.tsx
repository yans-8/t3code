import { useAtomValue } from "@effect/atom-react";
import { T } from "gt-react";

import { continuationSavingAtom } from "../continuationUiState";
import { cn } from "../lib/utils";
import { Spinner } from "./ui/spinner";

export function ContinuationSaveStatus(props: { threadKey: string; className?: string }) {
  const saving = useAtomValue(continuationSavingAtom(props.threadKey));
  if (!saving) return null;

  return (
    <span
      role="status"
      className={cn(
        "flex min-w-0 items-center gap-1.5 text-2xs leading-3 text-muted-foreground",
        props.className,
      )}
    >
      <Spinner size="xs" className="shrink-0" aria-hidden="true" />
      <span className="truncate">
        <T>Saving project context…</T>
      </span>
    </span>
  );
}
