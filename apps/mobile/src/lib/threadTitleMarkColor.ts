import type { ThreadTitleMark } from "@t3tools/shared/threadTitleIcon";

import { themeColorWithContrast, type MobileThemeAppearance } from "./mobileTheme";

const palette = {
  teal: { light: "#007E80", dark: "#45CDCB" },
  blue: { light: "#2563C7", dark: "#77ABFF" },
  violet: { light: "#7844C1", dark: "#BDA0FF" },
  rose: { light: "#B23B76", dark: "#F08DBA" },
  amber: { light: "#9E5C17", dark: "#F2AD64" },
  green: { light: "#3E782F", dark: "#94CF73" },
  slate: { light: "#526C9F", dark: "#91ACDB" },
} as const;

type Subject = Extract<ThreadTitleMark, { kind: "svg" }>["subject"];

const subjectColors = {
  plate: "teal",
  deals: "teal",
  gift: "rose",
  lantern: "amber",
  design: "rose",
  rename: "violet",
  account: "blue",
  presets: "violet",
  panels: "blue",
  speed: "green",
  storage: "slate",
  stroller: "rose",
  mail: "blue",
  calendar: "violet",
  invoice: "green",
  code: "teal",
  search: "violet",
  shipping: "amber",
  voice: "rose",
  mobile: "blue",
  photos: "green",
  notes: "slate",
} satisfies Record<Subject, keyof typeof palette>;

export function threadTitleMarkColor(
  subject: Subject,
  appearance: MobileThemeAppearance,
  surface: string,
): string {
  return themeColorWithContrast(palette[subjectColors[subject]][appearance], surface, 3.5);
}
