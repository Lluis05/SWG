// Veterinarian page. Question it answers: how is this sow evolving, and is she
// moving away from her own normal?

const HISTORY_DAYS = 38; // 30 days on screen + 7 before for the averages
const REFRESH_SECONDS = 60;

const sowSelect = document.getElementById("sow");
const periodSelect = document.getElementById("period");
let farm = []; // last data loaded, one item per sow

function selected() {
  return farm.find((data) => data.sow.sowId === sowSelect.value);
}

function visibleDays() {
  return lastDays(new Date(), Number(periodSelect.value));
}

// First load: fill the selector. The admin page links here with ?sow=sow-03.
function fillSelector() {
  const asked = new URLSearchParams(location.search).get("sow");
  sowSelect.append(...farm.map(({ sow }) => el("option", { value: sow.sowId }, sow.sowId)));
  if (farm.some(({ sow }) => sow.sowId === asked)) sowSelect.value = asked;
}

function render(newFarm) {
  farm = newFarm;
  if (sowSelect.options.length === 0) fillSelector();
  renderSow();
}

function renderSow() {
  const data = selected();
  const content = document.getElementById("content");
  content.hidden = !data || data.error !== null;
  document.getElementById("export").disabled = content.hidden;
  showPageError(data?.error ? `Could not load ${data.sow.sowId}. ${data.error}` : "");
  if (content.hidden) return;

  const now = new Date();
  const days = visibleDays();
  const totals = dailyTotals(data.rows, days, now);

  renderRecord(data);
  renderWaterToday(data, now);
  renderAi(data.predictions);
  renderDaysNote(totals);
  renderHeatMap(waterGrid(data.rows, days, now));
  const alarms = data.alarms.filter((a) => a.end === null || days.includes(farmTime(a.start).day));
  renderAlarms(alarms);
  renderHints(data, totals, alarms);

  drawDailyBars("chart-water", "Water", "litres", totals, "litres");
  drawDailyBars("chart-lying", "Lying", "hours", totals, "lyingHours");
  drawDailyBars("chart-changes", "Posture changes", "changes per hour", totals, "changesPerHour");
  drawDailyLine("chart-temp", "Temperature", "°C", totals, "tempAvg", { suggestedMin: 15, suggestedMax: 30 });
  drawDailyLine("chart-hum", "Humidity", "%", totals, "humAvg", { suggestedMin: 30, suggestedMax: 80 });
}

// The short text beside each title: what you would see if you open it.
function renderHints(data, totals, alarms) {
  const { predictions, sow, water } = data;
  // Average of the complete days of the period, for example "24.1 L per day".
  const complete = totals.filter((total) => !total.partial);
  const mean = (field, decimals, unit) => {
    const value = averageOf(complete, field);
    return value === null ? "No data" : `Average ${value.toFixed(decimals)} ${unit}`;
  };
  let ai = "Not available";
  if (predictions.healthRisk) {
    ai = `Health risk ${predictions.healthRisk.level}, crushing risk ${predictions.crushingRisk?.level ?? "not available"}`;
  }
  if (predictions.status === "example") ai += " (example)";

  fill("hint-today", waterCompareText(water));
  fill("hint-ai", ai);
  fill("hint-record", sow.deviceId);
  fill("hint-water", mean("litres", 1, "L per day"));
  fill("hint-heat", `${totals.length} days`);
  fill("hint-lying", mean("lyingHours", 1, "h per day"));
  fill("hint-changes", mean("changesPerHour", 1, "per hour"));
  fill("hint-temp", mean("tempAvg", 1, "°C"));
  fill("hint-hum", mean("humAvg", 0, "%"));
  fill("hint-alarms", alarms.length === 0 ? "None in this period" : `${alarms.length} in this period`);
}

function renderRecord(data) {
  const { sow } = data;
  fill("sow-title", el("h1", {}, sow.sowId), sowState(data), sowTag(sow));
  const item = (name, value) => el("div", {}, el("dt", {}, name), el("dd", {}, value));
  fill(
    "record",
    item("Node", sow.deviceId),
    item("Notes", "Not available yet"),
    item("Diagnosis", "Not available yet"),
    item("Treatment", "Not available yet")
  );
  fill("record-edit", backendButton("Edit record"));
}

