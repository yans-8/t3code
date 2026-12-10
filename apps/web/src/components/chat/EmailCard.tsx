import { part, plural, useGT } from "gt-react";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CopyIcon,
  ExternalLinkIcon,
  MailIcon,
  PaperclipIcon,
} from "lucide-react";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { use, useId, useState, Fragment, type KeyboardEvent, type ReactNode } from "react";
import { DirectEmailSendResult, type ScopedThreadRef } from "@t3tools/contracts";
import { emailBodyParts } from "@t3tools/client-runtime/personal/email-cards";
import { directEmailEnvelope } from "@t3tools/shared/superhumanReceipt";
import { mcpAppEnvironment } from "../../state/mcpApps";
import { useAtomCommand } from "../../state/use-atom-command";
import { turnItemDetailRevision } from "@t3tools/client-runtime/work-log/item-detail";
import { useTurnItemDetail } from "../../state/queries";
import {
  EmailSendCommands,
  SuperhumanReceipts,
  formatEmailReceiptTime,
  isApprovedEmailCommand,
  readEmailSendOutcome,
  receiptForEmail,
  hasPendingEmailSend,
  matchingDraftKey,
} from "./EmailSendOutcome";

import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Textarea } from "../ui/textarea";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { cn } from "~/lib/utils";
import {
  approveAllPrompt,
  approvePrompt,
  atlasRevisionPrompt,
  emailCardKey,
  isAtlasDraft,
  isEasternQuietHours,
  plainRevisionPrompt,
  sendPrompt,
  skipPrompt,
  type AtlasEmailDraft,
  type EmailCardState,
  type EmailDraft,
} from "./EmailCard.logic";
import { changedWords, EmailRevisions, emailRevision } from "./EmailRevisions";
import { findRevealRef } from "./markdownFindContext";

const EmailCardStates = Schema.Record(
  Schema.String,
  Schema.Literals(["approved", "skipped", "edit-sent", "sent"]),
);
const DirectEmailStates = Schema.Record(Schema.String, DirectEmailSendResult);
const NO_DIRECT_STATES: Readonly<Record<string, DirectEmailSendResult>> = {};
const NO_STATES: Readonly<Record<string, EmailCardState>> = {};

/** Per device: which email cards in a thread were already answered. */
export function emailCardStorageKey(threadKey: string): string {
  return `t3code:email-cards:v1:${threadKey}`;
}

function EmailField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-foreground">{children}</dd>
    </>
  );
}

function RevisionText({ previous, current }: { previous: string | undefined; current: string }) {
  if (previous === undefined || previous === current) return current;
  const change = changedWords(previous, current);
  return (
    <>
      {change.before}
      <mark className="rounded-sm bg-success/15 text-foreground">{change.added}</mark>
      {change.after}
    </>
  );
}

function EmailBody({ previous, current }: { previous?: string | undefined; current: string }) {
  const parts = emailBodyParts(current);
  const change =
    previous === undefined
      ? undefined
      : changedWords(
          emailBodyParts(previous)
            .map(({ text }) => text)
            .join(""),
          parts.map(({ text }) => text).join(""),
        );
  const highlightStart = change?.before.length ?? 0;
  const highlightEnd = highlightStart + (change?.added.length ?? 0);
  let offset = 0;

  return parts
    .filter(({ text }) => text.length > 0)
    .map(({ text, bold }) => {
      const key = offset;
      const start = Math.max(0, highlightStart - offset);
      const end = Math.min(text.length, highlightEnd - offset);
      offset += text.length;
      const content =
        start < end ? (
          <>
            {text.slice(0, start)}
            <mark className="rounded-sm bg-success/15 text-foreground">
              {text.slice(start, end)}
            </mark>
            {text.slice(end)}
          </>
        ) : (
          text
        );
      return bold ? <strong key={key}>{content}</strong> : <Fragment key={key}>{content}</Fragment>;
    });
}

