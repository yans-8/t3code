import { parseScopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  AuthPreviewOperateScope,
  type DesktopPreviewBridge,
  type DesktopPreviewOpenLinkEvent,
  type EnvironmentId,
  FILL_PREVIEW_VIEWPORT,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { type ComponentProps, useEffect, useRef, useState } from "react";

import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";

import { isElectron } from "~/env";
import { useClientSettingsHydrated } from "~/hooks/useSettings";
import { isMacPlatform } from "~/lib/utils";
import { useDesktopHostedPreviewSessions } from "~/components/preview/usePreviewSession";
import {
  readActivePreviewSessions,
  type ThreadPreviewState,
  useActivePreviewSessions,
} from "~/previewStateStore";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { previewEnvironment } from "~/state/preview";
import { readPreviewTunnelUrl } from "~/state/previewTunnel";
import { useEnvironmentScope } from "~/state/session";

import { readPreviewAnnotationTheme } from "./annotationTheme";
import { useBrowserDefaults } from "./browserDefaults";
import { useBrowserPointerStore } from "./browserPointerStore";
import { useActiveBrowserRecordingTabIds } from "./browserRecording";
import { resolveBrowserSurfacePanelRect, useBrowserSurfaceStore } from "./browserSurfaceStore";
import { HostedBrowserWebview } from "./HostedBrowserWebview";
import { openUrlInPreview } from "./openFileInPreview";
import { rendersServerTabNatively } from "./previewRuntime";
import { previewRuntimeTabId } from "./previewRuntimeTabId";

const MAX_WARM_OFFSCREEN_MAC_WEBVIEWS = 3;
const OFFSCREEN_WEBVIEW_IDLE_EVICT_MS = 10 * 60_000;
const OFFSCREEN_WEBVIEW_SWEEP_INTERVAL_MS = 60_000;
const IGNORED_HEAD_TAGS = new Set(["TITLE", "LINK", "META"]);

/** Every session this window renders as a hosted webview, in a fixed (non-display) order. */
function hostedBrowserSessions(
  previewByThreadKey: Record<string, ThreadPreviewState>,
  primaryEnvironmentId: EnvironmentId | null,
) {
  const activeSessions = Object.entries(previewByThreadKey).flatMap(([threadKey, previewState]) => {
    const threadRef = parseScopedThreadKey(threadKey);
    return threadRef
      ? Object.values(previewState.sessions)
          .filter(
            (snapshot) =>
              snapshot.runtime !== "server" ||
              rendersServerTabNatively(threadRef.environmentId, primaryEnvironmentId, snapshot),
          )
          .map((snapshot) => ({
            threadRef,
            snapshot,
            runtimeTabId: previewRuntimeTabId(threadRef, previewState.serverEpoch, snapshot.tabId),
            pictureInPicture:
              previewState.desktopByTabId[snapshot.tabId]?.pictureInPicture ?? false,
            zoomFactor: previewState.desktopByTabId[snapshot.tabId]?.zoomFactor ?? 1,
          }))
      : [];
  });
  // Electron destroys a moved webview's guest, so the render order must not follow the server's
  // updatedAt order. Any fixed order works; this one is not a display order.
  return activeSessions.toSorted((left, right) =>
    left.runtimeTabId < right.runtimeTabId ? -1 : left.runtimeTabId > right.runtimeTabId ? 1 : 0,
  );
}

function isIgnoredHeadNode(node: Node | null): boolean {
  if (!node) return false;
  if (node instanceof Element) return IGNORED_HEAD_TAGS.has(node.tagName);
  return node.parentElement !== null && IGNORED_HEAD_TAGS.has(node.parentElement.tagName);
}

function isRelevantHeadMutation(records: ReadonlyArray<MutationRecord>): boolean {
  for (const record of records) {
    if (record.type === "characterData") {
      if (!isIgnoredHeadNode(record.target)) return true;
      continue;
    }
    if (record.type === "childList") {
      for (const node of record.addedNodes) {
        if (!isIgnoredHeadNode(node)) return true;
      }
      for (const node of record.removedNodes) {
        if (!isIgnoredHeadNode(node)) return true;
      }
      continue;
    }
    if (!isIgnoredHeadNode(record.target)) return true;
  }
  return false;
}

function startAnnotationThemeSync(preview: DesktopPreviewBridge): () => void {
  let lastSerializedTheme = "";
  let frameId: number | null = null;
  const syncTheme = () => {
    frameId = null;
    const theme = readPreviewAnnotationTheme();
    const serializedTheme = JSON.stringify(theme);
    if (serializedTheme === lastSerializedTheme) return;
    lastSerializedTheme = serializedTheme;
    void preview.setAnnotationTheme(theme).catch(() => {
      lastSerializedTheme = "";
    });
  };
  const scheduleSyncTheme = () => {
    if (frameId !== null) return;
    frameId = window.requestAnimationFrame(syncTheme);
  };
  // App services start before the first paint, when the theme styles may not be applied yet.
  scheduleSyncTheme();
  const observer = new MutationObserver(scheduleSyncTheme);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class", "style"],
  });
  const headObserver = new MutationObserver((records) => {
    if (isRelevantHeadMutation(records)) scheduleSyncTheme();
  });
  headObserver.observe(document.head, {
    childList: true,
    subtree: true,
    characterData: true,
  });
  return () => {
    if (frameId !== null) {
      window.cancelAnimationFrame(frameId);
      frameId = null;
    }
    observer.disconnect();
    headObserver.disconnect();
  };
}

