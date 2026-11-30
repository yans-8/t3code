import type { ScopedThreadRef } from "@t3tools/contracts";

import type { ThreadNotificationTarget } from "./ThreadNotificationCoordinator.logic";

export type ThreadReviewRequest = {
  ref: ScopedThreadRef;
  mode: "peek" | "review";
  openThread?: (() => void) | undefined;
  target?: ThreadNotificationTarget | undefined;
};

const REVIEW_EVENT = "t3:thread-review";

export function requestThreadReview(request: ThreadReviewRequest): boolean {
  return !window.dispatchEvent(
    new CustomEvent(REVIEW_EVENT, { detail: request, cancelable: true }),
  );
}

export function listenForThreadReview(listener: (request: ThreadReviewRequest) => void) {
  const onReview = (event: Event) => {
    event.preventDefault();
    listener((event as CustomEvent<ThreadReviewRequest>).detail);
  };
  window.addEventListener(REVIEW_EVENT, onReview);
  return () => window.removeEventListener(REVIEW_EVENT, onReview);
}
