terraform {
  required_version = ">= 1.6"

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

  # Local state keeps the first run simple. For a team, move state to S3:
  # backend "s3" {
  #   bucket       = "<your-state-bucket>"
  #   key          = "graphql-demo/terraform.tfstate"
  #   region       = "us-east-1"
  #   use_lockfile = true
  #   encrypt      = true
  # }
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
