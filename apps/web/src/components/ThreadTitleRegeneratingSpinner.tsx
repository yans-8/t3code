import { useGT } from "gt-react";
import { Spinner } from "./ui/spinner";

export function ThreadTitleRegeneratingSpinner() {
  const gt = useGT();
  return (
    <Spinner
      size="xs"
      tone="muted"
      className="shrink-0"
      aria-label={gt("Regenerating title")}
      data-testid="thread-title-regenerating"
    />
  );
}
