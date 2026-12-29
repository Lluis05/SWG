// Where the data comes from. MockSource (simulated) and ApiSource (cloud) have
// the same functions, so the pages do not care which one they are using.
//   getSows()               getReadings(sow, minutes)    getHourly(sow, days)
//   getAlarms(sow, days)    getPredictions(sow)

// ---------------------------------------------------------------- Simulated data

const SIMULATED_SOWS = [
  { sowId: "sow-01", deviceId: "node-01", simulated: false }, // the real board
  { sowId: "sow-02", deviceId: "node-02", simulated: true },
  { sowId: "sow-03", deviceId: "node-03", simulated: true },
  { sowId: "sow-04", deviceId: "node-04", simulated: true },
  { sowId: "sow-05", deviceId: "node-05", simulated: true },
];

// One case per sow. All the numbers are invented for the demo: they are NOT
// veterinary reference values.
const SCENARIOS = {
  "sow-01": { problem: "none", litresPerDay: 26, lossRate: 0.002 },
  "sow-02": { problem: "crush", litresPerDay: 29, lossRate: 0.01 },
  "sow-03": { problem: "water", litresPerDay: 27, lossRate: 0.004 },
  "sow-04": { problem: "sensor", litresPerDay: 24, lossRate: 0.02 },
  "sow-05": { problem: "offline", litresPerDay: 28, lossRate: 0.006 },
};

// Share of the daily water in each hour (0 h to 23 h): more at feeding times.
const WATER_BY_HOUR = [1, 1, 1, 1, 1, 2, 5, 9, 8, 5, 4, 4, 5, 6, 5, 4, 5, 8, 9, 6, 4, 3, 2, 1];
const WATER_BY_HOUR_TOTAL = WATER_BY_HOUR.reduce((a, b) => a + b, 0);

// A "random" number from 0 to 1 that is always the same for the same text.
// This way the same hour always shows the same value.
function fakeRandom(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  }
  hash = Math.imul(hash ^ (hash >>> 15), 2246822507);
  hash = Math.imul(hash ^ (hash >>> 13), 3266489909);
  return ((hash ^ (hash >>> 16)) >>> 0) / 4294967296;
}

class MockSource {
  // "clock" gives the current time. The tests pass a fixed one.
  constructor(clock = () => new Date()) {
    this.clock = clock;
  }

  async getSows() {
    return SIMULATED_SOWS;
  }

  // When the current problem of each sow began.
  problemStart(sow) {
    const now = this.clock().getTime();
    const TEN_MINUTES = 600000;
    const thisHour = Math.floor(now / HOUR_MS) * HOUR_MS;
    const { hour } = farmTime(now);
    switch (SCENARIOS[sow.sowId].problem) {
      case "crush": // always between 2 and 12 minutes ago
        return Math.floor(now / TEN_MINUTES) * TEN_MINUTES - 2 * 60000;
      case "water": // two days ago
        return thisHour - 48 * HOUR_MS;
      case "sensor": // 3 to 4 hours ago
        return thisHour - 3 * HOUR_MS;
      case "offline": // yesterday at 18:00, so today has no data at all
        return thisHour - (hour + 6) * HOUR_MS;
      default:
        return Infinity;
    }
  }

  async getReadings(sow, minutes) {
    const now = this.clock().getTime();
    const { problem, lossRate } = SCENARIOS[sow.sowId];
    const start = this.problemStart(sow);
    const readings = [];
    const lastTick = Math.floor(now / 2000);
    for (let tick = lastTick - minutes * 30 + 1; tick <= lastTick; tick++) {
      const time = tick * 2000;
      const hasProblem = time >= start;
      if (problem === "offline" && hasProblem) continue;
      if (fakeRandom(`${sow.sowId} lost ${tick}`) < lossRate) continue;

      // Posture changes every 20 minutes at most, drinking every 2 minutes.
      const posture = fakeRandom(`${sow.sowId} posture ${Math.floor(time / 1200000)}`);
      const drink = fakeRandom(`${sow.sowId} drink ${Math.floor(time / 120000)}`);
      const crushAlarm = problem === "crush" && hasProblem;
      const lying = crushAlarm || posture < 0.8;
      const waterMlMin = !lying && drink < 0.5 ? Math.round(380 + drink * 280) : 0;
      const sensorError = problem === "sensor" && hasProblem;
      const climate = this.climate(sow, time);
      readings.push({
        deviceId: sow.deviceId,
        receivedAt: new Date(time).toISOString(),
        seq: tick % 65536,
        timestampMs: time % 4294967296,
        tempC: sensorError ? 0 : Math.round(climate.tempC),
        humidity: sensorError ? 0 : Math.round(climate.humidity),
        waterMlMin,
        lying,
        crushAlarm,
        lowWater: waterMlMin < 200,
        sensorError,
      });
    }
    return readings;
  }

