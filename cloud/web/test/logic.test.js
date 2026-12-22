// Run with "node --test" from cloud/web/.
const test = require("node:test");
const assert = require("node:assert");
const logic = require("../logic.js");
Object.assign(globalThis, logic); // sources.js uses these functions as globals
const { MockSource, SIMULATED_SOWS } = require("../sources.js");

const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`);
const reading = (values) => ({
  waterMlMin: 0,
  lying: false,
  tempC: 22,
  humidity: 50,
  sensorError: false,
  ...values,
});

// Hourly rows for some farm days: 1 litre per hour, 30 minutes lying.
function hoursOf(days, change = {}) {
  const rows = [];
  for (const day of days) {
    for (let hour = 0; hour < 24; hour++) {
      rows.push({ day, hour, waterL: 1, lyingMin: 30, postureChanges: 2, tempAvg: 22, humAvg: 50, minutesWithData: 60, ...change });
    }
  }
  return rows;
}

const NOW = new Date("2027-01-07T11:30:00Z"); // 12:30 at the farm

test("litres from the flow: 1 minute at 600 mL/min is 0.6 L", () => {
  close(litresFromReadings(Array(30).fill(reading({ waterMlMin: 600 }))), 0.6);
  assert.strictEqual(litresFromReadings([]), 0);
});

test("time lying: 900 readings of 2 s are 30 minutes", () => {
  const readings = [...Array(900).fill(reading({ lying: true })), ...Array(900).fill(reading())];
  close(minutesLying(readings), 30);
});

test("hours lying per day", () => {
  const [day] = dailyTotals(hoursOf(["2027-01-06"]), ["2027-01-06"], NOW);
  close(day.lyingHours, 12);
  close(day.changesPerHour, 2);
  assert.strictEqual(day.partial, false);
});

test("posture changes: only when the value is different from the one before", () => {
  const list = [false, true, true, false, false, true].map((lying) => reading({ lying }));
  assert.strictEqual(postureChanges(list), 3);
  assert.strictEqual(postureChanges([]), 0);
});

test("summary of an hour ignores temperature and humidity on sensor error", () => {
  const hour = summarizeHour([reading({ tempC: 20 }), reading({ tempC: 0, sensorError: true })]);
  assert.strictEqual(hour.tempAvg, 20);
  assert.strictEqual(summarizeHour([reading({ sensorError: true })]).tempAvg, null);
});

test("packets lost: gap, wrap-around and board restart", () => {
  assert.strictEqual(packetStats([1, 2, 5]).lost, 2);
  assert.strictEqual(packetStats([65534, 65535, 0, 1]).lost, 0);
  assert.strictEqual(packetStats([65535, 1]).lost, 1);
  assert.strictEqual(packetStats([5000, 0, 1]).lost, 0); // restart
  assert.strictEqual(packetStats([1, 2, 4]).lossPercent, 25);
  assert.strictEqual(packetStats([]).lossPercent, null);
});

test("farm time: Madrid is UTC+1 in winter and UTC+2 in summer", () => {
  assert.deepStrictEqual(farmTime("2027-01-06T23:30:00Z"), { day: "2027-01-07", hour: 0, minute: 30 });
  assert.strictEqual(farmTime("2027-07-01T10:00:00Z").hour, 12);
  assert.deepStrictEqual(lastDays(new Date("2027-01-01T12:00:00Z"), 2), ["2026-12-31", "2027-01-01"]);
});

test("today is compared until the same time, not with whole days", () => {
  const days = lastDays(NOW, 8);
  const today = hoursOf([days[7]]).filter((row) => row.hour <= 12);
  today[12] = { ...today[12], waterL: 0.5, minutesWithData: 30 }; // 12:00 to 12:30
  const water = compareWater([...hoursOf(days.slice(0, 7)), ...today], NOW);
  close(water.today, 12.5);
  close(water.normal, 12.5); // not 24
  close(water.percent, 0);
  assert.strictEqual(water.drop, false);
});

test("a day with missing hours is left out of the comparison", () => {
  const days = lastDays(NOW, 8);
  const rows = hoursOf(days.slice(0, 7));
  for (const row of rows) {
    if (row.day === days[0] && row.hour < 6) Object.assign(row, { waterL: 0, minutesWithData: 0 });
  }
  const water = compareWater(rows, NOW);
  assert.strictEqual(water.daysUsed, 6);
  close(water.normal, 12.5);
  assert.strictEqual(water.today, null); // no data today: null, never 0
  assert.strictEqual(water.percent, null);
});

test("an hour without data is 'none', an hour without drinking is 0", () => {
  const day = "2027-01-06";
  const rows = hoursOf([day], { waterL: 0 });
  rows[3].minutesWithData = 0;
  rows[4].minutesWithData = 10;
  const [line] = waterGrid(rows, [day], NOW);
  assert.strictEqual(line.cells[2], 0);
  assert.strictEqual(line.cells[3], "none");
  assert.strictEqual(line.cells[4], "none");
  assert.strictEqual(dailyTotals([], [day], NOW)[0].litres, null);
  assert.strictEqual(waterGrid([], ["2027-01-07"], NOW)[0].cells[13], "future");
});

test("crushing alarms go first", () => {
  const sorted = sortAlarms([
    { type: "water", start: "2027-01-07T11:00:00Z" },
    { type: "crush", start: "2027-01-07T09:00:00Z" },
  ]);
  assert.strictEqual(sorted[0].type, "crush");
});

test("the CSV marks simulated data and leaves missing values empty", () => {
  const row = {
    hourStart: "2027-01-06T10:00:00.000Z", day: "2027-01-06", hour: 11,
    waterL: 0, lyingMin: 0, postureChanges: 0, tempAvg: null, humAvg: null, minutesWithData: 0,
  };
  const line = toCsv({ sowId: "sow-05", deviceId: "node-05" }, [row], true).split("\n")[1];
  assert.strictEqual(line, "sow-05,node-05,simulated,2027-01-06T10:00:00.000Z,2027-01-06,11,,,,,,0");
});

// The five cases must be visible at any time of the day of the demo.
for (const time of ["2027-01-07T07:10:00Z", "2027-01-07T11:30:00Z", "2027-01-07T21:55:00Z"]) {
  test(`simulated cases at ${time}`, async () => {
    const now = new Date(time);
    const source = new MockSource(() => now);
    const active = {};
    const water = {};
    for (const sow of SIMULATED_SOWS) {
      const alarms = await source.getAlarms(sow, 30);
      active[sow.sowId] = alarms.filter((a) => a.end === null).map((a) => a.type);
      water[sow.sowId] = compareWater(withFarmTime(await source.getHourly(sow, 30)), now);
      assert.deepStrictEqual(await source.getHourly(sow, 2), await source.getHourly(sow, 2));
    }
    assert.deepStrictEqual(active, {
      "sow-01": [], "sow-02": ["crush"], "sow-03": ["water"], "sow-04": ["sensor"], "sow-05": ["offline"],
    });
    assert.deepStrictEqual(Object.values(water).map((w) => w.drop), [false, false, true, false, false]);
    assert.strictEqual(water["sow-05"].today, null);
    assert.deepStrictEqual(await source.getReadings(SIMULATED_SOWS[4], 10), []);
  });
}
