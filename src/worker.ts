import { fork } from 'node:child_process';
import { once } from 'node:events';
import { finished } from 'node:stream/promises';
import { createWriteStream, createReadStream } from 'node:fs';
import { stat, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import nodemailer from 'nodemailer';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { config } from './config/environment.js';
import { pool, rows, run, tx, json, audit, job } from './infrastructure/database.js';
import { redis } from './middleware/auth.js';
import { extract, money, safeCSV } from './domain/invoice.js';
import { getObject, s3 } from './infrastructure/object-storage.js';
import { filterInvoices } from './services/invoices.service.js';
import { decrypt, sign, webhookTarget, pinnedLookup } from './security/cryptography.js';
import { stringify } from 'csv-stringify/sync';
import pino from 'pino';
import { LeaseLostError, updateOwned, assertNotAborted } from './jobs/ownership.js';
import { sendWebhook } from './jobs/webhook-request.js';
await writeFile('/tmp/heron-worker-heartbeat', 'alive');
const livenessTimer = setInterval(() => {
  writeFile('/tmp/heron-worker-heartbeat', 'alive').catch(() => {});
}, 15000).unref();
const log = pino();
const mail = nodemailer.createTransport({
  host: config.SMTP_HOST,
  port: config.SMTP_PORT,
  secure: false,
  connectionTimeout: 10000,
  greetingTimeout: 10000,
  socketTimeout: 10000,
});
let stopping = false;
const active = new Set<AbortController>();
const children = new Set<ReturnType<typeof fork>>();
let shutdownTimer: ReturnType<typeof setTimeout> | undefined;
function shutdown() {
  if (stopping) return;
  stopping = true;
  shutdownTimer = setTimeout(() => {
    for (const c of active) c.abort(new Error('Worker shutdown deadline exceeded'));
    for (const child of children) child.kill('SIGKILL');
    mail.close();
    redis.disconnect();
    process.exit(1);
  }, 30000);
  shutdownTimer.unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
async function ownedTx<T>(j: any, fn: (db: any) => Promise<T>): Promise<T> {
  return tx(async (db) => {
    const [owned] = await rows(
      "SELECT id FROM jobs WHERE id=? AND status='running' AND claim_token=? FOR UPDATE",
      [j.id, j.claim_token],
      db,
    );
    if (!owned) throw new LeaseLostError();
    return fn(db);
  });
}
async function pdfText(data: Buffer, signal: AbortSignal): Promise<string> {
  assertNotAborted(signal);
  return new Promise((resolve, reject) => {
    const child = fork(new URL('./pdf-child.js', import.meta.url), [], {
      execArgv: ['--max-old-space-size=256'],
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      env: { PATH: process.env.PATH, NODE_ENV: 'production', HOME: '/tmp' },
    });
    children.add(child);
    const abort = () => {
      child.kill('SIGKILL');
      reject(signal.reason ?? new LeaseLostError());
    };
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('PDF processing timed out'));
    }, 30000);
    child.once('message', (m: any) => {
      clearTimeout(timer);
      m.error ? reject(new Error(m.error)) : resolve(m.text);
    });
    child.once('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.once('exit', () => {
      children.delete(child);
      signal.removeEventListener('abort', abort);
      clearTimeout(timer);
      reject(new Error('PDF processing exited before returning a result'));
    });
    child.send({ data: data.toString('base64') });
  });
}
async function deliver(payload: any, j: any, signal: AbortSignal) {
  const [h] = await rows('SELECT * FROM webhooks WHERE id=? AND org_id=? AND enabled=1', [
    payload.webhook_id,
    j.org_id,
  ]);
  if (!h) return;
  let status = 0;
  try {
    const target = await webhookTarget(h.url);
    const body = JSON.stringify(payload.body);
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = sign(timestamp + '.' + body, decrypt(h.secret));
    assertNotAborted(signal);
    status = await sendWebhook(
      target.url,
      {
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
          'X-Heron-Event-Id': payload.body.id,
          'X-Heron-Timestamp': timestamp,
          'X-Heron-Signature': `sha256=${signature}`,
        },
        lookup: pinnedLookup(target.address),
      },
      body,
      signal,
    );
    if (status < 200 || status >= 300) throw new Error(`Webhook returned ${status}`);
    await ownedTx(j, (db) =>
      run(
        'INSERT INTO webhook_deliveries(org_id,webhook_id,event_id,event,status,attempt,response_code) VALUES (?,?,?,?,?,?,?)',
        [j.org_id, h.id, payload.body.id, payload.body.event, 'delivered', j.attempts, status],
        db,
      ),
    );
  } catch (e: any) {
    if (signal.aborted || e instanceof LeaseLostError) throw e;
    await ownedTx(j, (db) =>
      run(
        'INSERT INTO webhook_deliveries(org_id,webhook_id,event_id,event,status,attempt,response_code,error) VALUES (?,?,?,?,?,?,?,?)',
        [
          j.org_id,
          h.id,
          payload.body.id,
          payload.body.event,
          'failed',
          j.attempts,
          status || null,
          String(e.message).slice(0, 300),
        ],
        db,
      ),
    );
    throw e;
  }
}
async function processJob(j: any, signal: AbortSignal) {
  assertNotAborted(signal);
  await ownedTx(j, async () => {});
  const p = json(j.payload);
  if (j.kind === 'extract') {
    const [i] = await rows('SELECT * FROM invoices WHERE id=? AND org_id=?', [
      p.invoice_id,
      j.org_id,
    ]);
    if (!i || i.processing === 'complete') return;
    await ownedTx(j, (db) =>
      run("UPDATE invoices SET processing='processing' WHERE id=?", [i.id], db),
    );
    await redis.publish(
      `org:${j.org_id}`,
      JSON.stringify({ invoice_id: i.id, event: 'invoice.processing' }),
    );
    const file = await getObject(i.document_key);
    const data = Buffer.from(await file.Body!.transformToByteArray());
    const result = extract(await pdfText(data, signal));
    const v = result.values;
    await ownedTx(j, async (db) => {
      await run(
        "UPDATE invoices SET supplier_name=?,invoice_number=?,invoice_date=?,terms=?,currency=?,subtotal=?,tax=?,total=?,category=?,confidence=?,processing='complete',processing_error=NULL,version=version+1,updated_at=UTC_TIMESTAMP(3) WHERE id=? AND org_id=?",
        [
          v.supplier_name,
          v.invoice_number,
          v.invoice_date,
          v.terms,
          v.currency,
          v.subtotal ? money(v.subtotal) : null,
          v.tax ? money(v.tax) : null,
          v.total ? money(v.total) : null,
          v.category,
          JSON.stringify(result.confidence),
          i.id,
          j.org_id,
        ],
        db,
      );
      await audit(db, j.org_id, 'worker', 'invoice', i.id, 'extracted', {
        confidence: result.confidence,
      });
      await job(db, j.org_id, 'event', {
        invoice_id: i.id,
        event: 'invoice.updated',
        event_id: randomUUID(),
      });
    });
  } else if (j.kind === 'email') {
    await mail.sendMail({
      from: 'Heron Payables <notifications@heron.local>',
      to: p.to,
      subject: p.subject,
      text: p.text,
    });
  } else if (j.kind === 'event') {
    // Transactional outbox provides at-least-once event delivery.
    await redis.publish(`org:${j.org_id}`, JSON.stringify(p));
    if (['invoice.status_changed', 'invoice.approved', 'invoice.paid'].includes(p.event)) {
      await ownedTx(j, async (db) => {
        const hooks = await rows(
          'SELECT * FROM webhooks WHERE org_id=? AND enabled=1',
          [j.org_id],
          db,
        );
        for (const h of hooks)
          if (json<string[]>(h.events).includes(p.event))
            await job(db, j.org_id, 'webhook', {
              webhook_id: h.id,
              body: {
                id: p.event_id,
                event: p.event,
                created_at: j.created_at,
                data: { invoice_id: p.invoice_id, state: p.state },
              },
            });
      });
    }
  } else if (j.kind === 'webhook') {
    await deliver(p, j, signal);
  } else if (j.kind === 'export') {
    const [e] = await rows('SELECT * FROM exports WHERE id=? AND org_id=?', [
      p.export_id,
      j.org_id,
    ]);
    if (!e || e.status === 'ready') return;
    await ownedTx(j, (db) => run("UPDATE exports SET status='processing' WHERE id=?", [e.id], db));
    const path = join(tmpdir(), `heron-export-${randomUUID()}.csv`);
    try {
      const output = createWriteStream(path, { flags: 'wx', mode: 0o600 });
      const completed = finished(output);
      completed.catch(() => {});
      const columns = [
        'id',
        'invoice_number',
        'supplier_name',
        'invoice_date',
        'currency',
        'total',
        'base_total',
        'category',
        'state',
        'due_date',
        'scheduled_date',
        'payment_reference',
      ];
      output.write(stringify([columns]));
      let after = 0;
      const f = filterInvoices(p.actor, json(e.filters));
      while (true) {
        assertNotAborted(signal);
        const batch = await rows(
          `SELECT ${columns.map((c) => 'i.' + c).join(',')} FROM invoices i WHERE ${f.sql} AND i.id>? ORDER BY i.id LIMIT 1000`,
          [...f.args, after],
        );
        if (!batch.length) break;
        for (const r of batch) {
          const values = columns.map((c) =>
            safeCSV(
              ['total', 'base_total'].includes(c) && r[c] !== null ? (r[c] / 100).toFixed(2) : r[c],
            ),
          );
          if (!output.write(stringify([values]))) await once(output, 'drain');
        }
        after = batch.at(-1).id;
      }
      output.end();
      await completed;
      const key = `${j.org_id}/exports/${e.id}-${j.claim_token}.csv`;
      const info = await stat(path);
      await s3.send(
        new PutObjectCommand({
          Bucket: config.S3_BUCKET,
          Key: key,
          Body: createReadStream(path),
          ContentLength: info.size,
          ContentType: 'text/csv',
        }),
      );
      await ownedTx(j, (db) =>
        run("UPDATE exports SET status='ready',object_key=? WHERE id=?", [key, e.id], db),
      );
    } finally {
      await unlink(path).catch(() => {});
    }
  } else throw new Error('Unknown job type');
}
async function loop() {
  while (!stopping) {
    const j = await tx(async (db) => {
      const [next] = await rows(
        "SELECT * FROM jobs WHERE (status='pending' AND available_at<=UTC_TIMESTAMP(3)) OR (status='running' AND locked_at<DATE_SUB(UTC_TIMESTAMP(3),INTERVAL 2 MINUTE)) ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED",
        [],
        db,
      );
      if (!next) return;
      const claim_token = randomUUID();
      await run(
        "UPDATE jobs SET status='running',locked_at=UTC_TIMESTAMP(3),attempts=attempts+1,claim_token=? WHERE id=?",
        [claim_token, next.id],
        db,
      );
      return { ...next, claim_token, attempts: next.attempts + 1 };
    });
    if (!j) {
      await new Promise((r) => setTimeout(r, 750));
      continue;
    }
    const controller = new AbortController();
    active.add(controller);
    let heartbeatRunning = false;
    const heartbeat = setInterval(async () => {
      if (heartbeatRunning) return;
      heartbeatRunning = true;
      try {
        if (!(await updateOwned(run, j, 'locked_at=UTC_TIMESTAMP(3)')))
          controller.abort(new LeaseLostError());
      } catch (error) {
        controller.abort(error);
      } finally {
        heartbeatRunning = false;
      }
    }, 30000);
    try {
      await processJob(j, controller.signal);
      assertNotAborted(controller.signal);
      if (!(await updateOwned(run, j, "status='done',error=NULL,claim_token=NULL")))
        throw new LeaseLostError();
    } catch (error: any) {
      if (controller.signal.aborted || error instanceof LeaseLostError) {
        log.warn(
          { job: j.id },
          'Job ownership lost or work cancelled; leaving recovery to the lease',
        );
      } else {
        const failed = j.attempts >= 5;
        log.error({ job: j.id, kind: j.kind, message: error.message }, 'Job failed');
        await ownedTx(j, async (db) => {
          if (failed && j.kind === 'extract') {
            await run(
              "UPDATE invoices SET processing='failed',processing_error='Could not process PDF. Ask an Admin to retry the failed job.' WHERE id=? AND org_id=?",
              [json(j.payload).invoice_id, j.org_id],
              db,
            );
            await job(db, j.org_id, 'event', {
              invoice_id: json(j.payload).invoice_id,
              event: 'invoice.processing',
              event_id: randomUUID(),
            });
          }
          if (failed && j.kind === 'export')
            await run(
              "UPDATE exports SET status='failed' WHERE id=? AND org_id=?",
              [json(j.payload).export_id, j.org_id],
              db,
            );
          if (
            !(await updateOwned(
              run,
              j,
              'status=?,error=?,available_at=DATE_ADD(UTC_TIMESTAMP(3),INTERVAL ? SECOND),claim_token=NULL',
              [
                failed ? 'failed' : 'pending',
                String(error.message).slice(0, 500),
                Math.min(3600, 2 ** j.attempts * 5),
              ],
              db,
            ))
          )
            throw new LeaseLostError();
        }).catch((error) => {
          if (!(error instanceof LeaseLostError)) throw error;
        });
      }
    } finally {
      clearInterval(heartbeat);
      active.delete(controller);
    }
  }
}
try {
  await Promise.all([loop(), loop()]);
} finally {
  clearInterval(livenessTimer);
  for (const child of children) child.kill('SIGKILL');
  mail.close();
  redis.disconnect();
  await pool.end();
  if (shutdownTimer) clearTimeout(shutdownTimer);
}
