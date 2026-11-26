# GraphQL Serverless Architecture on AWS (Lambda + ECS Fargate + RDS)

A production-style, cost-optimised GraphQL platform on AWS:

- **React** frontend on a private **S3** bucket behind **CloudFront** (HTTPS, caching, Origin Access Control)
- **AWS Lambda** (TypeScript / Node.js 22, deployed with the **Serverless Framework**) for GraphQL **queries, mutations and subscriptions**
- A **private GraphQL server** (graphql-yoga) on **ECS Fargate**: no public IP, no load balancer, reachable only from Lambda
- **RDS PostgreSQL** in private subnets, TLS-only, least-privilege DB users
- **Secrets Manager** for every credential, **GitHub Actions + OIDC** for CI/CD (no AWS keys in GitHub)
- **CloudWatch** logs, metrics, dashboard and alarms → SNS e-mail
- **Auto scaling** for Lambda, ECS and RDS storage, and **automated rollback** at every stage
- All infrastructure as code (**Terraform**), validated in CI

## Live demo

| | |
|---|---|
| Web app (S3 + CloudFront) | https://d1y1g8n6qzku95.cloudfront.net |
| GraphQL HTTPS endpoint | https://14nx879ay1.execute-api.us-east-1.amazonaws.com/graphql |
| GraphQL subscriptions (WebSocket) | wss://w3dti0qaxc.execute-api.us-east-1.amazonaws.com/prod |
| CI/CD runs | [GitHub Actions](../../actions) |

Try it: open the web app in two tabs and create or delete an item in one - the other updates live through the subscription.

## Architecture

![Architecture diagram](docs/architecture.svg)

<details>
<summary>Same architecture as a Mermaid diagram</summary>

```mermaid
flowchart LR
  user([Browser]) -->|HTTPS| cf[CloudFront<br/>TLS + caching + security headers]
  cf -->|OAC SigV4| s3[(S3 bucket<br/>private, React build)]

  user -->|HTTPS POST /graphql| httpapi[API Gateway<br/>HTTP API]
  user <-->|WSS subscriptions| wsapi[API Gateway<br/>WebSocket API]

  subgraph VPC["VPC 10.20.0.0/16 - private subnets (2 AZs)"]
    direction TB
    lq[Lambda: graphql<br/>queries + mutations]
    lws[Lambdas: wsConnect /<br/>wsMessage / wsDisconnect]
    lmig[Lambda: migrate]
    ecs[ECS Fargate<br/>private GraphQL server<br/>autoscaling 1-3 tasks]
    rds[(RDS PostgreSQL 16<br/>encrypted, TLS only)]
  end

  httpapi --> lq
  wsapi --> lws
  lq -->|reads| rds
  lq -->|mutations, stats<br/>Cloud Map DNS + API key| ecs
  ecs -->|writes| rds
  lmig -->|schema + app role| rds
  lq -->|publish events| ddb[(DynamoDB<br/>subscriptions)]
  lws --> ddb
  lq -->|PostToConnection| wsapi

  sm[Secrets Manager<br/>RDS master secret, app secret] -.-> lq
  sm -.-> lmig
  sm -.->|injected at task start| ecs

  cw[CloudWatch<br/>Logs, Metrics, Alarms, Dashboard] -.-> sns[SNS e-mail]
  lq -.-> cw
  ecs -.-> cw
  rds -.-> cw

  subgraph CICD["GitHub Actions"]
    ci[CI: typecheck, tests,<br/>docker build, terraform validate] --> d1[Deploy ECS<br/>circuit-breaker rollback]
    d1 --> d2[Deploy Lambda + migrate<br/>smoke test / sls rollback]
    d2 --> d3[Deploy frontend<br/>smoke test / restore previous]
  end
  CICD -->|OIDC AssumeRole| iam[IAM deploy role]
```

</details>

**Request flows**

| Operation | Path |
|---|---|
| `query { items }` | Browser → HTTP API → Lambda `graphql` → **RDS** (direct read) |
| `query { stats }` | Browser → HTTP API → Lambda → **private Fargate server** → RDS |
| `mutation { createItem }` | Browser → HTTP API → Lambda → Fargate server → RDS, then Lambda **publishes** `itemCreated` to WebSocket subscribers |
| `subscription { itemCreated }` | Browser ⇄ WebSocket API → Lambda `wsMessage` stores the subscription in DynamoDB; events are pushed with `PostToConnection` |
| `query { health }` | Lambda checks RDS **and** the Fargate server (used by the CI smoke test) |

## Repository layout

