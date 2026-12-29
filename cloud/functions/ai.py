# Uses the model trained in cloud/ml/train_model.py
import os
from datetime import datetime, timedelta

import joblib

import database
from water import DROP, FARM, farm_time

MODEL_FILE = os.path.join(os.path.dirname(__file__), "model.joblib")
saved = None


# Opening the file takes some seconds so we only do it the first time
def load():
    global saved
    if saved is None:
        saved = joblib.load(MODEL_FILE)
    return saved


# Litres that a normal sow drinks in each hour
# Each row has the hour of the day, the temperature and the humidity
def expected_litres(rows):
    return load()["model"].predict(rows)


# Average of the good readings. The model accepts nan when there are none
def average(hours, field):
    good = sum(hour["goodReadings"] for hour in hours)
    if good == 0:
        return float("nan")
    return sum(hour[field] for hour in hours) / good


def predict(device_id):
    now = datetime.now(FARM)
    start = database.to_text(now - timedelta(days=30))
    hours = database.get_hours(device_id, start, database.to_text(now))

    # For the results we use the last 24 hours that have at least half of the data
    yesterday = database.to_text(now - timedelta(hours=24))
    recent = [hour for hour in hours if hour["hourStart"] >= yesterday and hour["readings"] >= 900]

    result = {
        "model": load()["info"],
        "runAt": database.to_text(now),
        "readingsAnalysed": sum(hour["readings"] for hour in recent),
        "waterAnomaly": None,
        "healthRisk": None,
        "crushingRisk": None,
        "waterBand": water_band(hours, now),
    }
    if recent:
        percent = water_difference(recent)
        result["waterAnomaly"] = water_anomaly(percent)
        if sum(hour["waterL"] for hour in recent) > 0:
            result["healthRisk"] = health_risk(percent)
        else:
            # Maybe the sensor or the drinker is broken, so we do not judge the health of the sow
            result["waterAnomaly"]["explanation"] = "No water measured. Check the drinker and the sensor"
        result["crushingRisk"] = crushing_risk(device_id, recent, yesterday, now)
    return result


# Difference between the real water and the expected water. For example -30 is 30 % less
def water_difference(hours):
    rows = [[farm_time(hour).hour, average([hour], "tempSum"), average([hour], "humSum")] for hour in hours]
    real = 0
    expected = 0
    for hour, litres in zip(hours, expected_litres(rows)):
        real += hour["waterL"]
        # A full hour has 1800 readings
        expected += litres * hour["readings"] / 1800
    return round(100 * (real - expected) / expected)


def water_anomaly(percent):
    side = "below" if percent < 0 else "above"
    return {
        "anomalous": abs(percent) >= DROP * 100,
        "deviationPercent": percent,
        "explanation": f"Water intake {abs(percent)}% {side} the expected for these hours",
    }


# The limits are demo values
def health_risk(percent):
    level = "low"
    if percent <= -25:
        level = "medium"
    if percent <= -40:
        level = "high"
    if percent <= -25:
        return {"level": level, "factors": [f"Drinks {abs(percent)}% less than a normal sow"]}
    if percent >= 25:
        return {"level": level, "factors": [f"Drinks {percent}% more than a normal sow"]}
    return {"level": level, "factors": ["Water intake close to normal"]}


# This one is not the model. It looks at the alarms and at how much the sow moves
def crushing_risk(device_id, hours, start, now):
    alarms = database.get_alarms(device_id, start, database.to_text(now))
    crushes = sum(alarm["type"] == "crush" for alarm in alarms)
    changes = sum(hour["postureChanges"] for hour in hours) / len(hours)
    level = "low"
    if changes > 3:
        level = "medium"
    if crushes > 0:
        level = "high"
    return {
        "level": level,
        "factors": [f"{crushes} crushing alarms in the last 24 hours", f"{changes:.1f} posture changes per hour"],
    }


# Normal range of litres for each of the last 30 days
def water_band(hours, now):
    band = []
    for days_ago in range(29, -1, -1):
        day = now.date() - timedelta(days=days_ago)
        of_day = [hour for hour in hours if farm_time(hour).date() == day]
        temp = average(of_day, "tempSum")
        hum = average(of_day, "humSum")
        expected = sum(expected_litres([[hour, temp, hum] for hour in range(24)]))
        low = expected * (1 - DROP)
        high = expected * (1 + DROP)

        # We can only judge a finished day that has almost all its data
        litres = sum(hour["waterL"] for hour in of_day)
        minutes = sum(hour["readings"] for hour in of_day) * 2 / 60
        complete = days_ago > 0 and minutes >= 1440 * 0.9
        band.append({
            "day": str(day),
            "low": low,
            "high": high,
            "anomalous": complete and not low <= litres <= high,
        })
    return band
