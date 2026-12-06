# Link previews

T3 Code can show a compact card when you paste a web link into the composer. For public pages it reads published metadata. Superhuman, Slack, and LinkedIn use the configured preview program to read messages or contact information.

## Set it up

1. Put a preview program on the host machine that follows the [output contract](#output-contract) below.
2. Open **Settings → Threads → Link previews** and enter the program's path, such as `~/bin/link-preview`. The path must be absolute (`~/` is allowed). Leave it empty to turn the feature off.

Choosing the program and reading a preview both need a connection that can run tasks on that machine. Mobile uses the connected host’s preview settings. Keeping cards with sent messages requires a current host and client.

## Use it

- Paste an HTTP or HTTPS link. Public pages show a title, site name, short description, and a small thumbnail when available. A blocked page or one without metadata gets a domain card. T3 uses public requests that carry no browser session.
- Superhuman, Slack, and LinkedIn keep their source-specific cards. If the configured program cannot read those links, the composer shows **Preview unavailable**; on the Mac, hover it for the reason.
- The composer looks up new links on paste, once per link while it stays in the draft. One paste reads at most 5 links.
- Public-page cards stay with your sent message, including when you reopen the thread. When you send, each eligible source-specific preview whose link is still in the message is added after your text in a `<link-preview url="…" source="…">` block. The link itself stays in your message. Remove a card with its **×**, or delete the link, to send without its preview. Previews that are still loading or failed add nothing.
- Draft previews live in memory. If you reload before sending, paste the link again to restore its preview.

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
