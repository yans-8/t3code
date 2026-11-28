import { createFileRoute } from "@tanstack/react-router";

import { StarredSettingsPanel } from "../components/settings/StarredSettingsPanel";

export const Route = createFileRoute("/_chat/settings/starred")({
  component: StarredSettingsPanel,
});
