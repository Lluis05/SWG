# The phone sends the readings here with MQTT
resource "azurerm_iothub" "hub" {
  name                = "iot-${local.name}"
  resource_group_name = azurerm_resource_group.rg.name
  location            = azurerm_resource_group.rg.location

  # The free plan works with 2 partitions and the default is 4
  event_hub_partition_count = 2

  # F1 is the free plan with 8000 messages per day
  sku {
    name     = "F1"
    capacity = 1
  }
}

# The function has its own group to read the messages
resource "azurerm_iothub_consumer_group" "ingest" {
  name                   = "ingest"
  iothub_name            = azurerm_iothub.hub.name
  eventhub_endpoint_name = "events"
  resource_group_name    = azurerm_resource_group.rg.name
}

# Key for the function. It can read the messages but it cannot add or remove devices
resource "azurerm_iothub_shared_access_policy" "function" {
  name                = "function"
  resource_group_name = azurerm_resource_group.rg.name
  iothub_name         = azurerm_iothub.hub.name
  service_connect     = true
}
