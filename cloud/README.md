# Cloud (Report 2)

| Part | Folder | State |
|---|---|---|
| Infrastructure in Azure | `terraform/` | Deployed on 29 Dec 2026 in the subscription of Lluís |
| Backend and API | `functions/` | Deployed on 29 Dec, tested with simulated readings (`node-fake`). Not tested with the real board yet |
| Database | Azure Cosmos DB | Created by `terraform/` |
| AI model | `ml/` | Trained with simulated sows |
| Web | `web/` | Done |

![Architecture](../docs/architecture.png)

## How the data travels

1. The board sends one reading every 2 s to the phone with BLE.
2. The phone saves them in a list and sends the list to **IoT Hub** every 30 s with MQTT.
3. Each message wakes up the function `save_data`. It saves the readings in **Cosmos DB**,
   updates the summary of the hour and opens or closes the alarms.
4. The web asks the other functions (the API) for the data. The worker page does it
   every 10 s.
5. When the web asks for `/predictions` the API uses the AI model.

The formats are in [`../docs/protocol.md`](../docs/protocol.md), section 2.

## What is real and what is not

| Sow | Where the data comes from |
|---|---|
| `sow-01` | Real readings of our board (`node-01`) |
| `sow-fake` | The app without the board (`node-fake`). It goes through all the cloud but the data is simulated. The web only shows it while it is arriving |
| `sow-02` to `sow-05` | Simulated inside the web. They never go to the cloud |

The AI model runs with the real readings of `sow-01`, but we trained it with simulated
sows because we do not have data of real sows. The AI results of `sow-02` to `sow-05`
are examples. All the simulated numbers are invented. They are not veterinary
reference values.

| Sow | Simulated case |
|---|---|
| `sow-02` | Crushing alarm, started 2 to 12 minutes ago |
| `sow-03` | Drinks 6 % less every day |
| `sow-04` | Temperature sensor error |
| `sow-05` | Node disconnected since yesterday at 18:00 |

Without `apiUrl` in `web/config.js` the web does not use the cloud and `sow-01` is also
simulated (a normal sow with a gap of 3 hours 9 days ago).

## Deploy it

You need `terraform`, the Azure CLI (`az`), `zip` and Flutter. Use the same terminal for
all the steps because some of them use the variables of step 1.

**1. Create the infrastructure** (Cosmos DB takes some minutes)

```bash
az login
cd cloud/terraform
cp terraform.tfvars.example terraform.tfvars   # write your subscription ID in this file
terraform init
terraform validate
terraform plan                                 # it must say 17 to add
terraform apply

HUB=$(terraform output -raw iothub_name)
APP=$(terraform output -raw function_name)
STORAGE=$(terraform output -raw storage_name)
```

**2. Upload the functions**

```bash
cd ../functions
zip -r ../functions.zip . -x "__pycache__/*"
az functionapp deployment source config-zip --build-remote true \
  --resource-group rg-sowguard-lab --name $APP --src ../functions.zip
```

**3. Register the phone in the hub.** This command also creates its certificate and its
key. They are secret and `.gitignore` keeps them out of GitHub.

```bash
cd ../../app
az extension add --name azure-iot
az iot hub device-identity create --hub-name $HUB --device-id gw-lab-01 \
  --auth-method x509_thumbprint --output-dir assets/certs
```

**4. Install the app.** First write the value of `iothub_host` in
`app/lib/cloud/cloud_config.dart`.

```bash
flutter pub get
flutter test
flutter run
```

**5. Upload the web.** First write the value of `api_url` in `cloud/web/config.js`.

```bash
cd ../cloud
az storage blob upload-batch --account-name $STORAGE --source web --destination '$web' --overwrite
```

`terraform output` (from `cloud/terraform/`) shows all these values again. The address of
the web is `web_url`.

**To stop it and start it again** without deleting anything, see [`START_STOP.md`](START_STOP.md).

**To delete everything** at the end of the project, run `terraform destroy`.

## Check that it works

You can do this without the board. The app starts with simulated data.

| Part | Check | It works when |
|---|---|---|
| Phone to hub | Open the app and wait 30 s | The app says `Cloud: 15 readings sent` |
| Hub | `az iot hub show-quota-metrics --name $HUB` | `TotalMessages` goes up. It can take some minutes |
| Functions and database | Open `<api_url>/stats/hourly?deviceId=node-fake&from=2026&to=2028` | The number `minutesWithData` goes up |
| Web | Open `web_url` | `sow-fake` is in the list |
| Real board | Turn on "Real board" in the app | `sow-01` is connected |

If something fails:

- **`Cloud: no connection`.** Some networks (many universities) block port 8883. Try with
  mobile data. If it still fails, look for `CLOUD: error` in the terminal of `flutter run`.
  Maybe `hubHost` is wrong or the two files of the certificate are not in `app/assets/certs/`.
- **The app sends but the web has no data.** The errors of the functions are in the Azure
  portal, in Application Insights, section Failures.
- **`Could not load the data` in the web.** Check `apiUrl`. It ends in `/api`. The first
  request after a while is slow because the function was asleep.
- **`terraform apply` says that the region is not allowed.** Each subscription allows only some
  regions. In ours only `switzerlandnorth` has IoT Hub. Change `location`.
- **`terraform apply` says "high demand" for Cosmos DB.** The region is full. Delete the failed
  account with `az cosmosdb delete` and change `cosmos_location`.
