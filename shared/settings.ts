import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

/** Heartbeat categories accepted by wakatime-cli `--category`. */
export const WAKATIME_CATEGORIES = [
  "coding",
  "ai coding",
  "building",
  "debugging",
  "planning",
  "researching",
  "code reviewing",
  "writing tests",
  "writing docs",
] as const;

export type WakatimeCategory = (typeof WAKATIME_CATEGORIES)[number];

export const wakatimeSettings = defineSettings({
  id: "wakatime",
  scope: "host",
  version: 1,
  schema: z.object({
    /** Send heartbeats while agents work. */
    enabled: z.boolean().default(true),
    /**
     * Category attached to every heartbeat. wakatime-cli 2.28 drops "ai coding" heartbeats that
     * plugins send (it derives AI time from agent transcripts itself), so the default is "coding".
     */
    category: z.enum(WAKATIME_CATEGORIES).default("coding"),
    /**
     * Seconds between keep-alive heartbeats during a running turn. Values under 120 are treated
     * as 120, because WakaTime accepts the same entity at most once every 2 minutes.
     */
    heartbeatIntervalSeconds: z.number().int().min(30).max(600).default(120),
    /** Track agents that Paseo runs in the background (hidden subagents, automations). */
    includeBackgroundAgents: z.boolean().default(false),
    /** Track files the agent only reads, not just the files it edits. */
    trackReads: z.boolean().default(true),
    /** Optional API key. Empty means wakatime-cli reads `~/.wakatime.cfg`. */
    apiKey: z.string().default(""),
    /** Optional API URL, for self-hosted WakaTime-compatible servers. */
    apiUrl: z.string().default(""),
    /** Optional absolute path to wakatime-cli. Empty means auto-detect or install. */
    cliPath: z.string().default(""),
  }),
});

export type WakatimeSettings = z.output<typeof wakatimeSettings.schema>;
