output "resource_group" {
  value = azurerm_resource_group.rg.name
}

output "iothub_name" {
  value = azurerm_iothub.hub.name
}

output "iothub_host" {
  description = "Goes in app/lib/cloud/cloud_config.dart"
  value       = azurerm_iothub.hub.hostname
}

output "function_name" {
  value = azurerm_function_app_flex_consumption.api.name
}

output "storage_name" {
  value = azurerm_storage_account.storage.name
}

output "api_url" {
  description = "Goes in cloud/web/config.js"
  value       = "https://${azurerm_function_app_flex_consumption.api.default_hostname}/api"
}

output "web_url" {
  value = azurerm_storage_account.storage.primary_web_endpoint
}
