variable "subscription_id" {
  description = "ID of the Azure for Students subscription"
  type        = string
}

variable "location" {
  description = "Azure region. It must be in the list of allowed regions of the subscription"
  type        = string
  default     = "switzerlandnorth"
}

variable "cosmos_location" {
  description = "Region of the database. It can be different because some regions have no free capacity for Cosmos DB"
  type        = string
  default     = "spaincentral"
}
