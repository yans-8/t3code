import { useGT } from "gt-react";
import { StarIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toggleMessageFavorite } from "./messageFavorites";

export function MessageFavoriteButton({
  favoritesKey,
  messageId,
  starred,
}: {
  favoritesKey: string;
  messageId: string;
  starred: boolean;
}) {
  const gt = useGT();
  const label = starred ? gt("Unstar message") : gt("Star message");
  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          size="xs"
          variant="ghost-muted"
          aria-label={label}
          aria-pressed={starred}
          data-message-favorite={starred ? "true" : "false"}
          onClick={() => toggleMessageFavorite(favoritesKey, messageId)}
        />
      }
      label={label}
    >
      <StarIcon className={cn("size-3", starred && "fill-current text-warning")} />
    </SharedTooltipTrigger>
  );
}
