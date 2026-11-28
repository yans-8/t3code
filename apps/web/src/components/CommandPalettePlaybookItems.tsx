import { useGT } from "gt-react";
import { ZapIcon } from "lucide-react";

import { useRunPlaybook } from "../hooks/useRunPlaybook";
import { usePrimaryPlaybooks } from "../hooks/useSettings";
import { ITEM_ICON_CLASS, type CommandPaletteActionItem } from "./CommandPalette.logic";

export const PLAYBOOKS_GROUP = "playbooks";

/** "Playbook: …" for each saved playbook, in the order Settings lists them. */
export function useCommandPalettePlaybookItems(): ReadonlyArray<CommandPaletteActionItem> {
  const gt = useGT();
  const playbooks = usePrimaryPlaybooks();
  const runPlaybook = useRunPlaybook();
  return playbooks.map(
    (playbook) =>
      ({
        kind: "action",
        value: `action:playbook:${playbook.id}`,
        searchTerms: ["playbook", "start", playbook.name],
        title: gt("Playbook: {name}", { name: playbook.name }),
        ...(playbook.message.trim().length > 0
          ? { description: playbook.message.split("\n", 1)[0] }
          : {}),
        icon: <ZapIcon className={ITEM_ICON_CLASS} />,
        run: () => runPlaybook(playbook),
      }) satisfies CommandPaletteActionItem,
  );
}
