import type { PluginClientContext } from "@getpaseo/plugin/client";
import { WakatimeSettingsScreen } from "./client/settings";

export default function contribute(client: PluginClientContext) {
  client.addSettingsScreen({
    id: "settings",
    title: "WakaTime",
    icon: "Timer",
    Component: WakatimeSettingsScreen,
  });
  return () => {};
}
