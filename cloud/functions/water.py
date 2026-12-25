# Compares the water of today with the 7 days before
# It is the same rule as compareWater in cloud/web/logic.js
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import database

FARM = ZoneInfo("Europe/Madrid")
DROP = 0.25  # 25 % less water is an alarm. It is a demo value


# The database uses UTC and the farm uses the time of Madrid
def farm_time(hour):
    return datetime.fromisoformat(hour["hourStart"]).astimezone(FARM)


# Litres of one day from midnight until the current time
# Returns None if more than 10 % of the data is missing
def litres_until_now(hours, day, now):
    litres = 0
    minutes = 0
    for hour in hours:
        time = farm_time(hour)
        if time.date() != day or time.hour > now.hour:
            continue
        # On other days we only want the first part of the last hour
        part = 1
        if day != now.date() and time.hour == now.hour:
            part = now.minute / 60
        litres += hour["waterL"] * part
        minutes += hour["readings"] * 2 / 60 * part
    if minutes < (now.hour * 60 + now.minute) * 0.9:
        return None
    return litres


def drinks_less(device_id, time):
    now = datetime.fromisoformat(time).astimezone(FARM)
    start = database.to_text(now - timedelta(days=8))
    hours = database.get_hours(device_id, start, time)

    today = litres_until_now(hours, now.date(), now)
    before = []
    for days in range(1, 8):
        litres = litres_until_now(hours, now.date() - timedelta(days=days), now)
        if litres is not None:
            before.append(litres)
    if today is None or not before:
        return False

    normal = sum(before) / len(before)
    # Just after midnight there is almost nothing to compare
    if normal < 1:
        return False
    return today <= normal * (1 - DROP)
