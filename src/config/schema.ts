export type TenantBrand = 'feishu' | 'lark';

/**
 * SecretRef points at a secret stored outside this file — keeps secrets out
 * of `config.json` so backups / accidental git commits / log dumps don't
 * leak the bot's App Secret. Mirrors openclaw / lark-cli's `SecretRef`
 * shape so lark-cli's `--source lark-channel` reads it through the same
 * generic `ResolveSecretInput` pipeline as openclaw.
 *
 *   - `env`:  value is in process env at `id` (optionally allowlisted via provider)
 *   - `file`: value is at the path `id` (or `provider.path` if provider config)
 *   - `exec`: spawn `provider.command`, send JSON over stdin, read JSON from stdout
 */
export interface SecretRef {
  source: 'env' | 'file' | 'exec';
  provider?: string;
  id: string;
}

/** A secret field can be either a plain string (potentially a `${VAR}`
 * template) or a SecretRef. JSON deserializer accepts both forms. */
export type SecretInput = string | SecretRef;

export interface AppCredentials {
  id: string;
  secret: SecretInput;
  tenant: TenantBrand;
}

/**
 * `secrets.providers` is openclaw-compatible: each named provider declares
 * how SecretRefs resolve to plaintext (env allowlist, file path, exec
 * command). Only the fields actually consumed by bridge's resolver are
 * typed here; lark-cli reads the same JSON via its richer Go types.
 */
export interface ProviderConfig {
  source: 'env' | 'file' | 'exec';
  /** env: allowlist of env var names that ref.id is allowed to be in. */
  allowlist?: string[];
  /** file: optional base path; ref.id is joined onto it. */
  path?: string;
  /** exec: command to spawn + args. */
  command?: string;
  args?: string[];
  /** exec: explicit env to inject (key=value pairs). */
  env?: Record<string, string>;
  /** exec: env var names to pass through from parent env. */
  passEnv?: string[];
  /** exec: max ms to wait for the child. */
  noOutputTimeoutMs?: number;
  /** exec: max stdout bytes accepted before treating as runaway. */
  maxOutputBytes?: number;
}

export interface SecretsConfig {
  providers?: Record<string, ProviderConfig>;
  defaults?: { env?: string; file?: string; exec?: string };
}

/**
 * How replies are rendered in IM chats:
 *   - `card`: full interactive card (tool panels, ⏹ button, footer status)
 *   - `markdown`: lightweight streaming markdown card (typewriter, no buttons)
 *   - `text`: plain markdown post sent once at run completion (no streaming)
 *
 * Pre-0.1.27 only had `card` and `text`, where `text` meant what's now called
 * `markdown`. See `messageReplyMigrated` for the auto-coercion logic.
 */
export type MessageReplyMode = 'card' | 'markdown' | 'text';

/**
 * Access control settings. Fail-secure semantics: all three lists default to
 * "no one" when empty / undefined. The wizard seeds the QR scanner's open_id
 * into `admins` + `allowedUsers` on first registration so the operator can
 * always reach their own bot; everyone else must be explicitly added via
 * `/config`. Admins always bypass `allowedUsers` — that's the escape hatch
 * if the operator misconfigures the user list and locks themselves out
 * (they can still DM as admin and fix it).
 */
/**
 * Bridge-layer dangerous-pattern guard config. The default rule set
 * (rm -rf, sudo, curl|sh, .pem, .aws/credentials, ssh private keys, git
 * URLs with embedded tokens, fork bombs, mkfs/dd-to-disk) always applies
 * unless explicitly silenced via `allow`. `extra` lets the operator add
 * deployment-specific rules without forking the source.
 */
export interface DangerousPatternsConfig {
  /** Additional regex patterns. Each tried with the JS RegExp constructor;
   * an invalid pattern is dropped silently (scanForDangerousPatterns returns
   * matches from only the valid ones — failing the whole scan because of one
   * bad regex would be worse than missing one rule). */
  extra?: Array<{ label: string; reason: string; pattern: string; flags?: string }>;
  /** Labels of built-in rules to silence. Useful if a particular default
   * turns out to be too noisy for the operator's actual workflow. */
  allow?: string[];
}

export interface AppAccess {
  /** open_id whitelist for who can interact with the bot (DM + group @bot).
   * Empty/undefined = no one is allowed (admins still pass via bypass). */
  allowedUsers?: string[];
  /** chat_id whitelist for groups the bot responds in. p2p is unaffected by
   * this list (handled by `allowedUsers` + DM-only delivery). Empty/undefined
   * = no group is allowed. */
  allowedChats?: string[];
  /** open_id list with admin privileges. Gates sensitive commands
   * (/account, /config, /exit, /reconnect, /doctor, /cd, /ws) AND bypasses
   * `allowedUsers`. Empty/undefined = no admin (admin commands refused). */
  admins?: string[];
}

