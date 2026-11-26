import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';

const client = new SecretsManagerClient({});
const TTL_MS = 5 * 60 * 1000;
const cache = new Map<string, { value: Record<string, string>; expires: number }>();

/**
 * Reads a JSON secret from AWS Secrets Manager and caches it for 5 minutes
 * (cheap + fast, but still picks up rotated values).
 */
export async function getSecretJson(secretId: string): Promise<Record<string, string>> {
  const hit = cache.get(secretId);
  if (hit && hit.expires > Date.now()) return hit.value;

  const res = await client.send(new GetSecretValueCommand({ SecretId: secretId }));
  if (!res.SecretString) throw new Error('Secret has no string value');

  const value = JSON.parse(res.SecretString) as Record<string, string>;
  cache.set(secretId, { value, expires: Date.now() + TTL_MS });
  return value;
}

export function clearSecretCache(): void {
  cache.clear();
}
