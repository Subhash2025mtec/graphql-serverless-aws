# Monitoring, scaling & rollback strategy

## Logs

| Source | Log group | Retention |
|---|---|---|
| Lambda functions | `/aws/lambda/graphql-demo-backend-prod-<fn>` | 14 days |
| HTTP API access logs | `/aws/http-api/graphql-demo-backend-prod` | 14 days |
| Private GraphQL server (ECS) | `/ecs/graphql-demo-prod/graphql-server` | 14 days |
| RDS PostgreSQL (errors, slow queries > 500 ms) | `/aws/rds/instance/graphql-demo-prod-pg/postgresql` | default |

Application logs are structured JSON, e.g. a Logs Insights query for failing resolvers:

```
fields @timestamp, requestId, path, error
| filter msg = "resolver error"
| sort @timestamp desc
```

## Metrics & dashboard

CloudWatch dashboard **`graphql-demo-prod`** (`terraform output cloudwatch_dashboard_url`): Lambda invocations / errors /
throttles, Lambda p50/p95 duration, ECS CPU/memory, RDS CPU and connections.

## Alarms (all notify the SNS topic `graphql-demo-prod-alerts` → e-mail)

| Alarm | Condition |
|---|---|
| `lambda-{graphql,wsMessage,wsConnect,migrate}-errors` | ≥ 1 error in 5 min |
| `lambda-graphql-throttles` | ≥ 1 throttle in 5 min |
| `lambda-graphql-p95-latency` | p95 duration > 3 s for 10 min |
| `lambda-graphql-invocation-spike` | > 1000 invocations in 5 min |
| `httpapi-5xx` / `httpapi-p95-latency` | ≥ 5 5xx in 5 min / p95 > 2.5 s (defined in `serverless.yml`) |
| `ecs-cpu-high` / `ecs-memory-high` | > 80% for 10 min |
| `ecs-no-running-tasks` | no CPU datapoints for 5 min (service down) |
| `rds-cpu-high` | > 80% for 10 min |
| `rds-connections-high` | > 50 connections |
| `rds-free-storage-low` | < 2 GiB |
| `rds-freeable-memory-low` | < 100 MiB |

Test the alert path (you should receive an e-mail within a minute):

```
aws cloudwatch set-alarm-state --alarm-name graphql-demo-prod-rds-cpu-high --state-value ALARM --state-reason "manual test"
```

## Scaling strategy

| Layer | Mechanism |
|---|---|
| Lambda | Scales automatically per request. Pools are capped at 2 connections per container to protect RDS. `reservedConcurrency` (commented in `serverless.yml`) caps it once the account quota allows; provisioned concurrency can remove cold starts. |
| ECS Fargate | Application Auto Scaling target tracking: CPU 60% and memory 75%, min 1 / max 3 tasks (`ecs_min_tasks`, `ecs_max_tasks`). The first task runs on FARGATE, extra tasks on FARGATE_SPOT (cheaper). Cloud Map returns all healthy task IPs. |
| RDS | Storage autoscaling (`db_max_allocated_storage`), optional read replica (`enable_read_replica`), vertical class change. Production path: RDS Proxy, Aurora Serverless v2. |
| Frontend | CloudFront edge caching; static assets cached for a year. |

## Rollback strategy

### Automatic (in `deploy.yml`)

| Component | Detection | Action |
|---|---|---|
| CloudFormation (Lambda stack) | Stack update fails | CloudFormation rolls the stack back automatically |
| Lambda functions | `serverless deploy` fails, migration fails, or the `health` smoke test is not `ok` | `serverless rollback --timestamp <previous>` - redeploys the previous artifact from the deployment bucket (last 5 kept) |
| ECS Fargate | Tasks fail health checks | **ECS deployment circuit breaker** (`rollback = true`) returns to the last healthy revision; the workflow verifies the new revision is PRIMARY and otherwise forces `update-service` to the previous revision |
| Frontend | CloudFront smoke test fails | Restore `index.html` + `config.json` from `_previous/` and invalidate. Hashed assets of older releases are never deleted, so the previous release is complete. S3 versioning keeps 30 days of history. |

Because each stage is gated, a failure stops the pipeline before later stages: e.g. a broken Lambda never gets a new
frontend pointed at it.

### Manual

- **Actions → Manual rollback → Run workflow**: choose `backend` (optional timestamp) or `graphql-server` (optional task
  definition revision). Blank = previous version.
- **Full rollback to a known-good commit**: open that commit's green *Deploy* run → **Re-run all jobs**, or `git revert`
  the bad commit and push.

### Demonstrating a rollback

1. Break the health check, e.g. in `backend/src/graphql/resolvers.ts` change `status: … 'ok'` to always return `'degraded'`.
2. Push to `main`. The *Smoke test* step fails, and *Roll back Lambda deployment* restores the previous version.
3. `query { health }` still answers `ok` from the previous version. Revert the change afterwards.
