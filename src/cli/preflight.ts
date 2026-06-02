import { spawn, spawnSync } from 'node:child_process';
import * as p from '@clack/prompts';

const INSTALL_TIMEOUT_MS = 5 * 60 * 1000;
const BIND_TIMEOUT_MS = 30 * 1000;

const BOLD = '\x1b[1m';
const RESET = '\x1b[0m';

const MANUAL_INSTALL_HINT = [
  '手动安装命令:',
  `  ${BOLD}npm install -g @larksuite/cli${RESET}`,
  `  ${BOLD}lark-cli config bind --source lark-channel --identity bot-only${RESET}`,
  '',
  '完整文档: https://github.com/larksuite/cli',
].join('\n');

export interface PreFlightOptions {
  /** Skip lark-cli auto-install + bind. */
  skipCheckLarkCli?: boolean;
  /** Skip the "you're about to leave the machine" environment hints
   * (sleep / power / Feishu API reachability). Mostly useful for tests. */
  skipCheckEnvironment?: boolean;
}

export async function preFlightChecks(opts: PreFlightOptions): Promise<void> {
  await checkLarkCli(opts);
  await checkOperatingEnvironment(opts);
}

async function checkLarkCli(opts: PreFlightOptions): Promise<void> {
  if (opts.skipCheckLarkCli) return;
  if (isLarkCliInstalled()) return;

  console.log(
    [
      '',
      'ℹ️  lark-cli 未安装',
      '',
      'lark-cli 是飞书的命令行工具,装上后 Claude 可以:',
      '  • 主动发送交互卡片 / 表单',
      '  • 查询日历、文档、待办、OKR、考勤',
      '  • 200+ 飞书 API 命令',
      '',
    ].join('\n'),
  );

  // Non-TTY (daemon / launchd / nohup / CI): don't auto-install — users
  // running headless typically don't expect a long network install to fire
  // under them. Print manual hint and continue startup.
  if (!process.stdin.isTTY) {
    console.log(`(非交互模式,跳过自动安装)\n\n${MANUAL_INSTALL_HINT}\n`);
    return;
  }

  p.intro('Setting up lark-cli');

  // Step 1: install
  const sInstall = p.spinner();
  sInstall.start('Installing lark-cli');
  const installResult = await runCapture(
    'npm',
    ['install', '-g', '@larksuite/cli'],
    INSTALL_TIMEOUT_MS,
  );
  if (!installResult.success || !isLarkCliInstalled()) {
    sInstall.error('Install failed');
    if (installResult.output.trim()) {
      console.error(installResult.output);
    }
    p.outro('lark-cli 安装未完成');
    printInstallFailedWarning();
    return;
  }
  sInstall.stop('Installed');

  // Step 2: bind
  const sBind = p.spinner();
  sBind.start('Binding to bridge credentials');
  const bindResult = await runCapture(
    'lark-cli',
    ['config', 'bind', '--source', 'lark-channel', '--identity', 'bot-only'],
    BIND_TIMEOUT_MS,
  );
  if (!bindResult.success) {
    sBind.error('Bind failed');
    if (bindResult.output.trim()) {
      console.log(bindResult.output);
    }
    p.outro('lark-cli 已装,但自动 bind 失败');
    console.log(
      `请手动执行:\n  ${BOLD}lark-cli config bind --source lark-channel --identity bot-only${RESET}\n`,
    );
    return;
  }
  sBind.stop('Bound');
  p.outro('Done');
}

function printInstallFailedWarning(): void {
  console.error(
    [
      '',
      `${BOLD}╔════════════════════════════════════════════════════════════════╗${RESET}`,
      `${BOLD}║  ⚠️  lark-cli 自动安装失败                                     ║${RESET}`,
      `${BOLD}╚════════════════════════════════════════════════════════════════╝${RESET}`,
      '',
      '原因可能是:网络不通 / npm 全局安装无权限 / registry 异常',
      '',
      'Bridge 仍会继续启动,但 Claude 工具调用会受限。',
      '请手动执行:',
      '',
      `  ${BOLD}npm install -g @larksuite/cli${RESET}`,
      `  ${BOLD}lark-cli config bind --source lark-channel --identity bot-only${RESET}`,
      '',
      '完整文档: https://github.com/larksuite/cli',
      '装完之后无需重启 bridge(它只在启动时检测一次)。',
      '',
    ].join('\n'),
  );
}

function isLarkCliInstalled(): boolean {
  try {
    const result = spawnSync('lark-cli', ['--version'], {
      stdio: ['ignore', 'ignore', 'ignore'],
      shell: process.platform === 'win32',
    });
    return result.status === 0;
  } catch {
    return false;
  }
}

/**
 * Hints for the "I'm about to leave the machine" deployment scenario. All
 * checks are non-fatal — they emit warnings to stderr but never block
 * startup. The premise: most of the time the operator already knows their
 * setup; the warnings exist for the case where they forgot one thing.
 *
 * Probes are bounded (5s network timeout, single spawnSync for pmset) so a
 * weird environment can't stall preflight indefinitely.
 */
