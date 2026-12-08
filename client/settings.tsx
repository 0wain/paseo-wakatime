import { type PluginSurfaceProps, useRpc, useSettings } from "@getpaseo/plugin/client";
import {
  SettingsAction,
  SettingsInput,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
} from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import {
  WAKATIME_CATEGORIES,
  type WakatimeSettings,
  wakatimeSettings,
} from "../shared/settings";
import { statusRpc } from "../shared/status";

const CATEGORY_OPTIONS = WAKATIME_CATEGORIES.map((value) => ({
  value,
  label: value.charAt(0).toUpperCase() + value.slice(1),
}));

const INTERVAL_OPTIONS = [
  { value: "120", label: "2 minutes" },
  { value: "300", label: "5 minutes" },
  { value: "600", label: "10 minutes" },
];

/** Maps a stored interval onto the nearest option at or above it. */
function intervalOption(seconds: number): string {
  if (seconds <= 120) return "120";
  return seconds <= 300 ? "300" : "600";
}

export function WakatimeSettingsScreen({ theme, layout }: PluginSurfaceProps) {
  const state = useSettings(wakatimeSettings);
  const fetchStatus = useRpc(statusRpc);
  const status = useQuery({
    queryKey: ["wakatime", "status"],
    queryFn: () => fetchStatus({}),
    refetchInterval: 15_000,
  });

  const [draft, setDraft] = useState<WakatimeSettings | null>(null);
  const values = state.status === "ready" ? state.values : null;
  useEffect(() => {
    if (values) setDraft(values);
  }, [values]);

  const text = { color: theme.colors.foreground };
  const muted = { color: theme.colors.foregroundMuted };
  const padding = layout.compact ? 16 : 24;

  if (state.status === "loading" || (state.status === "ready" && !draft)) {
    return (
      <View style={{ flex: 1, padding, backgroundColor: theme.colors.surface0 }}>
        <Text style={muted}>Loading WakaTime settings…</Text>
      </View>
    );
  }
  if (state.status !== "ready" || !draft) {
    return (
      <View style={{ flex: 1, padding, backgroundColor: theme.colors.surface0 }}>
        <Text style={{ color: theme.colors.statusDanger }}>
          {"error" in state ? state.error : "Settings are unavailable"}
        </Text>
        <SettingsAction
          label="Settings could not be read"
          actionLabel="Reset to defaults"
          onPress={() => void state.reset()}
        />
      </View>
    );
  }

  const update = (patch: Partial<WakatimeSettings>) => setDraft({ ...draft, ...patch });
  const dirty = JSON.stringify(draft) !== JSON.stringify(state.values);
  const info = status.data;

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.colors.surface0 }}
      contentContainerStyle={{ padding, gap: 24 }}
    >
      <SettingsSection title="Status">
        <SettingsRow label="wakatime-cli" hint={info?.cliPath ?? undefined}>
          <Text style={muted}>
            {status.isLoading
              ? "Checking…"
              : info?.cliState === "ready"
                ? (info.cliVersion ?? "Ready")
                : (info?.cliState ?? "Unavailable")}
          </Text>
        </SettingsRow>
        <SettingsRow label="Today" hint="Reported by wakatime-cli --today">
          <Text style={text}>{info?.today ?? "No data"}</Text>
        </SettingsRow>
        <SettingsRow
          label="Heartbeats sent"
          hint={
            info?.lastHeartbeatAt
              ? `Last at ${new Date(info.lastHeartbeatAt).toLocaleTimeString()}${info.lastEntity ? ` for ${info.lastEntity}` : ""}`
              : undefined
          }
          error={info?.lastError ?? (status.error ? String(status.error) : null)}
        >
          <Text style={text}>
            {info ? `${info.heartbeatsSent} (${info.activeTurns} active turns)` : "-"}
          </Text>
        </SettingsRow>
      </SettingsSection>

      <SettingsSection title="Tracking">
        <SettingsSwitch
          label="Send heartbeats"
          hint="Report agent activity to WakaTime while turns run"
          value={draft.enabled}
          onValueChange={(enabled) => update({ enabled })}
        />
        <SettingsSelect
          label="Category"
          hint="The category WakaTime files agent activity under"
          value={draft.category}
          options={CATEGORY_OPTIONS}
          onValueChange={(category) => update({ category })}
        />
        <SettingsSelect
          label="Keep-alive interval"
          hint="How often a running turn sends a heartbeat when no files change"
          value={intervalOption(draft.heartbeatIntervalSeconds)}
          options={INTERVAL_OPTIONS}
          onValueChange={(value) => update({ heartbeatIntervalSeconds: Number(value) })}
        />
        <SettingsSwitch
          label="Track files the agent reads"
          hint="Off sends file heartbeats for edits and writes only"
          value={draft.trackReads}
          onValueChange={(trackReads) => update({ trackReads })}
        />
        <SettingsSwitch
          label="Track background agents"
          hint="Include hidden agents such as automations"
          value={draft.includeBackgroundAgents}
          onValueChange={(includeBackgroundAgents) => update({ includeBackgroundAgents })}
        />
      </SettingsSection>

      <SettingsSection title="Connection">
        <SettingsInput
          label="API key"
          hint="Leave empty to use api_key from ~/.wakatime.cfg"
          initialValue={draft.apiKey}
          placeholder="waka_…"
          secureTextEntry
          onChangeText={(apiKey) => update({ apiKey })}
        />
        <SettingsInput
          label="API URL"
          hint="Leave empty for https://api.wakatime.com/api/v1"
          initialValue={draft.apiUrl}
          placeholder="https://api.wakatime.com/api/v1"
          onChangeText={(apiUrl) => update({ apiUrl })}
        />
        <SettingsInput
          label="wakatime-cli path"
          hint="Leave empty to use ~/.wakatime, PATH, or download it automatically. A leading ~ is expanded."
          initialValue={draft.cliPath}
          placeholder="~/.wakatime/wakatime-cli"
          onChangeText={(cliPath) => update({ cliPath })}
        />
      </SettingsSection>

      <SettingsAction
        label={dirty ? "You have unsaved changes" : "Settings are saved"}
        error={state.saveError}
        actionLabel={state.saving ? "Saving…" : "Save"}
        disabled={!dirty || state.saving}
        onPress={() => {
          void state.save(draft, state.revision).then(() => status.refetch());
        }}
      />
    </ScrollView>
  );
}
