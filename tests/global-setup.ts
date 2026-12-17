import { Redis } from 'ioredis';
// Explicit, test-only fixture cleanup. Never loaded by the application.
export default async function setup() {
  if (process.env.RESET_TEST_LOGIN_LIMITS !== 'true') return;
  if (!process.env.REDIS_URL) throw new Error('Test rate-limit reset requires REDIS_URL');
  const redis = new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: 2 });
  try {
    let cursor = '0';
    do {
      const result = await redis.scan(cursor, 'MATCH', 'login:*', 'COUNT', 100);
      cursor = result[0];
      if (result[1].length) await redis.del(...result[1]);
    } while (cursor !== '0');
  } finally {
    redis.disconnect();
  }
}