async function checkOperatingEnvironment(opts: PreFlightOptions): Promise<void> {
  if (opts.skipCheckEnvironment) return;
  if (process.platform === 'darwin') {
    checkMacosSleep();
    checkMacosPower();
  }
  await checkFeishuApiReachable();
}

function checkMacosSleep(): void {
  // `pmset -g` first line shows current power profile. Look for `sleep N`
  // greater than 0 = the machine will auto-sleep after N minutes idle.
  // `displaysleep` not enough — display can sleep without the machine
  // sleeping (clamshell mode etc); only `sleep` actually pauses the daemon.
  const out = readPmset(['-g']);
  if (!out) return;
  const m = out.match(/^\s*sleep\s+(\d+)/m);
  const raw = m?.[1];
  if (!raw) return;
  const minutes = Number.parseInt(raw, 10);
  if (!Number.isFinite(minutes) || minutes <= 0) return;
  console.warn(
    [
      '',
      `⚠️  macOS 系统睡眠未禁用 (当前 ${minutes} 分钟空闲自动睡眠)`,
      '   出门期间 Mac 进入睡眠会暂停 launchd 子进程,bot 会失联直到你回家。',
      '   建议:',
      '     • 临时:用 caffeinate 包裹启动 — caffeinate -i lark-channel-bridge start',
      '     • 长期:开发者模式设永不睡眠 — sudo pmset -a sleep 0',
      '',
    ].join('\n'),
  );
}

function checkMacosPower(): void {
  const out = readPmset(['-g', 'batt']);
  if (!out) return;
  // pmset -g batt prints "Now drawing from 'AC Power'" or "'Battery Power'".
  // We warn on Battery — drainage during a multi-hour absence kills the bot.
  if (/Now drawing from 'AC Power'/i.test(out)) return;
  const battPct = out.match(/(\d+)%/);
  const pctStr = battPct ? ` (剩余 ${battPct[1]}%)` : '';
  console.warn(
    [
      '',
      `⚠️  当前为电池供电${pctStr}`,
      '   出门期间 bot 必须接电源,否则随电量耗尽 Mac 关机 = bot 离线。',
      '',
    ].join('\n'),
  );
}

function readPmset(args: string[]): string {
  // pmset is macOS-only; on other platforms this just returns ''.
  try {
    const r = spawnSync('pmset', args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 2000,
    });
    if (r.status !== 0) return '';
    return r.stdout ?? '';
  } catch {
    return '';
  }
}

async function checkFeishuApiReachable(): Promise<void> {
  // Probe both Feishu and Lark tenants — operator may use either. We warn
  // only when BOTH are unreachable: one of them being blocked is expected
  // (geo restrictions, internal firewalls) and shouldn't generate noise.
  const probes: Array<{ name: string; host: string }> = [
    { name: 'open.feishu.cn', host: 'open.feishu.cn' },
    { name: 'open.larksuite.com', host: 'open.larksuite.com' },
  ];
  const results = await Promise.all(
    probes.map(async (p) => ({ p, ok: await probeHttps(p.host, 5_000) })),
  );
  if (results.every((r) => !r.ok)) {
    console.warn(
      [
        '',
        '⚠️  无法连通飞书 / Lark API (5 秒内均无响应):',
        ...results.map((r) => `   • ${r.p.name}`),
        '   bot 起来后将无法建立 WebSocket 长连。检查网络 / VPN / 代理设置。',
        '',
      ].join('\n'),
    );
  }
}

async function probeHttps(host: string, timeoutMs: number): Promise<boolean> {
  // Node 20+ has global fetch. HEAD is enough — we don't need the body,
  // just want to know the TCP+TLS+DNS path is alive. Any 2xx/3xx/4xx
  // response means "reachable"; only 5xx or network errors count as down.
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(`https://${host}/`, {
        method: 'HEAD',
        signal: controller.signal,
      });
      return resp.status < 500;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return false;
  }
}

interface RunResult {
  success: boolean;
  /** Captured stdout + stderr from the child. Useful only on failure. */
  output: string;
}

/**
 * Run a child process, capture stdout/stderr to a buffer (keeps the
 * surrounding clack spinner UI clean), enforce a timeout. Used for the
 * npm install and lark-cli bind steps in the preflight check.
 */
async function runCapture(
  cmd: string,
  args: string[],
  timeoutMs: number,
): Promise<RunResult> {
  const onWindows = process.platform === 'win32';
  let captured = '';
  let timedOut = false;

  const exitCode = await new Promise<number | null>((resolve) => {
    const child = spawn(cmd, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: onWindows,
    });
    child.stdout?.on('data', (b: Buffer) => {
      captured += b.toString('utf8');
    });
    child.stderr?.on('data', (b: Buffer) => {
      captured += b.toString('utf8');
    });

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
    }, timeoutMs);

    child.once('error', () => {
      clearTimeout(timer);
      resolve(null);
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });

  return { success: !timedOut && exitCode === 0, output: captured };
}
