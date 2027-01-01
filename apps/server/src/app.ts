import { existsSync } from 'node:fs';
import { hostname } from 'node:os';
import fastifyStatic from '@fastify/static';
import { DEFAULT_LEVEL_CONFIG, newId, type LevelConfig } from '@km/core';
import { createSettingsRepository } from '@km/engine';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import type { Database } from './db/database.js';
import { registerErrorHandler } from './http/errorHandler.js';
import { createHostMatcher, registerHostGuard } from './http/hostGuard.js';
import { registerHubRoutes, type HubOptions } from './http/routes/hubRoutes.js';
import { registerAiReviewRoutes } from './http/routes/aiReviewRoutes.js';
import { createAiReviewRepository } from './repositories/aiReviewRepository.js';
import { createHubRepository } from './repositories/hubRepository.js';

export interface AppOptions {
  db: Database;
  /** Built web app to serve (SPA). Omit in dev, where Vite serves the UI. */
  staticDir?: string | undefined;
  logger?: FastifyServerOptions['logger'];
  /**
   * Hostnames accepted in `Host` besides the built-in ones (loopback, IP
   * addresses, `*.ts.net`, this machine's name); `*.example.lan` matches subdomains.
   */
  allowedHosts?: readonly string[];
  /** This machine's name (default: os.hostname()); tests pin it. */
  machineName?: string;
  now?: () => number;
  newId?: () => string;
  /** EXP/level table (from the operator's config file), handed to every device. */
  levelConfig?: LevelConfig;
  /** The address browsers should use (KM_PUBLIC_URL), shown on insecure addresses. */
  publicUrl?: string | undefined;
  hub?: HubOptions;
  /** The AI reviews are on, from this hour of the day (ai/reviewer.ts makes them). */
  ai?: { hour: number } | undefined;
}

/**
 * The server: the one hub every device syncs with, and the host of the web
 * app's files. It keeps versions of the graph; the devices do the rest.
 */
export async function buildApp(options: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger: options.logger ?? false, bodyLimit: 5 * 1024 * 1024 });
  const now = options.now ?? Date.now;
  const ctx = { db: options.db, now, newId: options.newId ?? newId };
  const hub = createHubRepository(ctx);
  const machineName = options.machineName ?? hostname();
  const allowedHost = createHostMatcher(options.allowedHosts ?? [], machineName);

  // Safe for every answer; no page may put the app in a frame.
  app.addHook('onSend', async (_request, reply) => {
    void reply.headers({
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'same-origin',
      'content-security-policy': "frame-ancestors 'none'",
    });
  });
  registerErrorHandler(app);
  registerHostGuard(app, allowedHost);
  // Asked every few seconds by Docker: not worth a log line each time.
  app.get('/api/health', { logLevel: 'warn' }, () => {
    hub.head(); // the database answers too, not just the process
    return { ok: true };
  });
  registerHubRoutes(app, hub, {
    keepVersions: options.hub?.keepVersions ?? 100,
    levelConfig: options.levelConfig ?? DEFAULT_LEVEL_CONFIG,
    allowedHost,
    machineName,
    ...(options.publicUrl !== undefined ? { publicUrl: options.publicUrl } : {}),
  });
  registerAiReviewRoutes(app, {
    reviews: createAiReviewRepository(ctx),
    settings: createSettingsRepository(ctx),
    ai: options.ai,
  });

  if (options.staticDir !== undefined && existsSync(options.staticDir)) {
    await registerSpa(app, options.staticDir);
  }

  return app;
}

async function registerSpa(app: FastifyInstance, root: string): Promise<void> {
  await app.register(fastifyStatic, { root, wildcard: false });
  // Client-side routes (e.g. /nodes/:id) fall back to index.html. API paths and
  // missing files (anything with an extension, e.g. a stale /assets/x.js after a
  // rebuild) get a real 404 instead of HTML served with the wrong MIME type.
  app.get('/*', (request, reply) => {
    const path = request.url.split('?')[0] ?? '';
    if (path === '/api' || path.startsWith('/api/')) {
      reply.callNotFound();
      return reply;
    }
    // `wildcard: false` only knows the files there were at start-up: look again,
    // for a web app rebuilt since (sendFile answers 404 when there is none).
    if (/\.[a-z0-9]+$/i.test(path)) return reply.sendFile(path.slice(1));
    return reply.sendFile('index.html');
  });
}
