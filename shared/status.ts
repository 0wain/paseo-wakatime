import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const PLUGIN_NAME = "paseo-wakatime";
export const PLUGIN_VERSION = "0.1.0";

export const statusRpc = defineRpc({
  name: "wakatime.status",
  input: z.object({}),
  output: z.object({
    cliPath: z.string().nullable(),
    cliVersion: z.string().nullable(),
    cliState: z.enum(["resolving", "ready", "installing", "missing"]),
    activeTurns: z.number(),
    heartbeatsSent: z.number(),
    lastHeartbeatAt: z.string().nullable(),
    lastEntity: z.string().nullable(),
    lastError: z.string().nullable(),
    today: z.string().nullable(),
  }),
});

export type WakatimeStatus = z.output<typeof statusRpc.output>;
