# Deployment & testing guide (GitHub Codespaces + an empty AWS account)

Everything runs inside a **GitHub Codespace** (a Linux VM in the browser) and in AWS, so nothing needs to be installed
on your own computer. Time needed: ~1.5 hours, most of it waiting for RDS and the first pipeline run.

The codespace comes with Node.js 22, AWS CLI v2, Terraform and GitHub CLI preinstalled
([.devcontainer/devcontainer.json](../.devcontainer/devcontainer.json)), and runs `npm install` for all three apps automatically.

---

## 1. Prepare the AWS account (AWS console, one time)

1. Sign in as the **root user** → account menu (top right) → **Security credentials** → enable **MFA**.
2. **Billing and Cost Management → Budgets → Create budget** → *Monthly cost budget*, $10, your e-mail.
3. Create an admin identity for Terraform (it creates VPCs, databases, IAM roles…):
   - **IAM → Users → Create user** → name `deployer` → *Attach policies directly* → `AdministratorAccess` → Create.
   - Open the user → **Security credentials → Create access key → Command Line Interface (CLI)** → copy both values.
   - *These keys are only used inside your codespace. GitHub Actions never uses them; it uses OIDC (step 6).
     Delete the key when the assessment is over.*

---

## 2. Store the AWS keys as Codespaces secrets (GitHub, one time)

On github.com, signed in with the account that owns the repo:
**Settings (your profile) → Codespaces → Secrets → New secret** - create three secrets and give each one access to the
`graphql-serverless-aws` repository:

| Name | Value |
|---|---|
| `AWS_ACCESS_KEY_ID` | from step 1.3 |
| `AWS_SECRET_ACCESS_KEY` | from step 1.3 |
| `AWS_DEFAULT_REGION` | `us-east-1` |

They are injected as environment variables into every codespace of that repo, so `aws`, `terraform` and `serverless`
pick them up automatically, and they are never written to a file in the repo.

---

## 3. Open the codespace

Repo page → **Code → Codespaces → Create codespace on main** (2-core is enough).
Wait for the "postCreateCommand" to finish (`npm install` ×3), then in the terminal:

```bash
aws sts get-caller-identity      # must show your account id and user/deployer
node -v && terraform -version
```

If `aws sts` fails: the secrets were added after the codespace was created → **Command Palette → Codespaces: Rebuild Container**.

Run the tests once:

```bash
(cd backend && npm test) && (cd graphql-server && npm test) && (cd frontend && npm test && npm run build)
git add -A && git commit -m "Add npm lockfiles" && git push   # commits the package-lock.json files
```

---

## 4. Remote Terraform state (one time)

Codespaces are deleted after a period of inactivity, so Terraform state must not live inside it.
This creates a private, versioned, encrypted S3 bucket and `infra/backend.hcl`:

```bash
bash scripts/bootstrap-tf-state.sh
```

(If you ever open a new codespace, just run this script again - it reuses the existing bucket.)

---

## 5. Provision the infrastructure

```bash
cd infra
cp terraform.tfvars.example terraform.tfvars
code terraform.tfvars
#   github_repo = "<your-github-username>/graphql-serverless-aws"   <- EXACTLY the repo owner/name
#   alert_email = "<your e-mail>"
terraform init -backend-config=backend.hcl
terraform plan
terraform apply          # type 'yes' - ~10-15 minutes (RDS + CloudFront)
terraform output
```

Then:
- **Confirm the SNS e-mail** ("AWS Notification - Subscription Confirmation") so alarms reach you.
- `terraform.tfvars` is git-ignored. Keep a copy of its two values somewhere; you only need them again in a new codespace.

> The ECS service is created before any container image exists, so its first tasks fail ("image not found") and the
> *no running tasks* alarm may e-mail you. This fixes itself with the first pipeline run (step 7).

---

## 6. Connect GitHub Actions to AWS (OIDC, no stored AWS keys)

```bash
terraform output -raw github_actions_role_arn
```

Repo → **Settings → Secrets and variables → Actions**:

| Tab | Name | Value |
|---|---|---|
| Secrets | `AWS_ROLE_ARN` | the role ARN above |
| Variables | `AWS_REGION` | `us-east-1` |

(These are *Actions* secrets, separate from the *Codespaces* secrets in step 2.)
Optional: **Settings → Environments → production → Required reviewers** = manual approval before each deploy.

---

## 7. Deploy

Repo → **Actions → Deploy → Run workflow** (or push any commit to `main`).

