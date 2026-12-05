import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { readGrantPage } from "./apiGrantPage.ts";

const account = { email: "yan@example.test", amount: 200 };
const profile = "/settings/profile/user";
const billing = "/settings/organization/billing/credit-grants";
const now = Date.parse("2026-12-05T06:00:00Z");

function page(path: string, body: string) {
  document.body.innerHTML = body;
  vi.stubGlobal("location", { origin: "https://platform.openai.com", pathname: path });
}

function table(rows: string) {
  return `<table><thead><tr><th>Received</th><th>State</th><th>Balance</th><th>Expires</th></tr></thead><tbody>${rows}</tbody></table>`;
}
const row = (balance: string, start = "Nov 8, 2026", end = "Dec 8, 2026") =>
  `<tr><td>${start}</td><td>Available</td><td>${balance}</td><td>${end}</td></tr>`;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("isolated API grant page reader", () => {
  it("only accepts the expected account", async () => {
    page(profile, '<input disabled value="yan@example.test">');
    document.querySelector("input")!.getClientRects = () => ({ length: 1 }) as DOMRectList;
    expect(await readGrantPage(profile, account, 100)).toBe("verified");
    document.querySelector("input")!.value = "other@example.test";
    expect(await readGrantPage(profile, account, 100)).toBe("sign-in");
  });

  it("matches the current monthly grant, not other grants", async () => {
    vi.useFakeTimers({ now });
    page(billing, table(row("$100.00 / $500.00") + row("$53.30 / $200.00")));
    expect(await readGrantPage(billing, account, 100)).toEqual({
      remainingUsd: 53.3,
      totalUsd: 200,
      startsOn: "2026-11-08",
      expiresOn: "2026-12-08",
    });
  });

  it("does not guess when the balance rows are ambiguous", async () => {
    vi.useFakeTimers({ now });
    page(billing, table(row("$53.30 / $200.00") + row("$30.00 / $200.00")));
    expect(await readGrantPage(billing, account, 100)).toBeNull();
  });

  it("supports a verified prorated first grant", async () => {
    vi.useFakeTimers({ now });
    page(billing, table(row("$21.20 / $65.00", "Nov 24, 2026", "Dec 8, 2026")));
    expect(
      await readGrantPage(
        billing,
        {
          email: "sonam@example.test",
          amount: 100,
          initialGrant: { amount: 65, expiresOn: "2026-12-08" },
        },
        100,
      ),
    ).toMatchObject({ remainingUsd: 21.2, totalUsd: 65 });
  });
});
