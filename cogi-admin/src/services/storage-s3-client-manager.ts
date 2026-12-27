import crypto from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import { S3Client } from '@aws-sdk/client-s3';
import { NodeHttpHandler } from '@smithy/node-http-handler';
import { getStorageRuntimeConfig } from './storage-runtime-config';

type ClientIdentityInput = {
  endpoint: string;
  region: string;
  forcePathStyle: boolean;
  credentialRef: string;
};

type Credentials = {
  accessKeyId: string;
  secretAccessKey: string;
};

type ClientEntry = {
  client: S3Client;
  hash: string;
  createdAt: number;
};

const clientCache = new Map<string, ClientEntry>();

function toText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

function hashInput(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function buildCacheKey(identity: ClientIdentityInput, credentials: Credentials): string {
  const runtimeConfig = getStorageRuntimeConfig();
  const raw = JSON.stringify({
    endpoint: identity.endpoint,
    region: identity.region,
    forcePathStyle: identity.forcePathStyle,
    credentialRef: identity.credentialRef,
    requestChecksumCalculation: runtimeConfig.s3RequestChecksumCalculation,
    accessKeyHash: hashInput(credentials.accessKeyId),
    secretKeyHash: hashInput(credentials.secretAccessKey),
  });
  return hashInput(raw);
}

function createRequestHandler() {
  const config = getStorageRuntimeConfig();
  const httpAgent = new http.Agent({
    keepAlive: config.s3ClientKeepAlive,
    maxSockets: config.s3ClientMaxSockets,
  });
  const httpsAgent = new https.Agent({
    keepAlive: config.s3ClientKeepAlive,
    maxSockets: config.s3ClientMaxSockets,
  });

  return new NodeHttpHandler({
    connectionTimeout: config.s3ConnectTimeoutMs,
    requestTimeout: config.s3RequestTimeoutMs,
    httpAgent,
    httpsAgent,
  });
}

export function getSharedS3Client(input: {
  identity: ClientIdentityInput;
  credentials: Credentials;
}) {
  const identity = input.identity;
  const credentials = input.credentials;
  const endpoint = toText(identity.endpoint);
  const region = toText(identity.region);
  const credentialRef = toText(identity.credentialRef);
  const forcePathStyle = Boolean(identity.forcePathStyle);
  if (!endpoint || !region || !credentialRef) {
    throw new Error('S3 client identity is invalid');
  }

  const cacheKey = buildCacheKey({
    endpoint,
    region,
    forcePathStyle,
    credentialRef,
  }, credentials);

  const cached = clientCache.get(cacheKey);
  if (cached?.client) return cached.client;

  const client = new S3Client({
    endpoint,
    region,
    forcePathStyle,
    credentials,
    requestHandler: createRequestHandler(),
    maxAttempts: 1,
    requestChecksumCalculation: getStorageRuntimeConfig().s3RequestChecksumCalculation,
  });

  clientCache.set(cacheKey, {
    client,
    hash: cacheKey,
    createdAt: Date.now(),
  });
  return client;
}

export function getS3ClientManagerSnapshot() {
  return {
    cachedClientCount: clientCache.size,
    identities: Array.from(clientCache.values()).map((entry) => ({
      id: entry.hash.slice(0, 12),
      createdAt: new Date(entry.createdAt).toISOString(),
    })),
  };
}

