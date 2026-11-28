import { createFileRoute } from "@tanstack/react-router";

import { EndOfDaySummaryPage } from "../components/endOfDay/EndOfDaySummaryPage";

export const Route = createFileRoute("/_chat/end-of-day")({
  component: EndOfDaySummaryPage,
});
