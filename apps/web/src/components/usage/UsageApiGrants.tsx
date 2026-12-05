import { apiGrantBar, type ApiGrantRow } from "@t3tools/shared/apiGrants";
import { T, useGT } from "gt-react";

import { usePrimarySettings } from "../../hooks/useSettings";
import { ensureLocalApi } from "../../localApi";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { BAR_ROW, BarMeta, LIMIT_ROW, limitWhen } from "./UsageBarMeta";
import { usePaceMark } from "./UsageLimits";
import { refreshApiGrants, useApiGrantRefresh, useApiGrants } from "./useApiGrants";

const billing = "https://platform.openai.com/settings/organization/billing/credit-grants";
const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
// Grant dates are calendar days, so read them in UTC.
const grantDate = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

export function UsageApiGrants({ now }: { readonly now: number }) {
  const gt = useGT();
  const grants = useApiGrants(now);
  const { refreshing, failed } = useApiGrantRefresh();
  const largestUsd = Math.max(0, ...grants.map((grant) => grant.totalUsd ?? 0));

  return (
    <section aria-label={gt("ChatGPT Pro API credits")}>
      <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5">
        <h2 className="text-sm font-medium">
          <T>ChatGPT Pro API credits</T>
        </h2>
        <div className="flex items-center gap-2">
          {refreshing ? (
            <span role="status" className="text-xs text-muted-foreground">
              <T>Reading balances…</T>
            </span>
          ) : null}
          <Button
            variant="ghost-muted"
            size="xs"
            onClick={() => void ensureLocalApi().shell.openExternal(billing)}
          >
            <T>Open Credit grants</T>
          </Button>
        </div>
      </div>
      {grants.map((grant) => (
        <GrantRow
          key={grant.id}
          grant={grant}
          now={now}
          failure={failed[grant.id]}
          refreshing={refreshing}
          largestUsd={largestUsd}
        />
      ))}
    </section>
  );
}

function GrantRow({
  grant,
  now,
  failure,
  refreshing,
  largestUsd,
}: {
  readonly grant: ApiGrantRow;
  readonly now: number;
  readonly failure: "sign-in" | "unavailable" | undefined;
  readonly refreshing: boolean;
  readonly largestUsd: number;
}) {
  const gt = useGT();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const { label, remainingUsd, totalUsd, endsAt, checkedAt, stale, projection } = grant;
  const { remaining, timeLeft, trackShare, daysLeft: days } = apiGrantBar(grant, largestUsd, now);
  const trackWidth = trackShare === null ? undefined : `${trackShare * 100}%`;
  const [barRef, paceMark] = usePaceMark(timeLeft);

  return (
    <div className={LIMIT_ROW}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 text-xs">
        <span className="font-medium">{label}</span>
        <span className="font-semibold tabular-nums">
          {remainingUsd === null
            ? gt("Balance unverified")
            : gt("{amount} left", { amount: dollars.format(remainingUsd) })}
        </span>
        {failure ? (
          <span role="status" className="basis-full text-warning-foreground">
            {failure === "sign-in"
              ? gt("Sign in to OpenAI in {browser}", { browser: "T3" })
              : gt("Could not verify the balance in {browser}", { browser: "T3" })}
            {window.desktopBridge?.refreshDiaApiGrant ? (
              <Button
                variant="ghost-muted"
                size="xs"
                disabled={refreshing}
                onClick={() => void refreshApiGrants([grant.id], true)}
              >
                <T>Sign in</T>
              </Button>
            ) : null}
          </span>
        ) : null}
      </div>
      <div className="@container/pool min-w-0">
        <div className={BAR_ROW}>
          {remaining === null ? (
            <span className="block h-6 rounded-md border border-dashed border-border" />
          ) : (
            <div
              ref={barRef}
              role="meter"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={remaining}
              aria-label={gt("{label} API credit remaining", { label })}
              className="relative h-6 min-w-0 rounded-md bg-muted"
              style={{ ...paceMark?.gappedTrack, width: trackWidth }}
            >
              <div aria-hidden className="absolute inset-0 overflow-hidden rounded-md">
                <div className="absolute inset-0" style={paceMark?.gap}>
                  <div
                    className="absolute inset-y-0 left-0 rounded-md bg-success opacity-50"
                    style={{ width: `${remaining}%` }}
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
          )}
          <BarMeta
            when={endsAt === null ? null : gt("Ends {date}", { date: grantDate.format(endsAt) })}
            countdown={
              days === null
                ? null
                : days > 0
                  ? gt("{days, plural, one {{days} day left} other {{days} days left}}", { days })
                  : gt("Ended")
            }
          >
            {totalUsd !== null ? (
              <span className="text-muted-foreground">
                {gt("of {amount}", { amount: dollars.format(totalUsd) })}
              </span>
            ) : null}
            {checkedAt !== null ? (
              <span
                className={cn(
                  stale ? "font-medium text-warning-foreground" : "text-muted-foreground",
                )}
              >
                {gt("As of {when}", {
                  when: limitWhen(new Date(checkedAt).toISOString(), now, timestampFormat),
                })}
              </span>
            ) : null}
          </BarMeta>
        </div>
      </div>
      {projection ? (
        <p className="text-xs font-medium text-warning-foreground sm:col-start-2">
          {gt(
            "Behind pace: about {unused} will go unused at {rate} a day. Using it all takes {needed} a day.",
            {
              unused: dollars.format(projection.unusedUsd),
              rate: dollars.format(projection.perDayUsd),
              needed: dollars.format(projection.neededPerDayUsd),
            },
          )}
        </p>
      ) : null}
    </div>
  );
}
