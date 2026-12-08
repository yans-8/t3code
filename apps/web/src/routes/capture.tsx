import { createFileRoute } from "@tanstack/react-router";

import { QuickCapturePage } from "../components/quickCapture/QuickCapturePage";

export const Route = createFileRoute("/capture")({
  validateSearch: (search: Record<string, unknown>) => ({
    voice: search.voice === true || search.voice === 1 || search.voice === "1" ? true : undefined,
  }),
  component: CaptureRoute,
});

function CaptureRoute() {
  const { voice } = Route.useSearch();
  return <QuickCapturePage voice={Boolean(voice && window.desktopBridge?.quickCapture)} />;
}
