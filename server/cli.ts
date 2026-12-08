import { execCommand } from "@getpaseo/plugin/server";
import { constants as fsConstants } from "node:fs";
import { access, chmod, mkdir, rm, symlink, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const RELEASE_BASE = "https://github.com/wakatime/wakatime-cli/releases/latest/download";

/** `~/.wakatime`, or `$WAKATIME_HOME/.wakatime` like the official editor plugins. */
export function resourcesDir(): string {
  const home = process.env.WAKATIME_HOME?.trim() || os.homedir();
  return path.join(home, ".wakatime");
}

function cliOs(): string {
  switch (process.platform) {
    case "win32":
      return "windows";
    default:
      return process.platform; // darwin, linux, freebsd, openbsd, netbsd
  }
}

function cliArch(): string {
  switch (process.arch) {
    case "x64":
      return "amd64";
    case "ia32":
      return "386";
    case "arm64":
      return "arm64";
    case "arm":
      return "arm";
    default:
      return process.arch;
  }
}

const isWindows = process.platform === "win32";

/** e.g. `wakatime-cli-darwin-arm64`, the asset name used by wakatime-cli releases. */
export function binaryName(): string {
  return `wakatime-cli-${cliOs()}-${cliArch()}${isWindows ? ".exe" : ""}`;
}

/** Expands a leading `~` to the home directory. The shell is not involved, so do it here. */
export function expandHome(file: string): string {
  if (file === "~") return os.homedir();
  if (file.startsWith("~/") || file.startsWith("~\\")) return path.join(os.homedir(), file.slice(2));
  return file;
}

async function isExecutable(file: string): Promise<boolean> {
  try {
    await access(file, isWindows ? fsConstants.F_OK : fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Finds wakatime-cli: the configured path, then the binary the official plugins install in
 * `~/.wakatime`, then `wakatime-cli` on PATH. Returns null when none is usable.
 */
export async function findCli(configuredPath: string): Promise<string | null> {
  if (configuredPath.trim()) {
    const configured = expandHome(configuredPath.trim());
    return (await isExecutable(configured)) ? configured : null;
  }
  const dir = resourcesDir();
  for (const candidate of [path.join(dir, binaryName()), path.join(dir, "wakatime-cli")]) {
    if (await isExecutable(candidate)) return candidate;
  }
  try {
    await execCommand("wakatime-cli", ["--version"], { timeout: 10_000 });
    return "wakatime-cli";
  } catch {
    return null;
  }
}

export async function cliVersion(cli: string): Promise<string | null> {
  try {
    const { stdout } = await execCommand(cli, ["--version"], { timeout: 10_000 });
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

/**
 * Downloads the latest wakatime-cli release for this OS and architecture into `~/.wakatime`,
 * following https://wakatime.com/help/creating-plugin. Returns the binary path.
 */
export async function installCli(signal: AbortSignal): Promise<string> {
  const dir = resourcesDir();
  await mkdir(dir, { recursive: true });
  const asset = binaryName().replace(/\.exe$/, "");
  const zipPath = path.join(dir, `${asset}.zip`);

  const response = await fetch(`${RELEASE_BASE}/${asset}.zip`, { signal });
  if (!response.ok) {
    throw new Error(`Downloading ${asset}.zip failed with HTTP ${response.status}`);
  }
  await writeFile(zipPath, new Uint8Array(await response.arrayBuffer()));

  try {
    if (isWindows) {
      await execCommand(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          `Expand-Archive -Force -LiteralPath '${zipPath}' -DestinationPath '${dir}'`,
        ],
        { timeout: 120_000, signal },
      );
    } else {
      await execCommand("unzip", ["-o", "-q", zipPath, "-d", dir], { timeout: 120_000, signal });
    }
  } finally {
    await rm(zipPath, { force: true });
  }

  const binary = path.join(dir, binaryName());
  if (!isWindows) {
    await chmod(binary, 0o755);
    // Official plugins also expose a stable `wakatime-cli` symlink.
    const link = path.join(dir, "wakatime-cli");
    await unlink(link).catch(() => undefined);
    await symlink(binary, link).catch(() => undefined);
  }
  return binary;
}
