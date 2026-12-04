import { describe, expect, it, vi } from "vite-plus/test";
import { emailEnvelopeFingerprint, superhumanThreadKey } from "@t3tools/shared/superhumanReceipt";
import { render } from "../../../test/render";
import { EmailCard } from "./EmailCard";
import { parseEmailBlock } from "./EmailCard.logic";
import { collectSuperhumanReceipts, SuperhumanReceipts } from "./EmailSendOutcome";
import { EmailRevisions } from "./EmailRevisions";

describe("email approval across clients", () => {
  const draft = parseEmailBlock(
    JSON.stringify({
      to: "priya@example.com",
      cc: "xun@example.com",
      subject: "Mailer samples",
      thread: "acme",
      body: "Samples ship Dec 8.",
    }),
  )!;
  const receipts = collectSuperhumanReceipts([]);
  receipts.drafts.set("delivery", {
    key: "delivery",
    threadKey: superhumanThreadKey("acme"),
    fingerprint: emailEnvelopeFingerprint(draft)!,
  });
  receipts.outcomes.set("delivery", { state: "sent" });

  it("collapses an exact delivered message on a fresh client and keeps changed copy expanded", async () => {
    const send = vi.fn();
    const card = (body: string) => (
      <SuperhumanReceipts value={receipts}>
        <EmailCard
          storageKey="fixture:fresh"
          draft={{ ...draft, body }}
          onSend={send}
          onOpenLink={vi.fn()}
          approveAllDrafts={null}
        />
      </SuperhumanReceipts>
    );
    await using screen = await render(card(draft.body));
    await expect.element(screen.getByRole("button", { name: "View receipt" })).toBeVisible();
    await expect.element(screen.getByText(draft.body)).not.toBeVisible();
    await screen.getByRole("button", { name: "View receipt" }).click();
    await expect.element(screen.getByText(draft.body)).toBeVisible();
    await screen.rerender(card("Samples ship Dec 10."));
    await expect.element(screen.getByText("Samples ship Dec 10.")).toBeVisible();
    expect(send).not.toHaveBeenCalled();
  });
  it("renders bold labels and line breaks without interpreting arbitrary HTML", async () => {
    const body = "Hi,<br><br><strong>Parcel shipping.</strong> Rates.\n\n**Storage.** <img src=x>";
    await using screen = await render(
      <EmailCard
        storageKey="fixture:formatted"
        draft={{ ...draft, body }}
        onSend={vi.fn()}
        onOpenLink={vi.fn()}
        approveAllDrafts={null}
      />,
    );

    expect(
      Array.from(screen.container.querySelectorAll("strong"), (node) => node.textContent),
    ).toEqual(["Parcel shipping.", "Storage."]);
    expect(screen.container.textContent).toContain("Hi,\n\nParcel shipping.");
    expect(screen.container.textContent).toContain("<img src=x>");
    expect(screen.container.querySelector("img")).toBeNull();
  });

  it("renders a full changed draft and marks inserted words without authorizing it", async () => {
    const next = { ...draft, body: "Samples ship Dec 9." };
    const send = vi.fn();
    await using screen = await render(
      <EmailRevisions value={new Map([["mail:acme", [draft, next]]])}>
        <EmailCard
          storageKey="fixture:revision"
          draft={next}
          onSend={send}
          onOpenLink={vi.fn()}
          approveAllDrafts={null}
        />
      </EmailRevisions>,
    );
    expect(screen.container.querySelector("mark")?.textContent).toBe("9.");
    await screen.getByText("Compare with previous draft").click();
    await expect.element(screen.getByText(draft.body, { exact: true })).toBeVisible();
    expect(send).not.toHaveBeenCalled();
  });
});
