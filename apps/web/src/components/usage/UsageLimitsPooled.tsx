import { ProviderDriverKind, type ServerProviderUsageWindow } from "@t3tools/contracts";
import {
  CHATGPT_USAGE_URL,
  collectHttpQuotaSources,
  collectLimitAccounts,
  collectLimitPools,
  collectSharedLogins,
  displayLimitWindows,
  type LimitAccount,
  type LimitPool,
  type LimitPoolMember,
  type LimitPoolWindow,
  paceRemainingPercent,
  usagePaceWindow,
  providersWithLimits,
  remainingPercent,
  geminiWeeklyCapacity,
  weeklyPlanCapacity,
  usageTrackWidth,
  type ResetCreditChoice,
} from "@t3tools/shared/usageLimits";
import { T, Var, useGT, useMessages, plural, part } from "gt-react";
import type { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { normalizeProviderAccentColor } from "@t3tools/client-runtime/state/provider-instance-display";
import {
  AlertTriangleIcon,
  ExternalLinkIcon,
  SlidersHorizontalIcon,
  TicketIcon,
  AlarmClockIcon,
} from "lucide-react";
import {
  createContext,
  type ReactNode,
  type RefObject,
  use,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { ensureLocalApi } from "../../localApi";
import { usePrimarySettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { formatRelativeTimeLabel, formatUpcomingTimestamp } from "../../timestampFormat";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { providerClients } from "../settings/providerDriverMeta";
import { RedactedSensitiveText } from "../settings/RedactedSensitiveText";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  Menu,
  MenuCheckboxItem,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { OpenAI } from "../Icons";
import { Alert, AlertTitle } from "../ui/alert";
import { Popover, PopoverCreateHandle, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { PaceIcon, ResetCreditDialog, barColor, usePaceMark, useResetCredit } from "./UsageLimits";
import {
  collectExternalUsageLinks,
  collectLimitNotices,
  cursorUsageWindowDetails,
  formatDuration,
  formatResetsIn,
  resetCreditChoices,
} from "@t3tools/shared/usageLimitsCopy";

import {
  capacityVerdict,
  codexAccountInitials,
  filterLimitPresentations,
  limitAccountKey,
  limitProviderKey,
  limitSourceKey,
  limitWindowKey,
  quotaGroupKey,
  quotaWindowKey,
  visiblePoolWindows,
  windowPace,
  type CapacityLimit,
  type LimitVisibilityItem,
} from "./usageLimitVisibility";

import {
  collectUsageResetDeadlines,
  nextBankedResetExpiry,
  upcomingBankedResetExpiry,
  upcomingGlobalReset,
} from "./usageResetDeadlines";
import { BAR_ROW, BarMeta, LIMIT_ROW, limitDay, limitWhen } from "./UsageBarMeta";
import { UsageResetWarnings } from "./UsageResetWarnings";

function accountInitials(email: string): string {
  const [local = "", domain = ""] = email.split("@");
  return `${local[0] ?? ""}${domain[0] ?? ""}`.toUpperCase() || "?";
}

function accountHue(email: string): number {
  let hash = 0;
  for (let index = 0; index < email.length; index += 1) {
    hash = (hash * 31 + email.charCodeAt(index)) | 0;
  }
  return Math.abs(hash) % 360;
}

function AccountChip({ email }: { readonly email: string }) {
  const hue = accountHue(email);
  const gt = useGT();
  return (
    <span
      role="img"
      aria-label={gt`Account ${{ initials: accountInitials(email) }}`}
      className="inline-flex size-4 shrink-0 items-center justify-center rounded-full text-2xs leading-none font-semibold"
      style={{
        backgroundColor: `light-dark(oklch(0.85 0.08 ${hue}), oklch(0.32 0.08 ${hue}))`,
        color: `light-dark(oklch(0.35 0.1 ${hue}), oklch(0.88 0.08 ${hue}))`,
      }}
    >
      {accountInitials(email)}
    </span>
  );
}

function AccountAvatar({
  account,
  className,
}: {
  readonly account: LimitAccount;
  readonly className?: string;
}) {
  if (account.redeem) {
    return (
      <ProviderInstanceIcon
        driverKind={account.driver}
        displayName={
          account.displayName ??
          providerClients.get(account.driver)?.label ??
          String(account.driver)
        }
        accentColor={account.accentColor}
        showBadge={Boolean(account.displayName)}
        indicatorBackground="var(--popover)"
        className={cn("size-5", className)}
        iconClassName="size-4 text-foreground/80"
      />
    );
  }
  return account.email ? <AccountChip email={account.email} /> : null;
}

function AccountName({
  account,
  className,
}: {
  readonly account: LimitAccount;
  readonly className?: string;
}) {
  if (account.displayName) return <span className={className}>{account.displayName}</span>;
  if (account.email) {
    return (
      <span className={cn("inline-flex min-w-0 items-center", className)}>
        <AccountChip email={account.email} />
      </span>
    );
  }
  return (
    <span className={className}>
      {providerClients.get(account.driver)?.label ?? String(account.driver)}
    </span>
  );
}

function Row({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3">
      <span className="text-muted-foreground">{label}</span>
      <span className="min-w-0 text-foreground tabular-nums">{children}</span>
    </div>
  );
}

function SegmentPopover({
  account,
  window,
  reset,
  now,
  redeem,
  onRedeem,
}: {
  readonly account: LimitAccount;
  readonly window: LimitPoolMember["window"];
  readonly reset: LimitPoolWindow["resets"][number] | undefined;
  readonly now: number;
  readonly redeem: ReturnType<typeof useResetCredit> | null;
  readonly onRedeem: (choice: ResetCreditChoice) => void;
}) {
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const gt = useGT();
  const m = useMessages();
  const remaining = remainingPercent(window);
  const pacingWindow = usagePaceWindow(account.driver, account.limits, window, now);
  const timeLeft = paceRemainingPercent(pacingWindow, now);
  const resetsIn = formatResetsIn(window, now, m, "in");
  const where =
    account.environments.length > 0
      ? account.environments.map((environment) => environment.label).join(", ")
      : account.sourceLabel;
  const choices =
    redeem && account.redeem && account.limits.resetCredits?.availableCount
      ? resetCreditChoices(account.limits.resetCredits, account.redeem.input, now, true, m)
      : [];
  return (
    <div className="flex w-72 max-w-[calc(100vw-3rem)] flex-col gap-2.5 text-xs">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="flex items-center gap-2 text-sm font-medium text-foreground">
          <AccountAvatar account={account} />
          <span className="truncate">
            {account.displayName ?? providerClients.get(account.driver)?.label ?? account.driver}
          </span>
        </span>
        {account.email ? (
          <RedactedSensitiveText
            value={account.email}
            ariaLabel={gt`Toggle account email visibility`}
            revealTooltip={gt`Click to reveal email`}
            hideTooltip={gt`Click to hide email`}
            className="w-fit"
          />
        ) : null}
      </div>
      <div className="flex flex-col gap-1 border-t border-border/60 pt-2.5">
        {account.plan ? (
          <Row label={gt({ context: "subscription plan" })`Plan`}>{account.plan}</Row>
        ) : null}
        {where ? (
          <Row
            label={
              account.environments.length > 0
                ? gt`Signed in`
                : gt({ context: "signed in through a source" })`Via`
            }
          >
            {where}
          </Row>
        ) : null}
      </div>
      <div className="flex flex-col gap-1 border-t border-border/60 pt-2.5">
        <Row label={gt({ context: "remaining usage" })`Left`}>{remaining}%</Row>
        {window.resetsAt ? (
          <Row label={gt`Auto refill`}>
            {formatUpcomingTimestamp(window.resetsAt, timestampFormat, now, undefined, m)}
            {resetsIn ? ` · ${resetsIn}` : ""}
          </Row>
        ) : null}
        {timeLeft !== null ? (
          <Row label={pacingWindow === window ? gt`Even pace` : gt`Pace to banked reset expiry`}>
            {gt`${{ timeLeft }}% left by now`}
          </Row>
        ) : null}
        {account.driver !== "codex" && reset && reset.restoresPercent > 0 ? (
          <Row label={gt({ context: "a reset credit restores part of the pool" })`Restores`}>
            {gt`+${{ percent: reset.restoresPercent }}% of pool`}
          </Row>
        ) : null}
      </div>
      {choices.length > 0 && redeem ? (
        <div className="flex flex-col gap-1.5 border-t border-border/60 pt-2.5 text-muted-foreground">
          <span className="font-medium text-foreground">
            <T>Banked resets</T>
          </span>
          {choices.map((choice) => (
            <span key={choice.key} className="flex items-center gap-3">
              <span className="tabular-nums">{choice.summary}</span>
              {choice.availableCount > 0 ? (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={redeem.busy || !redeem.canManageProviders}
                  className="ms-auto"
                  onClick={() => onRedeem(choice)}
                >
                  {redeem.busy ? gt`Using…` : choice.actionLabel}
                </Button>
              ) : null}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Every segment on the page shares one popover, so hovering or clicking another
 * segment moves it instead of opening a second one. The payload is the segment
 * it currently describes.
 */
type SegmentPayload = Omit<Parameters<typeof SegmentPopover>[0], "now" | "onRedeem">;
const SegmentPopoverContext = createContext<ReturnType<
  typeof PopoverCreateHandle<SegmentPayload>
> | null>(null);

function ActiveSegmentPopover({
  handle,
  actions,
  payload,
  pools,
  now,
}: {
  readonly handle: ReturnType<typeof PopoverCreateHandle<SegmentPayload>>;
  readonly actions: RefObject<PopoverPrimitive.Root.Actions | null>;
  readonly payload: SegmentPayload;
  readonly pools: readonly LimitPool[];
  readonly now: number;
}) {
  const available = pools.some((pool) =>
    pool.windows.some((window) =>
      window.members.some(
        (member) =>
          member.account.key === payload.account.key &&
          member.window.id === payload.window.id &&
          member.window.kind === payload.window.kind &&
          Boolean(member.account.redeem) === Boolean(payload.redeem),
      ),
    ),
  );
  // The trigger is gone, so the popup has nothing to anchor to: an exit transition would
  // slide it to the viewport origin. Unmount it outright, which also clears Base UI's
  // active-trigger bookkeeping so the segment can open again when it comes back.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes the popover handle and unmounts the Base UI popup before paint when its trigger is gone
  useLayoutEffect(() => {
    if (available) return;
    handle.close();
    actions.current?.unmount();
  }, [available, handle, actions]);
  return (
    <PopoverPopup side="top" sideOffset={6}>
      <SegmentPopover
        {...payload}
        now={now}
        onRedeem={(choice) => {
          handle.close();
          payload.redeem?.confirm(choice);
        }}
      />
    </PopoverPopup>
  );
}

/**
 * The confirm is a sibling of the popover, not a child: dialogs stack under
 * popovers, and the popover closes as the confirm opens.
 */
function PoolSegment({
  account,
  ...props
}: {
  readonly account: LimitAccount;
  readonly window: LimitPoolMember["window"];
  readonly reset: LimitPoolWindow["resets"][number] | undefined;
  readonly refillPercent: number;
  readonly color: string;
  readonly now: number;
  readonly index: number;
  readonly showAccountName: boolean;
  readonly accountCode?: string | undefined;
  readonly stacked?: boolean | undefined;
  readonly trackWidth?: `${number}%` | undefined;
}) {
  return account.redeem ? (
    <RedeemableSegment account={account} redeemAt={account.redeem} {...props} />
  ) : (
    <SegmentTriggers account={account} redeem={null} {...props} />
  );
}

function RedeemableSegment({
  redeemAt,
  ...props
}: Omit<Parameters<typeof SegmentTriggers>[0], "redeem"> & {
  readonly redeemAt: NonNullable<LimitAccount["redeem"]>;
}) {
  const redeem = useResetCredit(redeemAt.environmentId);
  const gt = useGT();
  return (
    <>
      <SegmentTriggers redeem={redeem} {...props} />
      <ResetCreditDialog
        open={redeem.confirming}
        onOpenChange={redeem.setConfirming}
        choice={redeem.choice}
        onConfirm={() => void redeem.redeem()}
        disabled={!redeem.canManageProviders}
      />
      {/* The popover closed before the confirm, so progress and the outcome need a home outside it. */}
      {redeem.busy || redeem.status ? (
        <span role="status" className="col-span-full text-xs text-muted-foreground">
          <AccountName account={props.account} className="font-medium text-foreground" />{" "}
          {redeem.busy ? gt`Using reset credit…` : redeem.status}
        </span>
      ) : null}
    </>
  );
}

function SegmentTriggers({
  account,
  window,
  reset,
  redeem,
  refillPercent,
  color,
  now,
  index,
  showAccountName,
  accountCode,
  stacked,
  trackWidth,
}: SegmentPayload & {
  readonly refillPercent: number;
  readonly color: string;
  readonly now: number;
  readonly index: number;
  readonly showAccountName: boolean;
  readonly accountCode?: string | undefined;
  readonly stacked?: boolean | undefined;
  readonly trackWidth?: `${number}%` | undefined;
}) {
  const popover = use(SegmentPopoverContext) ?? undefined;
  const payload: SegmentPayload = { account, window, reset, redeem };
  const remaining = remainingPercent(window);
  const pacingWindow = usagePaceWindow(account.driver, account.limits, window, now);
  const timeLeft = paceRemainingPercent(pacingWindow, now);
  const [segmentRef, paceMark] = usePaceMark(timeLeft);
  const m = useMessages();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const resetsIn = formatResetsIn(window, now, m);
  const refillIn = formatResetsIn(window, now, m, "refill");
  const credits = account.limits.resetCredits?.availableCount ?? 0;
  const firstExpiry = nextBankedResetExpiry(account.limits.resetCredits, now);
  const gt = useGT();
  const expiry = upcomingBankedResetExpiry(account.limits.resetCredits, now);
  const expiryLabel =
    expiry === null ? null : gt`Reset expires in ${{ duration: formatDuration(expiry - now, m) }}`;
  const globalReset =
    window.kind === "weekly"
      ? upcomingGlobalReset(account.limits.announcedWeeklyResetAt, window.resetsAt, now)
      : null;
  const globalLabel =
    globalReset === null
      ? null
      : gt`Global reset ${{
          when: new Date(globalReset).toLocaleString(undefined, {
            month: "short",
            day: "numeric",
            hour: "numeric",
            minute: "2-digit",
          }),
        }} · ${{ duration: formatDuration(globalReset - now, m) }} left`;
  const expiryTag =
    expiryLabel || globalLabel ? (
      <>
        {globalLabel ? (
          <span className="flex items-center gap-0.5 rounded-sm bg-warning/15 px-1.5 text-xs font-medium text-warning-foreground tabular-nums">
            <AlarmClockIcon className="size-3" aria-hidden />
            {globalLabel}
          </span>
        ) : null}
        {expiryLabel ? (
          <span className="flex shrink-0 items-center gap-0.5 rounded-sm bg-warning/15 px-1.5 text-xs font-medium whitespace-nowrap text-warning-foreground tabular-nums">
            <TicketIcon className="size-3" aria-hidden />
            {expiryLabel}
          </span>
        ) : null}
      </>
    ) : null;
  const segmentLabel = [
    gt`${{ name: account.displayName ?? (account.email ? accountInitials(account.email) : account.driver) }}: ${{ remaining }}% left`,
    resetsIn,
    expiryLabel,
    timeLeft === null
      ? null
      : pacingWindow === window
        ? gt`${{ timeLeft }}% of the window left`
        : gt`${{ timeLeft }}% pace to banked reset expiry`,
    credits
      ? gt`${plural(
          { count: credits },
          {
            one: part`${{ count: credits }} reset credit banked`,
            other: part`${{ count: credits }} reset credits banked`,
          },
        )}`
      : null,
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <>
      <PopoverTrigger
        handle={popover}
        payload={payload}
        openOnHover
        render={
          <button
            type="button"
            style={{ gridColumn: stacked ? 1 : index, gridRow: stacked ? index : 1 }}
            aria-label={segmentLabel}
            className={cn(
              "min-w-0 cursor-pointer rounded-md text-start outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background data-[popup-open]:ring-1 data-[popup-open]:ring-inset data-[popup-open]:ring-border",
              stacked ? BAR_ROW : "block",
            )}
          />
        }
      >
        <span className="relative block h-6 min-w-0">
          <span
            ref={segmentRef}
            data-testid="quota-track"
            aria-hidden
            style={{ ...paceMark?.gappedTrack, width: trackWidth }}
            className="absolute inset-y-0 left-0 w-full rounded-md bg-muted"
          >
            <span aria-hidden className="absolute inset-0 overflow-hidden rounded-md">
              {/* Clipped inside the rounded clip so the bar's own corners keep their antialiasing. */}
              <span className="absolute inset-0" style={paceMark?.gap}>
                <span
                  aria-hidden
                  className="absolute inset-y-0 left-0 rounded-md opacity-35"
                  style={{ width: `${remaining}%`, backgroundColor: color }}
                />
                {remaining < 100 && reset && refillPercent > 0 ? (
                  <span
                    aria-hidden
                    className="absolute inset-y-0 right-0 opacity-20"
                    style={{
                      width: `${Math.min(100 - remaining, refillPercent)}%`,
                      // A bare 45° gradient repeats every 5√2px, so some stripes rasterize thinner; a whole-pixel tile doesn't.
                      backgroundImage: `repeating-linear-gradient(135deg, transparent 0 1px, ${color} 1px 2px, transparent 2px 50%)`,
                      backgroundSize: "7px 7px",
                    }}
                  />
                ) : null}
              </span>
            </span>
            {paceMark ? (
              <span
                aria-hidden
                className="absolute inset-y-0.5 w-0.5 -translate-x-1/2 rounded-full bg-foreground"
                style={paceMark.tick}
              />
            ) : null}
          </span>
          <span
            aria-hidden
            className={cn(
              "absolute inset-0 flex items-center justify-center overflow-hidden rounded-md text-3xs leading-none font-semibold text-foreground/80 tabular-nums @2xl/pool:hidden",
              stacked && "hidden",
            )}
          >
            {index}
          </span>
          <span
            className={cn(
              "relative h-full min-w-0 items-center gap-1.5 overflow-hidden rounded-md px-2 text-xs",
              stacked ? "flex" : "hidden @2xl/pool:flex",
            )}
          >
            {showAccountName
              ? (accountCode ?? (
                  <AccountName
                    account={account}
                    className="min-w-0 truncate font-medium text-foreground"
                  />
                ))
              : null}
            {/* A single-account bar repeats the headline percentage. */}
            {showAccountName ? (
              <span className="shrink-0 font-semibold text-foreground tabular-nums">
                {remaining}%
              </span>
            ) : null}
            {/* Side-by-side segments have no room beside them, so their timing stays inside. */}
            {stacked ? null : expiryTag}
            {!stacked && (resetsIn || credits) ? (
              <span className="ms-auto flex min-w-0 items-center gap-1.5 overflow-hidden rounded-sm bg-background/85 px-1.5 py-0.5 text-xs whitespace-nowrap text-foreground tabular-nums">
                {refillIn ?? ""}
                {credits ? (
                  <>
                    {resetsIn ? (
                      <span aria-hidden className="text-muted-foreground">
                        ·
                      </span>
                    ) : null}
                    <span aria-hidden className="inline-flex items-center gap-0.5 font-semibold">
                      <TicketIcon className="size-3" aria-hidden />
                      {credits}
                    </span>
                  </>
                ) : null}
              </span>
            ) : null}
          </span>
        </span>
        {stacked ? (
          <BarMeta
            when={window.resetsAt ? limitWhen(window.resetsAt, now, timestampFormat) : null}
            countdown={refillIn}
          >
            {credits ? (
              <span aria-hidden className="inline-flex items-center gap-1 text-muted-foreground">
                <TicketIcon className="size-3" aria-hidden />
                <span className="font-semibold text-foreground">{credits}</span>
                {firstExpiry !== null && expiryLabel === null
                  ? gt`first expires ${{ date: limitDay(firstExpiry) }}`
                  : null}
              </span>
            ) : null}
            {expiryTag}
          </BarMeta>
        ) : null}
      </PopoverTrigger>
      {stacked ? null : (
        <LegendRow payload={payload} color={color} now={now} index={index} expiryTag={expiryTag} />
      )}
    </>
  );
}

function LegendRow({
  payload,
  color,
  now,
  index,
  expiryTag,
}: {
  readonly payload: SegmentPayload;
  readonly color: string;
  readonly now: number;
  readonly index: number;
  readonly expiryTag: ReactNode;
}) {
  const popover = use(SegmentPopoverContext) ?? undefined;
  const { account, window } = payload;
  const remaining = remainingPercent(window);
  const m = useMessages();
  const resetsIn = formatResetsIn(window, now, m, "refill");
  const credits = account.limits.resetCredits?.availableCount ?? 0;
  const gt = useGT();
  return (
    <PopoverTrigger
      handle={popover}
      payload={payload}
      style={{ gridColumn: "1 / -1", gridRow: index + 1 }}
      render={<Button variant="ghost" size="compact" />}
      className="min-w-0 @2xl/pool:hidden"
    >
      <span className="relative inline-flex size-4 shrink-0 items-center justify-center rounded-sm text-xs leading-none font-semibold text-foreground/80 tabular-nums">
        <span
          aria-hidden
          className="absolute inset-0 rounded-sm opacity-35"
          style={{ backgroundColor: color }}
        />
        <span className="sr-only">{`${gt`Segment`} `}</span>
        <span className="relative">{index}</span>
      </span>
      <AccountName account={account} className="min-w-0 truncate font-medium text-foreground" />
      <span className="shrink-0 font-semibold text-foreground tabular-nums">{remaining}%</span>
      {expiryTag}
      <span className="ms-auto flex min-w-0 items-center gap-1.5 overflow-hidden text-xs text-muted-foreground tabular-nums">
        {resetsIn ?? ""}
        {credits ? (
          <>
            {resetsIn ? <span aria-hidden>·</span> : null}
            <span
              aria-hidden
              className="inline-flex items-center gap-0.5 font-semibold text-foreground"
            >
              <TicketIcon className="size-3" aria-hidden />
              {credits}
            </span>
            <span className="sr-only">
              {gt`${plural(
                { count: credits },
                {
                  one: part`${{ count: credits }} reset credit banked`,
                  other: part`${{ count: credits }} reset credits banked`,
                },
              )}`}
            </span>
          </>
        ) : null}
      </span>
    </PopoverTrigger>
  );
}

const ANTIGRAVITY_DRIVER = ProviderDriverKind.make("antigravity");

function PoolBar({
  pool,
  maxWeeklyCapacity,
  color,
  now,
  accountCodes,
}: {
  readonly maxWeeklyCapacity: number;
  readonly pool: LimitPoolWindow;
  readonly color: string;
  readonly now: number;
  readonly accountCodes?: ReadonlyMap<string, string> | undefined;
}) {
  const restores = new Map(pool.resets.map((reset) => [reset.member.account.key, reset]));
  const stacked =
    accountCodes !== undefined ||
    pool.columns.length === 1 ||
    pool.members.some(({ account, window }) => weeklyPlanCapacity(account, window) > 0);
  const gt = useGT();
  return (
    <div className="@container/pool min-w-0">
      <div
        className="grid gap-x-1 gap-y-1"
        style={{
          gridTemplateColumns: stacked
            ? "minmax(0, 1fr)"
            : `repeat(${pool.columns.length}, minmax(0, 1fr))`,
        }}
      >
        {pool.columns.map((member, position) =>
          member.window ? (
            <PoolSegment
              key={member.account.key}
              account={member.account}
              window={member.window}
              reset={restores.get(member.account.key)}
              refillPercent={member.refillPercent}
              color={normalizeProviderAccentColor(member.account.accentColor) ?? color}
              now={now}
              index={position + 1}
              showAccountName={pool.columns.length > 1 || accountCodes !== undefined}
              accountCode={
                member.account.displayName ? undefined : accountCodes?.get(member.account.key)
              }
              trackWidth={usageTrackWidth(
                weeklyPlanCapacity(member.account, member.window),
                maxWeeklyCapacity,
              )}
              stacked={stacked}
            />
          ) : pool.kind === "monthly" && member.account.limits.zeroSpendCap ? (
            <div
              key={member.account.key}
              style={{
                gridColumn: stacked ? 1 : position + 1,
                gridRow: stacked ? position + 1 : 1,
              }}
              className="flex h-6 min-w-0 items-center justify-center gap-1.5 overflow-hidden rounded-md border border-dashed border-border px-2 text-xs whitespace-nowrap text-muted-foreground @2xl/pool:h-8 @2xl/pool:justify-start"
            >
              <AccountName
                account={member.account}
                className="hidden min-w-0 truncate @2xl/pool:inline-flex"
              />
              {gt`$0 cap`}
            </div>
          ) : null,
        )}
      </div>
    </div>
  );
}

function PoolWindowCard({
  pool,
  maxWeeklyCapacity,
  color,
  now,
  label,
  description,
  accountCodes,
  separateAccounts,
}: {
  readonly maxWeeklyCapacity: number;
  readonly pool: LimitPoolWindow;
  readonly color: string;
  readonly now: number;
  readonly description?: string | undefined;
  readonly label?: string | null | undefined;
  readonly accountCodes?: ReadonlyMap<string, string> | undefined;
  readonly separateAccounts: boolean;
}) {
  const m = useMessages();
  const nextRefill = pool.resets.find((reset) => reset.at > now && reset.restoresPercent > 0);
  return (
    <LimitWindowRow
      label={label === null ? null : (label ?? pool.label)}
      description={description}
      remaining={separateAccounts ? null : pool.remainingPercent}
      pace={separateAccounts ? null : pool.pace}
      detail={
        !separateAccounts && nextRefill && pool.columns.length > 1 ? (
          <T context="usage limit refill">
            <span className="font-medium text-foreground">
              ↻ +<Var>{nextRefill.restoresPercent}</Var>%
            </span>{" "}
            in <Var>{formatDuration(nextRefill.at - now, m)}</Var>
          </T>
        ) : null
      }
    >
      <PoolBar
        maxWeeklyCapacity={maxWeeklyCapacity}
        pool={pool}
        color={color}
        now={now}
        accountCodes={accountCodes}
      />
    </LimitWindowRow>
  );
}

function QuotaMeter({
  group,
  trackWidth,
  window,
  now,
}: {
  readonly group: string;
  readonly trackWidth: `${number}%`;
  readonly window: ServerProviderUsageWindow;
  readonly now: number;
}) {
  const gt = useGT();
  const remaining = remainingPercent(window);
  const [barRef, paceMark] = usePaceMark(windowPace(window, now));
  return (
    <div
      ref={barRef}
      role="meter"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={remaining}
      aria-label={gt`${{ group }} ${{ window: window.label }} quota remaining`}
      className="relative h-6 min-w-0 rounded-md bg-muted"
      style={{ ...paceMark?.gappedTrack, width: trackWidth }}
    >
      <div aria-hidden className="absolute inset-0 overflow-hidden rounded-md">
        <div className="absolute inset-0" style={paceMark?.gap}>
          <div
            className="absolute inset-y-0 left-0 rounded-md opacity-35"
            style={{ width: `${remaining}%`, backgroundColor: barColor(ANTIGRAVITY_DRIVER) }}
          />
        </div>
      </div>
      {paceMark ? (
        <span
          aria-hidden
          className="absolute inset-y-0.5 w-0.5 -translate-x-1/2 rounded-full bg-foreground"
          style={paceMark.tick}
        />
      ) : null}
    </div>
  );
}

function LimitWindowRow({
  label,
  description,
  remaining,
  pace,
  detail,
  children,
}: {
  readonly label: string | null;
  readonly description?: string | undefined;
  readonly remaining: number | null;
  readonly pace?: Parameters<typeof PaceIcon>[0]["pace"] | null;
  readonly detail?: ReactNode;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  return (
    <div className={LIMIT_ROW}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
        {label && description ? (
          <SharedTooltipTrigger render={<span className="font-medium" />} label={description}>
            {label}
          </SharedTooltipTrigger>
        ) : label ? (
          <span className="font-medium">{label}</span>
        ) : null}
        {remaining !== null ? (
          <span className="font-semibold tabular-nums">{gt`${{ remaining }}% left`}</span>
        ) : null}
        {pace ? <PaceIcon pace={pace} /> : null}
        {detail ? <span className="text-muted-foreground tabular-nums">{detail}</span> : null}
      </div>
      {children}
    </div>
  );
}

function LimitCheckedTime({
  checkedAt,
  now,
}: {
  readonly checkedAt: string;
  readonly now: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const time = formatRelativeTimeLabel(checkedAt, now, m);
  return (
    <time dateTime={checkedAt} className="text-xs text-muted-foreground">
      {gt`Checked ${{ time }}`}
    </time>
  );
}

function LimitServiceHeading({
  driver,
  label,
  checkedAt,
  now,
}: {
  readonly driver: ProviderDriverKind;
  readonly label: string;
  readonly checkedAt?: string | undefined;
  readonly now: number;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 pb-1.5">
      <h2 className="flex items-center gap-2 text-sm font-medium">
        <ProviderInstanceIcon
          driverKind={driver}
          displayName={label}
          indicatorBackground="var(--background)"
          className="size-5"
          iconClassName="size-4 text-foreground/80"
        />
        {label}
      </h2>
      {checkedAt ? <LimitCheckedTime checkedAt={checkedAt} now={now} /> : null}
    </div>
  );
}

function PoolSection({
  pool,
  maxWeeklyCapacity,
  now,
  accountCodes,
}: {
  readonly maxWeeklyCapacity: number;
  readonly pool: LimitPool;
  readonly now: number;
  readonly accountCodes: ReadonlyMap<string, string>;
}) {
  const color = barColor(pool.driver);
  const label = providerClients.get(pool.driver)?.label ?? String(pool.driver);
  const m = useMessages();
  return (
    <section>
      <LimitServiceHeading
        driver={pool.driver}
        label={label}
        checkedAt={pool.accounts
          .map((account) => account.limits.checkedAt)
          .sort()
          .at(-1)}
        now={now}
      />
      {pool.windows.map((window) => {
        const details =
          pool.driver === "cursor" ? cursorUsageWindowDetails(window.id, pool, m) : undefined;
        return (
          <PoolWindowCard
            key={`${window.kind}:${window.id}`}
            pool={window}
            maxWeeklyCapacity={maxWeeklyCapacity}
            color={color}
            now={now}
            label={details?.label}
            description={details?.description}
            separateAccounts={pool.driver === "codex"}
            accountCodes={
              pool.driver === "codex" && accountCodes.size > 1 ? accountCodes : undefined
            }
          />
        );
      })}
    </section>
  );
}

export function UsageLimitsPooled({
  presentations,
  now,
  hiddenLimits,
  onHiddenLimitsChange,
  showSpare = true,
  inlineAlerts = true,
  part = "all",
}: {
  /**
   * "details" renders only the Codex and Claude limit bars and the Visible limits menu, for Plan
   * details; "summary" renders everything else (Antigravity, usage links, notices).
   */
  readonly part?: "all" | "summary" | "details" | undefined;
  /** Off when the page already recommends an account by capacity. */
  readonly showSpare?: boolean | undefined;
  /** Off when the page shows its own capacity alerts and keeps shared-login warnings in Plan details. */
  readonly inlineAlerts?: boolean | undefined;
  readonly hiddenLimits?: readonly string[] | undefined;
  readonly onHiddenLimitsChange?: (keys: readonly string[]) => void;
  readonly presentations: Parameters<typeof collectLimitAccounts>[0];
  readonly now: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const [segmentPopover] = useState(() => PopoverCreateHandle<SegmentPayload>());
  const segmentPopoverActions = useRef<PopoverPrimitive.Root.Actions | null>(null);
  const hidden = new Set(hiddenLimits);
  const rawAccounts = collectLimitAccounts(presentations);
  const rawPools = collectLimitPools(rawAccounts, now);
  const rawQuota = collectHttpQuotaSources(presentations);
  const accountCodes = codexAccountInitials(
    rawAccounts.filter((account) => account.driver === "codex"),
  );
  const options = new Map<string, LimitVisibilityItem>();
  for (const { serverConfig } of presentations.values()) {
    for (const { driver } of providersWithLimits(serverConfig?.providers ?? [])) {
      const key = limitProviderKey(driver);
      options.set(key, { key, label: providerClients.get(driver)?.label ?? driver });
    }
  }
  for (const pool of rawPools) {
    const key = limitProviderKey(pool.driver);
    options.set(key, {
      key,
      label: providerClients.get(pool.driver)?.label ?? pool.driver,
      children: [
        ...(pool.accounts.length < 2 && !hidden.has(limitAccountKey(pool.accounts[0]!))
          ? []
          : pool.accounts.map((account) => ({
              key: limitAccountKey(account),
              label:
                account.displayName ??
                accountCodes.get(account.key) ??
                options.get(key)?.label ??
                pool.driver,
            }))),
        // A lone window (Codex Pro is weekly only) is already covered by the provider switch.
        ...displayLimitWindows(pool)
          .filter(
            (window, _, windows) =>
              windows.length > 1 || hidden.has(limitWindowKey(pool.driver, window)),
          )
          .map((window) => ({
            key: limitWindowKey(pool.driver, window),
            label:
              pool.driver === "cursor"
                ? (cursorUsageWindowDetails(window.id, pool, m)?.label ?? window.label)
                : window.label,
          })),
      ],
    });
  }
  for (const source of rawQuota) {
    const sourceKey = limitSourceKey(source.key);
    const quotaOption = {
      key: sourceKey,
      label: source.label,
      children: (source.quotaAccounts ?? []).map((account) => ({
        key: quotaGroupKey(source, account.id),
        label: account.label,
        children: account.windows.map((window) => ({
          key: quotaWindowKey(source, account.id, window.id),
          label: window.label,
        })),
      })),
    };
    if (source.kind === "agy") {
      const key = limitProviderKey(ANTIGRAVITY_DRIVER);
      const current = options.get(key);
      options.set(key, {
        key,
        label: current?.label ?? "Antigravity",
        children: [
          ...(current?.children ?? []),
          source.label === "Antigravity" ? { ...quotaOption, label: gt`Models` } : quotaOption,
        ],
      });
    } else {
      options.set(sourceKey, quotaOption);
    }
  }
  const visiblePresentations =
    hidden.size === 0
      ? presentations
      : filterLimitPresentations(
          presentations,
          (driver) => !hidden.has(limitProviderKey(driver)),
          (environmentId, sourceId, kind) =>
            !hidden.has(limitSourceKey(`${environmentId}:${sourceId}`)) &&
            (kind !== "agy" || !hidden.has("provider:antigravity")),
        );
  const visibleAccounts = rawAccounts.filter(
    (account) =>
      !hidden.has(limitProviderKey(account.driver)) && !hidden.has(limitAccountKey(account)),
  );
  const pools = (
    visibleAccounts.length === rawAccounts.length
      ? rawPools
      : collectLimitPools(visibleAccounts, now)
  )
    .map((pool) => ({ ...pool, windows: visiblePoolWindows(pool, hidden) }))
    .filter((pool) => pool.windows.length > 0);
  const quotaSources = (
    visiblePresentations === presentations
      ? rawQuota
      : collectHttpQuotaSources(visiblePresentations)
  ).flatMap((source) => {
    const quotaAccounts = (source.quotaAccounts ?? []).flatMap((account) => {
      if (hidden.has(quotaGroupKey(source, account.id))) return [];
      const windows = account.windows.filter(
        (window) => !hidden.has(quotaWindowKey(source, account.id, window.id)),
      );
      return windows.length ? [{ ...account, windows }] : [];
    });
    return quotaAccounts.length ? [{ ...source, quotaAccounts }] : [];
  });
  const maxWeeklyCapacity = Math.max(
    0,
    ...pools.flatMap((pool) =>
      pool.windows.flatMap((window) =>
        window.members.map((member) => weeklyPlanCapacity(member.account, member.window)),
      ),
    ),
  );
  const notices = collectLimitNotices(visiblePresentations, m);
  const externalLinks = collectExternalUsageLinks(visiblePresentations, m);
  const capacity = new Map<string, CapacityLimit>();
  for (const pool of pools) {
    const provider = providerClients.get(pool.driver)?.label ?? pool.driver;
    for (const window of pool.windows) {
      for (const { account, window: allowance } of window.members) {
        const key =
          pool.driver === "codex" ? limitAccountKey(account) : limitWindowKey(pool.driver, window);
        const existing = capacity.get(key);
        if (existing && (allowance.kind !== "weekly" || existing.window.kind === "weekly"))
          continue;
        capacity.set(key, {
          key,
          label:
            pool.driver === "codex"
              ? `${provider} ${account.displayName ?? accountCodes.get(account.key) ?? ""}`.trim()
              : `${provider} · ${window.label}`,
          window: usagePaceWindow(account.driver, account.limits, allowance, now),
        });
      }
    }
  }
  for (const source of quotaSources) {
    for (const account of source.quotaAccounts) {
      const window =
        account.windows.find((window) => window.kind === "weekly") ?? account.windows[0];
      if (window) {
        const key = quotaGroupKey(source, account.id);
        capacity.set(key, { key, label: account.label, window });
      }
    }
  }
  const verdict = capacityVerdict([...capacity.values()], now);
  const expiringResets = visibleAccounts.flatMap((account) => {
    const at = upcomingBankedResetExpiry(account.limits.resetCredits, now);
    const name =
      account.displayName ?? providerClients.get(account.driver)?.label ?? account.driver;
    return at === null ? [] : [gt`${{ name }} banked reset, ${{ date: limitDay(at) }}`];
  });

  const summary = part !== "details";
  return (
    <div className="flex flex-col gap-4">
      {summary && inlineAlerts ? (
        <>
          <UsageResetWarnings
            deadlines={collectUsageResetDeadlines(
              visibleAccounts,
              quotaSources,
              (account, window) => !hidden.has(limitWindowKey(account.driver, window)),
            )}
          />
          <SharedLoginWarnings presentations={presentations} />
        </>
      ) : null}
      {summary && showSpare ? (
        <CapacitySummary verdict={verdict} expiring={expiringResets} now={now} />
      ) : null}
      {summary &&
      pools.length === 0 &&
      notices.length === 0 &&
      externalLinks.length === 0 &&
      quotaSources.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {hidden.size > 0 && options.size > 0
            ? gt`No limits are visible. Use Visible limits to show them.`
            : gt`No provider on the selected environments reports subscription limits.`}
        </p>
      ) : null}
      {(summary ? quotaSources : []).map((source) => (
        <section key={source.key}>
          <LimitServiceHeading
            driver={ANTIGRAVITY_DRIVER}
            label={source.label}
            checkedAt={source.checkedAt}
            now={now}
          />
          {source.quotaAccounts.map((account) => (
            <div key={account.id} className="border-t border-border/60 pt-1.5 pb-0.5">
              <h3 className="text-xs font-medium">{account.label}</h3>
              <div className="[&>div:first-child]:border-t-0">
                {account.windows.map((window) => {
                  const remaining = remainingPercent(window);
                  const reset = formatResetsIn(window, now, m, "refill");
                  return (
                    <LimitWindowRow key={window.id} label={window.label} remaining={remaining}>
                      <div className="@container/pool min-w-0">
                        <div className={BAR_ROW}>
                          <QuotaMeter
                            group={account.label}
                            trackWidth={usageTrackWidth(
                              geminiWeeklyCapacity(source.kind, account.id, window.kind),
                              maxWeeklyCapacity,
                            )}
                            window={window}
                            now={now}
                          />
                          <BarMeta
                            when={
                              window.resetsAt
                                ? limitWhen(window.resetsAt, now, timestampFormat)
                                : null
                            }
                            countdown={reset}
                          />
                        </div>
                      </div>
                    </LimitWindowRow>
                  );
                })}
              </div>
            </div>
          ))}
        </section>
      ))}
      {part !== "summary" ? (
        <>
          <SegmentPopoverContext value={segmentPopover}>
            {pools.map((pool) => (
              <PoolSection
                key={pool.driver}
                maxWeeklyCapacity={maxWeeklyCapacity}
                pool={pool}
                now={now}
                accountCodes={accountCodes}
              />
            ))}
          </SegmentPopoverContext>
          <Popover handle={segmentPopover} actionsRef={segmentPopoverActions}>
            {({ payload }) =>
              payload ? (
                <ActiveSegmentPopover
                  handle={segmentPopover}
                  actions={segmentPopoverActions}
                  payload={payload}
                  pools={pools}
                  now={now}
                />
              ) : null
            }
          </Popover>
        </>
      ) : null}
      {(summary ? externalLinks : []).map((link) => {
        const checkedAt = [...visiblePresentations.values()]
          .flatMap(({ serverConfig }) =>
            providersWithLimits(serverConfig?.providers ?? []).flatMap((provider) =>
              provider.driver === link.driver &&
              provider.usageLimits?.externalUsage?.url === link.url &&
              provider.auth.status === "authenticated"
                ? [provider.usageLimits.checkedAt]
                : [],
            ),
          )
          .sort()
          .at(-1);
        return (
          <section
            key={`${link.driver}:${link.url}`}
            className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-border/60 pt-2"
          >
            <div className="flex min-w-0 flex-1 items-center gap-3">
              {link.url === CHATGPT_USAGE_URL ? (
                <OpenAI className="size-5 shrink-0" aria-hidden="true" />
              ) : null}
              <div className="min-w-0 space-y-1">
                <h2 className="text-sm font-medium">{link.label}</h2>
                <p className="text-xs break-words text-muted-foreground">
                  {link.accounts.join(", ")}
                </p>
                {link.url === CHATGPT_USAGE_URL ? (
                  <p className="text-xs text-muted-foreground">
                    <T>View usage in ChatGPT with your connected account.</T>
                  </p>
                ) : link.message ? (
                  <p className="max-w-xl text-xs text-muted-foreground">{link.message}</p>
                ) : null}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {checkedAt ? <LimitCheckedTime checkedAt={checkedAt} now={now} /> : null}
              <Button
                variant="ghost-muted"
                size="xs"
                onClick={() => void ensureLocalApi().shell.openExternal(link.url)}
              >
                {gt`Manage usage`}
                <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
              </Button>
            </div>
          </section>
        );
      })}
      {summary ? <LimitNotices notices={notices} /> : null}
      {part !== "summary" && onHiddenLimitsChange && options.size > 0 ? (
        <div className="flex justify-end">
          <LimitVisibilityMenu
            options={[...options.values()]}
            hidden={hidden}
            onChange={onHiddenLimitsChange}
          />
        </div>
      ) : null}
    </div>
  );
}

export function SharedLoginWarnings({
  presentations,
}: {
  readonly presentations: Parameters<typeof collectSharedLogins>[0];
}) {
  const gt = useGT();
  return collectSharedLogins(presentations).map((login) => (
    <Alert key={login.key} variant="warning" controlAlignment="first-line">
      <AlertTriangleIcon />
      <AlertTitle>
        {gt`${{ names: login.names.join(", ") }} are signed into the same account on ${{ environment: login.environmentLabel }}, so their limits show as one row.`}
      </AlertTitle>
    </Alert>
  ));
}

function LimitVisibilityMenu({
  options,
  hidden,
  onChange,
}: {
  readonly options: readonly LimitVisibilityItem[];
  readonly hidden: ReadonlySet<string>;
  readonly onChange: (keys: readonly string[]) => void;
}) {
  const gt = useGT();
  const renderOptions = (
    items: readonly LimitVisibilityItem[],
    depth: number,
    ancestorVisible = true,
  ): ReactNode =>
    items.map((item) => (
      <div key={item.key}>
        <MenuCheckboxItem
          checked={!hidden.has(item.key)}
          disabled={!ancestorVisible}
          closeOnClick={false}
          onCheckedChange={(checked) =>
            onChange(
              checked ? [...hidden].filter((key) => key !== item.key) : [...hidden, item.key],
            )
          }
        >
          <span className={depth === 0 ? "font-medium" : "text-muted-foreground"}>
            {item.label}
          </span>
        </MenuCheckboxItem>
        {item.children?.length ? (
          <div className="ms-3 border-s ps-1" role="group" aria-label={item.label}>
            {renderOptions(item.children, depth + 1, ancestorVisible && !hidden.has(item.key))}
          </div>
        ) : null}
      </div>
    ));

  return (
    <Menu>
      <MenuTrigger render={<Button variant="outline" size="sm" />}>
        <SlidersHorizontalIcon aria-hidden />
        {gt`Visible limits`}
      </MenuTrigger>
      <MenuPopup align="end" className="max-h-[min(65vh,30rem)] w-72 overflow-y-auto">
        <MenuItem onClick={() => onChange([])} disabled={hidden.size === 0}>
          {gt`Show all limits`}
        </MenuItem>
        <MenuSeparator />
        {renderOptions(options, 0)}
      </MenuPopup>
    </Menu>
  );
}

function CapacitySummary({
  verdict,
  expiring,
  now,
}: {
  readonly verdict: ReturnType<typeof capacityVerdict>;
  readonly expiring: readonly string[];
  readonly now: number;
}) {
  const m = useMessages();
  const gt = useGT();
  if (!verdict.spare.length && !verdict.watch.length && !expiring.length) return null;
  const describe = (limits: typeof verdict.spare) =>
    limits.map((limit) => (
      <span key={limit.key} className="inline-flex flex-wrap items-baseline gap-x-1.5">
        <span>{limit.label}</span>
        <span className="text-muted-foreground tabular-nums">
          {limit.spare !== null && limit.spare > 0
            ? gt`${{ percent: limit.spare }}% spare`
            : gt`${{ remaining: limit.remaining }}% left`}
        </span>
        {limit.window.resetsAt ? (
          <span className="text-muted-foreground">
            {formatResetsIn(limit.window, now, m, "in")}
          </span>
        ) : null}
      </span>
    ));
  const row = (label: string, tone: string, items: ReactNode) => (
    <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
      <h2 className={cn("w-24 shrink-0 text-sm font-medium", tone)}>{label}</h2>
      {items}
    </div>
  );
  return (
    <section className="flex flex-col gap-1 rounded-lg border border-border/60 px-3 py-2 text-xs">
      {verdict.spare.length
        ? row(gt`Spare to use`, "text-success-foreground", describe(verdict.spare))
        : null}
      {expiring.length
        ? row(
            gt`Expiring soon`,
            "text-warning-foreground",
            expiring.map((item) => <span key={item}>{item}</span>),
          )
        : null}
      {verdict.watch.length
        ? row(gt`Watch`, "text-warning-foreground", describe(verdict.watch))
        : null}
    </section>
  );
}

function LimitNotices({ notices }: { readonly notices: readonly string[] }) {
  if (notices.length === 0) return null;
  return (
    <Alert variant="warning" controlAlignment="first-line">
      <AlertTriangleIcon />
      {notices.map((notice) => (
        <AlertTitle key={notice} className="break-words">
          {notice}
        </AlertTitle>
      ))}
    </Alert>
  );
}
