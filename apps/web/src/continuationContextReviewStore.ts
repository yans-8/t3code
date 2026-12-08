import type { ContinuationContextReview, ProjectId } from "@t3tools/contracts";
import { create } from "zustand";

export interface ReviewRequest {
  readonly review: ContinuationContextReview;
  readonly lockedChoices: ReadonlyArray<ProjectId> | null;
  readonly saving?: boolean;
  readonly error?: string | null;
  readonly save: (destinations: ReadonlyArray<ProjectId>) => Promise<string | null>;
}

export const useContextReview = create<{
  requests: Record<string, ReviewRequest | undefined>;
  openThreadKey: string | null;
}>(() => ({ requests: {}, openThreadKey: null }));

export function openContinuationContextReview(threadKey: string) {
  if (useContextReview.getState().requests[threadKey]) {
    useContextReview.setState({ openThreadKey: threadKey });
  }
}

export function closeContinuationContextReview() {
  useContextReview.setState({ openThreadKey: null });
}

export function queueContinuationContextReview(threadKey: string, request: ReviewRequest) {
  useContextReview.setState((state) => ({
    requests: { ...state.requests, [threadKey]: request },
  }));
}

export function clearContinuationContextReview(threadKey: string) {
  useContextReview.setState((state) => {
    const requests = { ...state.requests };
    delete requests[threadKey];
    return {
      requests,
      openThreadKey: state.openThreadKey === threadKey ? null : state.openThreadKey,
    };
  });
}
