# Database with the free tier
resource "azurerm_cosmosdb_account" "cosmos" {
  name                = "cosmos-${local.name}"
  resource_group_name = azurerm_resource_group.rg.name
  location            = azurerm_resource_group.rg.location
  offer_type          = "Standard"
  kind                = "GlobalDocumentDB"
  free_tier_enabled   = true

  consistency_policy {
    consistency_level = "Session"
  }

  geo_location {
    location          = azurerm_resource_group.rg.location
    failover_priority = 0
  }
}

# The free tier includes 1000 RU per second and the 3 containers share them
resource "azurerm_cosmosdb_sql_database" "db" {
  name                = "sowguard"
  resource_group_name = azurerm_resource_group.rg.name
  account_name        = azurerm_cosmosdb_account.cosmos.name
  throughput          = 1000
}

# Every message of the phone. It is deleted after 30 days
resource "azurerm_cosmosdb_sql_container" "readings" {
  name                = "readings"
  resource_group_name = azurerm_resource_group.rg.name
  account_name        = azurerm_cosmosdb_account.cosmos.name
  database_name       = azurerm_cosmosdb_sql_database.db.name
  partition_key_paths = ["/deviceId"]
  default_ttl         = 2592000

  # We never search inside the list of readings so we do not index it
  indexing_policy {
    indexing_mode = "consistent"

    included_path {
      path = "/*"
    }

    excluded_path {
      path = "/readings/*"
    }
  }
}

# Summary of each hour for the charts of the web
resource "azurerm_cosmosdb_sql_container" "hours" {
  name                = "hours"
  resource_group_name = azurerm_resource_group.rg.name
  account_name        = azurerm_cosmosdb_account.cosmos.name
  database_name       = azurerm_cosmosdb_sql_database.db.name
  partition_key_paths = ["/deviceId"]
}

resource "azurerm_cosmosdb_sql_container" "alarms" {
  name                = "alarms"
  resource_group_name = azurerm_resource_group.rg.name
  account_name        = azurerm_cosmosdb_account.cosmos.name
  database_name       = azurerm_cosmosdb_sql_database.db.name
  partition_key_paths = ["/deviceId"]
}