Order: `validate` → `deploy-graphql-server` → `deploy-backend` (+ DB migration + smoke test) → `deploy-frontend`.
First run ≈ 10 minutes. Make the repository **public** so Actions minutes are unlimited (private repos get 2,000 min/month).

---

## 8. Test the deployment

1. **Website:** `terraform -chdir=infra output -raw frontend_url` → open the `https://…cloudfront.net` URL.
   - *Health* card: `status ok`, `Lambda → RDS ok`, `Lambda → Fargate ok`.
   - Create an item → it appears; *Stats* shows the count and the Fargate task that served it.
   - Open the site in **two browser tabs**; create/delete in one → the other updates live (GraphQL subscription).
2. **API from the codespace terminal:**

```bash
API=$(aws cloudformation describe-stacks --stack-name graphql-demo-backend-prod \
  --query "Stacks[0].Outputs[?OutputKey=='GraphqlHttpEndpoint'].OutputValue" --output text)
curl -s -X POST "$API" -H 'content-type: application/json' \
  -d '{"query":"{ health { status database graphqlServer } items { id name } stats { totalItems servedBy } }"}' | jq
curl -s -X POST "$API" -H 'content-type: application/json' \
  -d '{"query":"mutation { createItem(name: \"From curl\") { id name } }"}' | jq
```

3. **Subscriptions from the terminal:**

```bash
WS=$(aws cloudformation describe-stacks --stack-name graphql-demo-backend-prod \
  --query "Stacks[0].Outputs[?OutputKey=='GraphqlWsEndpoint'].OutputValue" --output text)
npx --yes wscat -c "$WS"
> {"action":"subscribe","id":"1","query":"subscription { itemCreated { id name } }"}
# now create an item in the browser -> the event appears here
```

4. **Security checks:**
   - RDS: console shows *Publicly accessible: No*; endpoint is in private subnets.
   - ECS task: no public IP; its security group accepts port 4000 from the Lambda SG only.
   - `curl -s https://$(terraform -chdir=infra output -raw frontend_bucket).s3.amazonaws.com/index.html` → `AccessDenied`.
5. **Monitoring:** `terraform -chdir=infra output -raw cloudwatch_dashboard_url`; test the alert e-mail:
   `aws cloudwatch set-alarm-state --alarm-name graphql-demo-prod-rds-cpu-high --state-value ALARM --state-reason test`
6. **Rollback demo:** see [MONITORING-AND-ROLLBACK.md](MONITORING-AND-ROLLBACK.md#demonstrating-a-rollback).

---

## Saving Codespaces hours

- Stop the codespace when you're not using it (**github.com/codespaces → … → Stop**). Default idle timeout is 30 min.
- You don't need the codespace running while GitHub Actions deploys.
- Commit and push often - an uncommitted change only lives in that codespace.

---

## Troubleshooting

| Symptom | Fix |
|---|---|
| `aws sts get-caller-identity` → *Unable to locate credentials* | Codespaces secrets missing / not granted to this repo → add them, then *Rebuild Container*. |
| `terraform apply`: CloudFront "Your account must be verified" | New accounts may need verification: AWS Support → *Account and billing* case asking to enable CloudFront. Re-run apply. |
| `terraform apply`: ECS "Unable to assume the service linked role" | First ECS use in a new account - run `terraform apply` again. |
| `terraform init` asks for a bucket | Run `bash scripts/bootstrap-tf-state.sh` first and pass `-backend-config=backend.hcl`. |
| Actions: `Not authorized to perform sts:AssumeRoleWithWebIdentity` | `github_repo` in `terraform.tfvars` must exactly match `owner/repo` (case-sensitive); fix and `terraform apply`. Check the `AWS_ROLE_ARN` Actions secret. |
| Actions: `AccessDenied` for some API during `serverless deploy` | Add that action to `infra/github-oidc.tf` and re-apply. Emergency only: `ci_use_admin_policy = true`. |
| Health shows `database: error: … certificate …` | In `backend/serverless.yml` set `DB_SSL: require` (encrypted, CA not verified) and redeploy. |
| Health shows `graphqlServer: error` | ECS → cluster `graphql-demo-prod` → service → *Events / Tasks*; logs in `/ecs/graphql-demo-prod/graphql-server`. |

---

## Teardown

After the assessment has been reviewed, from a codespace:

```bash
cd backend && npx serverless remove --stage prod --region us-east-1
cd ../infra && terraform destroy
```

Lambda network interfaces can take 20-40 minutes to be released; if `terraform destroy` fails on a subnet or security
group, wait and run it again. Then in the AWS console empty and delete the `graphql-demo-tfstate-<account-id>` bucket,
and delete the `deployer` access key in IAM.