export function EmailCard({
  draft,
  threadRef,
  storageKey,
  onSend,
  approveAllDrafts,
  onOpenLink,
}: {
  draft: EmailDraft;
  threadRef?: ScopedThreadRef | null | undefined;
  storageKey: string;
  /** Absent shows the card without actions, as where the viewer cannot send to the thread. */
  onSend: ((text: string) => Promise<void>) | undefined;
  /** Every Atlas draft in the message, set on the last one when the message holds two or more. */
  approveAllDrafts: ReadonlyArray<AtlasEmailDraft> | null;
  onOpenLink: (href: string) => void;
}) {
  const gt = useGT();
  const [states, setStates] = useLocalStorage(storageKey, NO_STATES, EmailCardStates);
  const [directStates, setDirectStates] = useLocalStorage(
    storageKey + ":direct",
    NO_DIRECT_STATES,
    DirectEmailStates,
  );
  const directSend = useAtomCommand(mcpAppEnvironment.directEmailSend, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<{ subject: string; body: string } | null>(null);
  const [detailsExpanded, setDetailsExpanded] = useState(false);
  const detailsId = useId();
  const [now, setNow] = useState(() => Date.now());
  const { copyToClipboard, isCopied } = useCopyToClipboard({ timeout: 1200 });
  const { threadUrl, sourceUrl } = draft;
  const key = emailCardKey(draft);
  const state = states[key];
  const direct = directEmailEnvelope(draft);
  const directState = directStates[key];
  const atlas = isAtlasDraft(draft) ? draft : null;
  const revisions = use(EmailRevisions);
  const { previous, superseded, ambiguousCode } = emailRevision(revisions, draft);
  const commands = use(EmailSendCommands);
  const receipts = use(SuperhumanReceipts);
  const execution =
    atlas === null || ambiguousCode
      ? undefined
      : commands.findLast(
          ({ item }) =>
            item.type === "command_execution" && isApprovedEmailCommand(item.input, atlas),
        );
  const command = execution?.item.type === "command_execution" ? execution.item : null;
  const detail = useTurnItemDetail(
    execution && command?.outputOmitted && threadRef
      ? {
          environmentId: threadRef.environmentId,
          threadId: execution.sourceThreadId,
          itemId: execution.sourceItemId,
          revision: turnItemDetailRevision(command),
        }
      : null,
  );
  const fetched = detail.data?.item;
  const evidenceOutcome =
    atlas === null
      ? receiptForEmail(receipts, draft)
      : readEmailSendOutcome(
          fetched?.type === "command_execution" ? fetched.output : command?.output,
          atlas,
        );
  const directOutcome =
    directState?.state === "sent"
      ? { state: "sent" as const }
      : directState?.state === "scheduled" && directState.scheduledFor
        ? { state: "scheduled" as const, date: new Date(directState.scheduledFor) }
        : null;
  const outcome = evidenceOutcome ?? directOutcome;
  const pendingSend = atlas === null && hasPendingEmailSend(receipts, draft);
  const confirmed = outcome?.state === "sent" || outcome?.state === "scheduled";
  const receiptItem = confirmed
    ? (command ?? receipts.evidence.get(matchingDraftKey(receipts, draft) ?? ""))
    : undefined;
  const detailsVisible = !confirmed || detailsExpanded;
  const detailsRevealRef = findRevealRef(() => setDetailsExpanded(true));
  const pendingAtlas = (approveAllDrafts ?? []).filter(
    (candidate) =>
      !emailRevision(revisions, candidate).superseded &&
      !emailRevision(revisions, candidate).ambiguousCode &&
      states[emailCardKey(candidate)] === undefined &&
      !commands.some(
        ({ item }) =>
          item.type === "command_execution" && isApprovedEmailCommand(item.input, candidate),
      ),
  );
  const quietHours = isEasternQuietHours(now);
  const disabled =
    busy ||
    superseded ||
    ambiguousCode ||
    pendingSend ||
    state !== undefined ||
    execution !== undefined ||
    directState !== undefined;
  const stateLabel = busy
    ? gt`Sending…`
    : outcome?.state === "scheduled"
      ? gt`Scheduled for ${{ time: formatEmailReceiptTime(outcome.date) }} ET`
      : outcome?.state === "sent"
        ? directState?.sentAt
          ? gt`Sent at ${{ time: formatEmailReceiptTime(new Date(directState.sentAt)) }} ET`
          : gt`Sent`
        : outcome?.state === "held"
          ? gt`Send held`
          : outcome?.state === "uncertain"
            ? gt`Check Superhuman`
            : directState?.state === "held"
              ? gt`Send held`
              : directState?.state === "pending" || directState?.state === "uncertain"
                ? gt`Check Superhuman`
                : superseded
                  ? gt`Superseded`
                  : ambiguousCode
                    ? gt`A new approval code is required`
                    : pendingSend ||
                        state === "approved" ||
                        state === "sent" ||
                        execution !== undefined
                      ? gt`Awaiting send confirmation`
                      : state === "skipped"
                        ? gt({ context: "email draft state" })`Skipped`
                        : state === "edit-sent"
                          ? gt({ context: "email draft state" })`Edit sent`
                          : null;

  const sendDirect = async (operation: "send" | "check") => {
    if (!threadRef || !direct || busy || !onSend) return;
    setBusy(true);
    setDirectStates((current) => ({ ...current, [key]: { state: "pending" } }));
    const result = await directSend({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId, ...direct, operation },
    });
    setDirectStates((current) => ({
      ...current,
      [key]:
        result._tag === "Success"
          ? result.value
          : {
              state: "uncertain",
              message: gt`The request was interrupted. Check Superhuman before retrying.`,
            },
    }));
    setBusy(false);
    setEditing(null);
  };

  const send = (prompt: string, next: EmailCardState, keys: ReadonlyArray<string>) => {
    if (!onSend || busy) return;
    setBusy(true);
    void onSend(prompt).then(
      () => {
        setBusy(false);
        setEditing(null);
        setStates((current) => {
          const updated = { ...current };
          for (const cardKey of keys) updated[cardKey] = next;
          return updated;
        });
      },
      (error: unknown) => {
        setBusy(false);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Could not send to the agent`,
            description: error instanceof Error ? error.message : gt`An error occurred.`,
          }),
        );
      },
    );
  };

  const reopen = () =>
    setStates((current) => {
      const updated = { ...current };
      delete updated[key];
      return updated;
    });

  const saveEdit = () => {
    if (editing === null) return;
    send(
      atlas ? atlasRevisionPrompt(atlas, editing) : plainRevisionPrompt(draft, editing),
      "edit-sent",
      [key],
    );
  };

  const handleEditKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (!busy) setEditing(null);
      return;
    }
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      event.stopPropagation();
      if (!busy) saveEdit();
    }
  };

  const copyLabel = isCopied ? gt`Copied` : gt`Copy email body`;

  return (
    <>
      <section
        dir="ltr"
        className={cn(
          "my-[0.65rem] overflow-hidden rounded-xl text-start leading-snug",
          detailsVisible
            ? "border border-border/70 bg-card shadow-xs/5 not-dark:bg-clip-padding"
            : "border border-border/50 bg-muted/40",
        )}
        aria-label={draft.title ?? (draft.subject || gt`Email draft`)}
        data-email-card={key}
      >
        <div
          className={cn(
            "flex flex-wrap items-center justify-between gap-x-2 py-1.5 pr-1.5 pl-3",
            detailsVisible && "border-b border-border/60",
          )}
          data-thread-find-ignore=""
        >
          <span className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-foreground">
            <MailIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="min-w-0">
              <span className="block truncate">
                {confirmed ? draft.subject : (draft.title ?? gt`Email draft`)}
              </span>
              {confirmed && draft.to.length > 0 ? (
                <span className="block truncate font-normal text-muted-foreground">
                  {draft.to.join(", ")}
                </span>
              ) : null}
            </span>
            {stateLabel ? (
              <Badge variant={confirmed ? "success" : "secondary"}>{stateLabel}</Badge>
            ) : null}
          </span>
          <span className="flex shrink-0 items-center gap-0.5">
            {detailsVisible && threadUrl ? (
              <Button
                type="button"
                variant="ghost-muted"
                size="xs"
                onClick={() => onOpenLink(threadUrl)}
              >
                <ExternalLinkIcon aria-hidden="true" />
                {gt`Open thread`}
              </Button>
            ) : null}
            {detailsVisible && sourceUrl ? (
              <Button
                type="button"
                variant="ghost-muted"
                size="xs"
                onClick={() => onOpenLink(sourceUrl)}
              >
                {gt({ context: "link to the message an email answers" })`Source`}
              </Button>
            ) : null}
            {detailsVisible ? (
              <SharedTooltipTrigger
                label={copyLabel}
                render={
                  <Button
                    type="button"
                    variant="ghost-muted"
                    size="icon-xs"
                    aria-label={copyLabel}
                    onClick={() =>
                      copyToClipboard(confirmed ? draft.body : (editing?.body ?? draft.body))
                    }
                  />
                }
              >
                {isCopied ? <CheckIcon className="size-3" /> : <CopyIcon className="size-3" />}
              </SharedTooltipTrigger>
            ) : null}
            {confirmed && directState?.threadId ? (
              <Button
                type="button"
                variant="ghost-muted"
                size="xs"
                onClick={() =>
                  onOpenLink(`https://mail.superhuman.com/deeplink/thread/${directState.threadId}`)
                }
              >
                <ExternalLinkIcon aria-hidden="true" />
                {gt`Open thread`}
              </Button>
            ) : null}
            {confirmed ? (
              <Button
                type="button"
                variant="ghost-muted"
                size="xs"
                aria-expanded={detailsVisible}
                aria-controls={detailsId}
                onClick={() => setDetailsExpanded(!detailsExpanded)}
              >
                {gt`View receipt`}
                <ChevronDownIcon aria-hidden="true" />
              </Button>
            ) : null}
          </span>
        </div>
        <div id={detailsId} ref={detailsRevealRef} hidden={!detailsVisible}>
          {confirmed && receiptItem && (
            <p className="px-3 pt-2 text-xs text-muted-foreground">
              {gt`Confirmed by ${{ source: receiptItem.type === "dynamic_tool" ? receiptItem.toolName : "send_approved.py" }} · ${{ time: formatEmailReceiptTime(DateTime.toDateUtc(receiptItem.updatedAt)) }}`}
            </p>
          )}
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 px-3 pt-2 text-xs">
            {draft.to.length > 0 ? (
              <EmailField label={gt({ context: "email recipients field" })`To`}>
                {draft.to.join(", ")}
              </EmailField>
            ) : null}
            {draft.cc.length > 0 ? (
              <EmailField label={gt({ context: "email carbon copy field" })`CC`}>
                {draft.cc.join(", ")}
              </EmailField>
            ) : null}
            {draft.bcc.length > 0 ? (
              <EmailField label={gt({ context: "email blind carbon copy field" })`BCC`}>
                {draft.bcc.join(", ")}
              </EmailField>
            ) : null}
            {editing === null || confirmed ? (
              <EmailField label={gt({ context: "email subject field" })`Subject`}>
                <span className="font-medium">
                  <RevisionText previous={previous?.subject} current={draft.subject} />
                </span>
              </EmailField>
            ) : null}
          </dl>
          {editing === null || confirmed ? (
            <div className="px-3 pt-2 pb-2.5 text-sm whitespace-pre-wrap text-foreground">
              <EmailBody previous={previous?.body} current={draft.body} />
            </div>
          ) : (
            <div className="flex flex-col gap-2 px-3 pt-2 pb-2.5" onKeyDown={handleEditKeyDown}>
              <Input
                size="sm"
                aria-label={gt({ context: "email subject field" })`Subject`}
                value={editing.subject}
                onChange={(event) => setEditing({ ...editing, subject: event.target.value })}
              />
              <Textarea
                aria-label={gt`Email body`}
                value={editing.body}
                onChange={(event) => setEditing({ ...editing, body: event.target.value })}
              />
            </div>
          )}
          {previous && detailsVisible && !editing && !confirmed ? (
            <details className="group/compare mx-3 mb-2 text-xs text-muted-foreground">
              <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded-sm py-0.5 text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                <ChevronRightIcon
                  aria-hidden="true"
                  className="size-3.5 shrink-0 transition-transform duration-150 group-open/compare:rotate-90"
                />
                <span>{gt`Compare with previous draft`}</span>
              </summary>
              <dl className="mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3">
                <EmailField label={gt({ context: "email recipients field" })`To`}>
                  {previous.to.join(", ")}
                </EmailField>
                <EmailField label={gt({ context: "email carbon copy field" })`CC`}>
                  {previous.cc.join(", ")}
                </EmailField>
                <EmailField label={gt({ context: "email blind carbon copy field" })`BCC`}>
                  {previous.bcc.join(", ")}
                </EmailField>
                <EmailField label={gt({ context: "email subject field" })`Subject`}>
                  {previous.subject}
                </EmailField>
                <EmailField label={gt`Attachments`}>{previous.attachments.join(", ")}</EmailField>
              </dl>
              <p className="whitespace-pre-wrap">
                <EmailBody current={previous.body} />
              </p>
            </details>
          ) : null}
          {draft.attachments.length > 0 ? (
            <ul className="flex flex-wrap gap-1.5 px-3 pb-2.5 text-xs text-muted-foreground">
              {draft.attachments.map((name) => (
                <li key={name} className="inline-flex items-center gap-1">
                  <PaperclipIcon aria-hidden="true" className="size-3" />
                  {name}
                </li>
              ))}
            </ul>
          ) : null}
          {directState?.message && !confirmed ? (
            <p className="px-3 pb-2 text-xs text-muted-foreground">{directState.message}</p>
          ) : null}
          {outcome && "reason" in outcome && outcome.reason ? (
            <p className="px-3 pb-2 text-xs text-muted-foreground">{outcome.reason}</p>
          ) : null}
        </div>
        {onSend && !confirmed ? (
          <div
            className="flex flex-wrap items-center gap-1.5 border-t border-border/60 px-3 py-2"
            role="toolbar"
            aria-label={gt`Email actions`}
            data-thread-find-ignore=""
            onPointerEnter={() => setNow(Date.now())}
            onFocus={() => setNow(Date.now())}
          >
            {editing !== null ? (
              <>
                <Button size="xs" disabled={busy} onClick={saveEdit}>
                  {gt({ context: "verb, sends an edited email draft" })`Save`}
                </Button>
                <Button size="xs" variant="ghost" disabled={busy} onClick={() => setEditing(null)}>
                  {gt`Cancel`}
                </Button>
              </>
            ) : (
              <>
                {atlas ? (
                  <Button
                    size="xs"
                    disabled={disabled}
                    onClick={() => send(approvePrompt(atlas), "approved", [key])}
                  >
                    {gt({ context: "verb, approves an email draft" })`Approve`}
                  </Button>
                ) : (
                  <Button
                    size="xs"
                    disabled={disabled}
                    onClick={() =>
                      direct !== null
                        ? void sendDirect("send")
                        : send(sendPrompt(draft), "sent", [key])
                    }
                  >
                    {quietHours ? gt`Schedule for 8:00 AM ET` : gt`Send in Superhuman`}
                  </Button>
                )}
                <Button
                  size="xs"
                  variant="outline"
                  disabled={disabled}
                  onClick={() => setEditing({ subject: draft.subject, body: draft.body })}
                >
                  {gt({ context: "verb, edits an email draft" })`Edit`}
                </Button>
                {atlas ? (
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={disabled}
                    onClick={() => send(skipPrompt(atlas), "skipped", [key])}
                  >
                    {gt({ context: "verb, skips an email draft for now" })`Skip`}
                  </Button>
                ) : null}
                {directState && !confirmed && direct !== null && !busy ? (
                  <Button size="xs" variant="outline" onClick={() => void sendDirect("check")}>
                    {gt`Check send status`}
                  </Button>
                ) : null}
                {directState?.state === "held" && direct !== null && !busy ? (
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => send(sendPrompt(draft), "sent", [key])}
                  >
                    {gt`Use agent workflow`}
                  </Button>
                ) : null}
                {outcome?.state === "held" && atlas ? (
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={busy || superseded || ambiguousCode}
                    onClick={() => send(approvePrompt(atlas), "approved", [key])}
                  >
                    {gt`Retry this email`}
                  </Button>
                ) : null}
                {state === "skipped" || state === "edit-sent" ? (
                  <Button size="xs" variant="ghost-muted" className="ms-auto" onClick={reopen}>
                    {gt({ context: "verb, re-enables an answered email draft" })`Reopen`}
                  </Button>
                ) : null}
              </>
            )}
          </div>
        ) : null}
      </section>
      {onSend && pendingAtlas.length >= 2 ? (
        <div
          className="my-[0.65rem] flex items-center justify-between gap-2 rounded-xl border border-border/70 bg-card px-3 py-2 text-xs text-muted-foreground shadow-xs/5 not-dark:bg-clip-padding"
          data-thread-find-ignore=""
        >
          <span>
            {gt`${plural(
              { count: pendingAtlas.length },
              {
                one: part`${{ count: pendingAtlas.length }} draft waiting for approval`,
                other: part`${{ count: pendingAtlas.length }} drafts waiting for approval`,
              },
            )}`}
          </span>
          <Button
            size="xs"
            disabled={busy}
            onClick={() =>
              send(approveAllPrompt(pendingAtlas), "approved", pendingAtlas.map(emailCardKey))
            }
          >
            {gt`Approve all (${{ count: pendingAtlas.length }})`}
          </Button>
        </div>
      ) : null}
    </>
  );
}
