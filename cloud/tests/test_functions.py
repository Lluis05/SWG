# Tests of the functions without Azure and without internet
# Run them from the folder cloud with python3 -m pytest
import gzip
import json
import os
import sys
from datetime import datetime, timedelta, timezone
from unittest.mock import MagicMock

import pytest

# A fake database that only remembers what we ask it to save
database = MagicMock()
sys.modules["database"] = database
sys.modules["joblib"] = MagicMock()  # the tests do not open the model
sys.path.append(os.path.join(os.path.dirname(__file__), "..", "functions"))

import ai
import ingest
import water


# Before each test the database is empty
@pytest.fixture(autouse=True)
def empty_database():
    database.reset_mock()
    database.get_last_reading.return_value = None
    database.get_hours.return_value = []
    database.get_active_alarms.return_value = []


# A normal reading of 7 January, some seconds after 10 in the morning
def reading(seconds, **changes):
    time = datetime(2027, 1, 7, 10) + timedelta(seconds=seconds)
    data = {
        "deviceId": "node-01",
        "receivedAt": time.strftime("%Y-%m-%dT%H:%M:%S.000Z"),
        "seq": 1,
        "timestampMs": 1000,
        "tempC": 22.0,
        "humidity": 55.0,
        "waterMlMin": 0,
        "lying": False,
        "crushAlarm": False,
        "lowWater": True,
        "sensorError": False,
    }
    data.update(changes)
    return data


def send(batch):
    ingest.save_message(json.dumps(batch).encode())


# Type of all the alarms that were saved
def saved_alarms():
    return [call.args[0]["type"] for call in database.save_alarm.call_args_list]


def test_message_compressed_or_not():
    batch = [reading(0), reading(2)]
    body = json.dumps(batch).encode()
    assert ingest.open_message(body) == batch
    assert ingest.open_message(gzip.compress(body)) == batch


def test_reading_without_a_field_is_ignored():
    bad = reading(0)
    del bad["waterMlMin"]
    assert ingest.open_message(json.dumps([bad, reading(2)]).encode()) == [reading(2)]


def test_one_minute_at_600_ml_is_0_6_litres():
    send([reading(2 * i, waterMlMin=600) for i in range(30)])
    hour = database.save_hour.call_args.args[0]
    assert hour["hourStart"] == "2027-01-07T10:00:00.000Z"
    assert round(hour["waterL"], 6) == 0.6


def test_sensor_error_is_not_in_the_average():
    send([reading(0, tempC=20), reading(2, tempC=0, sensorError=True)])
    hour = database.save_hour.call_args.args[0]
    assert hour["readings"] == 2
    assert hour["tempSum"] / hour["goodReadings"] == 20


def test_repeated_message_is_not_saved_again():
    database.get_last_reading.return_value = reading(2)
    send([reading(0), reading(2)])
    database.save_batch.assert_not_called()


def test_crush_alarm_opens_and_closes():
    send([reading(0), reading(2, crushAlarm=True), reading(4, crushAlarm=True), reading(6)])
    alarm = database.save_alarm.call_args.args[0]
    assert alarm["type"] == "crush"
    assert alarm["start"] == reading(2)["receivedAt"]
    assert alarm["end"] == reading(6)["receivedAt"]


def test_sensor_alarm_needs_a_whole_batch_with_errors():
    send([reading(2 * i, sensorError=i > 0) for i in range(15)])
    assert saved_alarms() == []
    send([reading(2 * i, sensorError=True) for i in range(15)])
    assert saved_alarms() == ["sensor"]


def test_two_minutes_without_data_is_an_offline_alarm():
    send([reading(0), reading(2), reading(122)])
    assert saved_alarms() == ["offline"]


# Seven days and a half of data until 7 January at 13 in the farm
def hours_of_a_week(litres_before, litres_today):
    now = datetime(2027, 1, 7, 12, tzinfo=timezone.utc)
    hours = []
    for i in range(1, 181):
        time = now - timedelta(hours=i)
        litres = litres_today if time.astimezone(water.FARM).day == 7 else litres_before
        hours.append({"hourStart": time.isoformat(), "waterL": litres, "readings": 1800})
    return hours


def test_water_alarm_with_25_percent_less():
    now = "2027-01-07T12:00:00.000Z"
    database.get_hours.return_value = hours_of_a_week(1, 0.7)
    assert water.drinks_less("node-01", now) is True
    database.get_hours.return_value = hours_of_a_week(1, 0.8)
    assert water.drinks_less("node-01", now) is False


def test_no_water_alarm_when_data_is_missing():
    # Today has 5 hours without data so we cannot compare
    database.get_hours.return_value = hours_of_a_week(1, 0.7)[5:]
    assert water.drinks_less("node-01", "2027-01-07T12:00:00.000Z") is False


def test_health_risk_says_what_the_water_does():
    assert ai.health_risk(-50) == {"level": "high", "factors": ["Drinks 50% less than a normal sow"]}
    assert ai.health_risk(143) == {"level": "low", "factors": ["Drinks 143% more than a normal sow"]}
    assert ai.health_risk(10) == {"level": "low", "factors": ["Water intake close to normal"]}


def test_without_any_water_there_is_no_health_risk(monkeypatch):
    now = datetime.now(timezone.utc)
    hour = {"hourStart": now.isoformat(), "waterL": 0, "readings": 1800, "goodReadings": 1800,
            "tempSum": 39600, "humSum": 99000, "postureChanges": 0}
    database.to_text.side_effect = lambda time: time.astimezone(timezone.utc).isoformat()
    database.get_hours.return_value = [hour]
    database.get_alarms.return_value = []
    # The model is fake: it always expects 1 litre per hour
    monkeypatch.setattr(ai, "expected_litres", lambda rows: [1] * len(rows))

    result = ai.predict("node-01")
    assert result["waterAnomaly"]["anomalous"] is True
    assert result["waterAnomaly"]["explanation"] == "No water measured. Check the drinker and the sensor"
    assert result["healthRisk"] is None

    hour["waterL"] = 0.5
    assert ai.predict("node-01")["healthRisk"]["level"] == "high"