export interface AppPreferences {
  /** Reply rendering mode for IM (group/p2p) messages. Default 'card'. */
  messageReply?: MessageReplyMode;
  /**
   * Internal marker: pre-0.1.27 the value `'text'` meant "lightweight
   * streaming markdown card" (what's now called `'markdown'`). On upgrade
   * we'd silently switch those users to true plain-text behavior unless we
   * coerce; this flag is set the first time the user submits `/config`
   * after the rename, indicating their `messageReply` value is in the
   * new semantic.
   */
  messageReplyMigrated?: boolean;
  /**
   * Whether to render tool-call blocks (Bash / Read / Edit / ...) in the
   * output. Default true. Turn off if you only care about Claude's final
   * text answer and want to hide the "工具调用过程".
   */
  showToolCalls?: boolean;
  /**
   * Cap on concurrent claude runs across all chats / topics. Excess runs
   * queue FIFO. Default 10. Mostly relevant for topic groups where each
   * topic can spawn its own run; capping protects RAM / token spend.
   */
  maxConcurrentRuns?: number;
  /**
   * Global default idle-timeout for claude runs, in minutes. If claude emits
   * no stream event for this long the bridge kills the run as presumed-hung.
   * Per-scope `/timeout` overrides this.
   *
   * Semantics:
   *   - undefined / not set: defaults to 30 minutes. This protects the "I'm
   *     away from my Mac" deployment scenario where a hung claude is
   *     invisible until the operator returns — 30 idle minutes (no stream
   *     output at all) means something is genuinely stuck, not slow.
   *   - 0: explicit opt-out. Runs can hang indefinitely. Pick this if you
   *     have long-running batches that legitimately stay quiet for hours.
   *   - N > 0: N minutes (clamped to [1, 120]).
   */
  runIdleTimeoutMinutes?: number;
  /**
   * Whether the bot only responds to messages that @-mention it in groups
   * (regular and topic groups). p2p is always unrestricted. Default true:
   * groups are quiet unless the user @bot. Set false to let any group
   * message reach Claude (the 0.1.21-and-earlier behavior).
   *
   * @全员 is never responded to regardless (SDK `respondToMentionAll: false`).
   * Cloud-doc comments still require @-mention unconditionally.
   */
  requireMentionInGroup?: boolean;
  /** Access control — user/chat allowlists + admin gating. See AppAccess. */
  access?: AppAccess;
  /**
   * Bridge-layer prefilter for messages that look high-risk (rm -rf, sudo,
   * curl|sh, .pem paths, etc). Defaults always apply; this field lets the
   * operator silence specific defaults via `allow` or extend with
   * domain-specific rules via `extra`. See `bot/dangerous-patterns.ts` for
   * the rule list and rationale. Undefined/missing = defaults only.
   */
  dangerousPatterns?: DangerousPatternsConfig;
  /**
   * Grace period (ms) between SIGTERM and SIGKILL when killing the claude
   * subprocess. Bumped from a hardcoded 500ms because claude often has its
   * own subprocesses (e.g. lark-cli mid-OAuth) that need a moment to clean
   * up — too short a window and the SIGKILL cascade kills the descendants
   * before they can finish what the user is waiting on. Default 5000ms.
   * Range 100-30000; out-of-range values fall back to default.
   */
  agentStopGraceMs?: number;
}

/**
 * Top-level config shape on disk.
 *
 * `accounts` is a namespace for credential-flavored fields (currently just
 * the bot app, room for OAuth / alternate apps later). `preferences`
 * holds user-tunable behavior knobs. Other future sections (mcp, etc.)
 * belong at this top level alongside them.
 */
export interface AppConfig {
  accounts: {
    app: AppCredentials;
  };
  secrets?: SecretsConfig;
  preferences?: AppPreferences;
}

export function isComplete(cfg: Partial<AppConfig>): cfg is AppConfig {
  const app = cfg.accounts?.app;
  return Boolean(app?.id && hasSecret(app?.secret) && app?.tenant);
}

function hasSecret(s: SecretInput | undefined): boolean {
  if (!s) return false;
  if (typeof s === 'string') return s.length > 0;
  return Boolean(s.source && s.id);
}

/** True iff this credential's secret is stored externally (env/file/exec). */
export function isSecretRef(s: SecretInput): s is SecretRef {
  return typeof s === 'object' && s !== null;
}

/** Account/keystore key for the bot's App Secret. lark-cli also uses a
 * similar `appsecret:` convention so audit/grep is consistent. */
export function secretKeyForApp(appId: string): string {
  return `app-${appId}`;
}

