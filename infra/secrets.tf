############################################
# Application secrets in AWS Secrets Manager
############################################
# - INTERNAL_API_KEY: shared key Lambda -> private Fargate GraphQL server
# - DB_APP_USER / DB_APP_PASSWORD: least-privilege DB role used at runtime
#   (the RDS master user is only used by the migration Lambda)

resource "random_password" "internal_api_key" {
  length  = 48
  special = false
}

resource "random_password" "db_app_password" {
  length  = 32
  special = false
}

resource "aws_secretsmanager_secret" "app" {
  name        = "${local.name}/app"
  description = "Runtime secrets for the GraphQL backend (internal API key, app DB user)"
  # 0 = delete immediately on destroy so the demo can be re-created with the same name.
  recovery_window_in_days = 0
}

resource "aws_secretsmanager_secret_version" "app" {
  secret_id = aws_secretsmanager_secret.app.id
  secret_string = jsonencode({
    INTERNAL_API_KEY = random_password.internal_api_key.result
    DB_APP_USER      = "app_user"
    DB_APP_PASSWORD  = random_password.db_app_password.result
  })
}
