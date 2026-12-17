import { request as httpsRequest } from 'node:https';
import { request as httpRequest, type RequestOptions } from 'node:http';
// The caller validates and pins the destination. Only response headers are needed:
// destroy the body/socket immediately so an untrusted receiver cannot stream forever.
export function sendWebhook(
  url: URL,
  options: RequestOptions,
  body: string,
  signal: AbortSignal,
  timeoutMs = 10000,
): Promise<number> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason ?? new Error('Webhook cancelled'));
      return;
    }
    let settled = false;
    const request = url.protocol === 'https:' ? httpsRequest : httpRequest;
    const finish = (error: Error | null, status = 0) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      if (error) reject(error);
      else resolve(status);
    };
    const req = request(url, { ...options, method: 'POST' }, (response) => {
      const status = response.statusCode || 0;
      response.destroy();
      req.destroy();
      finish(null, status);
    });
    const abort = () => {
      const error = signal.reason instanceof Error ? signal.reason : new Error('Webhook cancelled');
      finish(error);
      req.destroy(error);
    };
    const timer = setTimeout(() => {
      const error = new Error('Webhook total deadline exceeded');
      finish(error);
      req.destroy(error);
    }, timeoutMs);
    req.on('error', (error) => finish(error));
    signal.addEventListener('abort', abort, { once: true });
    req.end(body);
  });
}
