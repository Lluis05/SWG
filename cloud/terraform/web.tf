# The storage also works as a web server for the folder cloud/web
resource "azurerm_storage_account_static_website" "web" {
  storage_account_id = azurerm_storage_account.storage.id
  index_document     = "index.html"
}
