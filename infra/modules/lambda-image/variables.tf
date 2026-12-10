variable "project_name" {
  description = "Short name used as a prefix for AWS resource names."
  type        = string
}

variable "environment" {
  description = "Deployment environment, used in resource names."
  type        = string
}

variable "destroy_protection" {
  description = "Whether this module's resources refuse a destroy while they hold anything. The root passes false only during a teardown; infra/info/stack-switch.md."
  type        = bool
  default     = true
}