  // Warmer in the afternoon.
  climate(sow, time) {
    const { hour } = farmTime(time);
    const noise = fakeRandom(`${sow.sowId} climate ${Math.floor(time / HOUR_MS)}`);
    const wave = Math.cos(((hour - 15) / 24) * 2 * Math.PI); // 1 at 15:00
    return { tempC: 22 + 2 * wave + noise, humidity: 58 - 6 * wave + 4 * noise };
  }

  async getHourly(sow, days) {
    const now = this.clock().getTime();
    const { problem, litresPerDay } = SCENARIOS[sow.sowId];
    const start = this.problemStart(sow);
    const dayList = lastDays(now, days);
    const currentHour = Math.floor(now / HOUR_MS) * HOUR_MS;
    const rows = [];

    for (let time = currentHour - (days + 1) * 24 * HOUR_MS; time <= currentHour; time += HOUR_MS) {
      const { day, hour } = farmTime(time);
      const daysAgo = dayList.length - 1 - dayList.indexOf(day);
      if (!dayList.includes(day)) continue;
      const hourStart = new Date(time).toISOString();
      const random = (what) => fakeRandom(`${sow.sowId} ${what} ${hourStart}`);

      // Part of this hour that has already happened (1 = the whole hour).
      const part = Math.min(1, (now - time) / HOUR_MS);
      const offline = problem === "offline" && time >= start;
      const oldGap = problem === "none" && daysAgo === 9 && hour >= 14 && hour < 17;
      if (offline || oldGap) {
        rows.push({
          hourStart,
          waterL: 0,
          lyingMin: 0,
          postureChanges: 0,
          tempAvg: null,
          humAvg: null,
          minutesWithData: 0,
        });
        continue;
      }

      let litres = (litresPerDay * WATER_BY_HOUR[hour]) / WATER_BY_HOUR_TOTAL;
      litres *= 0.85 + 0.3 * random("water");
      // This sow drinks 6 % less every day during the last 9 days.
      if (problem === "water" && daysAgo < 9) litres *= 1 - 0.06 * (9 - daysAgo);

      const feeding = WATER_BY_HOUR[hour] >= 8;
      const lyingShare = (feeding ? 0.35 : 0.8) + 0.18 * random("lying");
      const restless = problem === "crush" && daysAgo < 2 ? 3 : 0;
      const sensorError = problem === "sensor" && time >= start;
      const climate = this.climate(sow, time);
      rows.push({
        hourStart,
        waterL: litres * part,
        lyingMin: 60 * lyingShare * part,
        postureChanges: Math.floor((random("changes") * (feeding ? 5 : 3) + restless) * part),
        tempAvg: sensorError ? null : climate.tempC,
        humAvg: sensorError ? null : climate.humidity,
        minutesWithData: 60 * part,
      });
    }
    return rows;
  }

  async getAlarms(sow, days) {
    const now = this.clock().getTime();
    const { problem } = SCENARIOS[sow.sowId];
    const alarms = [];
    const add = (type, start, end, attendedBy) =>
      alarms.push({
        id: `${sow.sowId}-${start}`,
        deviceId: sow.deviceId,
        type,
        start: new Date(start).toISOString(),
        end: end === null ? null : new Date(end).toISOString(),
        attendedBy,
        attendedAt: attendedBy ? new Date(start + 4 * 60000).toISOString() : null,
      });

    if (problem !== "none") add(problem, this.problemStart(sow), null, null);

    // Old alarms, already finished: on about one day out of ten.
    const thisHour = Math.floor(now / HOUR_MS) * HOUR_MS;
    const { hour } = farmTime(now);
    for (let daysAgo = 1; daysAgo < days; daysAgo++) {
      const day = lastDays(now, daysAgo + 1)[0];
      const random = fakeRandom(`${sow.sowId} alarm ${day}`);
      const noon = thisHour - (daysAgo * 24 + hour - 12) * HOUR_MS;
      if (problem === "none" && daysAgo === 9) {
        add("offline", noon + 2 * HOUR_MS, noon + 5 * HOUR_MS, null); // the gap in getHourly
      } else if (random < 0.1) {
        const start = noon + Math.floor(random * 3000) * 60000;
        const attended = random < 0.07;
        add("crush", start, start + 9 * 60000, attended ? "Worker (simulated)" : null);
      }
    }
    return alarms;
  }

