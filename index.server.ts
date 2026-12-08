import { execCommand, type PluginServerContext } from "@getpaseo/plugin/server";
import { wakatimeSettings, type WakatimeSettings } from "./shared/settings";
import { PLUGIN_NAME, PLUGIN_VERSION, statusRpc, type WakatimeStatus } from "./shared/status";
import { cliVersion, findCli, installCli } from "./server/cli";
import { HeartbeatSender } from "./server/heartbeat";
import { TurnTracker } from "./server/tracker";

/** How long to wait before looking for, or downloading, a missing wakatime-cli again. */
const CLI_RETRY_MS = 5 * 60 * 1000;

export default function contribute(server: PluginServerContext) {
  const abort = new AbortController();
  let settings: WakatimeSettings = wakatimeSettings.schema.parse({});
  let cli: string | null = null;
  let cliState: WakatimeStatus["cliState"] = "resolving";
  let cliError: string | null = null;
  let resolvedFor: string | null = null;
  let resolving: Promise<void> | null = null;
  let lastAttemptAt = 0;
  let paseoVersion = "unknown";

  const sender = new HeartbeatSender({
    settings: () => settings,
    cli: () => cli,
    userAgent: () => `paseo/${paseoVersion} ${PLUGIN_NAME}/${PLUGIN_VERSION}`,
    signal: abort.signal,
  });
  const tracker = new TurnTracker(sender, () => settings);

  /**
   * Finds wakatime-cli, and installs it into ~/.wakatime when it is missing. Only one resolution
   * runs at a time. A call made while one is running waits for it, then resolves again if the
   * configured path changed in the meantime.
   */
  async function resolveCli(): Promise<void> {
    while (resolving) await resolving;
    if (abort.signal.aborted) return;
    if (resolvedFor === settings.cliPath && cli) return;
    resolving = resolveCliOnce().finally(() => {
      resolving = null;
    });
    await resolving;
  }

  /** Retries a failed resolution, at most once every 5 minutes. */
  function retryCliIfMissing(): void {
    if (cli || resolving || Date.now() - lastAttemptAt < CLI_RETRY_MS) return;
    void resolveCli();
  }

  async function resolveCliOnce(): Promise<void> {
    const configured = settings.cliPath;
    lastAttemptAt = Date.now();
    resolvedFor = configured;
    cliState = "resolving";
    cliError = null;
    const found = await findCli(configured);
    if (found) {
      cli = found;
      cliState = "ready";
      return;
    }
    cli = null;
    if (configured.trim()) {
      cliState = "missing";
      cliError = `wakatime-cli was not found at ${configured}`;
      console.error(`[wakatime] ${cliError}`);
      return;
    }
    cliState = "installing";
    console.log("[wakatime] wakatime-cli not found, downloading the latest release");
    try {
      cli = await installCli(abort.signal);
      cliState = "ready";
      console.log(`[wakatime] installed wakatime-cli at ${cli}`);
    } catch (error) {
      if (abort.signal.aborted) return;
      cliState = "missing";
      cliError = `Installing wakatime-cli failed: ${String(error)}`;
      console.error(`[wakatime] ${cliError}`);
    }
  }

  const registered = server.registerSettings(wakatimeSettings);
  const stopSettings = registered.subscribe((state) => {
    if (state.status !== "ready") {
      console.error(`[wakatime] settings are invalid: ${state.error}`);
      return;
    }
    settings = state.values;
    if (!settings.enabled) tracker.dispose();
    void resolveCli();
  });

  void (async () => {
    try {
      const state = await registered.read();
      if (state.status === "ready") settings = state.values;
    } catch (error) {
      console.error(`[wakatime] could not read settings: ${String(error)}`);
    }
    await resolveCli();
  })();

  void execCommand("paseo", ["--version"], { timeout: 10_000, signal: abort.signal })
    .then(({ stdout }) => {
      const version = stdout.trim().split(/\s+/).pop();
      if (version) paseoVersion = version;
    })
    .catch(() => undefined);

  server.addHook("agent.turn.before", async ({ agent }, { paseo }) => {
    retryCliIfMissing();
    await tracker.start(agent, paseo);
  });
  server.addHook("agent.turn.after", async ({ agent }) => {
    tracker.end(agent.id);
  });
  server.addHook("agent.close.after", async ({ agent }) => {
    tracker.end(agent.id, false);
  });
  server.addHook("agent.archive.after", async ({ agent }) => {
    tracker.end(agent.id, false);
  });

  server.handle(statusRpc, async () => {
    const version = cli ? await cliVersion(cli) : null;
    let today: string | null = null;
    if (cli) {
      try {
        const args = ["--today"];
        if (settings.apiKey.trim()) args.push("--key", settings.apiKey.trim());
        if (settings.apiUrl.trim()) args.push("--api-url", settings.apiUrl.trim());
        const { stdout } = await execCommand(cli, args, { timeout: 15_000 });
        today = stdout.trim() || null;
      } catch {
        today = null;
      }
    }
    return {
      cliPath: cli,
      cliVersion: version,
      cliState,
      activeTurns: tracker.activeTurns,
      heartbeatsSent: sender.stats.heartbeatsSent,
      lastHeartbeatAt: sender.stats.lastHeartbeatAt,
      lastEntity: sender.stats.lastEntity,
      lastError: sender.stats.lastError ?? cliError,
      today,
    };
  });

  return () => {
    abort.abort();
    tracker.dispose();
    stopSettings();
  };
}
