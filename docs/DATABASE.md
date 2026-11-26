# Database setup & security best practices

## Instance

| Setting | Value | Why |
|---|---|---|
| Engine | PostgreSQL 16 (minor versions auto-upgraded) | Supported LTS major version |
| Class | `db.t4g.micro` (Graviton) | Free-tier eligible, cheapest |
| Storage | 20 GiB gp2, **encrypted** | Free-tier size; optional storage autoscaling (`db_max_allocated_storage`) |
| Network | DB subnet group across 2 private subnets, `publicly_accessible = false` | Not reachable from the internet |
| Security group | 5432 only from the Lambda SG and the ECS SG | Least privilege at network level |
| TLS | Parameter `rds.force_ssl = 1`; clients verify the Amazon RDS CA (`NODE_EXTRA_CA_CERTS`) | Encrypted, authenticated connections |
| Credentials | Master password generated & rotated by RDS in Secrets Manager | No human ever sees it |
| Backups | Automated, 1-day retention (free-tier limit), maintenance window Sunday | Point-in-time restore |
| Logs | `postgresql` log exported to CloudWatch; queries > 500 ms logged | Troubleshooting slow queries |
| Multi-AZ | Off (cost). Enable `multi_az = true` for production HA | |

## Users / roles

| DB role | Privileges | Used by |
|---|---|---|
| `dbadmin` (master) | `rds_superuser` | Only the `migrate` Lambda |
| `app_user` | `CONNECT`, `USAGE` on `public`, `SELECT/INSERT/UPDATE/DELETE` on tables (incl. future tables via default privileges); no access to `schema_migrations`; cannot create or drop objects | `graphql` Lambda and the Fargate server |

`app_user` is created / its password synchronised by the migrate function on every deploy, using the password stored
in the `graphql-demo-prod/app` secret.

## Schema & migrations

`backend/src/db/migrations.ts` holds ordered, forward-only migrations. The `migrate` Lambda (invoked by CI after each
backend deploy, because CI cannot reach the private database):

1. creates `schema_migrations` if missing,
2. applies each pending migration inside a transaction and records it,
3. ensures `app_user` and its grants.

```sql
CREATE TABLE items (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        varchar(200)  NOT NULL CHECK (length(trim(name)) > 0),
  description varchar(2000),
  created_at  timestamptz   NOT NULL DEFAULT now()
);
CREATE INDEX items_created_at_idx ON items (created_at DESC);
```

Rule for safe rollbacks: migrations must be **backward compatible** with the previous application version
(expand → migrate → contract), so rolling back Lambda or ECS never requires rolling back the database.

## Connection management

- Lambda keeps a pool per container (`max: 2`, reused across invocations) → connections ≈ 2 × concurrent Lambda containers.
- Fargate keeps a pool of `max: 5` per task.
- The `rds-connections-high` alarm fires above 50 connections (a `db.t4g.micro` allows ~80).
- At higher scale: put **RDS Proxy** between Lambda and RDS (connection pooling + IAM auth), and cap Lambda with reserved concurrency.

## Access for humans

There is intentionally no bastion host. For ad-hoc access use one of:
- a temporary Lambda / ECS task in the VPC,
- **RDS Query Editor** (Aurora only) or an SSM Session Manager port-forward through a short-lived instance.

## Scaling the database

- Vertical: change `db_instance_class` and `terraform apply` (brief restart).
- Storage: `db_max_allocated_storage` enables automatic storage growth.
- Reads: `enable_read_replica = true` creates a read replica; point read-only queries at it.
- Beyond that: Aurora PostgreSQL Serverless v2 gives automatic compute scaling and replica auto scaling.
