############################################
# GitHub Actions -> AWS via OIDC (no long-lived access keys in GitHub)
############################################

resource "aws_iam_openid_connect_provider" "github" {
  count           = var.create_github_oidc_provider ? 1 : 0
  url             = "https://token.actions.githubusercontent.com"
  client_id_list  = ["sts.amazonaws.com"]
  thumbprint_list = ["6938fd4d98bab03faadb97b34396831e3780aea1"]
}

locals {
  github_oidc_provider_arn = var.create_github_oidc_provider ? aws_iam_openid_connect_provider.github[0].arn : "arn:aws:iam::${local.account_id}:oidc-provider/token.actions.githubusercontent.com"

  github_owner = split("/", var.github_repo)[0]
  github_name  = split("/", var.github_repo)[1]

  # Classic subject (repo:owner/name) plus, when IDs are known, GitHub's immutable subject
  # (repo:owner@ownerId/name@repoId) which cannot be hijacked by re-registering a renamed repo.
  github_sub_prefixes = compact([
    "repo:${var.github_repo}",
    var.github_owner_id != "" && var.github_repo_id != "" ? "repo:${local.github_owner}@${var.github_owner_id}/${local.github_name}@${var.github_repo_id}" : "",
  ])

  github_allowed_subjects = flatten([
    for prefix in local.github_sub_prefixes : ["${prefix}:ref:refs/heads/main", "${prefix}:environment:production"]
  ])
}

data "aws_iam_policy_document" "github_assume" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]

    principals {
      type        = "Federated"
      identifiers = [local.github_oidc_provider_arn]
    }

    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }

    # Only the main branch or the protected "production" environment of THIS repo can deploy.
    condition {
      test     = "StringLike"
      variable = "token.actions.githubusercontent.com:sub"
      values   = local.github_allowed_subjects
    }
  }
}

resource "aws_iam_role" "github_actions" {
  name                 = "${local.name}-github-actions"
  description          = "Assumed by GitHub Actions (OIDC) to deploy ${local.name}"
  assume_role_policy   = data.aws_iam_policy_document.github_assume.json
  max_session_duration = 3600
}

locals {
  arn_prefix_lambda  = "arn:aws:lambda:${var.aws_region}:${local.account_id}"
  arn_prefix_logs    = "arn:aws:logs:${var.aws_region}:${local.account_id}"
  sls_role_arns      = "arn:aws:iam::${local.account_id}:role/${local.lambda_prefix}-*"
  ecs_task_role_arns = [aws_iam_role.ecs_execution.arn, aws_iam_role.ecs_task.arn]
}