```
.
├── infra/            Terraform: VPC, RDS, ECS Fargate, ECR, Cloud Map, S3, CloudFront,
│                     Secrets Manager, IAM (incl. GitHub OIDC), CloudWatch, SSM hand-off
├── backend/          Lambda functions (TypeScript) + serverless.yml
├── graphql-server/   Private GraphQL server for ECS Fargate (TypeScript, Dockerfile)
├── frontend/         React + Vite app
├── .github/workflows ci.yml, deploy.yml (auto rollback), rollback.yml (manual)
├── .devcontainer/    GitHub Codespaces environment (Node 22, AWS CLI, Terraform, gh)
├── scripts/          bootstrap-tf-state.sh (remote state bucket), install-deps.sh
└── docs/             Deployment guide, security/IAM, CI/CD, database, monitoring & rollback
```

## Requirement → implementation map

| Assessment requirement | Where |
|---|---|
| React frontend, cost-optimised, caching, access control, SSL | [infra/frontend.tf](infra/frontend.tf), [frontend/](frontend/): S3 (private, Block Public Access) + CloudFront OAC, `PriceClass_100`, CachingOptimized + immutable hashed assets, `redirect-to-https`, managed security headers, optional ACM custom domain. Switchable to AWS Amplify Hosting (`frontend_hosting = "amplify"`) for accounts not yet verified for CloudFront |
| Multiple Lambda functions in TypeScript for queries, mutations, subscriptions | [backend/src/handlers](backend/src/handlers): `graphql`, `wsConnect`, `wsMessage`, `wsDisconnect`, `migrate` |
| SAM / Serverless Framework | [backend/serverless.yml](backend/serverless.yml) (Serverless Framework v3) |
| Private GraphQL server on ECS Fargate | [graphql-server/](graphql-server/), [infra/ecs.tf](infra/ecs.tf): private subnets, no public IP, SG allows only Lambda, internal API key, non-root read-only container |
| RDS in private subnet, SGs, subnets, VPC | [infra/network.tf](infra/network.tf), [infra/rds.tf](infra/rds.tf) |
| Lambda + Fargate ↔ RDS integration | [backend/src/graphql/resolvers.ts](backend/src/graphql/resolvers.ts), [graphql-server/src/schema.ts](graphql-server/src/schema.ts) |
| CI/CD with GitHub Actions, testing before prod | [.github/workflows](.github/workflows), see [docs/CICD.md](docs/CICD.md) |
| CloudWatch logs, metrics, alarms | [infra/monitoring.tf](infra/monitoring.tf), alarms in `serverless.yml`, see [docs/MONITORING-AND-ROLLBACK.md](docs/MONITORING-AND-ROLLBACK.md) |
| IAM least privilege incl. CI/CD | [infra/github-oidc.tf](infra/github-oidc.tf), [infra/ecs.tf](infra/ecs.tf), `serverless.yml`, see [docs/SECURITY.md](docs/SECURITY.md) |
| Secrets Manager + GitHub Actions variables | [infra/secrets.tf](infra/secrets.tf), RDS-managed master secret, see [docs/SECURITY.md](docs/SECURITY.md) |
| Auto scaling (Lambda, ECS, RDS) | [infra/ecs.tf](infra/ecs.tf) target tracking, Lambda concurrency, RDS storage autoscaling + optional read replica ([infra/rds.tf](infra/rds.tf)) |
| Rollback strategy | [deploy.yml](.github/workflows/deploy.yml) (automatic), [rollback.yml](.github/workflows/rollback.yml) (manual), ECS circuit breaker |
| Architecture diagram + documentation | This README + [docs/](docs/) |

## Quick start

Full step-by-step instructions (from an empty AWS account, using GitHub Codespaces): **[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)**

```bash
# 0. Open in GitHub Codespaces (tools preinstalled via .devcontainer), AWS keys as Codespaces secrets
# 1. Infrastructure (run once)
bash scripts/bootstrap-tf-state.sh                          # S3 bucket for Terraform state
cd infra && cp terraform.tfvars.example terraform.tfvars    # edit values
terraform init -backend-config=backend.hcl && terraform apply

# 2. GitHub: secret AWS_ROLE_ARN = terraform output github_actions_role_arn
# 3. Push to main -> GitHub Actions deploys ECS, Lambda and the frontend
```

## Cost (approximate, us-east-1, while running)

| Resource | ~ Cost |
|---|---|
| NAT gateway (single) + its public IPv4 | ~$1.20/day |
| Fargate 0.25 vCPU / 0.5 GB, 1 task | ~$0.30/day |
| RDS db.t4g.micro, 20 GB gp2 | free tier / ~$0.40/day |
| Secrets Manager (2 secrets), Cloud Map zone | ~$1.30/month |
| Lambda, API Gateway, DynamoDB, CloudFront, S3, CloudWatch | free tier / cents |

Cost decisions: single NAT, no ALB (Cloud Map service discovery instead), Graviton Lambdas, Fargate Spot above the first task,
CloudFront `PriceClass_100`, gateway endpoints for S3/DynamoDB, 14-day log retention, ECR lifecycle policy, no Container Insights.
**Tear down after review:** see [docs/DEPLOYMENT.md#teardown](docs/DEPLOYMENT.md#teardown).
