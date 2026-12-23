// The S3 settings the server shares with the gateway: endpoint scheme, region default and names.
import { expect, it } from 'vitest';

process.env.FS_S3_BUCKET = 'clips';
process.env.FS_S3_ENDPOINT = 'storage.example.com';
process.env.FS_S3_REGION = '';
process.env.FS_S3_KEY = 'AKIAIOSFODNN7EXAMPLE';
process.env.FS_S3_SECRET = 'secret';

const { env } = await import('./env.js');

it('adds https:// to an endpoint without a scheme, and defaults the region', () => {
  expect(env.s3Bucket).toBe('clips');
  expect(env.s3Endpoint).toBe('https://storage.example.com');
  expect(env.s3Region).toBe('eu-central-1');
  expect(env.s3Key).toBe('AKIAIOSFODNN7EXAMPLE');
  expect(env.s3Secret).toBe('secret');
});
