// oxlint-disable effecttsgo/global-date, effecttsgo/global-timers -- Evaluated in an isolated Chromium page, not in the Effect runtime.
export interface GrantAccount {
  readonly email: string;
  readonly amount: number;
  readonly initialGrant?: { readonly amount: number; readonly expiresOn: string };
}

export interface GrantReading {
  readonly remainingUsd: number;
  readonly totalUsd: number;
  readonly startsOn: string;
  readonly expiresOn: string;
}

/** Runs in the unprivileged page. It returns only the verified account's grant data. */
export function readGrantPage(
  path: string,
  account: GrantAccount,
  timeoutMs: number,
): Promise<"verified" | "sign-in" | GrantReading | null> {
  return new Promise((resolve) => {
    let observer: MutationObserver | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (value: "verified" | "sign-in" | GrantReading | null) => {
      observer?.disconnect();
      if (timer) clearTimeout(timer);
      resolve(value);
    };
    const read = () => {
      if (location.origin !== "https://platform.openai.com" || location.pathname !== path) {
        finish("sign-in");
        return true;
      }
      if (path === "/settings/profile/user") {
        const address = [...document.querySelectorAll("input")].find(
          (input) =>
            input.disabled &&
            input.getClientRects().length > 0 &&
            /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.value),
        )?.value;
        if (!address) return false;
        finish(address.toLowerCase() === account.email.toLowerCase() ? "verified" : "sign-in");
        return true;
      }
      if (path !== "/settings/organization/billing/credit-grants") {
        finish(null);
        return true;
      }
      const table = [...document.querySelectorAll("table")].find(
        (node) =>
          [...node.querySelectorAll("th")].map((cell) => cell.textContent.trim()).join("|") ===
          "Received|State|Balance|Expires",
      );
      if (!table) return false;
      const balances = [...table.querySelectorAll("tbody tr")].flatMap((row) => {
        const [received, state, dollar, expires] = [...(row as HTMLTableRowElement).cells].map(
          (cell) => cell.textContent.trim(),
        );
        const match = /^\$([\d,]+\.\d\d)\s*\/\s*\$([\d,]+\.\d\d)$/.exec(dollar ?? "");
        const start = Date.parse(`${received} UTC`);
        const end = Date.parse(`${expires} UTC`);
        const period = (end - start) / 86_400_000;
        const total = match && Number(match[2]?.replaceAll(",", ""));
        const isFull = total === account.amount && period >= 27 && period <= 32;
        const isInitial =
          total === account.initialGrant?.amount &&
          end === Date.parse(account.initialGrant?.expiresOn ?? "");
        if (
          !match ||
          !total ||
          !state ||
          !["Available", "Inactive"].includes(state) ||
          !Number.isFinite(period) ||
          period <= 0 ||
          !(end + 86_400_000 > Date.now()) ||
          (!isFull && !isInitial)
        )
          return [];
        return [
          {
            remainingUsd: Number(match[1]?.replaceAll(",", "")),
            expiresOn: new Date(end).toISOString().slice(0, 10),
            startsOn: new Date(start).toISOString().slice(0, 10),
            totalUsd: total,
          },
        ];
      });
      finish(balances.length === 1 ? balances[0]! : null);
      return true;
    };
    if (read()) return;
    observer = new MutationObserver(read);
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
    });
    timer = setTimeout(() => finish(null), timeoutMs);
  });
}
