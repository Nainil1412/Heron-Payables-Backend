import { describe, it, expect, vi } from 'vitest';
import { ensureBucket } from '../src/infrastructure/object-storage.js';
describe('storage bootstrap failures', () => {
  it('does not recreate an existing bucket', async () => {
    const send = vi.fn().mockResolvedValue({});
    await ensureBucket({ send } as any);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![0].constructor.name).toBe('HeadBucketCommand');
  });
  it('creates only after a confirmed missing-bucket response', async () => {
    const send = vi
      .fn()
      .mockRejectedValueOnce({ $metadata: { httpStatusCode: 404 } })
      .mockResolvedValueOnce({});
    await ensureBucket({ send } as any);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1]![0].constructor.name).toBe('CreateBucketCommand');
  });
  it.each([
    { $metadata: { httpStatusCode: 403 } },
    { $metadata: { httpStatusCode: 500 } },
    new Error('connection refused'),
  ])('preserves permission and infrastructure failures', async (error) => {
    const send = vi.fn().mockRejectedValue(error);
    await expect(ensureBucket({ send } as any)).rejects.toBe(error);
    expect(send).toHaveBeenCalledTimes(1);
  });
});