function openLinkInPreview({ tabId, url, background }: DesktopPreviewOpenLinkEvent): void {
  const source = hostedBrowserSessions(
    readActivePreviewSessions(),
    appAtomRegistry.get(primaryEnvironmentIdAtom),
  ).find((session) => session.runtimeTabId === tabId);
  if (!source) return;
  void openUrlInPreview({
    threadRef: source.threadRef,
    url,
    openPreview: (input) => runAtomCommand(appAtomRegistry, previewEnvironment.open, input),
    profileId: source.snapshot.profileId,
    background,
  });
}

/** App-lifetime listeners for the desktop preview bridge: annotation theme, agent pointer, links. */
export function startElectronBrowserHost(): () => void {
  const preview = window.desktopBridge?.preview;
  if (!preview) return () => {};
  const disposers = [
    startAnnotationThemeSync(preview),
    preview.onPointerEvent((event) => {
      useBrowserPointerStore.getState().apply(event);
    }),
    preview.onOpenLink(openLinkInPreview),
    preview.onTunnelAccessRequest(({ requestId, environmentId }) => {
      void readPreviewTunnelUrl(environmentId).then((url) =>
        preview.resolveTunnelAccess(requestId, url),
      );
    }),
  ];
  return () => {
    for (const dispose of disposers) dispose();
  };
}

