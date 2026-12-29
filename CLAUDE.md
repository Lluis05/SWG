# SowGuard — IoT Lab (UAB, 2026-27)

## Context
Group project (3 people) for the IoT course at UAB. The project has two separate parts:
- **Design**: the ideal/theoretical system (Thread mesh, fixed farm gateway as edge, several nodes per pen). Documented in an IEEE-format report. NOT implemented here.
- **Lab** (this repo): proof of concept that approximates the Design with the hardware we actually have.

Whenever a Lab decision differs from the Design, say so explicitly (e.g. "Lab uses BLE; Design uses Thread").

Use case: monitoring sows in farrowing crates.
- Water consumption drop → early illness indicator.
- Accelerometer detects the sow lying down → activates microphone → detects piglet screams (possible crushing) → push alarm.

## Lab architecture
Device → BLE → Edge (phone) → Internet → Cloud (backend + DB + web dashboard + ML)

- **Device**: Nordic nRF52840-DK, BLE peripheral (GATT server, notifications). Single node.
  - All sensors are real: temperature/humidity DFR0067 (DHT11), water flow SW-420 (vibration sensor, Lab proxy; Design uses a pulse flow meter), posture MPU-9250 (I2C), piglet scream ICS-43434 (I2S microphone, Lab: loud + high-pitched sound; Design: a classifier). Pins: `firmware/README.md`.
  - Button 2 = scream by hand (demo backup), Button 4 = simulated DHT11 failure. Buttons 1 and 3 are not used.
  - Firmware framework: nRF Connect SDK (Zephyr), based on the `peripheral_lbs` sample. Do not use Arduino BLE (the course guide says its BLE library is broken since 2024).
- **Edge**: Flutter mobile app. Scans by our Service UUID, connects via GATT, enables notifications (CCCD), shows data, raises a push alarm on crushing events, forwards data to the cloud (MQTT, one message every 30 s).
- **Cloud**: Azure for Students, free tiers only. IoT Hub F1 → Azure Function (Python) → Cosmos DB → HTTP functions (API) → web (`cloud/web/`). AI model: random forest that predicts the litres of water of each hour. Infrastructure with Terraform.

## Repo layout
```
firmware/   nRF52840 code
app/        Flutter edge app
cloud/      terraform/ (infrastructure), functions/ (backend and API), ml/ (AI model), web/ (dashboard), tests/
docs/       protocol.md, edge-app.md (how the Flutter app works), test evidence (docs/evidence/), course PDFs + markdown versions (docs/course/)
```

## Rules for Claude
- Keep code simple and readable. We will be questioned on every part of it during the lab evaluation. Prefer clarity over cleverness; avoid unnecessary abstractions, patterns or dependencies.
- Before choosing a framework/library or making a structural change, propose 2 options with trade-offs and wait for confirmation.
- Any change to the BLE data frame or the edge→cloud payload MUST update `docs/protocol.md` (byte-by-byte breakdown of the BLE frame; protocol + JSON schema for edge→cloud). This goes directly into the report.
- The edge UI is owned by a teammate with no programming experience: keep widgets simple, comment them, and do not refactor his UI without asking.
- Never invent datasheet values, UUIDs or measurements. Mark unknowns as TODO.
- Only free tools and services.

## Deliverables
- Report 1 (PCB + BLE + edge communication): 06/11/2026 (moved from 30/10/2026)
- Lab evaluation (live demo): 07/01/2027
- Report 2 (backend + frontend + code zip/GitHub): 10/01/2027
- Required report structure: see `docs/course/IoT-lab-guide.md` (includes per-layer testing, end-to-end testing and test evidence — keep logs/screenshots in `docs/evidence/`).

## Current status (25 Dec 2026)
- **Edge app (`app/`)**: done. Tested end to end with the real board on 4 Nov (Xiaomi phone, 0 % loss). Full explanation (architecture, every file, BLE sequence, reconnection, integration checklist for the firmware, open points): **read `docs/edge-app.md` before touching the app or the firmware's BLE side.**
- **Firmware (`firmware/`)**: steps 2 to 6 done, all in `main`. Own GATT service + UUID advertised, no security, 15-byte frame every 2 s, `seq` only increments on a successful send. Crush alarm if a scream is heard ≤ 30 s after lying down; low-water flag < 200 mL/min; LED1 connected, LED2 alarm, LED3 lying, LED4 running. Step 4: real DHT11 on P0.03 (overlay in `firmware/boards/`); many single reads fail (~20 % in Nov, ~65 % with the wiring of 14 Dec, accepted), handled by repeating the last good value and flagging bit2 only after 3 failures in a row, plus a 400–500 ms connection interval (phone accepts 480 ms). Step 5 (23 Nov): real water (SW-420) and posture (MPU-9250; the standing position is taken at boot). Step 6 (14 Dec): real microphone (ICS-43434). Step log in Spanish: `docs/setup-log.md` (§14–18).
- **Dart interface change**: `ReadingSource` now also has `start()` and `stop()` (recorded in `docs/protocol.md`; accepted by Lluís on 4 Nov).
- **Flutter on Lluís's PC**: `~/development/flutter` (3.47.9), Android SDK `~/Android/Sdk`, JDK 17. His Xiaomi blocks `adb install`/`flutter run` (no SIM for "Install via USB"): build the APK, `adb push` it to `/sdcard/Download/` and install it by hand on the phone (see `docs/setup-log.md` §10).
- **Cloud (`cloud/`)**: web done (`cloud/web/`: worker, vet and admin pages, plain HTML/CSS/JS + Chart.js, opens with a double click). `apiUrl` is set in `config.js`, so `sow-01` comes from the cloud and `sow-02` to `sow-05` are simulated (empty `apiUrl` = everything simulated). Backend, AI model and Terraform deployed on 29 Dec in Lluís's Azure for Students subscription (tested with simulated readings only). **Read `cloud/README.md` first.** Formats: `docs/protocol.md` §2, pending agreement of the three (the phone uses MQTT and not `POST /readings`).
- **Edge → Cloud (`app/lib/cloud/`)**: written on 25 Dec, compiles since 29 Dec, **not tested with the real IoT Hub yet**. The certificate of the phone goes in `app/assets/certs/` and never to GitHub.

## Commands
### App (run from `app/`)
```
flutter pub get    # after cloning
flutter test       # unit tests (decoder + packet loss counter), no phone needed
flutter run        # real Android phone by USB with USB debugging on (BLE does not work in the emulator)
```
### Firmware (run from `firmware/`, see `docs/setup-log.md`)
```
export ZEPHYR_BASE=$HOME/ncs/v3.4.1/zephyr
nrfutil sdk-manager toolchain launch --ncs-version v3.4.1 -- west build -b nrf52840dk/nrf52840 -d build .
nrfutil sdk-manager toolchain launch --ncs-version v3.4.1 -- west flash -d build --erase
cat /dev/ttyACM0   # UART logs, 115200 baud
```
It also builds and flashes from the Windows PC (SDK in `C:\ncs`): see `firmware/README.md`.
### Cloud
```
cd cloud/web && node --test   # tests of the web calculations
cd cloud && python3 -m pytest # tests of the backend, Python 3.11 or newer
```
Open `cloud/web/index.html` with a double click. The steps to deploy are in `cloud/README.md`.