function renderWaterToday(data, now) {
  const { water } = data;
  const verdict = document.getElementById("water-verdict");
  verdict.textContent = waterCompareText(water);
  verdict.classList.toggle("warn", water.drop);
  verdict.classList.toggle("ok", water.percent !== null && !water.drop);

  let detail = "There are not enough readings today to compare.";
  if (water.today !== null && water.normal !== null) {
    detail =
      `${litresText(water.today)} today, ${litresText(water.normal)} on average ` +
      `at the same time (${water.daysUsed} of the last 7 days had enough data).`;
  }
  document.getElementById("water-detail").textContent = detail;
  drawTodayAgainstNormal("chart-today", data.rows, now);
}

function renderAi(predictions) {
  fill("ai-notice", aiNotice(predictions));
  const available = predictions.status !== "unavailable";
  fill("ai-results", available ? aiResults(predictions) : "");
}

function renderDaysNote(totals) {
  const missing = totals.filter((total) => total.litres === null).map((total) => dayText(total.day));
  const note = "Lighter bar: today so far, or a day with missing hours.";
  fill("days-note", missing.length > 0 ? `${note} No data: ${missing.join(", ")}.` : note);
}

// A table with one row per day and one cell per hour. More water = darker.
function renderHeatMap(grid) {
  const litres = grid.flatMap((line) => line.cells).filter((cell) => typeof cell === "number");
  const max = Math.max(0.1, ...litres);

  const cellFor = (day, value, hour) => {
    const td = el("td");
    let text = "";
    if (value === "none") {
      text = "No data";
      td.className = "none";
      td.textContent = "–";
    } else if (value !== "future") {
      text = `${value.toFixed(2)} L`;
      td.style.background = heatColor(value / max);
    }
    if (text) {
      td.title = `${dayText(day)}, ${hour}:00 to ${hour + 1}:00: ${text}`;
      td.ariaLabel = td.title;
    }
    return td;
  };

  const hours = [...Array(24).keys()];
  const header = el("tr", {}, el("th"), ...hours.map((h) => el("th", {}, h % 3 === 0 ? String(h) : "")));
  const lines = grid.map(({ day, cells }) =>
    el("tr", {}, el("th", {}, dayText(day)), ...cells.map((value, hour) => cellFor(day, value, hour)))
  );
  fill("heat", header, ...lines);

  const swatch = (share) => {
    const box = el("i");
    box.style.background = heatColor(share);
    return box;
  };
  fill("heat-legend", "0 L ", ...[0, 0.25, 0.5, 0.75, 1].map(swatch), ` ${max.toFixed(1)} L per hour. – No data`);
}

// share goes from 0 (light) to 1 (the green of the app).
function heatColor(share) {
  return `color-mix(in srgb, #2f5d50 ${Math.round(share * 100)}%, #e9efe6)`;
}

function renderAlarms(alarms) {
  if (alarms.length === 0) {
    fill("alarms", el("tr", {}, el("td", { colSpan: 4 }, "No alarms in this period.")));
    return;
  }
  const line = (alarm) => {
    const end = alarm.end === null ? new Date() : new Date(alarm.end);
    const duration = durationText(end - new Date(alarm.start));
    return el(
      "tr",
      {},
      el("td", {}, alarmName(alarm)),
      el("td", {}, dateTimeText(alarm.start)),
      el("td", {}, alarm.end === null ? `${duration}, still active` : duration),
      el("td", {}, alarm.attendedBy ? `${alarm.attendedBy}, ${dateTimeText(alarm.attendedAt)}` : "No")
    );
  };
  // Here the order is by date only.
  const byDate = [...alarms].sort((a, b) => new Date(b.start) - new Date(a.start));
  fill("alarms", ...byDate.map(line));
}

// Creates the file in the browser and downloads it.
function exportCsv() {
  const { sow, rows } = selected();
  const days = visibleDays();
  const visible = rows.filter((row) => days.includes(row.day));
  const simulated = isSimulated(sow);
  const file = new Blob([toCsv(sow, visible, simulated)], { type: "text/csv" });
  const name = `sowguard_${sow.sowId}_${days[0]}_${days[days.length - 1]}`;
  const link = el("a", {
    href: URL.createObjectURL(file),
    download: `${name}${simulated ? "_SIMULATED" : ""}.csv`,
  });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

sowSelect.addEventListener("change", renderSow);
periodSelect.addEventListener("change", renderSow);
document.getElementById("export").addEventListener("click", exportCsv);

setupToggleAll();
renderHeader("vet.html");
startPage(HISTORY_DAYS, REFRESH_SECONDS, render);
