import type { ProjectId } from "@t3tools/contracts";
import { msg, T, useGT } from "gt-react";
import { useState } from "react";
import { useContextReview, type ReviewRequest } from "../continuationContextReviewStore";
import { m } from "../i18n/messages";

import { Button } from "./ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "./ui/dialog";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/select";

export function ContinuationContextDialog() {
  const request = useContextReview((state) => state.request);
  return request ? <ReviewDialog key={request.targetThreadId} request={request} /> : null;
}

function ReviewDialog({ request }: { request: ReviewRequest }) {
  const gt = useGT();
  const { review, save } = request;
  const [choices, setChoices] = useState<ReadonlyArray<ProjectId | null>>(
    () =>
      request.lockedChoices ??
      review.updates.map((_, index) => review.recommendedDestinations?.[index] ?? null),
  );
  const [saving, setSaving] = useState(false);
  const [attempted, setAttempted] = useState(request.lockedChoices !== null);
  const [error, setError] = useState<string | null>(null);
  const assigned = choices.filter((choice) => choice !== null);
  const createsProject = review.destinations.some(
    (destination) => destination.createProject && assigned.includes(destination.projectId),
  );
  const close = () => useContextReview.setState({ request: null });
  const submit = async () => {
    setAttempted(true);
    setSaving(true);
    setError(null);
    const failure = await save(assigned).catch(() => m(msg("Could not save project context.")));
    if (failure === null) close();
    else setError(failure);
    setSaving(false);
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) close();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>
            <T>Review project updates</T>
          </DialogTitle>
          <DialogDescription>
            <T>Review the suggested projects before saving and archiving the original thread.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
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
                    <SelectTrigger
                      aria-label={gt("Project for update {number}", { number: index + 1 })}
                    >
                      <SelectValue>{selected?.title ?? gt("Choose a project")}</SelectValue>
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
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" disabled={saving} onClick={close}>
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
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
