Sends the work your Paseo agents do to WakaTime. Agent time then shows on your WakaTime dashboard next to your editor time, attributed to the right project, file, and branch.

## How it works

The plugin runs on the Paseo daemon. When an agent turn starts, it sends a heartbeat to WakaTime and keeps sending one at a regular interval until the turn ends. When the agent reads, edits, or writes a file, it sends a heartbeat for that file. Edits and writes are marked as writes and carry the number of lines the agent changed. Heartbeats go through wakatime-cli, so WakaTime's own throttling, offline queue, and project detection apply.

Heartbeats use the "Coding" category by default. wakatime-cli records the "AI coding" category itself, from the transcripts of agents such as Claude Code and Codex. Recent wakatime-cli versions discard "AI coding" heartbeats that other plugins send. The user agent is reported as `paseo/<version> paseo-wakatime/<version>`.

## Setup

- A WakaTime account and API key. The plugin uses the `api_key` in `~/.wakatime.cfg`, the file every WakaTime editor plugin uses. You can also enter a key in the plugin settings.
- wakatime-cli. The plugin uses the copy in `~/.wakatime` that other WakaTime plugins install. If none is there, it downloads the latest release from GitHub for your operating system and architecture.
- Works on macOS, Linux, and Windows daemons with Paseo 0.19.3 or later.

## Settings

Find these under Settings > Plugins > WakaTime.

- Send heartbeats: turns tracking on or off.
- Category: the WakaTime category for agent activity. The default is Coding. If you choose AI coding, wakatime-cli may discard the heartbeats.
- Keep-alive interval: how often a running turn sends a heartbeat when no files change. The shortest is 2 minutes, because WakaTime accepts at most one heartbeat for the same file every 2 minutes. Keep-alives pause when a turn shows no activity for 15 minutes and resume when it continues.
- Track files the agent reads: when off, only edits and writes send file heartbeats.
- Track background agents: includes hidden agents such as automations.
- API key, API URL, and wakatime-cli path: override the defaults. The API URL also works with WakaTime-compatible servers such as Wakapi.

The status section shows the wakatime-cli version, today's total, the number of heartbeats sent, and the most recent error.

## Data sent

Each heartbeat sends the absolute file path or workspace folder, the project name, a timestamp, the category, and whether the change was a write. For writes it also sends the number of changed lines. wakatime-cli adds the branch, language, and machine name, and applies your `~/.wakatime.cfg` privacy options, such as hiding file names. Data goes only to the WakaTime API, or to the API URL you set. Prompts and file contents are never sent.

## Limits

- Activity is tracked only while an agent turn runs. Time spent reading agent output between turns is not counted.
- File heartbeats depend on the provider reporting file paths for its tool calls. Shell commands that change files are counted as time, not as file edits.
