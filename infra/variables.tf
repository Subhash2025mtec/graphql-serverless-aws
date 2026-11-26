variable "aws_region" {
  description = "AWS region for all regional resources."
  type        = string
  default     = "us-east-1"
}

variable "project" {
  description = "Project name prefix. Must match the 'service' prefix in backend/serverless.yml (graphql-demo)."
  type        = string
  default     = "graphql-demo"
}

variable "stage" {
  description = "Deployment stage / environment name."
  type        = string
  default     = "prod"
}

variable "github_repo" {
  description = "GitHub repository allowed to deploy via OIDC, in 'owner/name' form."
  type        = string
}

variable "github_owner_id" {
  description = "Numeric GitHub user/org ID of the repo owner. Needed when GitHub issues immutable OIDC subjects (repo:owner@ID/name@ID:...). Find it with: gh api repos/OWNER/REPO --jq .owner.id"
  type        = string
  default     = ""
}

variable "github_repo_id" {
  description = "Numeric GitHub repository ID (gh api repos/OWNER/REPO --jq .id). Used with github_owner_id."
  type        = string
  default     = ""
}

variable "alert_email" {
  description = "E-mail address that receives CloudWatch alarm notifications (confirm the SNS subscription mail)."
  type        = string
}

variable "vpc_cidr" {
  description = "CIDR block of the VPC."
  type        = string
  default     = "10.20.0.0/16"
}

variable "enable_nat_gateway" {
  description = "Single NAT gateway so private Lambdas/Fargate tasks can reach AWS APIs and ECR. Required for subscriptions and image pulls."
  type        = bool
  default     = true
}

variable "db_instance_class" {
  description = "RDS instance class (db.t4g.micro / db.t3.micro are free-tier eligible)."
  type        = string
  default     = "db.t4g.micro"
}

variable "db_max_allocated_storage" {
  description = "Upper limit (GiB) for RDS storage autoscaling. 0 disables storage autoscaling."
  type        = number
  default     = 0
}

variable "enable_read_replica" {
  description = "Create an RDS read replica (extra cost, off by default)."
  type        = bool
  default     = false
}

variable "ecs_min_tasks" {
  description = "Minimum number of Fargate tasks for the private GraphQL server."
  type        = number
  default     = 1
}

variable "ecs_max_tasks" {
  description = "Maximum number of Fargate tasks for the private GraphQL server."
  type        = number
  default     = 3
}

variable "use_fargate_spot" {
  description = "Run tasks above the first one on FARGATE_SPOT (up to ~70% cheaper)."
  type        = bool
  default     = true
}

variable "frontend_hosting" {
  description = "How the React app is served: 'cloudfront' (private S3 + CloudFront OAC) or 'amplify' (AWS Amplify Hosting, which manages its own CDN). Use 'amplify' while a new account is still waiting for CloudFront verification."
  type        = string
  default     = "cloudfront"

  validation {
    condition     = contains(["cloudfront", "amplify"], var.frontend_hosting)
    error_message = "frontend_hosting must be \"cloudfront\" or \"amplify\"."
  }
}

variable "domain_name" {
  description = "Optional custom domain for the frontend (leave empty to use the *.cloudfront.net domain + its SSL certificate)."
  type        = string
  default     = ""
}

variable "acm_certificate_arn" {
  description = "ACM certificate ARN in us-east-1 for domain_name (required only if domain_name is set)."
  type        = string
  default     = ""
}

variable "create_github_oidc_provider" {
  description = "Create the GitHub OIDC identity provider (set false if your account already has one)."
  type        = bool
  default     = true
}

variable "ci_use_admin_policy" {
  description = "EMERGENCY ONLY: attach AdministratorAccess to the CI role instead of the scoped policy."
  type        = bool
  default     = false
}
