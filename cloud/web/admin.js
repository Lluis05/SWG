// Admin page. Question it answers: how is the farm, and is the system working?

const HISTORY_DAYS = 38; // 30 days on the AI chart + 7 before for the averages
const REFRESH_SECONDS = 30;

const NOT_YET = "Not available yet";
const aiSowSelect = document.getElementById("ai-sow");
let farm = []; // last data loaded, one item per sow

function render(newFarm) {
  farm = newFarm;
  const loaded = farm.filter((data) => !data.error);
  renderSummary(loaded);
  fill("sows", ...farm.map(sowRow));
  fill("nodes", ...farm.map(nodeRow));
  drawWaterBySow("chart-sows", farm);
  renderAi(loaded);
  renderHints(loaded);
}

// The short text beside each title: what you would see if you open it.
function renderHints(loaded) {
  const withAlarm = loaded.filter((data) => data.activeAlarms.length > 0).length;
  const offline = loaded.filter((data) => !isConnected(data.latest, new Date())).length;
  const litres = loaded.map((data) => data.water.today).filter((value) => value !== null);
  const total = litres.reduce((a, b) => a + b, 0);
  const isExample = loaded.some((data) => data.predictions.status === "example");
  fill("hint-sows", withAlarm === 0 ? "No active alarms" : `${withAlarm} with an active alarm`);
  fill("hint-ai", `${loaded.filter(hasHighRisk).length} at high risk${isExample ? " (example)" : ""}`);
  fill("hint-water", litres.length === 0 ? "No data" : `${total.toFixed(0)} L in total`);
  fill("hint-nodes", offline === 0 ? "All connected" : `${offline} disconnected`);
}

// ---------------------------------------------------------------- Farm

function hasHighRisk({ predictions }) {
  return predictions.healthRisk?.level === "high" || predictions.crushingRisk?.level === "high";
}

function renderSummary(loaded) {
  const now = new Date();
  const connected = loaded.filter((data) => isConnected(data.latest, now)).length;
  const alarms = loaded.flatMap((data) => data.activeAlarms);
  const crushing = alarms.filter((alarm) => alarm.type === "crush").length;
  const withAi = loaded.filter((data) => data.predictions.status !== "unavailable");
  const isExample = withAi.some((data) => data.predictions.status === "example");

  const figure = (name, value, note, className = "") =>
    el("div", { className }, el("dt", {}, name), el("dd", {}, String(value)), el("dd", { className: "small" }, note));
  fill(
    "summary",
    figure("Sows monitored", farm.length, `${farm.filter((d) => d.sow.simulated).length} always simulated`),
    figure(
      "Active alarms",
      alarms.length,
      crushing > 0 ? state("crush", `${crushing} possible crushing`) : "No crushing alarms"
    ),
    figure("Nodes connected", `${connected} of ${farm.length}`, "Reading in the last minute"),
    figure(
      "High risk sows",
      withAi.length > 0 ? withAi.filter(hasHighRisk).length : "–",
      el("span", {}, aiTag(), isExample ? " Example output" : "")
    )
  );
}

function sowRow(data) {
  const { sow } = data;
  const link = el("a", { href: `vet.html?sow=${encodeURIComponent(sow.sowId)}` }, sow.sowId);
  const name = el("td", {}, el("strong", {}, link), " ", sowTag(sow));
  if (data.error) {
    return el("tr", {}, name, el("td", {}, sowState(data)), el("td", { colSpan: 4 }, data.error));
  }
  const { waterAnomaly, healthRisk, crushingRisk } = data.predictions;
  const crushed = data.activeAlarms.some((alarm) => alarm.type === "crush");
  return el(
    "tr",
    { className: crushed ? "crushed" : "" },
    name,
    el("td", {}, sowState(data)),
    el(
      "td",
      {},
      litresText(data.water.today),
      data.water.today === null ? "" : el("div", { className: "small soft" }, waterCompareText(data.water))
    ),
    el("td", { className: "ai-cell" }, anomalyLabel(waterAnomaly)),
    el("td", { className: "ai-cell" }, riskLabel(healthRisk)),
    el("td", { className: "ai-cell" }, riskLabel(crushingRisk))
  );
}

// ---------------------------------------------------------------- Nodes

