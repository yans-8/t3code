# Search all conversations

T3 Code can search your past conversations in other tools (Claude Code, Codex, or anything else you keep transcripts of) from the command palette. T3 Code does not index those tools itself: you point it at a search program on the host, and it lists what that program finds.

## Set it up

1. Put a search program on the host machine that follows the [output contract](#output-contract) below.
2. Open **Settings → Threads → Conversation search** and enter the program's path, such as `~/bin/search-conversations`. The path must be absolute (`~/` is allowed). Leave it empty to turn the feature off.

Choosing the program and running a search both need a connection that can run tasks on that machine.

## Search

- Type in the command palette (`Cmd/Ctrl+K`) and choose **Search all conversations for “…”** at the end of the results, or open **Search all conversations** and type there.
- The program runs only when you press `Enter` or click the search row, never while you type, because each search may cost time or money in the tools it calls.
- Choose a result to open it: a T3 Code thread opens in the app, a web link opens in your browser (following **Settings → Browser**), and the desktop app opens Codex thread links (`codex://threads/<id>`) in Codex. A result with no link copies its ID; a link T3 Code cannot open is copied instead.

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
- Results keep the program's order; the first 50 are shown and long fields are shortened.
