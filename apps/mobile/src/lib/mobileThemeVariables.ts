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
    canvas: "#f7f9fc",
    chrome: "#f7f9fc",
    toolbar: "#f7f9fc",
    toolbarForeground: "#20262e",
    toolbarBorder: "#dfe5ed",
    toolbarControlForeground: "#20262e",
    toolbarControlHover: "#e6edf6",
    surface: "#ffffff",
    surfaceRaised: "#ffffff",
    text: "#20262e",
    textMuted: "#49596b",
    border: "#d5dfe9",
    input: "#c1cfde",
    focus: "#3566a9",
    secondary: "#eaf0f6",
    secondaryForeground: "#49596b",
    muted: "#edf2f7",
    mutedForeground: "#536275",
    placeholder: "#536275",
    secondaryLabel: "#56667a",
    iconMuted: "#56667a",
    accentSurface: "#e6edf6",
    accentSurfaceForeground: "#20262e",
    messageSurface: "#e7eef7",
    messageForeground: "#20262e",
    messageAction: "#2356a1",
    messageActionHover: "#2c62ad",
    codeBackground: "#edf2f7",
    sidebar: "#eaf0f6",
    sidebarForeground: "#20262e",
    sidebarMutedForeground: "#536275",
    sidebarControlSurface: "#e2eaf3",
    sidebarRowHover: "#dde8f4",
    sidebarRowActive: "#d4e3f5",
    sidebarRowSelected: "#dde8f4",
    sidebarBorder: "#d5dfe9",
  },
  dark: {
    canvas: "#151d27",
    chrome: "#1b2532",
    toolbar: "#151d27",
    toolbarForeground: "#e7ebf0",
    toolbarBorder: "#303e50",
    toolbarControl: "#253244",
    toolbarControlForeground: "#e7ebf0",
    toolbarControlHover: "#2b3a4f",
    surface: "#1b2532",
    surfaceRaised: "#253244",
    surfaceOverlay: "#29374a",
    text: "#e7ebf0",
    textMuted: "#bdc8d6",
    border: "#344458",
    input: "#485b72",
    focus: "#85ace3",
    secondary: "#263446",
    secondaryForeground: "#bdc8d6",
    muted: "#202c3b",
    mutedForeground: "#acbacb",
    placeholder: "#aebccc",
    secondaryLabel: "#a8b8cb",
    iconMuted: "#a8b8cb",
    accentSurface: "#2b3a4f",
    accentSurfaceForeground: "#e7ebf0",
    messageSurface: "#253246",
    messageForeground: "#e7ebf0",
    messageAction: "#7faaf0",
    messageActionForeground: "#121e2e",
    messageActionHover: "#93b8f2",
    codeBackground: "#1b2532",
    codeForeground: "#e7ebf0",
    sidebar: "#111924",
    sidebarForeground: "#e7ebf0",
    sidebarMutedForeground: "#a8b8cb",
    sidebarControlSurface: "#202c3b",
    sidebarRowHover: "#26364a",
    sidebarRowActive: "#2c405b",
    sidebarRowSelected: "#26364a",
    sidebarBorder: "#303e50",
  },
};

const iosStandardVariables = {
  light: standardVariables("light", T3_CODE_LIGHT_THEME_COLORS),
  dark: standardVariables("dark", T3_CODE_DARK_THEME_COLORS),
};

function standardVariables(appearance: MobileThemeAppearance, base: ThemeColors) {
  const colors = { ...base, ...IOS_STANDARD_COLORS[appearance] };
  return {
    ...createMobileThemeVariables(colors, appearance, colors.surfaceRaised, [
      colors.messageAction,
      colors.messageActionForeground,
    ]),
    "--color-composer-surface": colors.surfaceRaised,
    "--color-composer-border": colors.input,
  };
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