data "aws_iam_policy_document" "github_deploy" {
  # --- read infrastructure parameters written by Terraform ---
  statement {
    sid       = "ReadDeployParameters"
    actions   = ["ssm:GetParameter", "ssm:GetParameters", "ssm:GetParametersByPath"]
    resources = ["arn:aws:ssm:${var.aws_region}:${local.account_id}:parameter${local.ssm_prefix}/*"]
  }

  # --- Serverless Framework (CloudFormation uses the caller's permissions below) ---
  statement {
    sid       = "CloudFormation"
    actions   = ["cloudformation:*"]
    resources = ["*"]
  }

  statement {
    sid = "ServerlessDeploymentBucket"
    actions = [
      "s3:ListBucket", "s3:GetBucketLocation", "s3:GetObject", "s3:PutObject",
      "s3:DeleteObject", "s3:GetBucketPolicy", "s3:PutBucketPolicy", "s3:GetEncryptionConfiguration",
    ]
    resources = [aws_s3_bucket.sls_deploy.arn, "${aws_s3_bucket.sls_deploy.arn}/*"]
  }

  statement {
    sid       = "LambdaFunctions"
    actions   = ["lambda:*"]
    resources = ["${local.arn_prefix_lambda}:function:${local.lambda_prefix}-*"]
  }

  statement {
    sid       = "LambdaReadOnlyAccount"
    actions   = ["lambda:GetAccountSettings", "lambda:ListFunctions"]
    resources = ["*"]
  }

  statement {
    sid = "LambdaExecutionRoles"
    actions = [
      "iam:GetRole", "iam:CreateRole", "iam:DeleteRole", "iam:TagRole", "iam:UntagRole",
      "iam:PutRolePolicy", "iam:DeleteRolePolicy", "iam:GetRolePolicy", "iam:ListRolePolicies",
      "iam:ListAttachedRolePolicies", "iam:UpdateAssumeRolePolicy",
    ]
    resources = [local.sls_role_arns]
  }

  statement {
    sid       = "AttachOnlyLambdaManagedPolicies"
    actions   = ["iam:AttachRolePolicy", "iam:DetachRolePolicy"]
    resources = [local.sls_role_arns]
    condition {
      test     = "ArnEquals"
      variable = "iam:PolicyARN"
      values = [
        "arn:aws:iam::aws:policy/service-role/AWSLambdaVPCAccessExecutionRole",
        "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole",
      ]
    }
  }

  statement {
    sid       = "PassLambdaRoles"
    actions   = ["iam:PassRole"]
    resources = [local.sls_role_arns]
    condition {
      test     = "StringEquals"
      variable = "iam:PassedToService"
      values   = ["lambda.amazonaws.com"]
    }
  }

  statement {
    sid       = "ApiGateway"
    actions   = ["apigateway:*"]
    resources = ["arn:aws:apigateway:${var.aws_region}::/*"]
  }

  statement {
    sid       = "ConnectionsTable"
    actions   = ["dynamodb:*"]
    resources = ["arn:aws:dynamodb:${var.aws_region}:${local.account_id}:table/${local.lambda_prefix}-*"]
  }

  statement {
    sid     = "LogGroups"
    actions = ["logs:*"]
    resources = [
      "${local.arn_prefix_logs}:log-group:/aws/lambda/${local.lambda_prefix}-*",
      "${local.arn_prefix_logs}:log-group:/aws/http-api/${local.sls_service}-*",
      "${local.arn_prefix_logs}:log-group:/aws/websocket/${local.sls_service}-*",
    ]
  }

  statement {
    sid = "ApiGatewayAccessLogDelivery"
    actions = [
      "logs:DescribeLogGroups", "logs:CreateLogDelivery", "logs:GetLogDelivery", "logs:UpdateLogDelivery",
      "logs:DeleteLogDelivery", "logs:ListLogDeliveries", "logs:PutResourcePolicy", "logs:DescribeResourcePolicies",
    ]
    resources = ["*"]
  }

  statement {
    sid       = "VpcLookupsForLambda"
    actions   = ["ec2:DescribeSecurityGroups", "ec2:DescribeSubnets", "ec2:DescribeVpcs", "ec2:DescribeNetworkInterfaces"]
    resources = ["*"]
  }

  statement {
    sid       = "AlarmsInServerlessStack"
    actions   = ["cloudwatch:PutMetricAlarm", "cloudwatch:DeleteAlarms", "cloudwatch:DescribeAlarms", "cloudwatch:TagResource", "cloudwatch:ListTagsForResource"]
    resources = ["*"]
  }

  # --- ECS / ECR (private GraphQL server) ---
  statement {
    sid       = "EcrLogin"
    actions   = ["ecr:GetAuthorizationToken"]
    resources = ["*"]
  }

  statement {
    sid = "EcrPush"
    actions = [
      "ecr:BatchCheckLayerAvailability", "ecr:InitiateLayerUpload", "ecr:UploadLayerPart",
      "ecr:CompleteLayerUpload", "ecr:PutImage", "ecr:BatchGetImage", "ecr:DescribeImages",
      "ecr:GetDownloadUrlForLayer",
    ]
    resources = [aws_ecr_repository.server.arn]
  }

  statement {
    sid       = "EcsTaskDefinitions"
    actions   = ["ecs:DescribeTaskDefinition", "ecs:RegisterTaskDefinition", "ecs:ListTaskDefinitions", "ecs:TagResource"]
    resources = ["*"]
  }

  statement {
    sid       = "EcsService"
    actions   = ["ecs:UpdateService", "ecs:DescribeServices"]
    resources = ["arn:aws:ecs:${var.aws_region}:${local.account_id}:service/${aws_ecs_cluster.main.name}/${aws_ecs_service.server.name}"]
  }

  statement {
    sid       = "PassEcsTaskRoles"
    actions   = ["iam:PassRole"]
    resources = local.ecs_task_role_arns
    condition {
      test     = "StringEquals"
      variable = "iam:PassedToService"
      values   = ["ecs-tasks.amazonaws.com"]
    }
  }

  # --- Frontend ---
  statement {
    sid       = "FrontendBucket"
    actions   = ["s3:ListBucket", "s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
    resources = [aws_s3_bucket.frontend.arn, "${aws_s3_bucket.frontend.arn}/*"]
  }

  dynamic "statement" {
    for_each = local.use_cloudfront ? [1] : []
    content {
      sid       = "CloudFrontInvalidation"
      actions   = ["cloudfront:CreateInvalidation", "cloudfront:GetInvalidation"]
      resources = [aws_cloudfront_distribution.frontend[0].arn]
    }
  }

  dynamic "statement" {
    for_each = local.use_amplify ? [1] : []
    content {
      sid       = "AmplifyManualDeployments"
      actions   = ["amplify:StartDeployment", "amplify:GetJob", "amplify:ListJobs", "amplify:GetBranch", "amplify:GetApp"]
      resources = [aws_amplify_app.frontend[0].arn, "${aws_amplify_app.frontend[0].arn}/*"]
    }
  }
}

resource "aws_iam_role_policy" "github_deploy" {
  count  = var.ci_use_admin_policy ? 0 : 1
  name   = "deploy-graphql-demo"
  role   = aws_iam_role.github_actions.id
  policy = data.aws_iam_policy_document.github_deploy.json
}

resource "aws_iam_role_policy_attachment" "github_admin_fallback" {
  count      = var.ci_use_admin_policy ? 1 : 0
  role       = aws_iam_role.github_actions.name
  policy_arn = "arn:aws:iam::aws:policy/AdministratorAccess"
}
