# Cloud (Report 2)

| Part | State |
|---|---|
| Web (`web/`) | Done, with simulated data |
| Backend and database | TODO: technology not chosen yet (free tier only) |
| AI model | TODO: the web shows example results, labelled as examples |

## Open the web

Double-click `web/index.html`. It needs no server, no installation and no internet.

- **Worker**: active alarms and the state of each sow (made for a phone).
- **Veterinarian**: one sow over 7, 14 or 30 days, and CSV export.
- **Admin**: the whole farm, the Cloud AI panel and the sensor nodes.

Each title opens and closes its section (HTML `<details>`), and the text beside it
sums up what is inside. Crushing alarms are always fully visible.

**There is no login.** Choosing a role only changes what you see. It is not access
control: anyone who can open the web can open the three pages.

## What is real and what is not

| | Now | With the backend |
|---|---|---|
| `sow-01` | Simulated (it is the sow of the real board) | Real readings |
| `sow-02` to `sow-05` | Simulated | Simulated |
| Cloud AI | Example output | `sow-01`: the model. The others: example output |

All the simulated numbers are invented. They are not veterinary reference values.

| Sow | Simulated case |
|---|---|
| `sow-01` | Normal (with a gap of 3 hours without data 9 days ago) |
| `sow-02` | Crushing alarm, started 2 to 12 minutes ago |
| `sow-03` | Drinks 6 % less every day |
| `sow-04` | Temperature sensor error |
| `sow-05` | Node disconnected since yesterday at 18:00 |

## Connect the API

Write its address in `apiUrl` in `web/config.js`. The formats are in
[`../docs/protocol.md`](../docs/protocol.md), section 2 (proposal). The API must send
the header `Access-Control-Allow-Origin`, or the browser blocks the answers.
If the API fails, the web shows the error. It never goes back to simulated data.

## Files in `web/`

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

## Tests

From `cloud/web/`, with Node.js 20 or newer:

```bash
node --test
```