  // EXAMPLE of what the AI model will answer. There is no model here: the texts
  // come from the case of each sow and from the 7-day comparison.
  async getPredictions(sow) {
    const now = this.clock();
    const { problem } = SCENARIOS[sow.sowId];
    const rows = withFarmTime(await this.getHourly(sow, 38));
    const water = compareWater(rows, now);
    const result = {
      status: "example",
      model: null, // name, version and training data: not known yet
      runAt: null,
      readingsAnalysed: null,
      waterAnomaly: null,
      healthRisk: null,
      crushingRisk: null,
      waterBand: this.exampleBand(rows, now),
    };
    if (problem === "offline") return result; // no recent data, so no results

    const percent = water.percent === null ? null : Math.round(water.percent);
    let explanation = "Too early today to compare with her 7-day average";
    if (percent !== null) {
      const side = percent < 0 ? "below" : "above";
      explanation = `Water intake ${Math.abs(percent)}% ${side} her 7-day average`;
      if (percent === 0) explanation = "Water intake equal to her 7-day average";
    }
    result.waterAnomaly = { anomalous: water.drop, deviationPercent: percent, explanation };
    result.healthRisk = { level: "low", factors: ["Water intake close to her normal"] };
    result.crushingRisk = { level: "low", factors: ["Few posture changes"] };

    if (problem === "water") {
      result.healthRisk = {
        level: "high",
        factors: ["Drinks less every day for 9 days", "No change in room temperature"],
      };
    }
    if (problem === "crush") {
      result.crushingRisk = {
        level: "high",
        factors: ["More posture changes than usual for 2 days", "Crushing alarm today"],
      };
    }
    if (problem === "sensor") {
      result.healthRisk = {
        level: "medium",
        factors: ["Temperature and humidity missing, less certain"],
      };
    }
    return result;
  }

  // Example band: WATER_DROP_PERCENT around the average of the 7 days before.
  exampleBand(rows, now) {
    const totals = dailyTotals(rows, lastDays(now, 38), now);
    return totals.slice(7).map((total, i) => {
      const before = totals.slice(i, i + 7).filter((t) => t.litres !== null && !t.partial);
      const normal = average(before.map((t) => t.litres));
      const low = normal * (1 - WATER_DROP_PERCENT / 100);
      const high = normal * (1 + WATER_DROP_PERCENT / 100);
      const complete = total.litres !== null && !total.partial;
      return {
        day: total.day,
        low,
        high,
        anomalous: complete && (total.litres < low || total.litres > high),
      };
    });
  }
}

// ---------------------------------------------------------------- Cloud API

class ApiSource {
  constructor(apiUrl) {
    this.apiUrl = apiUrl;
  }

  async get(path, params = {}) {
    const response = await fetch(`${this.apiUrl}${path}?${new URLSearchParams(params)}`);
    if (!response.ok) throw new Error(`The API answered ${response.status} to ${path}`);
    return response.json();
  }

  // Parameters for "this node, from some time ago until now".
  range(sow, ms) {
    const now = Date.now();
    return {
      deviceId: sow.deviceId,
      from: new Date(now - ms).toISOString(),
      to: new Date(now).toISOString(),
    };
  }

  getSows() {
    return this.get("/sows");
  }

  getReadings(sow, minutes) {
    return this.get("/readings", this.range(sow, minutes * 60000));
  }

  getHourly(sow, days) {
    return this.get("/stats/hourly", this.range(sow, days * 24 * HOUR_MS));
  }

  getAlarms(sow, days) {
    return this.get("/alarms", this.range(sow, days * 24 * HOUR_MS));
  }

  // The API can work while the model does not. Then we say so: we never go
  // back to the example results.
  async getPredictions(sow) {
    try {
      const answer = await this.get("/predictions", { deviceId: sow.deviceId });
      return { ...answer, status: "model" };
    } catch (error) {
      return { status: "unavailable" };
    }
  }
}

// ---------------------------------------------------------------- Which one to use

const mockSource = new MockSource();
const apiSource = new ApiSource(typeof CONFIG === "undefined" ? "" : CONFIG.apiUrl);

function usingApi() {
  return apiSource.apiUrl !== "";
}

// With the API, the real sow comes from the cloud and the others stay simulated.
function isSimulated(sow) {
  return sow.simulated || !usingApi();
}

function sourceFor(sow) {
  // node-fake is the app without the board. It is simulated but it comes from the cloud
  if (sow.deviceId === "node-fake") return apiSource;
  return isSimulated(sow) ? mockSource : apiSource;
}

async function loadSows() {
  if (!usingApi()) return mockSource.getSows();
  const fromApi = await apiSource.getSows();
  return [...fromApi, ...SIMULATED_SOWS.filter((sow) => sow.simulated)];
}

// Everything the pages need about one sow. If something fails, "error" says
// why and the other sows are still shown.
async function loadSowData(sow, days) {
  const source = sourceFor(sow);
  try {
    const [readings, hourly, alarms, predictions] = await Promise.all([
      source.getReadings(sow, 10),
      source.getHourly(sow, days),
      source.getAlarms(sow, days),
      source.getPredictions(sow),
    ]);
    const now = new Date();
    const rows = withFarmTime(hourly);
    return {
      sow,
      readings,
      latest: readings.length > 0 ? readings[readings.length - 1] : null,
      rows,
      alarms: sortAlarms(alarms),
      activeAlarms: sortAlarms(alarms.filter((alarm) => alarm.end === null)),
      predictions,
      water: compareWater(rows, now),
      error: null,
    };
  } catch (error) {
    return { sow, error: error.message };
  }
}

if (typeof module !== "undefined") {
  module.exports = { MockSource, SIMULATED_SOWS };
}
