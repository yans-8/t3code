import { createFileRoute } from "@tanstack/react-router";

import { QuickCapturePage } from "../components/quickCapture/QuickCapturePage";

export const Route = createFileRoute("/capture")({
  component: QuickCapturePage,
});