function nodeRow(data) {
  const { sow, latest } = data;
  const name = [el("td", {}, sow.deviceId), el("td", {}, sow.sowId, " ", sowTag(sow))];
  if (data.error) return el("tr", {}, ...name, el("td", { colSpan: 3 }, data.error));

  const connected = isConnected(latest, new Date());
  const offline = data.activeAlarms.find((alarm) => alarm.type === "offline");
  let last = "None in the last 10 minutes";
  if (latest) last = `${durationText(Date.now() - new Date(latest.receivedAt))} ago`;
  else if (offline) last = dateTimeText(offline.start);

  const packets = packetStats(data.readings.map((reading) => reading.seq));
  const lost =
    packets.lossPercent === null
      ? "No data"
      : `${packets.lossPercent.toFixed(1)}% (${packets.lost} of ${packets.received + packets.lost})`;
  return el(
    "tr",
    {},
    ...name,
    el("td", {}, connected ? state("ok", "Connected") : state("warn", "Disconnected")),
    el("td", {}, last),
    el("td", {}, lost)
  );
}

// Copied by hand from firmware/src/main.c: the web cannot read them.
function renderThresholds() {
  const rules = [
    ["Low water flow", "below 200 mL/min", "Node firmware"],
    ["Lying down", "tilt over 60°", "Node firmware"],
    ["Crushing alarm", "loud, high sound within 30 s of lying down", "Node firmware"],
    ["Drinking less than her normal", `${WATER_DROP_PERCENT}% below 7-day average (demo value)`, "Cloud and web"],
    ["Node disconnected", "no reading for 1 minute", "Cloud and web"],
  ];
  fill("thresholds", ...rules.map((rule) => el("tr", {}, ...rule.map((text) => el("td", {}, text)))));
}

// ---------------------------------------------------------------- Cloud AI

function renderAi(loaded) {
  // Facts about the model: the first sow that has an answer.
  // With the API on, only the real sow comes from the model.
  const real = loaded.find((data) => !data.sow.simulated);
  const source = real || loaded[0];
  if (!source) {
    fill("ai-notice", "No data loaded.");
    return;
  }
  const { predictions } = source;
  const examples = loaded.filter((data) => data.predictions.status === "example").length;
  const mixed = predictions.status !== "example" && examples > 0;
  const notice = aiNotice(predictions) + (mixed ? " Simulated sows show example output." : "");
  fill("ai-notice", notice);
  fill("table-notice", `Cloud AI columns: ${notice}. Estimate, not a diagnosis.`.replace("..", "."));

  const { model } = predictions;
  const fact = (name, value) => el("div", {}, el("dt", {}, name), el("dd", {}, value ?? NOT_YET));
  const analysed = predictions.readingsAnalysed;
  fill(
    "model",
    fact("Model", model?.name),
    fact("Version", model?.version),
    fact("Trained with", model?.trainedWith),
    fact("Last run", predictions.runAt ? dateTimeText(predictions.runAt) : null),
    fact("Readings analysed", analysed == null ? null : analysed.toLocaleString("en-GB"))
  );

  fill("ai-list", ...loaded.map(aiRow));
  if (aiSowSelect.options.length === 0) {
    aiSowSelect.append(...farm.map(({ sow }) => el("option", { value: sow.sowId }, sow.sowId)));
    // Start with a sow that has something to show.
    const anomaly = loaded.find((data) => data.predictions.waterAnomaly?.anomalous);
    if (anomaly) aiSowSelect.value = anomaly.sow.sowId;
  }
  drawAiChart();
}

function aiRow({ sow, predictions }) {
  const available = predictions.status !== "unavailable";
  const example = predictions.status === "example" ? "Example output" : "";
  return el(
    "div",
    { className: "ai-row" },
    el("div", {}, el("h3", {}, sow.sowId), sowTag(sow), el("p", { className: "small" }, example)),
    available ? aiResults(predictions) : el("p", {}, aiNotice(predictions))
  );
}

function drawAiChart() {
  const data = farm.find((item) => item.sow.sowId === aiSowSelect.value);
  if (!data || data.error) return;
  const totals = dailyTotals(data.rows, lastDays(new Date(), 30), new Date());
  drawWaterBand("chart-ai", totals, data.predictions.waterBand ?? []);
}

aiSowSelect.addEventListener("change", drawAiChart);

setupToggleAll();
renderHeader("admin.html");
renderThresholds();
startPage(HISTORY_DAYS, REFRESH_SECONDS, render);
