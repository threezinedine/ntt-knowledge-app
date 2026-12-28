import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

// Not strict: an old .env (KM_AUTH, KM_TOTP_SECRET) still parses; main.ts warns about it.
const envSchema = z.object({
  KM_HOST: z.string().default('127.0.0.1'),
  KM_PORT: z.coerce.number().int().min(1).max(65535).default(4317),
  KM_DB_PATH: z.string().default(join(homedir(), '.knowledge-manager', 'km.sqlite')),
  KM_STATIC_DIR: z.string().default(fileURLToPath(new URL('../../web/dist', import.meta.url))),
  /**
   * Comma-separated extra hostnames for the Host-header guard, e.g.
   * "km.lan,*.home.arpa". Loopback, IP addresses, *.ts.net and this machine's
   * name are allowed already.
   */
  KM_ALLOWED_HOSTS: z
    .string()
    .default('')
    .transform((v) =>
      v
        .split(',')
        .map((h) => h.trim())
        .filter(Boolean),
    ),
  /** The address browsers should open (e.g. https://my-pc.tailnet.ts.net), shown on insecure ones. */
  KM_PUBLIC_URL: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v === '' ? undefined : v))
    .pipe(z.url({ protocol: /^https?$/ }).optional()),
  /** Exit when this process exits (set by the e2e config; see watchParent.ts). */
  KM_PARENT_PID: z.coerce.number().int().positive().optional(),
  /** EXP/level table (JSON). Default: level-config.json next to the database. */
  KM_LEVEL_CONFIG: z.string().optional(),
  /** How many versions a hub keeps; older ones are dropped. */
  KM_HUB_KEEP_VERSIONS: z.coerce.number().int().min(1).max(10_000).default(100),
  KM_LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
});

export type Config = z.output<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  return envSchema.parse(env);
}

/** Settings from before Tailscale that are still set (they do nothing now). */
export function leftoverAuthSettings(env: NodeJS.ProcessEnv): string[] {
  return ['KM_AUTH', 'KM_TOTP_SECRET'].filter((key) => env[key] !== undefined);
}

/** A bind address that listens on every network, not just loopback or the tailnet. */
export function isWildcardHost(host: string): boolean {
  return ['0.0.0.0', '::', '[::]', ''].includes(host.trim());
}

export function levelConfigPath(config: Config): string {
  return config.KM_LEVEL_CONFIG ?? join(dirname(config.KM_DB_PATH), 'level-config.json');
}
