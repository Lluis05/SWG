// Calculations only: nothing here touches the page, so it can be tested with
// "node --test". The input is the JSON described in docs/protocol.md, section 2.

const FARM_TIME_ZONE = "Europe/Madrid"; // the API uses UTC, the pages farm time
const SECONDS_PER_READING = 2; // the node sends one frame every 2 s
const OFFLINE_AFTER_MS = 60 * 1000; // no reading for 1 minute = disconnected
const WATER_DROP_PERCENT = 25; // demo value, NOT a veterinary reference
const MIN_COVERAGE = 0.9; // a day needs 90 % of its minutes to be compared
const HOUR_MS = 3600 * 1000;

// ---------------------------------------------------------------- Time

const farmClock = new Intl.DateTimeFormat("en-CA", {
  timeZone: FARM_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

// Date or ISO text -> { day: "2027-01-07", hour: 9, minute: 30 } in farm time.
function farmTime(date) {
  const parts = {};
  for (const part of farmClock.formatToParts(new Date(date))) {
    parts[part.type] = part.value;
  }
  return {
    day: `${parts.year}-${parts.month}-${parts.day}`,
    hour: Number(parts.hour),
    minute: Number(parts.minute),
  };
}

// The last "count" farm days, oldest first. The last one is today.
function lastDays(now, count) {
  const [year, month, day] = farmTime(now).day.split("-").map(Number);
  const days = [];
  for (let back = count - 1; back >= 0; back--) {
    // Date.UTC accepts day 0 or negative: it goes to the previous month.
    days.push(new Date(Date.UTC(year, month - 1, day - back)).toISOString().slice(0, 10));
  }
  return days;
}

// 7500000 -> "2 h 5 min"
function durationText(ms) {
  const minutes = Math.max(0, Math.floor(ms / 60000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days > 0) return `${days} d ${hours} h`;
  if (hours > 0) return `${hours} h ${minutes % 60} min`;
  if (minutes === 0) return "less than 1 min";
  return `${minutes} min`;
}

// ---------------------------------------------------------------- Raw readings

// waterMlMin is a flow. Each reading stands for 2 seconds of that flow:
// mL/min x 2 s / 60 = mL, and / 1000 = litres.
function litresFromReadings(readings) {
  let litres = 0;
  for (const reading of readings) {
    litres += (reading.waterMlMin * SECONDS_PER_READING) / 60 / 1000;
  }
  return litres;
}

function minutesLying(readings) {
  return (readings.filter((r) => r.lying).length * SECONDS_PER_READING) / 60;
}

// How many times the sow lay down or stood up.
function postureChanges(readings) {
  let changes = 0;
  for (let i = 1; i < readings.length; i++) {
    if (readings[i].lying !== readings[i - 1].lying) changes++;
  }
  return changes;
}

function average(numbers) {
  if (numbers.length === 0) return null;
  return numbers.reduce((sum, n) => sum + n, 0) / numbers.length;
}

// One hour of raw readings -> one row of GET /stats/hourly.
// The pages do not call this: it is the reference for the future backend.
function summarizeHour(readings) {
  const good = readings.filter((r) => !r.sensorError); // on error temp and hum are 0
  return {
    waterL: litresFromReadings(readings),
    lyingMin: minutesLying(readings),
    postureChanges: postureChanges(readings),
    tempAvg: average(good.map((r) => r.tempC)),
    humAvg: average(good.map((r) => r.humidity)),
    minutesWithData: (readings.length * SECONDS_PER_READING) / 60,
  };
}

// Same rule as app/lib/models/packet_stats.dart.
function packetStats(seqs) {
  let lost = 0;
  for (let i = 1; i < seqs.length; i++) {
    // & 0xFFFF handles the counter going from 65535 back to 0.
    const gap = (seqs[i] - seqs[i - 1] - 1) & 0xffff;
    // A huge gap means the board restarted: that is not packet loss.
    if (gap < 1000) lost += gap;
  }
  const received = seqs.length;
  const total = received + lost;
  return { received, lost, lossPercent: total === 0 ? null : (100 * lost) / total };
}

function isConnected(latest, now) {
  return latest !== null && now - new Date(latest.receivedAt) < OFFLINE_AFTER_MS;
}

// ---------------------------------------------------------------- Hourly rows

// Adds the farm day and hour to each row, so the functions below can use them.
function withFarmTime(rows) {
  return rows.map((row) => ({ ...row, ...farmTime(row.hourStart) }));
}

// An hour with little data is not an hour in which the sow did not drink.
function hourHasData(row, elapsedMinutes = 60) {
  return row !== undefined && row.minutesWithData > 0 && row.minutesWithData >= elapsedMinutes / 2;
}

function sum(rows, field) {
  return rows.reduce((total, row) => total + row[field], 0);
}

// Average of a field, skipping the hours in which it is null.
function averageOf(rows, field) {
  return average(rows.map((row) => row[field]).filter((value) => value !== null));
}

// One entry per day. The values are null when there is no data.
function dailyTotals(rows, days, now) {
  const today = farmTime(now);
  return days.map((day) => {
    const ofDay = rows.filter((row) => row.day === day && row.minutesWithData > 0);
    const minutesSoFar = day === today.day ? today.hour * 60 + today.minute : 1440;
    const noData = ofDay.length === 0;
    const minutes = sum(ofDay, "minutesWithData");
    return {
      day,
      litres: noData ? null : sum(ofDay, "waterL"),
      lyingHours: noData ? null : sum(ofDay, "lyingMin") / 60,
      changesPerHour: noData ? null : sum(ofDay, "postureChanges") / (minutes / 60),
      tempAvg: averageOf(ofDay, "tempAvg"),
      humAvg: averageOf(ofDay, "humAvg"),
      // Unfinished day, or a day with gaps: its total cannot be compared.
      partial: day === today.day || minutes < minutesSoFar * MIN_COVERAGE,
    };
  });
}

// Litres drunk on one day from 00:00 until hour:minute.
// null when too many minutes are missing to trust the total.
function litresUntil(rows, day, hour, minute, isToday) {
  let litres = 0;
  let minutes = 0;
  for (const row of rows) {
    if (row.day !== day || row.hour > hour) continue;
    // Past days: take only the first "minute" minutes of the last hour.
    // Today that hour is already cut at the current minute.
    const part = row.hour === hour && !isToday ? minute / 60 : 1;
    litres += row.waterL * part;
    minutes += row.minutesWithData * part;
  }
  const expected = hour * 60 + minute;
  return minutes < expected * MIN_COVERAGE ? null : litres;
}

// Today until now against the average of the 7 days before until the SAME time.
// (Half a day against whole days would look like a drop.)
function compareWater(rows, now) {
  const { hour, minute } = farmTime(now);
  const days = lastDays(now, 8);
  const today = litresUntil(rows, days[7], hour, minute, true);
  const before = days
    .slice(0, 7)
    .map((day) => litresUntil(rows, day, hour, minute, false))
    .filter((litres) => litres !== null);
  const normal = average(before);

  // Just after midnight there is almost nothing to compare.
  const enough = today !== null && normal !== null && normal >= 1;
  const percent = enough ? (100 * (today - normal)) / normal : null;
  return {
    today,
    normal,
    percent, // -30 = 30 % less than her normal
    daysUsed: before.length,
    drop: percent !== null && percent <= -WATER_DROP_PERCENT,
  };
}

// Water added up hour by hour, to draw today against her normal day.
// Position 0 is 00:00, position 24 is the end of the day.
function cumulativeWater(rows, now) {
  const { hour, minute } = farmTime(now);
  const days = lastDays(now, 8);
  const today = [];
  const normal = [];
  for (let h = 0; h <= 24; h++) {
    const before = days
      .slice(0, 7)
      .map((day) => litresUntil(rows, day, h, 0, false))
      .filter((litres) => litres !== null);
    normal.push(average(before));
    if (h <= hour) today.push({ x: h, y: litresUntil(rows, days[7], h, 0, false) });
  }
  today.push({ x: hour + minute / 60, y: litresUntil(rows, days[7], hour, minute, true) });
  return { today, normal: normal.map((y, x) => ({ x, y })) };
}

// Heat map: one line per day with 24 cells.
// A cell is a number of litres, "none" (no data) or "future".
function waterGrid(rows, days, now) {
  const today = farmTime(now);
  return days.map((day) => {
    const cells = [];
    for (let hour = 0; hour < 24; hour++) {
      const isCurrent = day === today.day && hour === today.hour;
      const row = rows.find((r) => r.day === day && r.hour === hour);
      if (day === today.day && hour > today.hour) cells.push("future");
      else if (hourHasData(row, isCurrent ? today.minute : 60)) cells.push(row.waterL);
      else cells.push("none");
    }
    return { day, cells };
  });
}

// ---------------------------------------------------------------- Alarms and CSV

// Crushing first, then the most recent.
function sortAlarms(alarms) {
  const isCrush = (alarm) => (alarm.type === "crush" ? 1 : 0);
  return [...alarms].sort(
    (a, b) => isCrush(b) - isCrush(a) || new Date(b.start) - new Date(a.start)
  );
}

// The CSV says in every row if the data is simulated.
function toCsv(sow, rows, simulated) {
  const lines = [
    "sow,node,source,hour_start_utc,farm_day,farm_hour,water_l,lying_min,posture_changes,temp_avg_c,hum_avg_pct,minutes_with_data",
  ];
  for (const row of rows) {
    const hasData = row.minutesWithData > 0;
    // No data = empty cells, never 0.
    const values = [row.waterL, row.lyingMin, row.postureChanges, row.tempAvg, row.humAvg].map(
      (value) => (hasData && value !== null ? Number(value.toFixed(3)) : "")
    );
    lines.push(
      [
        sow.sowId,
        sow.deviceId,
        simulated ? "simulated" : "measured",
        row.hourStart,
        row.day,
        row.hour,
        ...values,
        Math.round(row.minutesWithData),
      ].join(",")
    );
  }
  return lines.join("\n") + "\n";
}

// In the browser these functions are global. In Node the tests import them.
if (typeof module !== "undefined") {
  module.exports = {
    HOUR_MS,
    WATER_DROP_PERCENT,
    average,
    averageOf,
    compareWater,
    cumulativeWater,
    dailyTotals,
    durationText,
    farmTime,
    hourHasData,
    isConnected,
    lastDays,
    litresFromReadings,
    minutesLying,
    packetStats,
    postureChanges,
    sortAlarms,
    summarizeHour,
    toCsv,
    waterGrid,
    withFarmTime,
  };
}
