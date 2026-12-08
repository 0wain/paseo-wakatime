import { execCommand } from "@getpaseo/plugin/server";
import type { WakatimeSettings } from "../shared/settings";

/** WakaTime rule: resend the same entity only after 2 minutes, unless it is a write. */
const RESEND_AFTER_MS = 2 * 60 * 1000;

export interface Heartbeat {
  /** Absolute path of the file (or directory) the agent worked on. */
  entity: string;
  isWrite: boolean;
  /** Unix epoch seconds. */
  time: number;
  /** Paseo's project name, used only when wakatime-cli cannot detect one. */
  alternateProject: string | null;
  /** Root folder of the project or worktree. */
  projectFolder: string | null;
  /** Lines added plus removed by the agent in this change. */
  aiLineChanges?: number;
  /** The entity is a directory or a file that may not exist on disk. */
  unsaved?: boolean;
  /** Send even when the same entity was sent in the last 2 minutes, e.g. to mark a turn's end. */
  force?: boolean;
}

export interface HeartbeatStats {
  heartbeatsSent: number;
  lastHeartbeatAt: string | null;
  lastEntity: string | null;
  lastError: string | null;
}

interface SenderDeps {
  settings(): WakatimeSettings;
  cli(): string | null;
  userAgent(): string;
  signal: AbortSignal;
}

/**
 * Throttles heartbeats per WakaTime's plugin rules and runs wakatime-cli for each one, one
 * process at a time. Queued heartbeats for the same entity are merged.
 */
export class HeartbeatSender {
  readonly stats: HeartbeatStats = {
    heartbeatsSent: 0,
    lastHeartbeatAt: null,
    lastEntity: null,
    lastError: null,
  };
  private readonly lastSent = new Map<string, number>();
  private queue: Heartbeat[] = [];
  private draining = false;

  constructor(private readonly deps: SenderDeps) {}

  send(heartbeat: Heartbeat): void {
    if (this.deps.signal.aborted) return;
    const queued = this.queue.find((item) => item.entity === heartbeat.entity);
    if (!queued && !heartbeat.isWrite && !heartbeat.force) {
      // Throttle against the last heartbeat that actually went out, not the last one requested.
      const last = this.lastSent.get(heartbeat.entity);
      if (last !== undefined && Date.now() - last < RESEND_AFTER_MS) return;
    }
    if (queued) {
      queued.isWrite ||= heartbeat.isWrite;
      queued.time = Math.max(queued.time, heartbeat.time);
      if (heartbeat.aiLineChanges) {
        queued.aiLineChanges = (queued.aiLineChanges ?? 0) + heartbeat.aiLineChanges;
      }
    } else {
      this.queue.push({ ...heartbeat });
    }
    void this.drain();
  }

  private pruneLastSent(now: number): void {
    for (const [entity, at] of this.lastSent) {
      if (now - at >= RESEND_AFTER_MS) this.lastSent.delete(entity);
    }
  }

  private async drain(): Promise<void> {
    if (this.draining) return;
    this.draining = true;
    try {
      while (this.queue.length > 0 && !this.deps.signal.aborted) {
        const heartbeat = this.queue.shift()!;
        await this.run(heartbeat);
      }
    } finally {
      this.draining = false;
    }
  }

  private async run(heartbeat: Heartbeat): Promise<void> {
    const cli = this.deps.cli();
    if (!cli) {
      // The CLI resolver logs why it is missing. Logging here would repeat for every heartbeat.
      this.stats.lastError = "wakatime-cli is not available";
      return;
    }
    const settings = this.deps.settings();
    const args = buildArgs(heartbeat, settings, this.deps.userAgent());
    // Mark the entity as sent while the CLI runs, and undo that if the send fails.
    const previous = this.lastSent.get(heartbeat.entity);
    const startedAt = Date.now();
    this.lastSent.set(heartbeat.entity, startedAt);
    if (this.lastSent.size > 5000) this.pruneLastSent(startedAt);
    try {
      await execCommand(cli, args, { timeout: 60_000, signal: this.deps.signal });
      this.stats.heartbeatsSent += 1;
      this.stats.lastHeartbeatAt = new Date().toISOString();
      this.stats.lastEntity = heartbeat.entity;
      this.stats.lastError = null;
    } catch (error) {
      if (previous === undefined) this.lastSent.delete(heartbeat.entity);
      else this.lastSent.set(heartbeat.entity, previous);
      if (this.deps.signal.aborted) return;
      const message = redact(describeError(error), settings.apiKey);
      // Log each distinct failure once, without the file path.
      if (message !== this.stats.lastError) console.error(`[wakatime] heartbeat failed: ${message}`);
      this.stats.lastError = message;
    }
  }
}

export function buildArgs(
  heartbeat: Heartbeat,
  settings: WakatimeSettings,
  userAgent: string,
): string[] {
  const args = [
    "--entity",
    heartbeat.entity,
    "--time",
    heartbeat.time.toFixed(3),
    "--category",
    settings.category,
    "--plugin",
    userAgent,
  ];
  if (heartbeat.isWrite) args.push("--write");
  if (heartbeat.unsaved) args.push("--is-unsaved-entity");
  if (heartbeat.alternateProject) args.push("--alternate-project", heartbeat.alternateProject);
  if (heartbeat.projectFolder) args.push("--project-folder", heartbeat.projectFolder);
  if (heartbeat.aiLineChanges) args.push("--ai-line-changes", String(heartbeat.aiLineChanges));
  if (settings.apiKey.trim()) args.push("--key", settings.apiKey.trim());
  if (settings.apiUrl.trim()) args.push("--api-url", settings.apiUrl.trim());
  return args;
}

function describeError(error: unknown): string {
  if (error && typeof error === "object") {
    const { stderr, message, code } = error as { stderr?: unknown; message?: unknown; code?: unknown };
    const detail = typeof stderr === "string" && stderr.trim() ? stderr.trim() : null;
    // wakatime-cli exit codes: 102 = offline (queued), 103 = config error, 104 = invalid key.
    const exit = typeof code === "number" ? ` (exit ${code})` : "";
    if (detail) return `${detail}${exit}`;
    if (typeof message === "string") return `${message}${exit}`;
  }
  return String(error);
}

function redact(text: string, apiKey: string): string {
  const key = apiKey.trim();
  return key ? text.split(key).join("<api key>") : text;
}
