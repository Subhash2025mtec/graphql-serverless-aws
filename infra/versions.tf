terraform {
  required_version = ">= 1.10"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }

  # Remote state in a private, versioned, encrypted S3 bucket with native S3 locking.
  # Values come from infra/backend.hcl, created by scripts/bootstrap-tf-state.sh:
  #   terraform init -backend-config=backend.hcl
  backend "s3" {}
}

provider "aws" {
  region = var.aws_region

  default_tags {
    tags = {
      Project     = var.project
      Environment = var.stage
      ManagedBy   = "terraform"
    }
  }
}

data "aws_caller_identity" "current" {}

data "aws_availability_zones" "available" {
  state = "available"
}

locals {
  name       = "${var.project}-${var.stage}"
  account_id = data.aws_caller_identity.current.account_id
  azs        = slice(data.aws_availability_zones.available.names, 0, 2)

  # Names created by the Serverless Framework stack (backend/serverless.yml).
  sls_service   = "${var.project}-backend"
  lambda_prefix = "${var.project}-backend-${var.stage}"
  ssm_prefix    = "/${var.project}/${var.stage}"
}
