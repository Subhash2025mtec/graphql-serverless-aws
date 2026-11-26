############################################
# RDS PostgreSQL in private subnets
############################################

resource "aws_db_subnet_group" "main" {
  name       = "${local.name}-db"
  subnet_ids = aws_subnet.private[*].id
  tags       = { Name = "${local.name}-db-subnets" }
}

resource "aws_db_parameter_group" "postgres" {
  name   = "${local.name}-pg16"
  family = "postgres16"

  # Reject any non-TLS connection (already the PostgreSQL 16 default; RDS treats it as reboot-applied).
  parameter {
    name         = "rds.force_ssl"
    value        = "1"
    apply_method = "pending-reboot"
  }

  # Log slow queries (> 500 ms) to CloudWatch Logs.
  parameter {
    name  = "log_min_duration_statement"
    value = "500"
  }
}

resource "aws_db_instance" "main" {
  identifier     = "${local.name}-pg"
  engine         = "postgres"
  engine_version = "16"
  instance_class = var.db_instance_class

  allocated_storage     = 20
  max_allocated_storage = var.db_max_allocated_storage > 0 ? var.db_max_allocated_storage : null
  storage_type          = "gp2"
  storage_encrypted     = true

  db_name  = "appdb"
  username = "dbadmin"
  # Master password is generated, stored and rotated by RDS in AWS Secrets Manager.
  manage_master_user_password = true

  db_subnet_group_name   = aws_db_subnet_group.main.name
  vpc_security_group_ids = [aws_security_group.rds.id]
  publicly_accessible    = false
  multi_az               = false
  parameter_group_name   = aws_db_parameter_group.postgres.name

  backup_retention_period = 1 # free-tier accounts are limited to short retention
  backup_window           = "03:00-04:00"
  maintenance_window      = "sun:04:30-sun:05:30"
  copy_tags_to_snapshot   = true

  auto_minor_version_upgrade      = true
  enabled_cloudwatch_logs_exports = ["postgresql"]
  performance_insights_enabled    = false

  # Demo settings so `terraform destroy` is clean. For production: true / false.
  deletion_protection = false
  skip_final_snapshot = true
  apply_immediately   = true

  tags = { Name = "${local.name}-pg" }
}

# Optional read replica for read scaling (Scaling Strategy deliverable).
resource "aws_db_instance" "replica" {
  count = var.enable_read_replica ? 1 : 0

  identifier             = "${local.name}-pg-replica"
  replicate_source_db    = aws_db_instance.main.identifier
  instance_class         = var.db_instance_class
  storage_encrypted      = true
  publicly_accessible    = false
  vpc_security_group_ids = [aws_security_group.rds.id]
  parameter_group_name   = aws_db_parameter_group.postgres.name

  auto_minor_version_upgrade = true
  skip_final_snapshot        = true
  apply_immediately          = true

  tags = { Name = "${local.name}-pg-replica" }
}
