import { homedir } from 'node:os';
import { join } from 'node:path';
import { paths } from '../config/paths';

/**
 * Logical service name — used as the launchd label AND as the systemd
 * unit name. Single-instance for now; if we ever support multiple bots
 * per machine the suffix can grow `.{appid}` without breaking installs.
 */
export const SERVICE_NAME = 'lark-channel-bridge.bot';

// === macOS launchd ===

export const LAUNCH_AGENT_LABEL = `ai.${SERVICE_NAME}`;

/**
 * macOS convention: user LaunchAgents under `~/Library/LaunchAgents/`.
 * launchd discovers plists only from a few well-known paths.
 */
export function launchAgentPlistPath(): string {
  return join(homedir(), 'Library', 'LaunchAgents', `${LAUNCH_AGENT_LABEL}.plist`);
}

// === Linux systemd (user units) ===

export const SYSTEMD_UNIT_NAME = `${SERVICE_NAME}.service`;

/**
 * Linux convention: user systemd units under
 * `$XDG_CONFIG_HOME/systemd/user/`, defaulting to
 * `~/.config/systemd/user/` when XDG_CONFIG_HOME isn't set.
 */
export function systemdUnitPath(): string {
  const base = process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config');
  return join(base, 'systemd', 'user', SYSTEMD_UNIT_NAME);
}

// === Windows Task Scheduler ===

/**
 * schtasks task name. Backslashes turn into Task Scheduler "folders" so
 * `LarkChannelBridge\Bot` would create a Bot task under a LarkChannelBridge
 * folder. We keep it flat for now.
 */
export const WINDOWS_TASK_NAME = 'LarkChannelBridge.Bot';

/**
 * The wrapper .cmd script schtasks invokes. schtasks `/TR` accepts a
 * command line directly, but we want stdout/stderr redirection + a PATH
 * override, which means wrapping in a script.
 */
export function windowsLauncherCmdPath(): string {
  return join(paths.appDir, 'daemon-launcher.cmd');
}

// === Daemon log paths (platform-agnostic) ===

/**
 * Daemon stdout/stderr go alongside the bridge's own structured logs in
 * `~/.lark-channel/logs/` so users only need to remember one path. Filenames
 * are `daemon-*` to keep them distinct from the rolling per-day JSON files.
 */
export function daemonLogDir(): string {
  return join(paths.appDir, 'logs');
}

export function daemonStdoutPath(): string {
  return join(daemonLogDir(), 'daemon-stdout.log');
}

export function daemonStderrPath(): string {
  return join(daemonLogDir(), 'daemon-stderr.log');
}

// === npx-launch guard ===

/**
 * True iff this process was launched via `npx`. npx puts the package CLI
 * in `~/.npm/_npx/<hash>/...` (or under `$NPM_CONFIG_CACHE/_npx/...` on
 * non-default installs), which is a transient cache directory that npm
 * garbage-collects on its own schedule.
 *
 * Path-matching via `/_npx/` segment catches both layouts. We check both
 * `process.argv[1]` (the entry script, where npm symlinks the package
 * bin) and `process.execPath` (the Node binary, which npx 11+ also
 * stages under _npx in some configs).
 */
export function isRunningUnderNpx(): boolean {
  const entry = process.argv[1] ?? '';
  const exec = process.execPath ?? '';
  return /[/\\]_npx[/\\]/.test(entry) || /[/\\]_npx[/\\]/.test(exec);
}

/**
 * Refuse to proceed with daemon installation when running under npx.
 *
 * The launchd plist (macOS) / systemd unit (Linux) / schtasks command
 * (Windows) we emit hard-codes `process.argv[1]` and `process.execPath`
 * — those are stable for a globally-installed CLI but pointing at the
 * npx cache makes the registration brittle: as soon as npm GCs the
 * `_npx/<hash>` directory, the daemon can't restart, and the operator
 * has no way to recover remotely (which is exactly the "I'm away from
 * my Mac" scenario this daemon exists for).
 *
 * We exit non-zero with a hint instead of silently installing a
 * doomed plist. The operator can still use `npx lark-channel-bridge run`
 * for foreground experimentation — that's a single process, not a
 * service registration, and doesn't survive npm cache eviction anyway.
 */
export function ensureNotRunningUnderNpx(): void {
  if (!isRunningUnderNpx()) return;
  const lines = [
    '',
    '❌ 检测到 bridge 是通过 npx 启动的 — 不能用 `start` 注册 daemon。',
    '',
    'daemon 的 launchd plist / systemd unit 会硬编码当前 CLI 路径，',
    '而 npx 把 CLI 放在 ~/.npm/_npx/<hash>/ 临时缓存里。npm 自动清理',
    '缓存后 plist 指向就失效，daemon 永远起不来 — 出门后没法恢复。',
    '',
    '正确做法 (二选一):',
    '  1. 全局安装再 start (推荐):',
    '       npm install -g lark-channel-bridge',
    '       lark-channel-bridge start',
    '',
    '  2. 仅前台调试，不注册 daemon:',
    '       npx lark-channel-bridge run',
    '',
  ];
  for (const line of lines) console.error(line);
  process.exit(1);
}
