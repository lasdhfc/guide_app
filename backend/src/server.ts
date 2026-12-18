import { Pool } from 'pg';
import { buildApp } from './app.js';
import { authOptionsFromEnv } from './mail.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error('DATABASE_URL is required');
}

const port = Number(process.env.PORT ?? '3000');
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535');
}

const db = new Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 3000 });
const app = await buildApp(db, true, process.env.GRAPHHOPPER_URL, authOptionsFromEnv(process.env));

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void app.close().catch((err) => {
      app.log.error({ err }, 'Shutdown failed');
      process.exitCode = 1;
    });
  });
}

try {
  await app.listen({ host: process.env.HOST ?? '127.0.0.1', port });
} catch (err) {
  app.log.error({ err }, 'Server startup failed');
  await app.close();
  process.exitCode = 1;
}