- **`terraform apply` says that there is already a free one.** Each subscription can have
  only one free IoT Hub and one free Cosmos DB. Delete the old one first.

## Before the demo

- Connect the board one hour before. The AI only uses hours of the clock with at least 30
  minutes of data. Before that it says "Not available".
- Turn on "Real board" in the first 30 s after opening the app. If not, `sow-fake` appears
  in the web for 2 minutes.
- "Water today" of `sow-01` says "No data" if the phone was not connected since midnight.
  It is a rule of the web, not an error. It does not show a total when more than 10 % of
  the day is missing.

## Backend (`functions/`)

Azure Functions with Python 3.11.

| File | What it does |
|---|---|
| `function_app.py` | The 6 functions. `save_data` receives the messages and the other 5 are the API |
| `ingest.py` | Opens the message, updates the hour and opens or closes the alarms |
| `water.py` | Compares the water of today with the 7 days before |
| `ai.py` | Uses the model for `/predictions` |
| `database.py` | All the reads and writes of the database |
| `model.joblib` | The trained model. `ml/train_model.py` creates it |
| `host.json`, `requirements.txt` | Settings of Azure Functions and Python libraries |

The database `sowguard` has 3 containers. All of them are divided by `deviceId`.

| Container | One document is | Deleted |
|---|---|---|
| `readings` | One message of the phone, with about 15 readings | After 30 days |
| `hours` | The summary of one hour of one node | Never |
| `alarms` | One alarm with its start and its end | Never |

We keep the summary of each hour because a month has 1.3 million readings per sow and the
charts of the web would be very slow. With the summary a month is only 720 documents.

## AI model (`ml/`)

A random forest (scikit-learn) that says how many litres a normal sow drinks in one hour.
Its inputs are the hour of the day, the temperature and the humidity. If the real water is
25 % or more away from what the model expects, it is an anomaly.

- **Data.** 30 days of 5 simulated sows, from the button Export CSV of the web.
- **Train.** 3 healthy sows (2121 hours).
- **Test.** 1 healthy sow and 1 sick sow that the model has never seen.

| Test | Result |
|---|---|
| Mean error with the healthy sow | 0.108 L per hour |
| R² with the healthy sow | 0.955 |
| Healthy sow, difference per day | from +3 % to +12 %, no anomalies |
| Sick sow, the 8 days that she drinks less | from -8 % to -47 %, the last 4 days are anomalies |

![Result](ml/result.png)

The results are this good because the 5 simulated sows follow the same daily pattern. With
real sows we expect a bigger error and the model should be trained again with their data.

To train it again (the virtual environment is in the section Tests):

```bash
cd cloud/ml
pip install -r requirements.txt
python3 train_model.py
```

## Web (`web/`)

HTML, CSS and JavaScript with Chart.js. It also opens with a double click on
`web/index.html`, without server and without internet (with simulated data).

- **Worker**: active alarms and the state of each sow (made for a phone).
- **Veterinarian**: one sow over 7, 14 or 30 days, and CSV export.
- **Admin**: the whole farm, the Cloud AI panel and the sensor nodes.

Each title opens and closes its section (HTML `<details>`), and the text beside it
sums up what is inside. Crushing alarms are always fully visible.

If the API fails, the web shows the error. It never goes back to simulated data.

| File | What it does |
|---|---|
| `index.html` | Choose a role |
| `worker.html`, `vet.html`, `admin.html` | Structure of each page |
| `worker.js`, `vet.js`, `admin.js` | Fill each page with the data |
| `config.js` | Address of the API |
| `sources.js` | Where the data comes from: `MockSource` (simulated) or `ApiSource` (cloud) |
| `logic.js` | All the calculations. It does not touch the page |
| `ui.js` | Shared pieces: header, labels, disabled buttons, AI results |
| `charts.js` | Shared charts |
| `style.css` | Style of the four pages |
| `img/` | Our own SVG drawings |
| `lib/chart.umd.js` | Chart.js 4.5.1 (MIT licence), the only library |
| `test/logic.test.js` | Tests |

Order of the scripts in each page: `config` → `logic` → `sources` → `ui` → `charts` → page.

## Security

- The phone has its own certificate and the connection is encrypted (TLS). If we lose the
  phone we can disable it in the hub.
- The key of the function can only read the messages of the hub.
- **There is no login** in the web or in the API. The API only reads data. Choosing a role
  only changes what you see. It is not access control: anyone who can open the web can
  open the three pages.
- The key of the certificate is inside the installed app, so do not share the APK.
- `terraform.tfstate` has the keys of the services inside. `.gitignore` keeps it out of
  GitHub.

## Cost

All of it is paid with the free credit of Azure for Students.

| Service | Plan | Cost |
|---|---|---|
| IoT Hub | F1 | Free, 8000 messages per day |
| Cosmos DB | Free tier | Free, 1000 RU per second and 25 GB |
| Functions | Flex Consumption, 2 GB | A few cents for each hour of use |
| Storage and logs | Pay per use | Some cents |

With the phone sending and the worker page open we calculate about 0.03 $ per hour for the
functions. It is an estimate with 0.000026 $ per GB-s and one second of work for each
message and each update of the page. Close the web when nobody is using it because it
keeps asking for data.

## Tests

Backend, with Python 3.11 or newer:

```bash
cd cloud
python3 -m venv .venv
source .venv/bin/activate
pip install pytest tzdata
python3 -m pytest
```

Calculations of the web, with Node.js 20 or newer:

```bash
cd cloud/web
node --test
```
