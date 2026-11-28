# Recording threads

T3 Code can open a thread for each new voice memo or call recording, with its transcript and a **Draft follow-up** button. T3 Code does not read recordings itself: you point it at a program on the host that lists them, following the [command contract](#command-contract) below.

## Set it up

1. Put a recordings program on the host machine.
2. Open **Settings → Threads → Recordings**, enter the program's path (absolute, `~/` allowed), and choose the project new recording threads open in.
3. Optionally edit the follow-up prompt. `{title}`, `{recordedAt}`, `{people}`, `{source}` and `{transcriptPath}` are filled in from the recording.

The first import only looks back one day, so turning this on never floods you with old recordings. Clearing the command turns it off; turning it on again starts from a day back again.

## What happens

- When the app starts or its window gains focus (at most once every 10 minutes), T3 Code asks the program for recordings and opens a thread for each new one, up to 5 at a time. Each thread is titled `<title> · <date>` and tagged `recording:<id>`; no agent runs and nothing is spent until you ask.
- Opening the thread shows the recording: when, who, source, and the transcript behind **Show transcript**.
- **Draft follow-up** sends the follow-up prompt as the first message, with the model the composer shows. **Dismiss** archives the thread (undo is offered, and an archived or deleted recording is not imported again).
- After the first message the recording shrinks to one line, with the transcript a click away.

Choosing the program and importing both need a connection that can run tasks on that machine. Recording threads appear on mobile like any other thread, but the recording card and Draft follow-up are desktop and web only.

## Command contract

T3 Code runs the program without a shell, from your home folder, stops it after 30 seconds, and expects exit code 0.

`<program> list --since <ISO time>` prints a JSON array:

```json
[
  {
    "id": "remi-2026-11-27-1500",
    "title": "Kickoff with Acme",
    "recordedAt": "2026-11-27T15:00:00Z",
    "source": "remi",
    "people": ["Dana Lee"],
    "transcriptPath": "/Users/me/Recordings/kickoff.txt",
    "preview": "Thanks for making time…"
  }
]
```

`<program> get <id>` prints one object with the same fields plus `"transcript": "<full text>"`, or `null` if there is no such recording.

- `id` (at most 54 characters, one line) and `recordedAt` (ISO 8601) are required; entries without them are skipped. `source` is `remi`, `voice-memo`, or any name you like.
- `list` output is capped at 1 MB and `get` output at 8 MB.
