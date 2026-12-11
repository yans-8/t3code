# Search all conversations

Search all conversations combines live T3 Code matches with results from a search program on the host. A program can search indexed transcripts from T3 Code, Claude Code, Codex, or other tools. T3 Code searches its current and archived threads, so recent messages can appear before the program has indexed them.

## Set it up

1. Put a search program on the host machine that follows the [output contract](#output-contract) below.
2. Open **Settings → Threads → Conversation search** and enter the program's path, such as `~/bin/search-conversations`. The path must be absolute (`~/` is allowed). Leave it empty to turn the feature off.

Choosing the program and running a search both need a connection that can run tasks on that machine.

## Search

- On Mac, type in the command palette (`Cmd+K`) and choose **Search all conversations for “…”**, or open **Search all conversations** and type there. On iPhone, enter the query in Threads search and submit it with the keyboard’s Search key or **Search all conversations**.
- The program runs only when you press `Enter` or click the search row, never while you type, because each search may cost time or money in the tools it calls.
- Choose a result or press Enter on the selected row. Results are ranked together across connected hosts. The desktop shows live matches as each host responds, and opens a T3 Code hit at its matching message when available. Web links follow **Settings → Browser**, and the desktop app opens Codex thread links (`codex://threads/<id>`) in Codex. A result with only an ID copies the ID. An unsupported link is copied.
- On desktop, **Retry search** reruns the query on hosts that failed and keeps the results from successful hosts.

## Output contract

T3 Code runs the program with the query as its only argument, without a shell, from your home folder. It is stopped after 30 seconds or 1 MB of output. It should exit with code 0 and print one JSON object:

```json
{
  "results": [
    {
      "title": "Rename conversation titles",
      "source": "T3 Code",
      "date": "2026-11-22T06:50:46Z",
      "snippet": "can you rename convo titles from here?",
      "url": "t3-thread://v2/<environment-id>/<thread-id>",
      "id": "t3:<thread-id>"
    }
  ]
}
```

- Only `title` is needed; without it, the snippet or ID is used. A bare array of results is accepted too.
- `source` names the tool, `date` is an ISO 8601 date, and `snippet` is the matching text.
- `url` may be `http(s)`, a `t3-thread://` link, or another app's link. `file:`, `data:` and `javascript:` links are dropped.
- The server mixes ranked live and indexed matches, collapses duplicate T3 Code links, and returns up to 50 results. Long fields from the program are shortened.
