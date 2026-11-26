export interface AppConfig {
  graphqlHttpUrl: string;
  graphqlWsUrl: string;
  stage?: string;
  version?: string;
}

/**
 * Runtime config written by CI/CD to /config.json, so the same build can be
 * promoted or rolled back without rebuilding.
 */
export async function loadConfig(): Promise<AppConfig> {
  const res = await fetch('/config.json', { cache: 'no-store' });
  if (!res.ok) throw new Error('config.json not found - copy public/config.example.json to public/config.json');
  return (await res.json()) as AppConfig;
}

interface GraphQLResponse<T> {
  data?: T;
  errors?: { message: string }[];
}

export function unwrap<T>(status: number, body: GraphQLResponse<T>): T {
  if (body.errors?.length) throw new Error(body.errors.map((e) => e.message).join('; '));
  if (status >= 400 || !body.data) throw new Error(`Request failed with HTTP ${status}`);
  return body.data;
}

export async function gql<T>(url: string, query: string, variables?: Record<string, unknown>): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  const body = (await res.json().catch(() => ({}))) as GraphQLResponse<T>;
  return unwrap(res.status, body);
}

export interface Item {
  id: string;
  name: string;
  description: string | null;
  createdAt: string;
}

export interface Health {
  status: string;
  lambda: string;
  region: string;
  database: string;
  graphqlServer: string;
}

export interface Stats {
  totalItems: number;
  servedBy: string;
}

export const QUERIES = {
  health: '{ health { status lambda region database graphqlServer } }',
  items: 'query Items($limit: Int) { items(limit: $limit) { id name description createdAt } }',
  stats: '{ stats { totalItems servedBy } }',
  createItem:
    'mutation Create($name: String!, $description: String) { createItem(name: $name, description: $description) { id name description createdAt } }',
  deleteItem: 'mutation Delete($id: ID!) { deleteItem(id: $id) }',
  onItemCreated: 'subscription { itemCreated { id name description createdAt } }',
  onItemDeleted: 'subscription { itemDeleted }',
};
