import { describe, it, expect } from 'vitest';
import { createServer } from 'node:http';
import { once } from 'node:events';
import {
  updateOwned,
  assertNotAborted,
  LeaseLostError,
  type Execute,
} from '../src/jobs/ownership.js';
import { sendWebhook } from '../src/jobs/webhook-request.js';
describe('worker claim fencing', () => {
  function repository() {
    const job = { id: 7, status: 'running', claim_token: 'new-claim', writes: 0 };
    const execute: Execute = async (sql, args) => {
      expect(sql).toContain("status='running' AND claim_token=?");
      const [id, token] = args.slice(-2);
      if (id !== job.id || token !== job.claim_token || job.status !== 'running')
        return { affectedRows: 0 };
      job.writes++;
      if (sql.includes("status='done'")) job.status = 'done';
      return { affectedRows: 1 };
    };
    return { job, execute };
  }
  it('rejects a heartbeat from a consumer whose lease was reclaimed', async () => {
    const { job, execute } = repository();
    expect(
      await updateOwned(execute, { id: 7, claim_token: 'old-claim' }, 'locked_at=UTC_TIMESTAMP(3)'),
    ).toBe(false);
    expect(job.writes).toBe(0);
  });
  it('rejects a stale success and stale retry without modifying the current claim', async () => {
    const { job, execute } = repository();
    const stale = { id: 7, claim_token: 'old-claim' };
    expect(await updateOwned(execute, stale, "status='done'")).toBe(false);
    expect(await updateOwned(execute, stale, 'status=?', ['pending'])).toBe(false);
    expect(job.status).toBe('running');
    expect(job.claim_token).toBe('new-claim');
  });
  it('allows the current owner to complete once and prevents later heartbeats', async () => {
    const { job, execute } = repository();
    const current = { id: 7, claim_token: 'new-claim' };
    expect(await updateOwned(execute, current, "status='done'")).toBe(true);
    expect(await updateOwned(execute, current, 'locked_at=UTC_TIMESTAMP(3)')).toBe(false);
    expect(job.writes).toBe(1);
  });
  it('propagates explicit cancellation before performing more work', () => {
    const controller = new AbortController();
    expect(() => assertNotAborted(controller.signal)).not.toThrow();
    controller.abort(new LeaseLostError());
    expect(() => assertNotAborted(controller.signal)).toThrow(LeaseLostError);
  });
});
describe('bounded webhook response lifecycle', () => {
  it('enforces a total deadline when the receiver never sends headers', async () => {
    const server = createServer(() => {});
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address() as { port: number };
    try {
      await expect(
        sendWebhook(
          new URL(`http://127.0.0.1:${address.port}`),
          {},
          '{}',
          new AbortController().signal,
          40,
        ),
      ).rejects.toThrow('total deadline');
    } finally {
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
  it('closes the response after headers rather than draining an unbounded body', async () => {
    let closed: Promise<unknown> = Promise.resolve();
    const server = createServer((_req, res) => {
      closed = once(res, 'close');
      res.writeHead(202, { 'Content-Type': 'text/plain' });
      res.flushHeaders();
      res.write('never-ending body');
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address() as { port: number };
    try {
      expect(
        await sendWebhook(
          new URL(`http://127.0.0.1:${address.port}`),
          {},
          '{}',
          new AbortController().signal,
          500,
        ),
      ).toBe(202);
      await Promise.race([
        closed,
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('Response was left open')), 500),
        ),
      ]);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
  it('does not open a request when cancellation already occurred', async () => {
    const controller = new AbortController();
    controller.abort(new Error('Shutdown'));
    await expect(
      sendWebhook(new URL('http://127.0.0.1:1'), {}, '{}', controller.signal),
    ).rejects.toThrow('Shutdown');
  });
});
