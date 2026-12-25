# All the reads and writes of the database are in this file
import os
from datetime import timezone

from azure.cosmos import CosmosClient

client = CosmosClient.from_connection_string(os.environ["COSMOS_CONN"])
db = client.get_database_client("sowguard")

readings = db.get_container_client("readings")
hours = db.get_container_client("hours")
alarms = db.get_container_client("alarms")


# We save the times as text like 2027-01-07T10:30:00.000Z
# This way they can be sorted and compared
def to_text(time):
    return time.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")


# Runs a query and returns a list
# The data is divided by node so we always say which node we want
def search(container, query, values):
    parameters = [{"name": name, "value": values[name]} for name in values]
    rows = container.query_items(query, parameters=parameters, partition_key=values["@device"])
    # Cosmos adds its own fields that start with _ and we do not need them
    return [{key: row[key] for key in row if key[0] != "_"} for row in rows]


# One document has all the readings that the phone sent together
def save_batch(device_id, batch):
    readings.upsert_item({
        "id": batch[0]["receivedAt"],
        "deviceId": device_id,
        "firstTime": batch[0]["receivedAt"],
        "lastTime": batch[-1]["receivedAt"],
        "readings": batch,
    })


def get_last_reading(device_id):
    query = "SELECT TOP 1 * FROM c WHERE c.deviceId = @device ORDER BY c.lastTime DESC"
    found = search(readings, query, {"@device": device_id})
    if not found:
        return None
    return found[0]["readings"][-1]


def get_readings(device_id, start, end):
    query = """SELECT * FROM c WHERE c.deviceId = @device
               AND c.lastTime >= @start AND c.firstTime <= @end ORDER BY c.firstTime"""
    result = []
    for batch in search(readings, query, {"@device": device_id, "@start": start, "@end": end}):
        for reading in batch["readings"]:
            if start <= reading["receivedAt"] <= end:
                result.append(reading)
    return result


def get_hours(device_id, start, end):
    query = """SELECT * FROM c WHERE c.deviceId = @device
               AND c.hourStart >= @start AND c.hourStart <= @end ORDER BY c.hourStart"""
    return search(hours, query, {"@device": device_id, "@start": start, "@end": end})


def save_hour(hour):
    hours.upsert_item(hour)


# An alarm is active while its end is null
def get_active_alarms(device_id):
    query = "SELECT * FROM c WHERE c.deviceId = @device AND IS_NULL(c['end'])"
    return search(alarms, query, {"@device": device_id})


# Alarms that were active at some moment between start and end
def get_alarms(device_id, start, end):
    query = """SELECT * FROM c WHERE c.deviceId = @device
               AND c['start'] <= @end AND (IS_NULL(c['end']) OR c['end'] >= @start)"""
    return search(alarms, query, {"@device": device_id, "@start": start, "@end": end})


def save_alarm(alarm):
    alarms.upsert_item(alarm)
