# Azure starts here. One function saves the data and the others answer to the web
import json
import logging
from datetime import datetime, timezone
from typing import List

import azure.functions as func

import ai
import database
import ingest

app = func.FunctionApp(http_auth_level=func.AuthLevel.ANONYMOUS)


# Runs every time that the phone sends a message to the IoT Hub
@app.event_hub_message_trigger(
    arg_name="events",
    connection="IOTHUB_EVENTS_CONN",
    event_hub_name="%IOTHUB_EVENTS_NAME%",
    consumer_group="ingest",
    cardinality=func.Cardinality.MANY,
    data_type=func.DataType.BINARY,
)
def save_data(events: List[func.EventHubEvent]):
    for event in events:
        try:
            ingest.save_message(event.get_body())
        except Exception:
            # A wrong message must not stop the others
            logging.exception("This message could not be saved")


def answer(data):
    return func.HttpResponse(json.dumps(data), mimetype="application/json")


def seconds_since(time):
    return (datetime.now(timezone.utc) - datetime.fromisoformat(time)).total_seconds()


@app.route(route="sows", methods=["GET"])
def get_sows(req: func.HttpRequest):
    sows = [{"sowId": "sow-01", "deviceId": "node-01", "simulated": False}]
    # Without the board the app sends simulated data as node-fake
    # We only show it while it is sending
    last = database.get_last_reading("node-fake")
    if last and seconds_since(last["receivedAt"]) < 120:
        sows.append({"sowId": "sow-fake", "deviceId": "node-fake", "simulated": True})
    return answer(sows)


@app.route(route="readings", methods=["GET"])
def get_readings(req: func.HttpRequest):
    return answer(database.get_readings(req.params["deviceId"], req.params["from"], req.params["to"]))


@app.route(route="stats/hourly", methods=["GET"])
def get_hourly(req: func.HttpRequest):
    rows = []
    for hour in database.get_hours(req.params["deviceId"], req.params["from"], req.params["to"]):
        good = hour["goodReadings"]
        rows.append({
            "hourStart": hour["hourStart"],
            "waterL": hour["waterL"],
            "lyingMin": hour["lyingMin"],
            "postureChanges": hour["postureChanges"],
            "tempAvg": hour["tempSum"] / good if good else None,
            "humAvg": hour["humSum"] / good if good else None,
            "minutesWithData": hour["readings"] * 2 / 60,
        })
    return answer(rows)


@app.route(route="alarms", methods=["GET"])
def get_alarms(req: func.HttpRequest):
    device_id = req.params["deviceId"]
    alarms = database.get_alarms(device_id, req.params["from"], req.params["to"])
    # Nobody tells us that the node is disconnected so we check it here
    last = database.get_last_reading(device_id)
    since = last["receivedAt"] if last else req.params["from"]
    if seconds_since(since) > ingest.OFFLINE_SECONDS:
        alarms.append(ingest.new_alarm(device_id, "offline", since))
    return answer(alarms)


@app.route(route="predictions", methods=["GET"])
def get_predictions(req: func.HttpRequest):
    return answer(ai.predict(req.params["deviceId"]))
