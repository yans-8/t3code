import {
  T3_CODE_LIGHT_THEME_COLORS,
  T3_CODE_DARK_THEME_COLORS,
  type ThemeColors,
} from "@t3tools/shared/themePalettes";
import defaultThemeVariables from "../../generated-uniwind-default-theme-variables.json";
import {
  createMobileThemeVariables,
  DEFAULT_MOBILE_THEME_ID,
  flattenThemeColor,
  getMobileThemeVariables,
  themeColorWithAlpha,
  themeColorWithContrast,
  type MobileThemeAppearance,
  type MobileThemeId,
  type MobileThemeVariables,
} from "./mobileTheme";

const defaults = defaultThemeVariables as Readonly<
  Record<MobileThemeAppearance, MobileThemeVariables>
>;

const IOS_STANDARD_COLORS: Record<MobileThemeAppearance, Partial<ThemeColors>> = {
  light: {
    canvas: "#f8fafb",
    chrome: "#f8fafb",
    toolbar: "#f8fafb",
    toolbarForeground: "#20262e",
    toolbarBorder: "#dfe4ea",
    toolbarControlForeground: "#20262e",
    toolbarControlHover: "#e8edf2",
    surface: "#fcfdfe",
    surfaceRaised: "#ffffff",
    text: "#20262e",
    textMuted: "#495461",
    border: "#dfe4ea",
    input: "#cad2dc",
    secondary: "#eff2f5",
    secondaryForeground: "#495461",
    muted: "#eff2f5",
    mutedForeground: "#495461",
    placeholder: "#495461",
    secondaryLabel: "#596575",
    iconMuted: "#596575",
    accentSurface: "#e8edf2",
    accentSurfaceForeground: "#20262e",
    messageSurface: "#e6ebf1",
    messageForeground: "#20262e",
    codeBackground: "#fcfdfe",
    sidebar: "#f0f3f5",
    sidebarForeground: "#20262e",
    sidebarMutedForeground: "#596575",
    sidebarControlSurface: "#e8edf2",
    sidebarRowHover: "#e8edf2",
    sidebarRowActive: "#dbe6f3",
    sidebarRowSelected: "#e2ebf5",
    sidebarBorder: "#dfe4ea",
  },
  dark: {
    canvas: "#111418",
    chrome: "#111418",
    toolbar: "#111418",
    toolbarForeground: "#e7ebf0",
    toolbarBorder: "#2b323b",
    toolbarControl: "#20262e",
    toolbarControlForeground: "#e7ebf0",
    toolbarControlHover: "#212a35",
    surface: "#171b20",
    surfaceRaised: "#1c2128",
    surfaceOverlay: "#20262e",
    text: "#e7ebf0",
    textMuted: "#bec7d1",
    border: "#2b323b",
    input: "#3d4856",
    secondary: "#1c2128",
    secondaryForeground: "#bec7d1",
    muted: "#1c2128",
    mutedForeground: "#bec7d1",
    placeholder: "#bec7d1",
    secondaryLabel: "#9ca8b7",
    iconMuted: "#9ca8b7",
    accentSurface: "#212a35",
    accentSurfaceForeground: "#e7ebf0",
    messageSurface: "#202934",
    messageForeground: "#e7ebf0",
    codeBackground: "#171b20",
    sidebar: "#0d1014",
    sidebarForeground: "#e7ebf0",
    sidebarMutedForeground: "#9ca8b7",
    sidebarControlSurface: "#212a35",
    sidebarRowHover: "#212a35",
    sidebarRowActive: "#26364a",
    sidebarRowSelected: "#202b39",
    sidebarBorder: "#2b323b",
  },
};

const iosStandardVariables = {
  light: standardVariables("light", T3_CODE_LIGHT_THEME_COLORS),
  dark: standardVariables("dark", T3_CODE_DARK_THEME_COLORS),
};

function standardVariables(appearance: MobileThemeAppearance, base: ThemeColors) {
  const colors = { ...base, ...IOS_STANDARD_COLORS[appearance] };
  return createMobileThemeVariables(colors, appearance, colors.surfaceRaised);
}

const CARD_TEXT_ROLES = [
  "--color-foreground-secondary",
  "--color-foreground-muted",
  "--color-placeholder",
  "--color-primary-text",
] as const;

// A selected row in a sidebar sits on the drawer, so it must stay visible there with its labels.
function withVisibleSelection(variables: MobileThemeVariables): MobileThemeVariables {
  const selected = themeColorWithContrast(
    flattenThemeColor(variables["--color-thread-selected"], variables["--color-drawer"]),
    flattenThemeColor(variables["--color-drawer"], variables["--color-screen"]),
    1.2,
  );
  return {
    ...variables,
    "--color-thread-selected": selected,
    "--color-thread-selected-foreground": themeColorWithContrast(
      variables["--color-thread-selected-foreground"],
      selected,
    ),
    "--color-thread-selected-foreground-muted": themeColorWithContrast(
      variables["--color-thread-selected-foreground-muted"],
      selected,
    ),
  };
}

export function getMobileThemeRuntimeVariables(
  themeId: MobileThemeId,
  appearance: MobileThemeAppearance,
  platform: string,
): MobileThemeVariables {
  return withVisibleSelection(platformThemeVariables(themeId, appearance, platform));
}

function platformThemeVariables(
  themeId: MobileThemeId,
  appearance: MobileThemeAppearance,
  platform: string,
): MobileThemeVariables {
  const usesDefaultPalette = themeId === DEFAULT_MOBILE_THEME_ID || themeId === "material-you";
  const variables = usesDefaultPalette
    ? defaults[appearance]
    : getMobileThemeVariables(themeId, appearance);
  const frame = themeColorWithAlpha(
    variables[usesDefaultPalette ? "--color-row-hover" : "--color-drawer"],
    1,
  );
  if (platform === "ios" && themeId === DEFAULT_MOBILE_THEME_ID) {
    return iosStandardVariables[appearance];
  }
  if (platform !== "android") return variables;

  // Android paints the drawer as the page inside a lighter frame, so dark cards lift off both.
  const screen = variables["--color-screen"];
  const groupedCard =
    appearance === "dark"
      ? themeColorWithContrast(
          variables["--color-grouped-card"],
          [screen, flattenThemeColor(frame, screen)],
          1.2,
        )
      : variables["--color-grouped-card"];
  const readableOnCard = (role: (typeof CARD_TEXT_ROLES)[number]) =>
    [role, themeColorWithContrast(variables[role], groupedCard)] as const;
  return {
    ...variables,
    ...Object.fromEntries(CARD_TEXT_ROLES.map(readableOnCard)),
    "--color-header": frame,
    "--color-header-foreground": variables["--color-drawer-foreground"],
    "--color-drawer": screen,
    "--color-grouped-card": groupedCard,
  };
}
