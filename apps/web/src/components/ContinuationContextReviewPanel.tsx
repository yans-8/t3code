import type { ProjectId } from "@t3tools/contracts";
import { msg, T, useGT } from "gt-react";
import { useState } from "react";
import {
  clearContinuationContextReview,
  closeContinuationContextReview,
  queueContinuationContextReview,
  useContextReview,
  type ReviewRequest,
} from "../continuationContextReviewStore";
import { m } from "../i18n/messages";

import { Button } from "./ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/select";

export function ContinuationContextReviewPanel({ threadKey }: { threadKey: string }) {
  const request = useContextReview((state) => state.requests[threadKey]);
  const open = useContextReview((state) => state.openThreadKey === threadKey);
  return request ? (
    <ReviewPanel key={threadKey} threadKey={threadKey} request={request} open={open} />
  ) : null;
}

function ReviewPanel({
  threadKey,
  request,
  open,
}: {
  threadKey: string;
  request: ReviewRequest;
  open: boolean;
}) {
  const gt = useGT();
  const { review, save } = request;
  const [choices, setChoices] = useState<ReadonlyArray<ProjectId | null>>(
    () =>
      request.lockedChoices ??
      review.updates.map((_, index) => review.recommendedDestinations?.[index] ?? null),
  );
  const { saving = false, error } = request;
  const attempted = request.lockedChoices !== null;
  const assigned = choices.filter((choice) => choice !== null);
  const createsProject = review.destinations.some(
    (destination) => destination.createProject && assigned.includes(destination.projectId),
  );
  const submit = async () => {
    queueContinuationContextReview(threadKey, {
      ...request,
      lockedChoices: assigned,
      saving: true,
      error: null,
    });
    const failure = await save(assigned).catch(() => m(msg("Could not save project context.")));
    if (failure === null) clearContinuationContextReview(threadKey);
    else
      queueContinuationContextReview(threadKey, {
        ...request,
        lockedChoices: assigned,
        saving: false,
        error: failure,
      });
  };

  if (!open) return null;
  return (
    <section className="mx-3 my-1 rounded-md border bg-background sm:mx-5">
      <h2 className="px-3 py-2 text-sm font-medium">
        <T>Review project updates</T>
      </h2>
      <div className="max-h-[45vh] overflow-y-auto px-3 pb-3">
        <p className="mb-3 text-xs text-muted-foreground">
          <T>Review the suggested projects before saving and archiving the original thread.</T>
        </p>
        <ol className="divide-y">
          {review.updates.map((update, index) => {
            const selected = review.destinations.find(
              ({ projectId }) => projectId === choices[index],
            );
            return (
              <li className="space-y-2 py-3 first:pt-0 last:pb-0" key={update}>
                <p className="text-sm wrap-break-word whitespace-pre-line">{update}</p>
                <Select
                  modal={false}
                  value={selected?.projectId ?? null}
                  disabled={attempted}
                  onValueChange={(value) =>
                    setChoices((current) =>
                      current.map((choice, row) => (row === index ? value : choice)),
                    )
                  }
                >
                  <SelectTrigger aria-label={gt`Project for update ${{ number: index + 1 }}`}>
                    <SelectValue>{selected?.title ?? gt`Choose a project`}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    {review.destinations.map((destination) => (
                      <SelectItem value={destination.projectId} key={destination.projectId}>
                        <span className="flex min-w-0 flex-col">
                          <span>{destination.title}</span>
                          <span className="truncate text-xs text-muted-foreground">
                            {destination.createProject ? (
                              <T>Create a new project</T>
                            ) : (
                              destination.path
                            )}
                          </span>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
                {selected && (
                  <p className="text-xs text-muted-foreground wrap-break-word">
                    {selected.createProject ? (
                      <T>T3 will create this project and save its context.</T>
                    ) : (
                      selected.path
                    )}
                  </p>
                )}
              </li>
            );
          })}
        </ol>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          <Button variant="outline" disabled={saving} onClick={closeContinuationContextReview}>
            <T>Review later</T>
          </Button>
          <Button
            disabled={saving || assigned.length !== choices.length}
            onClick={() => void submit()}
          >
            {saving ? (
              <T>Saving…</T>
            ) : attempted ? (
              <T>Retry save</T>
            ) : createsProject ? (
              <T>Create, save and archive</T>
            ) : (
              <T>Save and archive</T>
            )}
          </Button>
        </div>
      </div>
    </section>
  );
}