export function ElectronBrowserHost() {
  const previewByThreadKey = useActivePreviewSessions();
  const primaryEnvironmentId = useAtomValue(primaryEnvironmentIdAtom);
  useDesktopHostedPreviewSessions(primaryEnvironmentId);
  const sessions = hostedBrowserSessions(previewByThreadKey, primaryEnvironmentId);
  const surfaceByTabId = useBrowserSurfaceStore((state) => state.byTabId);
  const activityByTabId = useBrowserSurfaceStore((state) => state.activityByTabId);
  const recordingTabIds = useActiveBrowserRecordingTabIds();
  const isMac = isMacPlatform(navigator.platform);
  const lastActiveAtRef = useRef<Map<string, number>>(new Map());
  const [evictedTabIds, setEvictedTabIds] = useState<ReadonlySet<string>>(() => new Set());

  const activeTabIds = new Set<string>();
  const inactiveMacTabIds: string[] = [];
  const presentTabIds: string[] = [];
  for (const session of sessions) {
    presentTabIds.push(session.runtimeTabId);
    const surface = surfaceByTabId[session.runtimeTabId];
    const visible = Boolean(
      surface?.visible && resolveBrowserSurfacePanelRect(surfaceByTabId, session.runtimeTabId),
    );
    const backgroundActivity = (activityByTabId[session.runtimeTabId] ?? 0) > 0;
    const isLiveActive =
      visible ||
      session.pictureInPicture ||
      backgroundActivity ||
      recordingTabIds.has(session.runtimeTabId) ||
      session.snapshot.runtime === "server";
    if (isLiveActive) {
      activeTabIds.add(session.runtimeTabId);
    } else if (isMac) {
      inactiveMacTabIds.push(session.runtimeTabId);
    }
  }
  const presentTabKey = presentTabIds.join("\u0000");
  const activeTabKey = [...activeTabIds].join("\u0000");
  const inactiveMacTabKey = inactiveMacTabIds.join("\u0000");

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks LRU recency and periodically evicts idle offscreen macOS webviews to bound GPU/renderer memory
  useEffect(() => {
    if (!isElectron || !isMac) return;
    const now = Date.now();
    const presentIds = new Set(presentTabKey ? presentTabKey.split("\u0000") : []);
    const activeIds = activeTabKey ? activeTabKey.split("\u0000") : [];
    const inactiveIds = inactiveMacTabKey ? inactiveMacTabKey.split("\u0000") : [];
    for (const id of lastActiveAtRef.current.keys()) {
      if (!presentIds.has(id)) lastActiveAtRef.current.delete(id);
    }
    for (const id of activeIds) {
      lastActiveAtRef.current.set(id, now);
    }
    for (const id of inactiveIds) {
      if (!lastActiveAtRef.current.has(id)) {
        lastActiveAtRef.current.set(id, now);
      }
    }

    const recomputeEvicted = () => {
      const currentNow = Date.now();
      const sortedInactive = inactiveIds
        .map((id) => ({ id, lastActiveAt: lastActiveAtRef.current.get(id) ?? currentNow }))
        .toSorted((left, right) => right.lastActiveAt - left.lastActiveAt);
      const nextEvicted = new Set<string>();
      for (let index = 0; index < sortedInactive.length; index += 1) {
        const entry = sortedInactive[index]!;
        const overCap = index >= MAX_WARM_OFFSCREEN_MAC_WEBVIEWS;
        const idleExpired = currentNow - entry.lastActiveAt >= OFFSCREEN_WEBVIEW_IDLE_EVICT_MS;
        if (overCap || idleExpired) {
          nextEvicted.add(entry.id);
        }
      }
      setEvictedTabIds((previous) => {
        if (previous.size === nextEvicted.size) {
          let same = true;
          for (const id of previous) {
            if (!nextEvicted.has(id)) {
              same = false;
              break;
            }
          }
          if (same) return previous;
        }
        return nextEvicted;
      });
    };

    recomputeEvicted();
    if (inactiveIds.length === 0) return;
    const interval = window.setInterval(recomputeEvicted, OFFSCREEN_WEBVIEW_SWEEP_INTERVAL_MS);
    return () => window.clearInterval(interval);
  }, [isMac, presentTabKey, activeTabKey, inactiveMacTabKey]);

  if (!isElectron) return null;
  const mountedSessions = sessions.filter(
    (session) => activeTabIds.has(session.runtimeTabId) || !evictedTabIds.has(session.runtimeTabId),
  );
  return (
    <div className="contents" data-electron-browser-host>
      {mountedSessions.map(
        ({ threadRef, snapshot, runtimeTabId, pictureInPicture, zoomFactor }) => {
          const url = snapshot.navStatus._tag === "Idle" ? null : snapshot.navStatus.url;
          return (
            <AuthorizedBrowserWebview
              key={runtimeTabId}
              threadRef={threadRef}
              tabId={snapshot.tabId}
              runtimeTabId={runtimeTabId}
              initialUrl={url}
              viewport={snapshot.viewport ?? FILL_PREVIEW_VIEWPORT}
              pictureInPicture={pictureInPicture}
              profileId={snapshot.profileId}
              zoomFactor={zoomFactor}
              serverDriven={snapshot.runtime === "server"}
              {...(snapshot.runtime === "server"
                ? {
                    serverRendering: {
                      colorScheme: snapshot.colorScheme ?? "system",
                      zoomFactor: snapshot.zoomFactor ?? 1,
                    },
                  }
                : {})}
            />
          );
        },
      )}
    </div>
  );
}

function AuthorizedBrowserWebview(props: ComponentProps<typeof HostedBrowserWebview>) {
  const canOperatePreview = useEnvironmentScope(
    props.threadRef.environmentId,
    AuthPreviewOperateScope,
  );
  const profileId = useTabProfileId(props.profileId);
  return canOperatePreview ? <HostedBrowserWebview {...props} profileId={profileId} /> : null;
}

// Latch after hydration: Electron fixes the partition when the guest attaches.
function useTabProfileId(profileId: string | undefined): string | undefined {
  const hydrated = useClientSettingsHydrated();
  const defaultProfileId = useBrowserDefaults().profileId;
  const [fallback, setFallback] = useState<string | undefined>(undefined);
  if (profileId === undefined && hydrated && fallback === undefined) {
    setFallback(defaultProfileId);
  }
  return profileId ?? fallback;
}
