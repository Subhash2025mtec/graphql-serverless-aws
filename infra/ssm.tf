############################################
# Hand-off from Terraform to the Serverless Framework + CI/CD
# (non-secret identifiers only; secrets stay in Secrets Manager)
############################################

locals {
  ssm_parameters = {
    "deployment-bucket"          = aws_s3_bucket.sls_deploy.bucket
    "lambda-sg-id"               = aws_security_group.lambda.id
    "private-subnet-a"           = aws_subnet.private[0].id
    "private-subnet-b"           = aws_subnet.private[1].id
    "db-host"                    = aws_db_instance.main.address
    "db-port"                    = tostring(aws_db_instance.main.port)
    "db-name"                    = aws_db_instance.main.db_name
    "db-secret-arn"              = aws_db_instance.main.master_user_secret[0].secret_arn
    "app-secret-arn"             = aws_secretsmanager_secret.app.arn
    "graphql-server-url"         = local.graphql_server_url
    "frontend-url"               = local.frontend_url
    "frontend-bucket"            = aws_s3_bucket.frontend.bucket
    "frontend-hosting"           = var.frontend_hosting
    "cloudfront-distribution-id" = local.use_cloudfront ? aws_cloudfront_distribution.frontend[0].id : "none"
    "amplify-app-id"             = local.use_amplify ? aws_amplify_app.frontend[0].id : "none"
    "alerts-topic-arn"           = aws_sns_topic.alerts.arn
    "ecr-repo-url"               = aws_ecr_repository.server.repository_url
    "ecs-cluster"                = aws_ecs_cluster.main.name
    "ecs-service"                = aws_ecs_service.server.name
  }
}

resource "aws_ssm_parameter" "deploy" {
  for_each = local.ssm_parameters

  name  = "${local.ssm_prefix}/${each.key}"
  type  = "String"
  value = each.value
}
