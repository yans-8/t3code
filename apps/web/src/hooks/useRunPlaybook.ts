import type { Playbook } from "@t3tools/contracts";
import { type AnyRouter, useRouter } from "@tanstack/react-router";
import { msg, useGT } from "gt-react";

import { toastManager } from "../components/ui/toast";
import { useComposerDraftStore } from "../composerDraftStore";
import { m } from "../i18n/messages";
import { resolveThreadActionProjectRef } from "../lib/chatThreadActions";
import { resolveModelPresetState } from "../modelPresets";
import { queuePlaybookLaunch } from "../playbookLaunchStore";
import {
  playbookLaunchMode,
  resolvePlaybookTarget,
} from "@t3tools/client-runtime/personal/playbooks";
import { deriveProviderInstanceEntries } from "../providerInstances";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readProjects, useProjects, useServerConfigs } from "../state/entities";
import { environmentServerConfigsAtom } from "../state/server";
import {
  createNewThreadHandler,
  readNewThreadContext,
  useHandleNewThread,
} from "./useHandleNewThread";

/** Opens a new thread the way Cmd-N does, then applies the playbook's preset and message. */
async function runPlaybook(router: AnyRouter, playbook: Playbook): Promise<void> {
  const handleNewThread = createNewThreadHandler(router);
  const configs = appAtomRegistry.get(environmentServerConfigsAtom);
  const target = resolvePlaybookTarget({
    playbook,
    projects: readProjects(),
    currentProjectRef: resolveThreadActionProjectRef(readNewThreadContext(router, handleNewThread)),
    presetsFor: (environmentId) => configs.get(environmentId)?.settings.modelPresets ?? [],
  });
  if (target.projectRef === null) {
    toastManager.add({
      type: "warning",
      title: m(msg`Add a project to run ${{ name: playbook.name }}`),
    });
    return;
  }
  const opened = await handleNewThread(target.projectRef, { prompt: playbook.message });
  if (opened === null) return;
  if (target.preset !== null) {
    const providers = configs.get(target.projectRef.environmentId)?.providers ?? [];
    const state = resolveModelPresetState({
      preset: target.preset,
      entries: deriveProviderInstanceEntries(providers),
    });
    if (state.kind === "ready") {
      useComposerDraftStore
        .getState()
        .setModelSelection(opened.draftId, target.preset.modelSelection, {
          explicit: true,
          replaceOptions: true,
        });
    } else {
      toastManager.add({
        type: "warning",
        title: m(msg`${{ name: playbook.name }} is using the current model`),
        description: state.reason,
      });
    }
  }
  queuePlaybookLaunch(opened.draftId, playbookLaunchMode(playbook));
}

export function useRunPlaybook() {
  const router = useRouter();
  return (playbook: Playbook) => runPlaybook(router, playbook);
}

export function usePlaybookDescription() {
  const gt = useGT();
  const projects = useProjects();
  const configs = useServerConfigs();
  const context = useHandleNewThread();
  const currentProjectRef = resolveThreadActionProjectRef({
    ...context,
    activeThread: context.activeThread ?? undefined,
  });
  return (playbook: Playbook) => {
    const target = resolvePlaybookTarget({
      playbook,
      projects,
      currentProjectRef,
      presetsFor: (id) => configs.get(id)?.settings.modelPresets ?? [],
    });
    const project = projects.find(
      (candidate) =>
        candidate.environmentId === target.projectRef?.environmentId &&
        candidate.id === target.projectRef.projectId,
    );
    return [
      project?.title ?? gt`No project`,
      target.preset?.name ?? gt`Default model`,
      playbookLaunchMode(playbook) === "send" ? gt`Runs immediately` : gt`Opens a draft`,
    ].join(" · ");
  };
}