/**
 * Resolve the message-reply preference with default fallback + legacy coerce.
 *
 * Pre-0.1.27 users with `messageReply: 'text'` actually wanted the streaming
 * markdown card (the new `'markdown'`). Until they re-submit `/config`
 * (which sets `messageReplyMigrated: true`), we map their `text` →
 * `markdown` so the behavior stays the same after upgrade.
 *
 * Default for fresh configs (no `messageReply` set) is `'markdown'`.
 */
export function getMessageReplyMode(cfg: AppConfig): MessageReplyMode {
  const raw = cfg.preferences?.messageReply;
  if (raw === 'text' && cfg.preferences?.messageReplyMigrated !== true) {
    return 'markdown';
  }
  if (raw === 'card' || raw === 'markdown' || raw === 'text') return raw;
  return 'markdown';
}

/** Resolve the show-tool-calls preference with default fallback. */
export function getShowToolCalls(cfg: AppConfig): boolean {
  return cfg.preferences?.showToolCalls !== false;
}

/** Resolve the max-concurrent-runs preference with default + sanity clamp. */
export function getMaxConcurrentRuns(cfg: AppConfig): number {
  const raw = cfg.preferences?.maxConcurrentRuns;
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 1) return 10;
  // Reasonable upper bound — at 50+ concurrent claudes the bot box is
  // probably already RAM-starved. Clamp to keep typos from killing the box.
  return Math.min(Math.floor(raw), 50);
}

/**
 * Resolve the require-mention-in-group preference. Default `true` — the
 * `!== false` check makes "undefined" (older configs that don't have the
 * field) inherit the new safer default automatically.
 */
export function getRequireMentionInGroup(cfg: AppConfig): boolean {
  return cfg.preferences?.requireMentionInGroup !== false;
}

/**
 * Resolve the global default idle-timeout in ms. Returns `undefined` when
 * disabled (the default). Clamps to [1, 120] minutes when set so a typo
 * can't lock the bot into a 1-second kill loop or wait forever to a number
 * the user didn't really mean.
 */
/**
 * Grace period before SIGKILL fallback when stopping a claude subprocess.
 * Returns ms. Defaults to 5000 (5 seconds). Clamps to [100, 30000] so a
 * typo can't either make stop() effectively SIGKILL-immediate or hang for
 * minutes.
 */
export function getAgentStopGraceMs(cfg: AppConfig): number {
  const raw = cfg.preferences?.agentStopGraceMs;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 5000;
  return Math.min(30_000, Math.max(100, Math.floor(raw)));
}

/** True when `senderId` may interact with the bot. Fail-secure: empty list =
 * deny. Admins always pass — that's the escape hatch if `allowedUsers` is
 * misconfigured and locks the operator out. */
export function isUserAllowed(cfg: AppConfig, senderId: string): boolean {
  if (isAdmin(cfg, senderId)) return true;
  const list = cfg.preferences?.access?.allowedUsers;
  if (!list || list.length === 0) return false;
  return list.includes(senderId);
}

/** True when `chatId` is a group the bot will respond in. Fail-secure: empty
 * list = deny. p2p is short-circuited by the caller (channel.ts) so this
 * gate only applies to groups. */
export function isChatAllowed(cfg: AppConfig, chatId: string): boolean {
  const list = cfg.preferences?.access?.allowedChats;
  if (!list || list.length === 0) return false;
  return list.includes(chatId);
}

/** True when `senderId` has admin privileges. Fail-secure: empty list = no
 * admin (admin commands like /config, /cd, /ws are refused for everyone
 * until at least one admin is configured). */
export function isAdmin(cfg: AppConfig, senderId: string): boolean {
  const list = cfg.preferences?.access?.admins;
  if (!list || list.length === 0) return false;
  return list.includes(senderId);
}

/** True when access control has at least one admin configured. Used by
 * startup preflight to refuse boot if the operator hasn't completed the
 * wizard or has manually wiped the admins list — without an admin, the bot
 * is effectively bricked (no one can pass the user gate or run admin
 * commands), so we'd rather fail loudly at startup than silently. */
export function isAccessConfigured(cfg: AppConfig): boolean {
  const admins = cfg.preferences?.access?.admins;
  return Array.isArray(admins) && admins.length > 0;
}

export function getRunIdleTimeoutMs(cfg: AppConfig): number | undefined {
  const raw = cfg.preferences?.runIdleTimeoutMinutes;
  // Explicit 0 = opt-out, return undefined (no timeout). This is the only
  // way the operator can disable the watchdog now that the default is on.
  if (raw === 0) return undefined;
  // Undefined / NaN / negative = use the safe default (30 minutes). 30 idle
  // minutes is genuinely-hung territory; legitimate long claude runs almost
  // always emit *something* (tool-call progress, partial text) more often.
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) {
    return 30 * 60_000;
  }
  const clamped = Math.min(Math.max(Math.floor(raw), 1), 120);
  return clamped * 60_000;
}
