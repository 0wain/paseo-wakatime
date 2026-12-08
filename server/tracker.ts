import type { PluginHookAgent, PluginHookContext } from "@getpaseo/plugin/server";
import path from "node:path";
import type { WakatimeSettings } from "../shared/settings";
import type { HeartbeatSender } from "./heartbeat";

/** Pause keep-alive heartbeats while a turn shows no timeline activity for this long. */
const IDLE_LIMIT_MS = 15 * 60 * 1000;
/** WakaTime accepts the same entity at most once every 2 minutes, so shorter intervals do nothing. */
const MIN_INTERVAL_SECONDS = 120;

interface TurnState {
  agentId: string;
  cwd: string;
  projectName: string | null;
  projectFolder: string | null;
  lastFile: string | null;
  lastActivityAt: number;
  seenCalls: Set<string>;
  timer: ReturnType<typeof setInterval> | null;
  unsubscribe: (() => void) | null;
  ended: boolean;
}

type PaseoApi = PluginHookContext["paseo"];
type TimelineEvent = Parameters<
  Parameters<ReturnType<PaseoApi["agents"]["ref"]>["timeline"]["subscribe"]>[0]
>[0];

interface ToolCallLike {
  type: "tool_call";
  callId: string;
  status: string;
  detail: { type: string; filePath?: unknown; [key: string]: unknown };
}

/**
 * Tracks running agent turns. Each turn sends a heartbeat when it starts, keep-alive heartbeats
 * while it runs, and file heartbeats for the files that the agent reads, edits, and writes.
 */
export class TurnTracker {
  private readonly turns = new Map<string, TurnState>();

  constructor(
    private readonly sender: HeartbeatSender,
    private readonly settings: () => WakatimeSettings,
  ) {}

  get activeTurns(): number {
    return this.turns.size;
  }

  async start(agent: PluginHookAgent, paseo: PaseoApi): Promise<void> {
    const settings = this.settings();
    if (!settings.enabled) return;
    if (agent.background && !settings.includeBackgroundAgents) return;

    this.end(agent.id, false);
    const state: TurnState = {
      agentId: agent.id,
      cwd: agent.cwd,
      projectName: null,
      projectFolder: agent.cwd,
      lastFile: null,
      lastActivityAt: Date.now(),
      seenCalls: new Set(),
      timer: null,
      unsubscribe: null,
      ended: false,
    };
    this.turns.set(agent.id, state);

    const ref = paseo.agents.ref(agent.id);
    try {
      const snapshot = await ref.refresh();
      const project = snapshot?.project;
      if (project) {
        state.projectName = project.projectName;
        state.projectFolder = project.checkout.worktreeRoot ?? project.checkout.cwd ?? agent.cwd;
      }
    } catch (error) {
      console.error(`[wakatime] could not load project for agent ${agent.id}: ${String(error)}`);
    }
    if (state.ended) return;

    this.keepAlive(state);
    const intervalSeconds = Math.max(
      MIN_INTERVAL_SECONDS,
      this.settings().heartbeatIntervalSeconds,
    );
    state.timer = setInterval(() => {
      // An idle turn stays subscribed. Keep-alives resume with its next timeline activity.
      if (Date.now() - state.lastActivityAt > IDLE_LIMIT_MS) return;
      this.keepAlive(state);
    }, intervalSeconds * 1000);

    try {
      const subscription = ref.timeline.subscribe((event) => this.onTimeline(state, event));
      state.unsubscribe = subscription;
      subscription.ready.catch((error: unknown) => {
        console.error(`[wakatime] timeline subscription for ${agent.id} failed: ${String(error)}`);
      });
      if (state.ended) subscription();
    } catch (error) {
      console.error(`[wakatime] could not subscribe to agent ${agent.id}: ${String(error)}`);
    }
  }

  /** Ends tracking for an agent. Sends a final heartbeat when `flush` is true. */
  end(agentId: string, flush = true): void {
    const state = this.turns.get(agentId);
    if (!state) return;
    this.turns.delete(agentId);
    state.ended = true;
    if (state.timer) clearInterval(state.timer);
    try {
      state.unsubscribe?.();
    } catch {
      // The subscription may already be released.
    }
    // The final heartbeat marks when the turn ended, so it skips the 2 minute throttle.
    if (flush) this.keepAlive(state, true);
  }

  dispose(): void {
    for (const agentId of [...this.turns.keys()]) this.end(agentId, false);
  }

  private keepAlive(state: TurnState, force = false): void {
    const entity = state.lastFile ?? state.cwd;
    this.sender.send({
      entity,
      isWrite: false,
      time: Date.now() / 1000,
      alternateProject: state.projectName,
      projectFolder: state.projectFolder,
      unsaved: state.lastFile === null,
      force,
    });
  }

  private onTimeline(state: TurnState, event: TimelineEvent): void {
    if (state.ended || !("event" in event)) return;
    const streamEvent = event.event;
    if (
      streamEvent.type === "turn_completed" ||
      streamEvent.type === "turn_failed" ||
      streamEvent.type === "turn_canceled"
    ) {
      this.end(state.agentId);
      return;
    }
    if (streamEvent.type !== "timeline") return;
    const wasIdle = Date.now() - state.lastActivityAt > IDLE_LIMIT_MS;
    state.lastActivityAt = Date.now();
    if (wasIdle) this.keepAlive(state);

    const item = streamEvent.item as { type: string };
    if (item.type !== "tool_call") return;
    const call = item as ToolCallLike;
    if (call.status !== "completed" || state.seenCalls.has(call.callId)) return;

    const { detail } = call;
    const isWrite = detail.type === "edit" || detail.type === "write";
    const isRead = detail.type === "read";
    if (!isWrite && !(isRead && this.settings().trackReads)) return;
    if (typeof detail.filePath !== "string" || !detail.filePath) return;
    state.seenCalls.add(call.callId);

    const filePath = path.resolve(state.cwd, detail.filePath);
    state.lastFile = filePath;
    const timestamp = "timestamp" in event ? Date.parse(event.timestamp) : NaN;
    this.sender.send({
      entity: filePath,
      isWrite,
      time: (Number.isFinite(timestamp) ? timestamp : Date.now()) / 1000,
      alternateProject: state.projectName,
      projectFolder: state.projectFolder,
      aiLineChanges: isWrite ? countLineChanges(detail) : undefined,
    });
  }
}

/** Lines added plus removed, from the edit's diff or its before and after text. */
export function countLineChanges(detail: ToolCallLike["detail"]): number | undefined {
  if (typeof detail.unifiedDiff === "string" && detail.unifiedDiff) {
    let changes = 0;
    for (const line of detail.unifiedDiff.split("\n")) {
      if (line.startsWith("+++") || line.startsWith("---")) continue;
      if (line.startsWith("+") || line.startsWith("-")) changes += 1;
    }
    return changes || undefined;
  }
  if (detail.type === "edit") {
    const removed = typeof detail.oldString === "string" ? countLines(detail.oldString) : 0;
    const added = typeof detail.newString === "string" ? countLines(detail.newString) : 0;
    return removed + added || undefined;
  }
  if (detail.type === "write" && typeof detail.content === "string") {
    return countLines(detail.content) || undefined;
  }
  return undefined;
}

function countLines(text: string): number {
  if (!text) return 0;
  const lines = text.split("\n").length;
  return text.endsWith("\n") ? lines - 1 : lines;
}
