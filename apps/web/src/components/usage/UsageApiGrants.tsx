import { T, useGT } from "gt-react";
import { useState, type SubmitEvent } from "react";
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
  timeZone: "UTC",
});

export function UsageApiGrants({ now }: { readonly now: number }) {
  const gt = useGT();
  const snapshots = useClientSettings((settings) => settings.apiGrantSnapshots);
  const [editing, setEditing] = useState<(typeof accounts)[number][0] | null>(null);
  const [error, setError] = useState("");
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
          [account]: { remainingUsd: result.remainingUsd, checkedAt: result.checkedAt },
        },
      });
      setStatus((old) => ({ ...old, [account]: undefined }));
    } catch {
      setStatus((old) => ({ ...old, [account]: "unavailable" }));
    } finally {
      setRefreshing(false);
    }
  }

  async function save(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) return;
    const fields = new FormData(event.currentTarget);
    const remainingUsd = Number(fields.get("remaining"));
    const totalUsd = Number(fields.get("total"));
    const expiresOn = String(fields.get("expiresOn") ?? "");
    if (
      !Number.isFinite(remainingUsd) ||
      remainingUsd < 0 ||
      !Number.isFinite(totalUsd) ||
      totalUsd <= 0 ||
      remainingUsd > totalUsd ||
      !Number.isFinite(Date.parse(expiresOn))
    ) {
      setError(gt("Enter the balance, full grant amount and expiry shown in Credit grants."));
      return;
    }
    try {
      await persistClientSettingsPatch({
        apiGrantSnapshots: {
          ...snapshots,
          [editing]: { remainingUsd, totalUsd, expiresOn, checkedAt: new Date().toISOString() },
        },
      });
      setEditing(null);
      setError("");
    } catch {
      setError(gt("Could not save the balance."));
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
          const expires = Date.parse(snapshot?.expiresOn ?? "");
          const checked = Date.parse(snapshot?.checkedAt ?? "");
          const recorded = snapshot && Number.isFinite(checked);
          return (
            <div key={id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div>
                <div className="text-sm">{label}</div>
                <div className="text-xs text-muted-foreground">
                  {recorded
                    ? !Number.isFinite(expires)
                      ? gt("Verified {checked}", { checked: date.format(checked) })
                      : expires + 86_400_000 <= now
                        ? gt("Grant expired · Recorded {checked}", {
                            checked: date.format(checked),
                          })
                        : gt("Expires {expires} · Recorded {checked}", {
                            expires: date.format(expires),
                            checked: date.format(checked),
                          })
                    : gt("Balance unverified")}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {recorded && (
                  <span className="text-sm tabular-nums">
                    {dollars.format(snapshot.remainingUsd)}
                    {snapshot.totalUsd !== undefined
                      ? ` / ${dollars.format(snapshot.totalUsd)}`
                      : null}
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
                    disabled={refreshing || editing !== null}
                    aria-label={gt("Refresh {label}’s balance", { label })}
                    onClick={() => void refresh(id)}
                  >
                    <T>Refresh</T>
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={refreshing}
                  onClick={() => {
                    setEditing(id);
                    setError("");
                  }}
                >
                  {gt("Record {label}’s balance", { label })}
                </Button>
              </div>
            </div>
          );
        })}
      </div>
      {editing && (
        <form
          key={editing}
          className="flex flex-wrap items-end gap-2 pt-2"
          onSubmit={(event) => void save(event)}
        >
          <label className="text-xs">
            <T>Remaining USD</T>
            <input
              className="block rounded border border-border p-1"
              name="remaining"
              type="number"
              min="0"
              step="0.01"
              required
              defaultValue={snapshots[editing]?.remainingUsd}
            />
          </label>
          <label className="text-xs">
            <T>Full grant USD</T>
            <input
              className="block rounded border border-border p-1"
              name="total"
              type="number"
              min="0.01"
              step="0.01"
              required
              defaultValue={snapshots[editing]?.totalUsd}
            />
          </label>
          <label className="text-xs">
            <T>Expires</T>
            <input
              className="block rounded border border-border p-1"
              name="expiresOn"
              type="date"
              required
              defaultValue={snapshots[editing]?.expiresOn}
            />
          </label>
          <Button type="submit" size="sm">
            <T>Save</T>
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(null)}>
            <T>Cancel</T>
          </Button>
          {error && (
            <p role="alert" className="w-full text-sm text-destructive">
              {error}
            </p>
          )}
        </form>
      )}
    </section>
  );
}
