# What we do with the readings when they arrive from the phone
import gzip
import json
from datetime import datetime

import database
import water

SECONDS_PER_READING = 2  # the board sends one reading every 2 seconds
OFFLINE_SECONDS = 60  # one minute without readings means disconnected

FIELDS = ["deviceId", "receivedAt", "seq", "timestampMs", "tempC", "humidity",
          "waterMlMin", "lying", "crushAlarm", "lowWater", "sensorError"]


# Turns the message into a list of readings
def open_message(body):
    # The app compresses the message. Gzip files always start with these two bytes
    if body[:2] == b"\x1f\x8b":
        body = gzip.decompress(body)
    batch = json.loads(body)
    # We ignore the readings that do not have all the fields
    return [reading for reading in batch if all(field in reading for field in FIELDS)]


def save_message(body):
    batch = open_message(body)
    if not batch:
        return
    device_id = batch[0]["deviceId"]
    last = database.get_last_reading(device_id)

    # MQTT can deliver the same message twice so we skip what we already have
    if last:
        batch = [reading for reading in batch if reading["receivedAt"] > last["receivedAt"]]
    if not batch:
        return

    database.save_batch(device_id, batch)
    update_hours(device_id, batch, last)
    update_alarms(device_id, batch, last)


# Adds the readings to the summary of their hour
def update_hours(device_id, batch, last):
    changed = {}
    for reading in batch:
        # The hour of 2027-01-07T10:30:00.000Z is 2027-01-07T10:00:00.000Z
        start = reading["receivedAt"][:13] + ":00:00.000Z"
        if start not in changed:
            found = database.get_hours(device_id, start, start)
            changed[start] = found[0] if found else new_hour(device_id, start)
        add_reading(changed[start], reading, last)
        last = reading
    for hour in changed.values():
        database.save_hour(hour)


def new_hour(device_id, start):
    return {
        "id": start,
        "deviceId": device_id,
        "hourStart": start,
        "readings": 0,
        "waterL": 0,
        "lyingMin": 0,
        "postureChanges": 0,
        "goodReadings": 0,
        "tempSum": 0,
        "humSum": 0,
    }


def add_reading(hour, reading, last):
    hour["readings"] += 1
    # The flow is in mL per minute and it lasts 2 seconds
    hour["waterL"] += reading["waterMlMin"] * SECONDS_PER_READING / 60 / 1000
    if reading["lying"]:
        hour["lyingMin"] += SECONDS_PER_READING / 60
    if last and last["lying"] != reading["lying"]:
        hour["postureChanges"] += 1
    # When the sensor fails the temperature and the humidity are 0 so we skip them
    if not reading["sensorError"]:
        hour["goodReadings"] += 1
        hour["tempSum"] += reading["tempC"]
        hour["humSum"] += reading["humidity"]


def new_alarm(device_id, kind, start, end=None):
    return {
        "id": kind + " " + start,
        "deviceId": device_id,
        "type": kind,
        "start": start,
        "end": end,
        "attendedBy": None,
        "attendedAt": None,
    }


def update_alarms(device_id, batch, last):
    active = {}
    for alarm in database.get_active_alarms(device_id):
        active[alarm["type"]] = alarm

    for reading in batch:
        time = reading["receivedAt"]
        # If there is a hole in the data the node was disconnected during that time
        if last and seconds_between(last["receivedAt"], time) > OFFLINE_SECONDS:
            database.save_alarm(new_alarm(device_id, "offline", last["receivedAt"], time))
        check_alarm(active, device_id, "crush", reading["crushAlarm"], time)
        last = reading

    # The DHT11 fails many times so we only warn when a whole batch has failed
    if len(batch) >= 10:
        failed = all(reading["sensorError"] for reading in batch)
        check_alarm(active, device_id, "sensor", failed, batch[0]["receivedAt"])

    now = batch[-1]["receivedAt"]
    check_alarm(active, device_id, "water", water.drinks_less(device_id, now), now)


# Opens the alarm when the problem starts and closes it when the problem ends
def check_alarm(active, device_id, kind, problem, time):
    if problem and kind not in active:
        active[kind] = new_alarm(device_id, kind, time)
        database.save_alarm(active[kind])
    if not problem and kind in active:
        active[kind]["end"] = time
        database.save_alarm(active[kind])
        del active[kind]


def seconds_between(start, end):
    return (datetime.fromisoformat(end) - datetime.fromisoformat(start)).total_seconds()
