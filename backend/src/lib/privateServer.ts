import { required } from './config';
import { getSecretJson } from './secrets';

export class PrivateServerError extends Error {}

/**
 * Calls the private GraphQL server running on ECS Fargate.
 * It is only reachable inside the VPC (Cloud Map DNS name) and requires the
 * internal API key stored in Secrets Manager.
 */
export async function callPrivateServer<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
  const { INTERNAL_API_KEY } = await getSecretJson(required('APP_SECRET_ARN'));

  const res = await fetch(required('GRAPHQL_SERVER_URL'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-internal-api-key': INTERNAL_API_KEY },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(Number(process.env.GRAPHQL_SERVER_TIMEOUT_MS ?? 8000)),
  });

  const body = (await res.json().catch(() => ({}))) as { data?: T; errors?: { message: string }[] };
  if (!res.ok || body.errors?.length || !body.data) {
    const message = body.errors?.map((e) => e.message).join('; ') || `HTTP ${res.status}`;
    throw new PrivateServerError(`Private GraphQL server: ${message}`);
  }
  return body.data;
}
