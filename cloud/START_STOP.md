# Start and stop the cloud

The cloud is in the Azure for Students subscription of Lluís, resource group
`rg-sowguard-lab`. **State on 29 Dec 2026: stopped.**

We only stop the Function App because it is the only part that we pay for each time it
runs. Nothing is deleted: the code, the database and the certificate of the phone stay.

| Service | When the Function App is stopped |
|---|---|
| Function App | It does not run and it does not cost |
| IoT Hub (F1) and Cosmos DB (free tier) | Still on, free |
| Storage and logs | Still on, some cents for the stored data |

## Start it

You need the Azure CLI (`az`) and the account of Lluís.

```bash
az login
az functionapp start --resource-group rg-sowguard-lab --name func-sowguard-tht73
```

Check it. It must say `Running` and then show a list with `sow-01`:

```bash
az functionapp show --resource-group rg-sowguard-lab --name func-sowguard-tht73 --query properties.state -o tsv
curl https://func-sowguard-tht73.azurewebsites.net/api/sows
```

During the first seconds the API can answer `403`. Wait a moment and try again. The first
requests are slow (about 5 seconds).

Then open the web: https://stsowguardtht73.z1.web.core.windows.net/

## Stop it

First close the web and the app of the phone.

```bash
az functionapp stop --resource-group rg-sowguard-lab --name func-sowguard-tht73
```

Now the API answers `403` and the web says that it could not load the data. This is normal.

## Good to know

- **Do not use the app of the phone while the cloud is stopped.** IoT Hub still accepts the
  messages and keeps them for 1 day. If you start the functions later than that, they are lost.
- To use the web without the cloud, write `apiUrl: ""` in `cloud/web/config.js` in your PC and
  open `cloud/web/index.html`. All the data is simulated. Do not commit this change.
- **Do not run `terraform destroy` to save money.** It deletes the database and the hub, and
  the phone needs a new certificate and a new APK.
- At the end of the project, after the marks, `terraform destroy` (from `cloud/terraform/`, in
  the PC that has `terraform.tfstate`) deletes everything.

## Before the demo of 7 January

1. Start it the day before and check it with the real board.
2. Leave it running until the end of the demo.
3. Stop it when the evaluation is finished.
