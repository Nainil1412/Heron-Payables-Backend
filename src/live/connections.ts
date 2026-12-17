export const ACQUIRE_CONNECTION = `local now=tonumber(ARGV[1]); redis.call('ZREMRANGEBYSCORE',KEYS[1],'-inf',now); if redis.call('ZCARD',KEYS[1])>=tonumber(ARGV[4]) then return 0 end; redis.call('ZADD',KEYS[1],now+tonumber(ARGV[2]),ARGV[3]); redis.call('PEXPIRE',KEYS[1],tonumber(ARGV[2])); return 1`;
export const RENEW_CONNECTION = `local now=tonumber(ARGV[1]); local score=redis.call('ZSCORE',KEYS[1],ARGV[3]); if not score or tonumber(score)<=now then redis.call('ZREM',KEYS[1],ARGV[3]); return 0 end; redis.call('ZADD',KEYS[1],now+tonumber(ARGV[2]),ARGV[3]); redis.call('PEXPIRE',KEYS[1],tonumber(ARGV[2])); return 1`;
export interface LeaseStore {
  eval(script: string, numKeys: number, ...args: (string | number)[]): Promise<unknown>;
  zrem(key: string, member: string): Promise<unknown>;
}
export const CONNECTION_TTL_MS = 60000;
export const MAX_CONNECTIONS = 8;
export async function acquireConnection(
  store: LeaseStore,
  key: string,
  id: string,
  now = Date.now(),
) {
  return (
    Number(
      await store.eval(ACQUIRE_CONNECTION, 1, key, now, CONNECTION_TTL_MS, id, MAX_CONNECTIONS),
    ) === 1
  );
}
export async function renewConnection(
  store: LeaseStore,
  key: string,
  id: string,
  now = Date.now(),
) {
  return Number(await store.eval(RENEW_CONNECTION, 1, key, now, CONNECTION_TTL_MS, id)) === 1;
}
export function lifecycle() {
  let closed = false;
  const cleanups: (() => void)[] = [];
  return {
    get closed() {
      return closed;
    },
    add(fn: () => void) {
      if (closed) fn();
      else cleanups.push(fn);
    },
    close() {
      if (closed) return;
      closed = true;
      for (const fn of cleanups.splice(0)) {
        try {
          fn();
        } catch {
          /* Continue closing other resources. */
        }
      }
    },
  };
}
export interface EventResponse {
  destroyed: boolean;
  writableEnded: boolean;
  writableLength: number;
  write(chunk: string): boolean;
  destroy(): unknown;
}
export function writeEvent(response: EventResponse, event: string, data: unknown) {
  if (response.destroyed || response.writableEnded) return false;
  const text = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  if (Buffer.byteLength(text) > 65536 || response.writableLength > 131072) {
    response.destroy();
    return false;
  }
  // Do not accumulate an application queue: a slow client reconnects and refetches.
  if (!response.write(text)) {
    response.destroy();
    return false;
  }
  return true;
}
