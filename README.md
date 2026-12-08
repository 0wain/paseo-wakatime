# paseo-wakatime

A [Paseo](https://paseo.sh) plugin that sends agent activity to [WakaTime](https://wakatime.com).

See [OVERVIEW.md](OVERVIEW.md) for what it tracks and what data it sends.

## Layout

| Path                   | Purpose                                                                             |
| ---------------------- | ----------------------------------------------------------------------------------- |
| `index.server.ts`      | Daemon entry. Registers settings, agent turn hooks, and the status RPC.              |
| `server/tracker.ts`    | Per-turn state, keep-alive timer, and the timeline subscription for file tool calls. |
| `server/heartbeat.ts`  | WakaTime throttling (2 minutes per entity unless a write) and `wakatime-cli` calls.  |
| `server/cli.ts`        | Finds `wakatime-cli` in `~/.wakatime` or on PATH, or downloads it.                   |
| `shared/settings.ts`   | Host-scoped settings document.                                                      |
| `shared/status.ts`     | `wakatime.status` RPC contract.                                                     |
| `index.client.tsx`, `client/settings.tsx` | Settings > Plugins > WakaTime screen.                            |

## Development

```bash
npm install
npm run typecheck
paseo plugin install "$PWD"      # first time
paseo plugin reload wakatime      # after each change
paseo plugin logs wakatime
```

Plugins must be enabled on the daemon (`pluginsEnabled: true` in `~/.paseo/config.json`, then `paseo reload`).

To confirm that heartbeats reach WakaTime, run `tail -f ~/.wakatime/wakatime.log` and `~/.wakatime/wakatime-cli --today`.
