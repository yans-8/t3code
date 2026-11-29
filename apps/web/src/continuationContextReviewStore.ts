import type { ContinuationContextReview, ProjectId, ThreadId } from "@t3tools/contracts";
import { create } from "zustand";

export interface ReviewRequest {
  readonly targetThreadId: ThreadId;
  readonly review: ContinuationContextReview;
  readonly lockedChoices: ReadonlyArray<ProjectId> | null;
  readonly save: (destinations: ReadonlyArray<ProjectId>) => Promise<string | null>;
}

export const useContextReview = create<{ request: ReviewRequest | null }>(() => ({
  request: null,
}));

export function openContinuationContextReview(request: ReviewRequest) {
  useContextReview.setState({ request });
}
