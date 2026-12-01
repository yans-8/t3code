import { T, useGT } from "gt-react";
import { useState } from "react";
import { persistClientSettingsPatch, useClientSettings } from "../../hooks/useSettings";
import { ensureLocalApi } from "../../localApi";
import { Button } from "../ui/button";

const billing = "https://platform.openai.com/settings/organization/billing/credit-grants";
const accounts = [
  ["yan", "Yan"],
  ["sonam", "Sonam"],
] as const;
const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const date = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

const grantDate = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

export function UsageApiGrants() {
  const gt = useGT();
  const snapshots = useClientSettings((settings) => settings.apiGrantSnapshots);
  const [refreshing, setRefreshing] = useState(false);
  const [status, setStatus] = useState<Partial<Record<"yan" | "sonam", "sign-in" | "unavailable">>>(
    {},
  );
  const canRefresh =
    typeof window !== "undefined" && Boolean(window.desktopBridge?.refreshDiaApiGrant);

  async function refresh(account: "yan" | "sonam") {
    if (!window.desktopBridge?.refreshDiaApiGrant || refreshing) return;
    setRefreshing(true);
    try {
      const result = await window.desktopBridge.refreshDiaApiGrant(account);
      if (result.status !== "ok") {
        setStatus((old) => ({ ...old, [account]: result.status }));
        return;
      }
      await persistClientSettingsPatch({
        apiGrantSnapshots: {
          ...snapshots,
          [account]: {
            remainingUsd: result.remainingUsd,
            checkedAt: result.checkedAt,
            ...(result.expiresOn ? { expiresOn: result.expiresOn } : {}),
          },
        },
      });
      setStatus((old) => ({ ...old, [account]: undefined }));
    } catch {
      setStatus((old) => ({ ...old, [account]: "unavailable" }));
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <section
      className="rounded-xl border border-border p-4"
      aria-label={gt("ChatGPT Pro API credits")}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">
          <T>ChatGPT Pro API credits</T>
        </h3>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => void ensureLocalApi().shell.openExternal(billing)}
        >
          <T>Open Credit grants</T>
        </Button>
      </div>
      <div className="divide-y divide-border">
        {accounts.map(([id, label]) => {
          const snapshot = snapshots[id];
          const checked = Date.parse(snapshot?.checkedAt ?? "");
          const recorded = snapshot && Number.isFinite(checked);
          const expires = Date.parse(snapshot?.expiresOn ?? "");
          return (
            <div key={id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div>
                <div className="text-sm">{label}</div>
                <div className="text-xs text-muted-foreground">
                  {recorded
                    ? Number.isFinite(expires)
                      ? gt("Grant ends {expires} · Verified {checked}", {
                          expires: grantDate.format(expires),
                          checked: date.format(checked),
                        })
                      : gt("Verified {checked}", { checked: date.format(checked) })
                    : gt("Balance unverified")}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {recorded && (
                  <span className="text-sm tabular-nums">
                    {dollars.format(snapshot.remainingUsd)}
                  </span>
                )}
                {status[id] === "sign-in" && (
                  <span role="status" className="text-xs">
                    {id === "sonam" ? (
                      <T>Sign in to OpenAI in Chrome</T>
                    ) : (
                      <T>Sign in to OpenAI in Dia</T>
                    )}
                  </span>
                )}
                {status[id] === "unavailable" && (
                  <span role="status" className="text-xs">
                    {id === "sonam" ? (
                      <T>Could not verify the balance in Chrome</T>
                    ) : (
                      <T>Could not verify the balance in Dia</T>
                    )}
                  </span>
                )}
                {canRefresh && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={refreshing}
                    aria-label={gt("Refresh {label}’s balance", { label })}
                    onClick={() => void refresh(id)}
                  >
                    <T>Refresh</T>
                  </Button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
