# Visual replies and MCP apps

Agents can render self-contained HTML visuals (charts, diagrams, tables, image collages, mockups) and interactive MCP Apps inline in a thread on web, desktop, and mobile.

## Visual replies (HTML renders)

Ask an agent for a visual (e.g. "show this as a chart" or "make a collage of these screenshots"). The rendered page appears above the agent's reply, adapts to your light/dark theme, and runs sandboxed away from your T3 Code session.

- **Pin to side** (web and desktop): Hover a visual and click the pin to keep it in the right panel while the chat scrolls on.
- **Local images**: Embedded when published so they stay intact even if the original files move or are deleted. Only threads with Full access can reference a local image by path; other threads embed it as a `data:` URI.
- **Preview browser**: Before publishing, agents verify their visual with T3 Code's bundled headless Chromium (~120 MB one-time download, shared with [remote browser tabs](./remote-access.md#browser-host-setup)).
- **Network restrictions**: Previews can load public CDN assets but block private/local-network IPs. If Clash/Mihomo fake-IP DNS causes CDN loads to fail, inline the resource, add the host to `fake-ip-filter`, or switch proxy DNS to `redir-host`.

## MCP apps

MCP servers supporting the [MCP Apps](https://github.com/modelcontextprotocol/ext-apps) standard render interactive UIs directly below their tool calls (supported on Codex and Claude Code 2.1.301+ on up-to-date T3 servers).

- **Safety**: T3 Code asks before an MCP app runs non-read-only server tools, posts messages to the thread, opens links (mobile), or saves files. Navigating away from its own page stops the app.
- **Session requirement**: Apps remain viewable after a turn ends, but interacting with them requires the thread's agent session to be running.
- **Full screen**: Expand an app full screen and press `Esc` (or the corner button) to return to the thread.

## Email cards

Agents can show an email draft as a card by writing a fenced code block with the language `email`, holding either a JSON object (`subject`, `to`, `cc`, `bcc`, `body`, `thread_url`, `attachments`, and optionally `task_id` and `code` for a draft waiting in an approval queue) or `To:`/`Cc:`/`Subject:` header lines, a blank line, and the body. The card's buttons (Approve, Edit, Skip, Send, Approve all) never send mail themselves: each one posts a plain message to the thread telling the agent what you decided, and the agent runs its own send flow. A card remembers on that device that you answered it; **Reopen** re-enables its buttons. Cards show on web and desktop; the mobile app shows the block as code.
