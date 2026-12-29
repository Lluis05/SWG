# Storage for the code of the functions and for the web
resource "azurerm_storage_account" "storage" {
  name                            = "stsowguard${random_string.suffix.result}"
  resource_group_name             = azurerm_resource_group.rg.name
  location                        = azurerm_resource_group.rg.location
  account_tier                    = "Standard"
  account_replication_type        = "LRS"
  min_tls_version                 = "TLS1_2"
  allow_nested_items_to_be_public = false
}

resource "azurerm_storage_container" "code" {
  name                  = "code"
  storage_account_id    = azurerm_storage_account.storage.id
  container_access_type = "private"
}

# Here we can see the errors of the functions
resource "azurerm_log_analytics_workspace" "logs" {
  name                = "log-${local.name}"
  resource_group_name = azurerm_resource_group.rg.name
  location            = azurerm_resource_group.rg.location
  sku                 = "PerGB2018"
  retention_in_days   = 30
}

resource "azurerm_application_insights" "logs" {
  name                = "appi-${local.name}"
  resource_group_name = azurerm_resource_group.rg.name
  location            = azurerm_resource_group.rg.location
  workspace_id        = azurerm_log_analytics_workspace.logs.id
  application_type    = "web"
}

# FC1 is Flex Consumption. We only pay while a function is running
resource "azurerm_service_plan" "plan" {
  name                = "asp-${local.name}"
  resource_group_name = azurerm_resource_group.rg.name
  location            = azurerm_resource_group.rg.location
  os_type             = "Linux"
  sku_name            = "FC1"
}

resource "azurerm_function_app_flex_consumption" "api" {
  name                = "func-${local.name}"
  resource_group_name = azurerm_resource_group.rg.name
  location            = azurerm_resource_group.rg.location
  service_plan_id     = azurerm_service_plan.plan.id
  https_only          = true

  # Place where Azure keeps our Python code
  storage_container_type      = "blobContainer"
  storage_container_endpoint  = "${azurerm_storage_account.storage.primary_blob_endpoint}${azurerm_storage_container.code.name}"
  storage_authentication_type = "StorageAccountConnectionString"
  storage_access_key          = azurerm_storage_account.storage.primary_access_key

  runtime_name           = "python"
  runtime_version        = "3.11"
  instance_memory_in_mb  = 2048
  maximum_instance_count = 40

  # Requests that one instance answers at the same time. In Python the default is 1, so each
  # page of the web opened several instances and the first request of each one is slow
  http_concurrency = 16

  app_settings = {
    COSMOS_CONN = azurerm_cosmosdb_account.cosmos.primary_sql_connection_string

    # The hub leaves the messages in a queue. This is its name and how to connect to it
    IOTHUB_EVENTS_NAME = azurerm_iothub.hub.event_hub_events_path
    IOTHUB_EVENTS_CONN = "Endpoint=${azurerm_iothub.hub.event_hub_events_endpoint};SharedAccessKeyName=${azurerm_iothub_shared_access_policy.function.name};SharedAccessKey=${azurerm_iothub_shared_access_policy.function.primary_key};EntityPath=${azurerm_iothub.hub.event_hub_events_path}"
  }

  site_config {
    application_insights_connection_string = azurerm_application_insights.logs.connection_string

    # The API has no login and it only reads data so any web can call it
    cors {
      allowed_origins = ["*"]
    }
  }
}
