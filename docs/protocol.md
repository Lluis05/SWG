# SowGuard protocol

Frozen on 23 Oct 2026. Any change must be agreed by the three members and
written here first. This file goes directly into the reports.

## 1. BLE (Device → Edge)

The nRF52840-DK is a BLE peripheral (GATT server). The phone is the central.

> Lab uses BLE with one node; Design uses a Thread mesh with several nodes per pen.

| Item                   | Value |
|------------------------|-------|
| GATT service UUID      | `5781a4a8-0001-41a3-b91f-baa566bff75f` |
| Data characteristic    | `5781a4a8-0002-41a3-b91f-baa566bff75f` (Notify only) |
| CCCD                   | `00002902-0000-1000-8000-00805f9b34fb` (write `0x0001` to enable notifications) |
| Notification period    | 2 s (DHT11 max. is about 1 reading/s) |
| Security               | None: no pairing/bonding, the link is not encrypted (decided 28 Oct). Simpler for the Flutter app and the demo; a known limitation of the prototype |
| Byte order             | Little-endian |
| Frame size             | 15 bytes, fits in one notification with the default MTU (20 B of payload) |

### Data frame (version 1)

| Offset | Size | Field       | Type     | Meaning |
|--------|------|-------------|----------|---------|
| 0      | 1    | `version`   | uint8    | Frame format version (= 1) |
| 1      | 2    | `seq`       | uint16   | Sequence number, used to measure packet loss |
| 3      | 4    | `timestamp` | uint32   | ms since boot |
| 7      | 2    | `temp`      | int16    | °C × 100 (real, DHT11) |
| 9      | 2    | `hum`       | uint16   | %RH × 100 (real, DHT11) |
| 11     | 2    | `water`     | uint16   | mL/min (real: SW-420 vibration pulses in the last 2 s × factor; Lab proxy of the Design's pulse flow meter) |
| 13     | 1    | `posture`   | uint8    | 0 = standing, 1 = lying (real: MPU-9250 accelerometer, lying = tilt > 60° from the position at boot) |
| 14     | 1    | `flags`     | uint8    | bit0 crush alarm (sow lying + loud sound on the ICS-43434 microphone, or Button 2, within 30 s), bit1 low water, bit2 sensor read failed |

Total: 15 bytes.

No application CRC: the BLE link layer already adds a CRC-24 to every packet.

### Dart interface (BLE layer ↔ UI)

```dart
class SensorReading {
  final int seq, timestampMs, waterMlMin;
  final double tempC, humidity;
  final bool lying, crushAlarm, lowWater, sensorError;
}

abstract class ReadingSource {      // two implementations:
  Stream<SensorReading> get readings; // - MockSource: fake readings in the app
  Stream<bool> get connected;         // - BleSource: real data from the node
  Future<void> start();               // start the timer / scan + connect
  Future<void> stop();                // stop and free resources (not reusable)
}
```

> Change 4 Nov 2026: `start()` and `stop()` added so the UI can switch between
> `MockSource` and `BleSource` at runtime. Pending agreement of the three members.

## 2. Edge → Cloud → Web

> **Pending agreement of the three members.** Change of 25 Dec 2026: the backend is
> written (`cloud/functions/`) and the phone sends the readings with MQTT and not
> with `POST /readings`. The JSON of the reading is the same as before.

The phone sends the data with MQTT and the web asks for it with HTTP REST. Both use
JSON. All the times are UTC in ISO 8601 (`2027-01-07T10:30:00.000Z`). The web
converts them to farm time (Europe/Madrid).

`sowId` is the animal and `deviceId` is the node in her crate. They are separate
because a node can be moved to another sow.

### Sending data (phone → cloud)

The phone saves the readings in a list and sends the whole list every 30 s, so a
normal message has 15 readings. When a crushing alarm starts it sends the list at
that moment and does not wait.

| Item | Value |
|---|---|
| Server | Azure IoT Hub, port 8883 |
| Protocol | MQTT 3.1.1 over TLS |
| Client ID | `gw-lab-01`, the name of the phone in the hub |
| User name | `<hub>.azure-devices.net/gw-lab-01/?api-version=2021-04-12` |
| Password | None. The phone uses an X.509 certificate |
| Topic | `devices/gw-lab-01/messages/events/` |
| QoS | 1, the hub confirms each message |
| Payload | JSON list of readings, compressed with gzip |
| Without internet | The phone keeps the last hour (1800 readings) and sends it later, 300 readings in each message |

We send lists and compress them because the free hub accepts 8000 messages per day and
counts every 0.5 KB as one message. With the readings that the board sent on 4 Nov, 15
readings are 3.1 KB of JSON and only 0.4 KB with gzip. One message every 30 s is 2880
per day.

MQTT with QoS 1 can deliver the same message twice. The backend ignores the readings
that are not newer than the last one it has.

### Reading (phone → cloud, and cloud → web)

```json
{
  "deviceId": "node-01",
  "receivedAt": "2027-01-07T10:30:00.000Z",
  "seq": 1234,
  "timestampMs": 2468000,
  "tempC": 22.0,
  "humidity": 55.0,
  "waterMlMin": 0,
  "lying": true,
  "crushAlarm": false,
  "lowWater": true,
  "sensorError": false
}
```

| Field | Type | Meaning |
|---|---|---|
| `deviceId` | string | Node that sent the frame. `node-01` is the real board and `node-fake` is the app with simulated data |
| `receivedAt` | string | When the phone received it (the node has no clock) |
| `seq` ... `sensorError` | | Same fields and units as `SensorReading` (section 1) |

- When `sensorError` is true, `tempC` and `humidity` are 0 and must be ignored.
- `lowWater` only says that the flow **right now** is under 200 mL/min. It is true
  whenever the sow is not drinking, so the web does not show it as an alarm.

### Reading data (cloud → web)

| Request | Answer |
|---|---|
| `GET /sows` | List of sows with their node |
| `GET /readings?deviceId&from&to` | List of readings, oldest first (the web asks for 10 minutes) |
| `GET /stats/hourly?deviceId&from&to` | One row per hour, oldest first |
| `GET /alarms?deviceId&from&to` | Alarms active at some moment of that time |
| `GET /predictions?deviceId` | Last result of the AI model. Any error (for example 404) = model not available |

A month of raw readings is 1.3 million rows per sow, so the web uses hourly rows.

`GET /sows`
```json
[{ "sowId": "sow-01", "deviceId": "node-01", "simulated": false }]
```
- While the app is sending simulated data the list also has `sow-fake` with
  `node-fake` and `simulated` true. This is only to test without the board.

`GET /stats/hourly`
```json
[{
  "hourStart": "2027-01-07T10:00:00.000Z",
  "waterL": 1.42,
  "lyingMin": 41.5,
  "postureChanges": 2,
  "tempAvg": 22.4,
  "humAvg": 55.1,
  "minutesWithData": 59.8
}]
```
- `waterMlMin` is a flow. Litres = sum of `waterMlMin × 2 / 60 / 1000` of every reading.
- `minutesWithData` = number of readings × 2 / 60. An hour with less than 30 minutes
  of data is shown as "No data", never as 0 L.
- `tempAvg` and `humAvg` skip the readings with `sensorError`. `null` if there are none.
- The current hour is included, with the data until now.
- Reference code: `add_reading()` in `cloud/functions/ingest.py`.

`GET /alarms`
```json
[{
  "id": "a1",
  "deviceId": "node-01",
  "type": "crush",
  "start": "2027-01-07T10:12:00.000Z",
  "end": null,
  "attendedBy": null,
  "attendedAt": null
}]
```

| `type` | Starts when | Ends when |
|---|---|---|
| `crush` | `crushAlarm` becomes true (rule in the firmware, not AI) | it becomes false |
| `sensor` | all the readings of a message (30 s) have `sensorError` | the next message has a good reading |
| `offline` | no reading for 1 minute | a reading arrives |
| `water` | water today is 25 % or more under the average of the 7 days before, until the same time of day | it is not |

`end` is `null` while the alarm is active. The 25 % is a demo value, not a
veterinary reference. The web has the same numbers in `logic.js`
(`WATER_DROP_PERCENT`, `OFFLINE_AFTER_MS`) and the backend in `water.py` (`DROP`) and
`ingest.py` (`OFFLINE_SECONDS`): change both.

The DHT11 fails many single reads with the present wiring, so one reading with
`sensorError` is not an alarm.

`GET /predictions`
```json
{
  "model": {
    "name": "Random forest, litres of water expected in each hour",
    "version": "1",
    "trainedWith": "2121 hours of 3 simulated healthy sows"
  },
  "runAt": "2027-01-07T10:00:00.000Z",
  "readingsAnalysed": 41850,
  "waterAnomaly": {
    "anomalous": true,
    "deviationPercent": -32,
    "explanation": "Water intake 32% below the expected for these hours"
  },
  "healthRisk": { "level": "medium", "factors": ["Drinks 32% less than a normal sow"] },
  "crushingRisk": {
    "level": "low",
    "factors": ["0 crushing alarms in the last 24 hours", "1.0 posture changes per hour"]
  },
  "waterBand": [{ "day": "2027-01-06", "low": 19.7, "high": 32.8, "anomalous": false }]
}
```
- `level` is `low`, `medium` or `high`. A result is `null` when there is not enough data.
- If no water at all was measured, `waterAnomaly` says to check the drinker and the sensor
  and `healthRisk` is `null`: it can be a broken sensor and not a sick sow.
- `waterBand`: one entry per farm day of the last 30, normal range in litres.
- The three results use the hours of the last 24 with at least 30 minutes of data.
- The model gives the litres that a normal sow drinks in one hour from the hour of the
  day, the temperature and the humidity. `waterAnomaly`, `healthRisk` and `waterBand`
  compare the real water with it.
- `crushingRisk` is not the model. It is a rule with the crushing alarms and the posture
  changes of the last 24 hours.
- The model is trained with **simulated** sows because we do not have data of real sows.
  The levels are demo values.

### Writing data (web → cloud)

Only listed. In the web these controls are disabled.

| Request | Use |
|---|---|
| `POST /alarms/{id}/attend` | Mark an alarm as attended (who and when) |
| `POST /sows/{sowId}/notes` | Add a note |
| `PUT /sows/{sowId}/record` | Diagnosis and treatment |
| `POST /sows`, `DELETE /sows/{sowId}` | Add or remove a sow |
| `PUT /sows/{sowId}/node` | Assign a node |
| `GET /users`, `POST /users`, `PUT /users/{id}`, `DELETE /users/{id}` | Users and roles |

There is no endpoint to change the thresholds of the node: they are constants in the
firmware and the BLE characteristic is Notify only.
