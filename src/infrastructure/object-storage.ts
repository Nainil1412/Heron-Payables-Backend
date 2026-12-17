import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  CreateBucketCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3';
import { config } from '../config/environment.js';
export const s3 = new S3Client({
  endpoint: config.S3_ENDPOINT,
  region: config.S3_REGION,
  forcePathStyle: config.S3_FORCE_PATH_STYLE === 'true',
  ...(config.AWS_ACCESS_KEY_ID && config.AWS_SECRET_ACCESS_KEY
    ? {
        credentials: {
          accessKeyId: config.AWS_ACCESS_KEY_ID,
          secretAccessKey: config.AWS_SECRET_ACCESS_KEY,
        },
      }
    : {}),
});
export const putObject = (key: string, body: Buffer | string, type: string) =>
  s3.send(
    new PutObjectCommand({ Bucket: config.S3_BUCKET, Key: key, Body: body, ContentType: type }),
  );
export const getObject = (key: string) =>
  s3.send(new GetObjectCommand({ Bucket: config.S3_BUCKET, Key: key }));
export const deleteObject = (key: string) =>
  s3.send(new DeleteObjectCommand({ Bucket: config.S3_BUCKET, Key: key }));
export async function ensureBucket(client: Pick<S3Client, 'send'> = s3) {
  try {
    await client.send(new HeadBucketCommand({ Bucket: config.S3_BUCKET }));
  } catch (error: any) {
    if (
      error?.$metadata?.httpStatusCode !== 404 &&
      !['NotFound', 'NoSuchBucket'].includes(error?.name)
    )
      throw error;
    await client.send(
      new CreateBucketCommand({
        Bucket: config.S3_BUCKET,
        ...(config.S3_REGION === 'us-east-1'
          ? {}
          : { CreateBucketConfiguration: { LocationConstraint: config.S3_REGION as any } }),
      }),
    );
  }
}
