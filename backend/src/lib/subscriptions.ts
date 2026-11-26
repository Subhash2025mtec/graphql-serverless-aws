import { getOperationAST, Kind, parse, validate, type DocumentNode } from 'graphql';
import { schema, TOPICS, type Topic } from '../graphql/schema';

export type ParsedSubscription = { topic: Topic; document: DocumentNode } | { error: string };

const MAX_QUERY_LENGTH = 5_000;

/** Validates a client subscription document and returns the topic (root field) it listens to. */
export function parseSubscription(query: unknown): ParsedSubscription {
  if (typeof query !== 'string' || query.length === 0 || query.length > MAX_QUERY_LENGTH) {
    return { error: 'query must be a non-empty string' };
  }

  let document: DocumentNode;
  try {
    document = parse(query);
  } catch (err) {
    return { error: (err as Error).message };
  }

  const errors = validate(schema, document);
  if (errors.length) return { error: errors.map((e) => e.message).join('; ') };

  const operation = getOperationAST(document);
  if (!operation || operation.operation !== 'subscription') {
    return { error: 'Only subscription operations are allowed on the WebSocket API' };
  }

  // GraphQL validation already guarantees a single root field for subscriptions.
  const field = operation.selectionSet.selections[0];
  if (!field || field.kind !== Kind.FIELD || !TOPICS.includes(field.name.value as Topic)) {
    return { error: 'Unknown subscription field' };
  }

  return { topic: field.name.value as Topic, document };
}
