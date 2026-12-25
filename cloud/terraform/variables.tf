variable "subscription_id" {
  description = "ID of the Azure for Students subscription"
  type        = string
}

variable "location" {
  description = "Azure region. It must be in the list of allowed regions of the subscription"
  type        = string
  default     = "germanywestcentral"
}
