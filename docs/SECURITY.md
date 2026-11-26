# IAM policies & security configuration

## Principles

1. **No long-lived credentials in CI.** GitHub Actions assumes an IAM role through OIDC; the trust policy accepts only this repository's `main` branch or its `production` environment.
2. **Every workload has its own role** with only the permissions it uses.
3. **Secrets live only in AWS Secrets Manager.** Code, task definitions, Lambda environment variables, GitHub and SSM hold *identifiers* (ARNs), never secret values.
4. **Private by default.** RDS and the Fargate server live in private subnets with no public IPs; security groups only allow the exact callers.

## IAM roles

| Role | Used by | Permissions | Defined in |
|---|---|---|---|
| `graphql-demo-prod-github-actions` | GitHub Actions (OIDC) | Read SSM `/graphql-demo/prod/*`; deploy the Serverless stack (CloudFormation, Lambda `graphql-demo-backend-prod-*`, API Gateway, DynamoDB table, log groups); create Lambda roles only with the `graphql-demo-backend-prod-*` prefix, attach only AWS Lambda execution managed policies, and `PassRole` only to `lambda.amazonaws.com`; push to the one ECR repo; register task definitions and update the one ECS service; `PassRole` of the two ECS roles only to `ecs-tasks.amazonaws.com`; write to the frontend bucket; invalidate the one CloudFront distribution | `infra/github-oidc.tf` |
| `graphql-demo-backend-prod-<region>-lambdaRole` | Lambdas `graphql`, `ws*` | `secretsmanager:GetSecretValue` on the **app** secret only; DynamoDB item operations on the subscriptions table only; `execute-api:ManageConnections` on this WebSocket API only; VPC ENI + CloudWatch Logs (managed `AWSLambdaVPCAccessExecutionRole`) | `backend/serverless.yml` (`provider.iam`) |
| `graphql-demo-backend-prod-migrate` | Lambda `migrate` | Read the **RDS master** secret and the app secret; VPC + logs. The only identity that can read the master password. | `backend/serverless.yml` (`MigrateRole`) |
| `graphql-demo-prod-ecs-execution` | ECS agent | Pull from ECR, write logs (`AmazonECSTaskExecutionRolePolicy`), read the app secret to inject it into the container | `infra/ecs.tf` |
| `graphql-demo-prod-ecs-task` | The container process | **None** - the server talks only to RDS over the network | `infra/ecs.tf` |

The GitHub trust policy (`token.actions.githubusercontent.com:sub`):

```
repo:<owner>/<repo>:ref:refs/heads/main
repo:<owner>/<repo>:environment:production
repo:<owner>@<ownerId>/<repo>@<repoId>:ref:refs/heads/main          # GitHub immutable subject
repo:<owner>@<ownerId>/<repo>@<repoId>:environment:production
```

GitHub now issues **immutable subject claims** that embed the numeric owner and repository IDs
(`github_owner_id` / `github_repo_id` in Terraform). Even if the account were renamed and someone re-registered
the old name with a same-named repository, the IDs would not match, so they could not deploy.
Pull requests from forks or other branches cannot assume the role.

**Known trade-off:** CloudFormation runs with the caller's permissions, so `cloudformation:*` is allowed on `*` and the real
boundary is the rest of the policy. Next hardening step: a CloudFormation *service role* plus an IAM *permissions boundary*
on roles created by the pipeline.

## Secrets management

| Secret | Contents | Created by | Consumed by |
|---|---|---|---|
| RDS master secret (`rds!db-…`) | `username`, `password` of `dbadmin` | RDS (`manage_master_user_password = true`), **auto-rotated** by RDS | `migrate` Lambda only |
| `graphql-demo-prod/app` | `INTERNAL_API_KEY`, `DB_APP_USER`, `DB_APP_PASSWORD` | Terraform (`random_password`) | Lambdas (read at runtime, cached 5 min); ECS injects the three keys as env vars at task start via `secrets.valueFrom` |

How values flow during CI/CD:

1. Terraform writes non-secret identifiers (secret **ARNs**, subnet IDs, URLs) to SSM Parameter Store under `/graphql-demo/prod/`.
2. `serverless.yml` resolves `${ssm:…}` at deploy time → Lambda environment variables contain only ARNs.
3. At runtime the function calls `GetSecretValue`; the ECS agent does the same for the container.
4. GitHub stores only `AWS_ROLE_ARN` (secret) and `AWS_REGION` (variable). Nothing sensitive is printed in logs (`serverless deploy --conceal`).

Rotating the app DB password: `terraform apply -replace=random_password.db_app_password`, then re-run the Deploy
workflow (the `migrate` function runs `ALTER ROLE … PASSWORD` and ECS starts tasks with the new value).

Terraform state contains the generated app secret - it is git-ignored; for teams use the encrypted S3 backend shown in `infra/versions.tf`.

## Network security

| Security group | Inbound | Outbound |
|---|---|---|
| `lambda` | none | 443 (AWS APIs via NAT / gateway endpoints), 5432 and 4000 inside the VPC only |
| `ecs` | 4000 **from the Lambda SG only** | 443 (ECR, Secrets Manager, Logs), 5432 inside the VPC |
| `rds` | 5432 **from the Lambda SG and ECS SG only** | none |

- RDS: private subnets, `publicly_accessible = false`, storage encryption, `rds.force_ssl = 1`, CA-verified TLS from clients.
- Fargate: private subnets, `assign_public_ip = false`, non-root user, read-only root filesystem, image scanning on push.
- Private GraphQL server requires the `x-internal-api-key` header (constant-time comparison); `/healthz` is the only open path.
- S3 + VPC gateway endpoints keep image layers and DynamoDB traffic off the internet.

## Application security

- Frontend bucket: Block Public Access, bucket owner enforced, SSE, readable only by the CloudFront distribution (OAC + `AWS:SourceArn`), TLS-only bucket policy.
- CloudFront: HTTPS redirect, managed security headers (HSTS, X-Frame-Options, X-Content-Type-Options, Referrer-Policy).
- API: CORS restricted to the CloudFront origin (+ localhost for development); WebSocket `$connect` rejects foreign browser origins.
- GraphQL: request size limit, query validation before execution, subscriptions rejected on HTTP, input validation, and **error masking** (internal errors are logged with a request ID but returned to clients as `Internal server error`).
- Database: runtime code uses `app_user` with only `SELECT/INSERT/UPDATE/DELETE`; DDL is possible only from the `migrate` function. All SQL is parameterised.
