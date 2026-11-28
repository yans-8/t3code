import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { ZapIcon } from "lucide-react";

import { useRunPlaybook } from "../../hooks/useRunPlaybook";
import { usePrimaryPlaybooks } from "../../hooks/useSettings";
import { Menu, MenuItem, MenuItemLabel, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { SidebarHeaderIconButton } from "./SidebarThreadHeader";

/** Starts a saved playbook; hidden until Settings has at least one. */
export function SidebarPlaybooksMenu(props: { readonly onRun?: () => void }) {
  const gt = useGT();
  const navigate = useNavigate();
  const playbooks = usePrimaryPlaybooks();
  const runPlaybook = useRunPlaybook();
  if (playbooks.length === 0) return null;
  return (
    <Menu>
      <MenuTrigger render={<SidebarHeaderIconButton label={gt("Playbooks")} />}>
        <ZapIcon />
      </MenuTrigger>
      <MenuPopup side="bottom" align="end" className="max-w-72">
        {playbooks.map((playbook) => (
          <MenuItem
            key={playbook.id}
            onClick={() => {
              props.onRun?.();
              void runPlaybook(playbook);
            }}
          >
            <MenuItemLabel>{playbook.name}</MenuItemLabel>
          </MenuItem>
        ))}
        <MenuSeparator />
        <MenuItem onClick={() => void navigate({ to: "/settings/chat" })}>
          <T>Edit playbooks…</T>
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}
