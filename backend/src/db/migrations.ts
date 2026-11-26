/**
 * Forward-only, idempotent migrations. Keep every change backward compatible
 * with the previous release so application rollbacks never need a DB rollback.
 */
export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export const migrations: Migration[] = [
  {
    version: 1,
    name: 'create_items',
    sql: `
      CREATE TABLE IF NOT EXISTS items (
        id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        name        varchar(200)  NOT NULL CHECK (length(trim(name)) > 0),
        description varchar(2000),
        created_at  timestamptz   NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS items_created_at_idx ON items (created_at DESC);
    `,
  },
];
