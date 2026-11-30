import { serve } from '@hono/node-server';
import { createDefaultDeps, createLoopAgent } from '@nivik/agent';
import { createModelResolver } from '@nivik/agent/providers';
import { ProviderConfigSchema } from '@nivik/protocol';
import { createApp } from './app';
import { loadConfig } from './config';

const config = loadConfig();

const log = (message: string, data?: Record<string, unknown>) => {
  const suffix = data ? ` ${JSON.stringify(data)}` : '';
  console.log(`[agent-runtime] ${message}${suffix}`);
};

// A self-hosted runtime may supply its own OpenAI-compatible provider.
const model = process.env.NIVIK_MODEL;
const key = process.env.NIVIK_API_KEY;
const agent =
  model && key
    ? createLoopAgent(
        createDefaultDeps({
          model: createModelResolver({
            providers: [
              ProviderConfigSchema.parse({
                id: 'runtime',
                name: 'Runtime',
                model,
                kind: 'openai-compatible',
                baseUrl: process.env.NIVIK_MODEL_BASE_URL || 'https://api.openai.com/v1',
                transport: 'direct',
              }),
            ],
            keys: { runtime: key },
            ref: 'auto',
            runtimeUrl: null,
          }),
        }),
      )
    : undefined;

const { app, registry } = createApp({
  ...(agent ? { agent } : {}),
  webOrigins: config.webOrigins,
  version: config.version,
  proxyAllowLocalhost: config.proxyAllowLocalhost,
  log,
});

const server = serve({ fetch: app.fetch, hostname: config.host, port: config.port }, (info) => {
  log(`listening on http://${info.address}:${info.port}`, {
    webOrigins: config.webOrigins,
    agent: agent ? 'model' : 'proxy-only',
    proxyAllowLocalhost: config.proxyAllowLocalhost,
  });
});

const shutdown = (signal: string) => {
  log(`${signal} received, shutting down`, registry.counts());
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 5_000).unref();
};
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
