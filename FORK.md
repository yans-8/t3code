# Yan's fork: catch-up rules

One branch serves Mac, web and iPhone. `yan/custom` and `yan/native-ios` point at the same commit (since 2026-12-06) and track upstream `pingdotgg/t3code` `main`. Each catch-up merges upstream once, builds the Mac app and the iPhone app from that commit, and pushes it to both names.

## Catch-up rule

- Merge all of upstream by default; never skip commits silently. Skipped upstream commits make later ones conflict.
- Yan reviews every catch-up before it ships (Yan, 2026-12-07). The weekly job merges, checks and builds, then stops and lists what upstream changed; nothing is pushed, staged or installed until he picks what to keep. Anything that changes a fork-owned area (Usage and quota readers, providers and sign-in, model picker and presets, voice and read-aloud, composer, sidebar, iPhone navigation) is flagged with what changes for him; provider sign-in and quota changes are checked against the real readers on this Mac, because the tests mock them (the upstream Gemini quota reader broke live limits on 2026-12-07 with all tests passing).
- When Yan drops an upstream change, revert that upstream commit with `git revert` (or hide its entry point if it is UI) and list it under "Dropped upstream changes" below with the reason, so later catch-ups keep it dropped.
- Speed and bug fixes stay on.
- A new upstream feature that shows UI arrives hidden unless Yan asked for it or it replaces a fork feature. List it in the catch-up summary so he can say "turn on X".
- Hide what you don't want: remove the entry point (button, menu item, settings row, search entry) and switch off any background work. Code that never shows and never runs costs nothing.
- When upstream ships something the fork built, keep the better one and delete the other.

- Keep the T3 Yan navy-and-amber personal logo in the Mac/bundled web app: the favicon, app icon and in-app marks. Normal startup and Quick capture should be logo-free, with only the selected theme background until the UI is ready; keep exceptional upgrade/error information. Desktop packaging must use the personal web assets rather than replacing them with the stock channel art.

## Hidden upstream features

Each catch-up checks these stay hidden.

| Upstream feature                                                                           | How it is hidden                                                                                                                                                                                                                                                                                                                                                                                                                                      | Since      |
| ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| Sidebar row-layout editor (Settings → Appearance)                                          | `SidebarRowLayoutRow.tsx` deleted; `sidebar-row-layout` search entry removed. The `sidebarRowLayout` setting and its default stay; the default draws the fork's row.                                                                                                                                                                                                                                                                                  | 2026-12-06 |
| Speed segments in the effort column                                                        | Fork's single speed button renders instead; Ultrafast retired                                                                                                                                                                                                                                                                                                                                                                                         | 2026-12-06 |
| "Copy failed message" toast                                                                | The fork offers Tab recovery in an empty composer and preserves recovery actions beside a newer draft.                                                                                                                                                                                                                                                                                                                                                | 2026-12-06 |
| Approval placeholders ("Send feedback to decline…")                                        | Fork keeps "Queue a follow-up"                                                                                                                                                                                                                                                                                                                                                                                                                        | 2026-12-06 |
| Side arrow buttons in the image preview                                                    | Fork's grouped previous/next navigation                                                                                                                                                                                                                                                                                                                                                                                                               | 2026-12-06 |
| Snooze button on folder and slim rows                                                      | Fork's hover action is archive only                                                                                                                                                                                                                                                                                                                                                                                                                   | 2026-12-06 |
| Header history button and mobile trigger                                                   | Removed in the fork header                                                                                                                                                                                                                                                                                                                                                                                                                            | 2026-12-06 |
| Update pill with nothing to update                                                         | Fork rule: shows only with an update or a known update to recheck                                                                                                                                                                                                                                                                                                                                                                                     | 2026-12-06 |
| +/− line counts on sidebar rows                                                            | Not shown                                                                                                                                                                                                                                                                                                                                                                                                                                             | 2026-12-06 |
| Terminal, Diff, Pull request, and Linked items in the desktop surface picker               | Removed from both the empty-panel launcher and Add panel surface menu, including T/D/P/L picker shortcuts; direct surfaces and agent capabilities remain available.                                                                                                                                                                                                                                                                                   | 2026-12-07 |
| Smooth scroll-follow while a run streams                                                   | Removed with touch mode (622ad46366)                                                                                                                                                                                                                                                                                                                                                                                                                  | 2026-12-06 |
| T3 Connect "Machines waiting to join" (host requests)                                      | Web `components/cloud/HostRequests.tsx` and mobile `features/cloud/HostRequestsSection.tsx` deleted; the profile pages no longer fetch host requests. Turn it back on to approve a headless host started with `t3 connect --for`.                                                                                                                                                                                                                     | 2026-12-06 |
| Mobile boring sidebar (project folders)                                                    | Labs switch and its settings-search keywords removed; the fork's own folders stay. `boringSidebarEnabled` is never set, so the project-folder code paths stay off.                                                                                                                                                                                                                                                                                    | 2026-12-06 |
| Pin favorite environments                                                                  | Every Pin/Unpin button, menu item and shortcut removed (web pickers, Settings → Connections, Usage; mobile environment rows). Ordering code stays; with nothing pinned, lists order as before.                                                                                                                                                                                                                                                        | 2026-12-06 |
| Upstream read-aloud (button, bar, settings, word highlight, "Read from here")              | The fork's Kokoro/system-voice read-aloud keeps `speech/readAloud.ts` and `chat/ReadAloudButton.tsx`. Upstream's web files (`ReadAloudBar`, `ReadAloudSettingsSection`, `ReadAloudKeyDialog`, `readAloudHighlight`, `readAloudMath`, `rehypeSpeechOffsets`, `playbackLevels`) and mobile `features/read-aloud/` and `settings/ReadAloudSection` deleted; settings search entry removed. Its `readAloud` setting defaults to off and nothing reads it. | 2026-12-06 |
| Total storage and per-disk breakdown in thread details                                     | `ThreadDetailsMachineLoad.tsx` kept at its pre-feature version (with the later hidden-tab polling pause); `.logic.ts` deleted. Server disk sampling stays (a few extra `statfs` reads in the existing sample).                                                                                                                                                                                                                                        | 2026-12-06 |
| Guided agent install and sign-in (Welcome page, Settings → Providers, add-provider wizard) | Welcome page uses the plain agent rows and fork headline; `?setup=` route removed; Install section for Claude Code and Codex removed from Provider settings; wizard and `AddProviderInstanceDialog` keep the fork's versions (ChatGPT connection button).                                                                                                                                                                                             | 2026-12-06 |

