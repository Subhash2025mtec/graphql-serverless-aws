# CI/CD pipeline (GitHub Actions)

## Workflows

| File | Trigger | Purpose |
|---|---|---|
| `.github/workflows/ci.yml` | Pull requests, pushes to non-main branches, and called by `deploy.yml` | Test & validate everything; never touches AWS |
| `.github/workflows/deploy.yml` | Push to `main`, manual run | Validate → deploy ECS → deploy Lambda (+ migrations) → deploy frontend, each with smoke tests and automatic rollback |
| `.github/workflows/rollback.yml` | Manual (Actions tab) | Roll the Lambda stack or the ECS service back to a chosen/previous version |

## CI (validation gate)

| Job | Steps |
|---|---|
| backend | `npm ci` → `tsc --noEmit` → `vitest` (handler, resolver, subscription, origin-check tests) → esbuild bundle |
| graphql-server | `npm ci` → typecheck → `vitest` (schema/resolver tests) → `docker build` → run the container and check `/healthz` = 200 and unauthenticated `/graphql` = 401 |
| frontend | `npm ci` → `vitest` → `tsc` + `vite build` |
| terraform | `terraform fmt -check` → `init -backend=false` → `validate` |

`deploy.yml` calls `ci.yml` as its first job, so **nothing is deployed unless all of these pass**.

## Deploy pipeline

```
validate (ci.yml)
   │
   ▼
deploy-graphql-server ── build image (tag = commit SHA) → push to ECR
   │                     register new task definition revision → update service
   │                     wait services-stable; verify the PRIMARY deployment is the new revision
   │                     on failure: ECS circuit breaker + explicit update-service to the previous revision
   ▼
deploy-backend ───────── esbuild bundle → record current Serverless deployment timestamp
   │                     serverless deploy (CloudFormation, auto-rollback on stack failure)
   │                     invoke `migrate` Lambda (schema + least-privilege DB role)
   │                     smoke test: query { health } must report database=ok AND graphqlServer=ok
   │                     on failure: serverless rollback --timestamp <previous>
   ▼
deploy-frontend ──────── vite build → write config.json (API URLs from stack outputs)
                         keep current index.html/config.json in _previous/
                         upload hashed assets (cache 1 year) and entry points (no-cache)
                         CloudFront invalidation of /index.html and /config.json
                         smoke test the CloudFront URL; on failure restore _previous/
```

Ordering matters: the private server is deployed first because the Lambda smoke test checks Lambda → Fargate connectivity;
the frontend goes last so it never points at an API that failed its smoke test.

## Configuration & secrets in the pipeline

| Item | Where | Notes |
|---|---|---|
| `AWS_ROLE_ARN` | GitHub **secret** | Output `github_actions_role_arn` from Terraform |
| `AWS_REGION` | GitHub **variable** | Defaults to `us-east-1` |
| Infrastructure IDs (subnets, SGs, bucket names, secret ARNs, URLs) | AWS SSM Parameter Store `/graphql-demo/prod/*` | Written by Terraform, read by `serverless.yml` and the workflow |
| Secret values (DB passwords, API key) | AWS Secrets Manager | Never pass through GitHub at all |

Authentication uses `aws-actions/configure-aws-credentials` with OIDC (`id-token: write`), producing short-lived
(1 h) credentials per job.

## Other pipeline properties

- `concurrency: deploy-production` - deployments (and manual rollbacks) never overlap.
- All deploy jobs run in the `production` **environment**: add *required reviewers* there for a manual approval gate.
- Images are tagged with the commit SHA → every running task maps to an exact commit.
- Frontend `config.json` is generated at deploy time, so the same build artifact works in any stage.

## Infrastructure changes

Terraform is applied from an administrator workstation (see `docs/DEPLOYMENT.md`), while CI runs `terraform fmt/validate`
on every change. Keeping `terraform apply` out of the pipeline keeps the CI role small (it cannot create VPCs, databases or
IAM roles outside its prefix). A natural next step is a separate `terraform plan` on PRs / `apply` on approval workflow with
its own, more privileged role and a remote S3 state backend.
