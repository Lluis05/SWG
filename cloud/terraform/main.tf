# Some names must be unique in all Azure so we add 5 random letters and numbers
resource "random_string" "suffix" {
  length  = 5
  special = false
  upper   = false
}

locals {
  name = "sowguard-${random_string.suffix.result}"
}

# Everything is inside this group so it is easy to delete at the end
resource "azurerm_resource_group" "rg" {
  name     = "rg-sowguard-lab"
  location = var.location
}
