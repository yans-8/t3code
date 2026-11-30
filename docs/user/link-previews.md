# Link previews

When you paste a Superhuman, Slack, or LinkedIn link into the composer, T3 Code can show a short preview of what the link points to (who, when, the last few messages) and send that preview to the agent with your message. T3 Code cannot read those services itself: you point it at a preview program on the host, and it shows what that program prints.

## Set it up

1. Put a preview program on the host machine that follows the [output contract](#output-contract) below.
2. Open **Settings → Threads → Link previews** and enter the program's path, such as `~/bin/link-preview`. The path must be absolute (`~/` is allowed). Leave it empty to turn the feature off.

Choosing the program and reading a preview both need a connection that can run tasks on that machine. Link previews are not available on mobile.

## Use it

- Paste a link whose host is `superhuman.com`, `slack.com`, or `linkedin.com` (or a subdomain such as `mail.superhuman.com` or `acme.slack.com`). A card appears above the message while the program runs, then shows the preview, or **Preview unavailable** with the reason on hover.
- The program runs once per pasted link while that link stays in the draft, never while you type. One paste reads at most 5 links.
- When you send, each ready preview whose link is still in the message is added after your text in a `<link-preview url="…" source="…">` block. The link itself stays in your message. Remove a card with its **×**, or delete the link, and nothing is added; previews that are still loading, failed, or marked display-only also add nothing.
- Previews live in memory: reloading the app drops the cards but keeps your text. Paste the link again to read it again.

## Output contract

T3 Code runs the program with the link as its only argument, without a shell, from your home folder. It is stopped after 20 seconds or 256 KB of output. It receives `T3_LINK_PREVIEW_LOCAL_DESKTOP=1` for a local desktop session and `0` otherwise. It should exit with code 0 and print one JSON object:

```json
{
  "url": "https://acme.slack.com/archives/C0123/p1700000000000100",
  "source": "slack",
  "title": "#ops: carrier pickup tomorrow",
  "people": ["Ana Ruiz", "Ben Cho"],
  "when": "2026-11-27T15:04:00Z",
  "messages": [
    { "from": "Ana Ruiz", "at": "2026-11-27T15:04:00Z", "text": "Pickup moved to 9am." },
    { "from": "Ben Cho", "text": "Got it, I'll tell the warehouse." }
  ],
  "summary": "Pickup time changed to 9am."
}
```

- Only `title` is needed; without it, the summary is used. Other fields are optional. Set `displayOnly` to `true` to show the preview in the composer without adding its contents to the message.
- `source` is `superhuman`, `slack`, `linkedin`, or any other name. `when` and `at` are ISO 8601 dates.
- `messages` are oldest first; the last 20 are kept and the card shows the last 3. Long fields are shortened.
