import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { execute, getOperationAST, GraphQLError, parse, validate, type DocumentNode, type ExecutionResult } from 'graphql';
import { schema } from '../graphql/schema';
import { rootValue, UserInputError } from '../graphql/resolvers';
import { PrivateServerError } from '../lib/privateServer';
import { log } from '../lib/config';

const MAX_BODY_BYTES = 100_000;

interface GraphQLRequest {
  query?: string;
  variables?: Record<string, unknown> | null;
  operationName?: string | null;
}

function json(statusCode: number, body: unknown): APIGatewayProxyStructuredResultV2 {
  return {
    statusCode,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    body: JSON.stringify(body),
  };
}

const errorResponse = (statusCode: number, message: string) => json(statusCode, { errors: [{ message }] });

/** Hide internal details (SQL errors, hostnames...) from clients; keep them in CloudWatch Logs. */
function maskErrors(result: ExecutionResult, requestId: string): ExecutionResult {
  if (!result.errors?.length) return result;
  const errors = result.errors.map((err) => {
    const original = err.originalError;
    if (!original || original instanceof UserInputError || original instanceof GraphQLError) return err;
    log('error', 'resolver error', { requestId, path: err.path, error: original.message, kind: original.constructor.name });
    const message = original instanceof PrivateServerError ? 'Upstream service error' : 'Internal server error';
    return new GraphQLError(message, { path: err.path, extensions: { requestId } });
  });
  return { ...result, errors };
}

/** HTTP API (POST /graphql) entry point for queries and mutations. */
export async function handler(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> {
  const requestId = event.requestContext?.requestId ?? 'local';
  const raw = event.isBase64Encoded ? Buffer.from(event.body ?? '', 'base64').toString('utf8') : (event.body ?? '');
  if (Buffer.byteLength(raw) > MAX_BODY_BYTES) return errorResponse(413, 'Request body too large');

  let request: GraphQLRequest;
  try {
    request = JSON.parse(raw || '{}') as GraphQLRequest;
  } catch {
    return errorResponse(400, 'Body must be JSON');
  }
  if (typeof request.query !== 'string' || !request.query.trim()) return errorResponse(400, 'Missing "query"');

  let document: DocumentNode;
  try {
    document = parse(request.query);
  } catch (err) {
    return json(400, { errors: [{ message: (err as Error).message }] });
  }

  const validationErrors = validate(schema, document);
  if (validationErrors.length) return json(400, { errors: validationErrors.map((e) => ({ message: e.message })) });

  const operation = getOperationAST(document, request.operationName ?? undefined);
  if (!operation) return errorResponse(400, 'Could not determine operation');
  if (operation.operation === 'subscription') {
    return errorResponse(400, 'Subscriptions are served over the WebSocket API');
  }

  const result = await execute({
    schema,
    document,
    rootValue,
    variableValues: request.variables ?? undefined,
    operationName: request.operationName ?? undefined,
  });

  log('info', 'graphql request', {
    requestId,
    operation: operation.name?.value ?? operation.operation,
    errors: result.errors?.length ?? 0,
  });

  return json(200, maskErrors(result, requestId));
}
