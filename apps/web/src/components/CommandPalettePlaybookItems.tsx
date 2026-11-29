import { useGT } from "gt-react";
import { ZapIcon } from "lucide-react";

import { usePlaybookDescription, useRunPlaybook } from "../hooks/useRunPlaybook";
import { usePrimaryPlaybooks } from "../hooks/useSettings";
import { ITEM_ICON_CLASS, type CommandPaletteActionItem } from "./CommandPalette.logic";

export const PLAYBOOKS_GROUP = "playbooks";

/** "Playbook: …" for each saved playbook, in the order Settings lists them. */
export function useCommandPalettePlaybookItems(): ReadonlyArray<CommandPaletteActionItem> {
  const gt = useGT();
  const playbooks = usePrimaryPlaybooks();
  const runPlaybook = useRunPlaybook();
  const describePlaybook = usePlaybookDescription();
  return playbooks.map((playbook) => {
    const description = describePlaybook(playbook);
    return {
      kind: "action",
      value: `action:playbook:${playbook.id}`,
      searchTerms: ["playbook", "start", playbook.name, description],
      title: gt("Playbook: {name}", { name: playbook.name }),
      description,
      icon: <ZapIcon className={ITEM_ICON_CLASS} />,
      run: () => runPlaybook(playbook),
    } satisfies CommandPaletteActionItem;
  });
}
