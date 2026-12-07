import type { StackHeaderMenuIOS, StackHeaderMenuElementIOS } from "react-native-screens";
import type { AppBarMenu, AppBarMenuItem } from "../../../components/ui/AppBar.types";

function elements(items: readonly AppBarMenuItem[], prefix: string): StackHeaderMenuElementIOS[] {
  return items.map((item, index) => {
    const id = `${prefix}:${index}`;
    const icon = item.icon ? { type: "sfSymbol" as const, name: item.icon } : undefined;
    return "items" in item
      ? {
          type: "menu",
          id,
          title: item.title,
          displayInline: item.inline,
          icon,
          children: elements(item.items, id),
        }
      : {
          type: "menuItem",
          itemType: "action",
          id,
          title: item.title,
          subtitle: item.subtitle,
          icon,
          onPress: item.onPress,
          disabled: item.disabled,
        };
  });
}

export function nativeStartMenu(menu: AppBarMenu, id: string): StackHeaderMenuIOS {
  return { type: "menu", id, title: menu.title, children: elements(menu.items, id) };
}
