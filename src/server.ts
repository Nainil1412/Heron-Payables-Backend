import { app, log } from './app.js';
import { config } from './config/environment.js';
import { pool } from './infrastructure/database.js';
import { redis } from './middleware/auth.js';
const server = app.listen(config.PORT, () => log.info(`API listening on ${config.PORT}`));
server.requestTimeout = 30000;
server.headersTimeout = 15000;
async function shutdown() {
  server.close(async () => {
    await pool.end();
    redis.disconnect();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
