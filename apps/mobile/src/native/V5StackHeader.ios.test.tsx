import type {
  NativeStackHeaderItem,
  NativeStackHeaderItemMenu,
} from "@react-navigation/native-stack";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { StackHeaderConfigProps } from "react-native-screens";
import { expect, it, vi } from "vite-plus/test";

const bridge = vi.hoisted(() => ({ ios: undefined as StackHeaderConfigProps["ios"] }));

vi.mock("react-native", () => ({ StyleSheet: { flatten: (style: unknown) => style } }));
vi.mock("react-native-keyboard-controller", () => ({
  KeyboardController: { dismiss: vi.fn() },
  useKeyboardState: () => false,
}));
vi.mock("../lib/useMobileNavigationTheme", () => ({
  useMobileNavigationTheme: () => ({ colors: { card: "white" } }),
}));
vi.mock("./native-layout-metrics", () => ({
  useDeviceType: () => "phone",
  useNativeLayoutMetrics: () => null,
}));
vi.mock("react-native-screens", () => ({
  Stack: {
    HeaderConfig: ({ ios }: StackHeaderConfigProps) => {
      bridge.ios = ios;
      return null;
    },
  },
}));

import { V5StackHeader } from "./V5StackHeader.ios";

it.each(["leadingItems", "trailingItems", "toolbarItems"] as const)(
  "updates native enabled state after permissions change in %s",
  (placement) => {
    bridge.ios = undefined;
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const root = createRoot(document.createElement("div"));
    const onPress = () => {};
    try {
      for (const disabled of [true, false, undefined, true]) {
        const items: NativeStackHeaderItem[] = [
          { type: "button", label: "Files", disabled, onPress },
          {
            type: "menu",
            label: "Terminal",
            disabled,
            menu: { items: [{ type: "action", label: "Open terminal", onPress }] },
          },
        ];
        act(() =>
          root.render(
            <V5StackHeader
              canGoBack={false}
              options={{
                unstable_headerLeftItems: () => (placement === "leadingItems" ? items : []),
                unstable_headerRightItems: () => (placement === "trailingItems" ? items : []),
                unstable_headerToolbarItems: () => (placement === "toolbarItems" ? items : []),
              }}
            />,
          ),
        );
        const nativeItems = (bridge.ios as StackHeaderConfigProps["ios"])?.[placement];
        expect(nativeItems).toHaveLength(2);
        for (const item of nativeItems ?? []) {
          if (item.type !== "item" || "render" in item)
            throw new Error("Expected a native bar item");
          // RNSHeaderContentFactory sets UIBarButtonItem.enabled to !item.disabled.
          expect(!item.disabled).toBe(!disabled);
        }
      }
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  },
);

it.each(["folded", "unfolded"] as const)(
  "keeps tap for new chat and a held Start menu on the %s Duo",
  (path) => {
    bridge.ios = undefined;
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const root = createRoot(document.createElement("div"));
    const newChat = vi.fn();
    const tidy = vi.fn();
    const preset = vi.fn();
    try {
      const composeMenu = {
        title: "Start",
        icon: "square.and.pencil" as const,
        items: [
          { id: "new-thread", title: "New thread", onPress: newChat },
          { id: "tidy", title: "Tidy threads", onPress: tidy },
          {
            id: "presets",
            title: "Presets",
            items: [{ id: "quick", title: "Quick", onPress: preset }],
          },
        ],
      };
      // A folded Duo receives the toolbar menu item; an unfolded Duo receives the detail compose
      // item. Both paths must present one native item with a primary action AND a menu.
      act(() =>
        root.render(
          path === "folded" ? (
            <V5StackHeader
              canGoBack={false}
              options={{
                unstable_headerRightItems: () => [
                  {
                    type: "menu",
                    label: "New chat",
                    onPress: newChat,
                    menu: {
                      title: composeMenu.title,
                      items: [
                        { type: "action", label: "New thread", onPress: newChat },
                        { type: "action", label: "Tidy threads", onPress: tidy },
                        {
                          type: "submenu",
                          label: "Presets",
                          items: [{ type: "action", label: "Quick", onPress: preset }],
                        },
                      ],
                    },
                  } satisfies NativeStackHeaderItemMenu & { onPress: () => void },
                ],
              }}
            />
          ) : (
            <V5StackHeader
              canGoBack={false}
              options={{}}
              onCompose={newChat}
              composeMenu={composeMenu}
            />
          ),
        ),
      );
      const nativeItems = (bridge.ios as StackHeaderConfigProps["ios"])?.trailingItems;
      expect(nativeItems).toHaveLength(1);
      const item = nativeItems?.[0];
      if (!item || item.type !== "item" || "render" in item)
        throw new Error("Expected native compose button");
      item.onPress?.();
      expect(newChat).toHaveBeenCalledOnce();
      expect(tidy).not.toHaveBeenCalled();
      const children = item.menu?.children ?? [];
      expect(children).toHaveLength(3);
      const tidyItem = children[1];
      const presets = children[2];
      if (tidyItem?.type !== "menuItem" || presets?.type !== "menu")
        throw new Error("Expected Start actions");
      tidyItem.onPress?.();
      const quick = presets.children[0];
      if (quick?.type !== "menuItem") throw new Error("Expected preset");
      quick.onPress?.();
      expect(tidy).toHaveBeenCalledOnce();
      expect(preset).toHaveBeenCalledOnce();
      expect(newChat).toHaveBeenCalledOnce();
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  },
);