| Mobile bulk thread selection (settle, snooze, triage) | The installed Expo mobile app retains the fork Home and thread action flow; no selection entry point, state, toolbar or batch action runs. The separate Nitro app is not shipped in Yan’s builds. | 2026-12-07 |
| Subagents side panel (#49751) | `SUBAGENTS_PANEL_ENABLED = false` in `apps/web/src/rightPanelStore.ts` gates the proactive auto-open, the surface-menu item and the thread-details "Open subagents in panel" button; Command Palette "Show subagents" removed. Mobile Agents header button, keyboard shortcuts and palette entry are off under the personal shell. | 2026-12-10 |
| Thread groups and group pinning (#51000, #51169) | Labs "Thread groups" rows (web `LabsSettingsPanel`, mobile `ThreadSettingsSections`) and the `thread-groups` search entry removed; `threadGroupsEnabled` stays at its default off, so no group headings, pins or menus show. | 2026-12-10 |
| Thread pop-out windows (#49694) | Labs row and `thread-popout-windows` search entry removed; `threadPopoutWindowsEnabled` stays off and the thread menu has no slot for it. | 2026-12-10 |
| "Show usage consumed" bar direction (#49835) | Web Display row and search entry removed; mobile Appearance switch and search keywords removed. `usageLimitsShowUsed` stays false, so bars drain as before. | 2026-12-10 |
| Add a provider from the model picker (#51065) | `ADD_PROVIDER_FROM_MODEL_PICKER = false` in `ChatComposer.tsx`; the picker's + slot never receives a handler. | 2026-12-10 |
| "Ask in side chat" on a text selection (#50871, #50946) | ChatView passes no `onAskAssistantTextInSideChat`, so the selection toolbar never shows it. | 2026-12-10 |
| "Pair directly" on T3 Connect routes (#51174) | `DIRECT_PAIRING_BUTTON = false` in web `EnvironmentRoutesList.tsx` and mobile `EnvironmentRoutesSection.tsx`. Direct pairing routes found by the server still work. | 2026-12-10 |
| Desktop "Use Custom Frontend…" menu item (#51214) | Item removed from the View menu, so the fork's bundled personal web app can't be swapped out by accident. | 2026-12-10 |
| Duo compose moved into the sidebar and search bar (#49673) | Not taken on the Duo; the fork keeps compose in the detail bar. iPad split view gets upstream's sidebar compose. | 2026-12-10 |
| iPhone settings search "read aloud" / "text to speech" keywords (#50681) | Removed with the other upstream read-aloud UI. | 2026-12-10 |

| T3 Connect sign-in as the first desktop setup step (#53061) | The desktop Welcome route opens directly to agent setup. The existing Phone section and Settings sign-in remain available. | 2026-12-11 |

## Dropped upstream changes

Each catch-up checks these stay dropped.

| Upstream change                         | How it is dropped                                                                                                        | Why                                                                                | Since      |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- | ---------- |
| Antigravity account-profile quota probe | `d81e21d27b`: the fork's `agy usage --json` reader is the only Gemini quota source when the host CLI quota setting is on | Expected a profile sign-in file the Mac doesn't have, so Gemini limits disappeared | 2026-12-07 |

| Antigravity model-family usage row regrouping (#49811) | Reverse `a6e1515eac` in the approved catch-up tree (shared grouping, provider and web presentation) | Preserve the working fork quota display | 2026-12-07 |
| Global pending-question digit interception (#50222) | Reverse `1009c3294c`, preserving subsequent independent keyboard handling | Ordinary number typing should not trigger answer selection | 2026-12-07 |
| Mobile model picker alignment (#50416) | Keep the fork model sheet and both model settings row implementations instead of `53f0eb7e8f` | Does not benefit the customized model UI | 2026-12-07 |
| Immediate mobile model apply (#49794) | Keep fork pending selection/Use button instead of `0c623088b1` | Preserves Yan’s deliberate confirm workflow and dock | 2026-12-07 |
| ChatGPT-connection note wording on the Mac Usage card (#50456) | `UsageLimitsPooled.tsx` keeps "View usage in ChatGPT with your connected account."; upstream's server message text still lands | Fork Usage card wording (the fork test locks it) | 2026-12-10 |

| Joined mic and Send on Mac and web (#52979, #53176) | Separate mic and Send buttons, with the fork's red timer and live transcript during dictation | Match the fork's iPhone composer and keep recording feedback visible | 2026-12-11 |
| Project-scoped web notifications (#51172) | Sidebar project selection filters the list only | Approvals and other thread alerts must reach Yan across projects | 2026-12-11 |
| Inline prompt suggestions on mobile (#52781) | Remove the inline hint, Space acceptance and thread-open request in both mobile clients | Preserve the composer layout and avoid an automatic suggestion request | 2026-12-11 |

## Upstream features visible after the 2026-12-06 catch-up

To review with Yan; hide any he doesn't want.

- MCP servers page (Settings → Tools): appears only when an environment has the Labs MCP gateway on.
- Machine load warnings in the sidebar and on rows (host pressure).
- Recent searches menu in the sidebar thread header.
- Thread menu: move to another workspace folder, continue on another machine.
- Workflow-run tab in the right panel.
- Sidebar navigation entries setting (hide sidebar links).
- iPhone: Favorites at the top of the model picker.
- One-time "ask before reading usage history" prompt: `components/usage/UsageAccessDialog.tsx`, `chat/ThreadDetailsUsage.tsx`, `onboarding/WelcomePage.tsx`, `settings/ProviderInstanceCard.tsx`; mobile `features/usage/UsageAccessCard.tsx`.

## Upstream features visible after the second 2026-12-06 catch-up

- Rename an environment once (Settings or `t3 environment rename`) and every device shows the new name (replaces the per-device rename).
- T3 Connect connects to every machine on your account by default.
- A sent message keeps the indentation of its first line; thread link chips keep square brackets in titles.
- Hidden in last night's merge, still off: "Machines waiting to join". Left on: Ctrl+Enter = Send now, oversized file pastes become a path link in full access, skip waiting on often-offline machines.

## Upstream features visible after the third 2026-12-06 catch-up

- Earlier thread history loads ahead while you scroll up (Mac and iPhone).
- OpenRouter sign-in inside the cloud dictation key dialog (Mac and iPhone).
- Many speed fixes: compact thread list and settings messages, fewer idle requests, faster thread opening and typing.

## Upstream features visible after the approved 2026-12-07 catch-up

- The reviewed range is 197 commits through `026cb37ba9`; subsequent commits are pending the next review.
- Active sidebar manual order works while Working is on. Personal folder drag and the existing explicit cross-environment handoff remain; no new manual sort within custom folders.
- Camera attachment remains available in the fork’s voice-first flow; add the upstream unavailable-camera handling and question attachment camera entry.
- Cross-device read notifications clear; streaming haptics remain opt-in.
- PR/issue UI code loads only on demand, scheduled settings are lazy, and lighter composer/server paths retain fork shortcuts and settings.

## Upstream features visible after the 2026-12-10 catch-up

- The reviewed range is 637 commits, `026cb37ba9..e3798e71f5`.
- "Input" thread status when a background wait needs Yan (#51045).
- "Repositories" checkbox in the thread details show/hide menu (#50033).
- Option/Alt+digit picks a pending-question answer while the answer box is focused (#37353); bare digits still type normally (#50222 stays dropped).
- iPhone: faster cold reopen (#51419, preload before screens mount, no SQLite schema DDL on reopen); "syncing" dims stale rows instead of a stale "Done".

## Upstream features visible after the 2026-12-11 catch-up

- The reviewed range is 617 commits, `e3798e71f5..1afc29bef5`.
- Voice settings use the upstream Advanced section while retaining the fork's reading, pace and microphone controls. The command palette keeps its `Ctrl+1` shortcut label.
- A scheduled task can run an optional gate script in its thread's worktree before dispatching a scheduled model run. Existing tasks run as before unless a script is set.

## Fork-sized test limits

- `apps/server/integration/WireTransferBenchmarkReport.integration.ts`: config-cold-open, config-late-discovery and settings-single-field-edit use ceilings calibrated from the fork's larger settings payload (Yan, 2026-12-06). Recalibrate the same way (measured +8% decoded, +15% remote wire) if the fork's settings grow.

## Fork features upstream now duplicates

- Antigravity limits: fork `apps/server/src/usage/AntigravityCliQuota.ts` vs upstream `apps/server/src/provider/antigravityUsageLimits.ts`. Both run the approved `agy usage --json`. When the fork CLI quota switch is enabled, it is the sole limits source for Antigravity on that host; the upstream profile reader is not run. Keep the fork reader and fingerprint merge (Yan, 2026-12-07). The terminal sign-in is not silently assigned to an agent profile.
