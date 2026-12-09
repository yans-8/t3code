import { splitMarkdownDetails as splitDetails } from "@t3tools/client-runtime/markdown-details";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../i18n/messages";

export function splitMarkdownDetails(markdown: string, resolve: MessageResolver = m) {
  return splitDetails(markdown, () =>
    resolve(msg({ context: "fallback summary of a collapsed section" })`Details`),
  );
}
