import { createApp } from './app';
import { config } from './config';
import { runMigrations } from './db/migrate';
import { pool } from './db/pool';
import { storage } from './services/storage';
import { startWorker, stopWorker } from './services/worker';

async function main(): Promise<void> {
  await storage.init();
  await runMigrations();
  await startWorker();

  const app = createApp();
  const server = app.listen(config.API_PORT, () => {
    console.log(`API server listening on http://localhost:${config.API_PORT}`);
  });

  const shutdown = async () => {
    server.close();
    await stopWorker();
    await pool.end();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
