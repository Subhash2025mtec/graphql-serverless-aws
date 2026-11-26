# Deployment & testing guide (from an empty AWS account)

Time needed: ~1.5 hours (most of it is waiting for RDS and the first pipeline run).
Commands are for **Windows PowerShell**; they work the same in bash/macOS except where noted.

---

## 0. Prerequisites

| Tool | Check | Install |
|---|---|---|
| Git | `git --version` | https://git-scm.com |
| Node.js 22 LTS | `node -v` | `winget install OpenJS.NodeJS.LTS` (reopen the terminal afterwards) |
| AWS CLI v2 | `aws --version` | https://aws.amazon.com/cli/ |
| Terraform ≥ 1.6 | `terraform -version` | `winget install Hashicorp.Terraform` |
| GitHub CLI (optional) | `gh --version` | `winget install GitHub.cli` |

Docker is **not** needed locally: GitHub Actions builds and pushes the container image.

---

## 1. Prepare the AWS account (one time)

1. Sign in to the AWS console as the **root user** → top-right account menu → **Security credentials** → enable **MFA**.
2. **Billing → Budgets → Create budget → Zero-spend / Monthly cost budget** (e.g. $10) with your e-mail. This warns you before you spend money.
3. Create an admin identity for your laptop (Terraform needs broad rights to create IAM roles, VPCs…):
   - **IAM → Users → Create user** → name `deployer` → *Attach policies directly* → `AdministratorAccess` → Create.
   - Open the user → **Security credentials → Create access key → Command Line Interface (CLI)** → copy the key ID and secret.
   - *GitHub Actions never uses this key; it uses OIDC (step 5). Delete the key after the assessment.*
4. Configure the CLI:

```powershell
aws configure
# AWS Access Key ID:     <from step 3>
# AWS Secret Access Key: <from step 3>
# Default region name:   us-east-1
# Default output format: json
aws sts get-caller-identity   # should print your account id and the deployer user
```

---

## 2. Install dependencies and run the tests locally

```powershell
cd backend;        npm install; npm test; npm run build; cd ..
cd graphql-server; npm install; npm test; npm run build; cd ..
cd frontend;       npm install; npm test; npm run build; cd ..
```

`npm install` creates `package-lock.json` files; commit them (CI then uses the faster, reproducible `npm ci`).

---

## 3. Create the GitHub repository and push

```powershell
git init -b main
git add .
git commit -m "GraphQL serverless architecture on AWS"
gh repo create graphql-serverless-aws --public --source . --push
```

(Without `gh`: create an empty repo on github.com, then `git remote add origin https://github.com/<you>/graphql-serverless-aws.git` and `git push -u origin main`.)

The first push triggers the **Deploy** workflow. It will fail at the AWS step because the infrastructure and the
`AWS_ROLE_ARN` secret don't exist yet - that's expected. CI (tests/validation) should already be green.

---

## 4. Provision the infrastructure with Terraform

```powershell
cd infra
Copy-Item terraform.tfvars.example terraform.tfvars
notepad terraform.tfvars    # set github_repo = "<your-github-user>/graphql-serverless-aws" and alert_email
terraform init
terraform plan
terraform apply             # type 'yes'; takes ~10-15 min (RDS + CloudFront)
```

When it finishes:

- **Confirm the SNS e-mail** ("AWS Notification - Subscription Confirmation") so alarms reach you.
- Note the outputs: `terraform output`

> The ECS service starts before any image exists, so its first tasks fail with "image not found" and the
> "no running tasks" alarm may e-mail you. This fixes itself after the first pipeline run (step 6).

---

## 5. Connect GitHub Actions to AWS (OIDC - no stored AWS keys)

```powershell
terraform output -raw github_actions_role_arn
```

In GitHub: **Settings → Secrets and variables → Actions**

| Type | Name | Value |
|---|---|---|
| Secret | `AWS_ROLE_ARN` | the role ARN above |
| Variable | `AWS_REGION` | `us-east-1` |

Optional but recommended: **Settings → Environments → production → Required reviewers** (manual approval gate before deploys).

---

## 6. Deploy

GitHub → **Actions → Deploy → Run workflow** (or push any commit to `main`).

Pipeline order: `validate` → `deploy-graphql-server` → `deploy-backend` (+ DB migration + smoke test) → `deploy-frontend`.
The first run takes ~10 minutes.

---

## 7. Test the deployment

1. **Website:** open `terraform output -raw frontend_url` (an `https://…cloudfront.net` URL).
   - *Health* card: `status ok`, `Lambda → RDS ok`, `Lambda → Fargate ok`.
   - Create an item → it appears in the list; *Stats* shows the count and the Fargate task that served it.
   - Open the site in **two tabs**, create/delete an item in one → the other updates live (subscription).
2. **API from the terminal:**

```powershell
$api = aws cloudformation describe-stacks --stack-name graphql-demo-backend-prod --query "Stacks[0].Outputs[?OutputKey=='GraphqlHttpEndpoint'].OutputValue" --output text
$body = '{"query":"{ health { status database graphqlServer } items { id name } stats { totalItems servedBy } }"}'
Invoke-RestMethod -Method Post -Uri $api -ContentType 'application/json' -Body $body | ConvertTo-Json -Depth 5
```

3. **Subscriptions from the terminal** (optional): `npx wscat -c <GraphqlWsEndpoint>` then send
   `{"action":"subscribe","id":"1","query":"subscription { itemCreated { id name } }"}` and create an item in the browser.
4. **Security checks:**
   - RDS endpoint is not reachable from the internet (`publicly_accessible = false`, private subnets).
   - The Fargate service has no public IP; its SG only accepts port 4000 from the Lambda SG.
   - `https://<bucket>.s3.amazonaws.com/index.html` returns **AccessDenied** (only CloudFront can read).
5. **Monitoring:** open `terraform output -raw cloudwatch_dashboard_url`; CloudWatch → Alarms lists all alarms.

---

## Troubleshooting

| Symptom | Fix |
|---|---|
| `terraform apply`: CloudFront "Your account must be verified" | New accounts sometimes need verification: AWS Support → *Account and billing* case asking to enable CloudFront. Re-run apply afterwards. |
| `terraform apply`: ECS "Unable to assume the service linked role" | First ECS use in a new account - simply run `terraform apply` again. |
| RDS error about backup retention / free tier | Keep `backup_retention_period = 1` (already set). |
| GitHub Actions: `Not authorized to perform sts:AssumeRoleWithWebIdentity` | `github_repo` in `terraform.tfvars` must exactly match `owner/repo`; re-apply. Check the secret `AWS_ROLE_ARN`. |
| GitHub Actions: `AccessDenied` on a specific API during `serverless deploy` | Add that action to `infra/github-oidc.tf` and re-apply. Emergency only: `ci_use_admin_policy = true`. |
| Health shows `database: error: self-signed certificate` | Set `DB_SSL: require` in `serverless.yml` (encrypts but skips CA validation) and redeploy. |
| Health shows `graphqlServer: error` | ECS → cluster → service → *Tasks / Events*; logs in `/ecs/graphql-demo-prod/graphql-server`. |
| Lambda timeout calling AWS APIs | NAT gateway disabled - keep `enable_nat_gateway = true`. |

---

## Teardown

Run this after the assessment is reviewed to stop all charges:

```powershell
cd backend
npx serverless remove --stage prod --region us-east-1
cd ..\infra
terraform destroy
```

Lambda network interfaces can take 20-40 minutes to be released; if `terraform destroy` fails on a subnet or
security group, wait and run it again. Finally delete the `deployer` access key in IAM.
