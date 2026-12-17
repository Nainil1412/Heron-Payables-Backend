import { describe, it, expect, vi } from 'vitest';
import {
  acquireConnection,
  renewConnection,
  lifecycle,
  writeEvent,
  MAX_CONNECTIONS,
  CONNECTION_TTL_MS,
  ACQUIRE_CONNECTION,
  RENEW_CONNECTION,
} from '../src/live/connections.js';
describe('SSE connection ownership', () => {
  it('uses one atomic shared lease acquisition with an expiry and cap', async () => {
    const store = { eval: vi.fn().mockResolvedValue(1), zrem: vi.fn() };
    expect(await acquireConnection(store, 'user:1', 'socket', 100)).toBe(true);
    expect(store.eval).toHaveBeenCalledWith(
      ACQUIRE_CONNECTION,
      1,
      'user:1',
      100,
      CONNECTION_TTL_MS,
      'socket',
      MAX_CONNECTIONS,
    );
  });
  it('refuses a full connection pool', async () => {
    expect(
      await acquireConnection({ eval: vi.fn().mockResolvedValue(0), zrem: vi.fn() }, 'user', 'id'),
    ).toBe(false);
  });
  it('never treats a lost or expired lease as a successful renewal', async () => {
    const store = { eval: vi.fn().mockResolvedValue(0), zrem: vi.fn() };
    expect(await renewConnection(store, 'user', 'id', 123)).toBe(false);
    expect(store.eval).toHaveBeenCalledWith(
      RENEW_CONNECTION,
      1,
      'user',
      123,
      CONNECTION_TTL_MS,
      'id',
    );
  });
  it('surfaces Redis failure so callers close rather than retaining uncounted connections', async () => {
    await expect(
      acquireConnection(
        { eval: vi.fn().mockRejectedValue(new Error('offline')), zrem: vi.fn() },
        'user',
        'id',
      ),
    ).rejects.toThrow('offline');
  });
  it('cleans early close exactly once, including resources registered after an await', () => {
    const life = lifecycle(),
      a = vi.fn(),
      b = vi.fn();
    life.add(a);
    life.close();
    life.add(b);
    life.close();
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
    expect(life.closed).toBe(true);
  });
  it('continues resource cleanup after a cleanup callback fails', () => {
    const life = lifecycle(),
      cleanup = vi.fn();
    life.add(() => {
      throw Error('cleanup');
    });
    life.add(cleanup);
    life.close();
    expect(cleanup).toHaveBeenCalledOnce();
  });
});
describe('bounded SSE writes', () => {
  function response() {
    return {
      destroyed: false,
      writableEnded: false,
      writableLength: 0,
      write: vi.fn().mockReturnValue(true),
      destroy: vi.fn(),
    };
  }
  it('frames events as JSON without interpreting payload newlines', () => {
    const res = response();
    expect(writeEvent(res, 'change', { text: 'a\nb' })).toBe(true);
    expect(res.write).toHaveBeenCalledWith('event: change\ndata: {"text":"a\\nb"}\n\n');
  });
  it('closes a slow stream on backpressure rather than queueing more events', () => {
    const res = response();
    res.write.mockReturnValue(false);
    expect(writeEvent(res, 'change', {})).toBe(false);
    expect(res.destroy).toHaveBeenCalledOnce();
  });
  it('rejects oversized payloads before writing', () => {
    const res = response();
    expect(writeEvent(res, 'change', 'a'.repeat(65536))).toBe(false);
    expect(res.write).not.toHaveBeenCalled();
    expect(res.destroy).toHaveBeenCalledOnce();
  });
  it('rejects a stream already carrying too much buffered output', () => {
    const res = response();
    res.writableLength = 131073;
    expect(writeEvent(res, 'change', {})).toBe(false);
    expect(res.write).not.toHaveBeenCalled();
  });
  it('does not write to an ended response', () => {
    const res = response();
    res.writableEnded = true;
    expect(writeEvent(res, 'change', {})).toBe(false);
    expect(res.write).not.toHaveBeenCalled();
  });
});
