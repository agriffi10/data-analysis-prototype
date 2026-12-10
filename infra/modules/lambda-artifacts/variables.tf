variable "bucket_name" {
  description = "Globally-unique name for the Lambda deployment artifacts bucket. Computed in the root module and passed both here (creation) and to the base module's deploy policy (scoping), avoiding a base<->this dependency cycle."
  type        = string
}

variable "destroy_protection" {
  description = "Whether this module's resources refuse a destroy while they hold anything. The root passes false only during a teardown; infra/info/stack-switch.md."
  type        = bool
  default     = true
}
