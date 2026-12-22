// Pieces of the interface shared by the worker, vet and admin pages.

// Creates an HTML element: el("p", { className: "soft" }, "text", otherElement)
// Texts are added as text, never as HTML, so data from the server is safe.
function el(tag, properties = {}, ...children) {
  const element = Object.assign(document.createElement(tag), properties);
  element.append(...children);
  return element;
}

// Replaces everything inside the element with that id.
function fill(id, ...children) {
  document.getElementById(id).replaceChildren(...children);
}

// Same as fill(), for lists of <details> that are drawn again on every refresh:
// what the user had open (and the keyboard focus) stays as it was.
// Each <details> needs an id.
function fillKeepingOpen(id, ...children) {
  const list = document.getElementById(id);
  const open = [...list.querySelectorAll("details[open]")].map((details) => details.id);
  const focused = list.contains(document.activeElement)
    ? document.activeElement.closest("details")?.id
    : undefined;
  list.replaceChildren(...children);
  for (const details of list.querySelectorAll("details")) {
    details.open = open.includes(details.id);
    if (details.id === focused) details.querySelector("summary").focus();
  }
}

// The "Open all" and "Close all" buttons of the vet and admin pages.
function setupToggleAll() {
  const setAll = (open) => {
    for (const details of document.querySelectorAll("main details")) details.open = open;
  };
  document.getElementById("open-all").addEventListener("click", () => setAll(true));
  document.getElementById("close-all").addEventListener("click", () => setAll(false));
}

// ---------------------------------------------------------------- Header

function renderHeader(currentPage) {
  const roles = [
    ["worker.html", "Worker"],
    ["vet.html", "Veterinarian"],
    ["admin.html", "Admin"],
  ];
  const links = roles.map(([page, name]) => {
    const link = el("a", { href: page }, name);
    if (page === currentPage) link.setAttribute("aria-current", "page");
    return link;
  });
  const badge = usingApi() ? "sow-01: cloud data. Others: simulated" : "Simulated data";
  document.querySelector(".top").append(
    el(
      "div",
      { className: "top-inner" },
      el("a", { className: "brand", href: "index.html" }, "SowGuard"),
      el("nav", { className: "roles", ariaLabel: "Role" }, ...links),
      el("span", { className: "data-badge" }, badge)
    )
  );
}

function showPageError(message) {
  const box = document.getElementById("page-error");
  box.hidden = message === "";
  box.textContent = message;
}

// Loads all the sows and draws the page. Repeats it every "seconds".
function startPage(days, seconds, render) {
  async function refresh() {
    try {
      const sows = await loadSows();
      const farm = await Promise.all(sows.map((sow) => loadSowData(sow, days)));
      showPageError("");
      render(farm);
    } catch (error) {
      console.error(error);
      showPageError(`Could not load the data. ${error.message}`);
    }
  }
  refresh();
  setInterval(refresh, seconds * 1000);
}

// ---------------------------------------------------------------- Labels

function sowTag(sow) {
  let text = "Simulated";
  if (!sow.simulated) text = isSimulated(sow) ? "Real node, simulated for now" : "Real node";
  return el("span", { className: "tag" }, text);
}

function aiTag() {
  return el("span", { className: "tag ai" }, "Cloud AI");
}

// kind: ok, medium, warn, crush or none (see .state in style.css)
function state(kind, text) {
  return el("span", { className: `state ${kind}` }, text);
}

const ALARM_NAMES = {
  crush: "Possible crushing",
  water: "Drinking less than her normal",
  sensor: "Temperature sensor error",
  offline: "Node disconnected",
};

function alarmName(alarm) {
  return ALARM_NAMES[alarm.type] || alarm.type;
}

// The most important active alarm of a sow, as one label.
function sowState(data) {
  if (data.error) return state("warn", "Could not load");
  const [first] = data.activeAlarms;
  if (!first) return state("ok", "Normal");
  return state(first.type === "crush" ? "crush" : "warn", alarmName(first));
}

// A real disabled button that says why it does not work.
function backendButton(label) {
  return el(
    "button",
    { type: "button", disabled: true },
    label,
    el("small", {}, "Available when the backend is connected")
  );
}

// ---------------------------------------------------------------- Numbers

function litresText(litres) {
  return litres === null ? "No data" : `${litres.toFixed(1)} L`;
}

// "34% below her normal at this time"
function waterCompareText(water) {
  if (water.today === null) return "No data today";
  if (water.percent === null) return "Too early to compare";
  const percent = Math.round(water.percent);
  if (percent === 0) return "Same as her normal at this time";
  return `${Math.abs(percent)}% ${percent < 0 ? "below" : "above"} her normal at this time`;
}

function dateTimeText(iso) {
  return new Date(iso).toLocaleString("en-GB", {
    timeZone: FARM_TIME_ZONE,
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

// "2027-01-07" -> "7 Jan"
function dayText(day) {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

// ---------------------------------------------------------------- Cloud AI

function riskLabel(risk) {
  if (!risk) return state("none", "Not available");
  if (risk.level === "high") return state("warn", "High");
  if (risk.level === "medium") return state("medium", "Medium");
  return state("ok", "Low");
}

function anomalyLabel(anomaly) {
  if (!anomaly) return state("none", "Not available");
  return anomaly.anomalous ? state("warn", "Anomaly") : state("ok", "Normal");
}

// Says if the results are examples, real, or missing.
function aiNotice(predictions) {
  if (predictions.status === "example") return "Example output: AI model not connected yet";
  if (predictions.status === "unavailable") {
    return "The AI model is not answering. The sensor data is not affected.";
  }
  return `Last run ${dateTimeText(predictions.runAt)}.`;
}

// The three results of one sow with their explanation.
function aiResults(predictions) {
  const { waterAnomaly, healthRisk, crushingRisk } = predictions;
  const line = (name, label, texts) =>
    el(
      "div",
      { className: "ai-result" },
      el("h3", {}, name),
      label,
      el("ul", { className: "small" }, ...texts.map((text) => el("li", {}, text)))
    );
  const missing = ["Not enough recent data"];
  return el(
    "div",
    { className: "ai-results" },
    line("Water anomaly", anomalyLabel(waterAnomaly), waterAnomaly ? [waterAnomaly.explanation] : missing),
    line("Health risk", riskLabel(healthRisk), healthRisk ? healthRisk.factors : missing),
    line("Crushing risk", riskLabel(crushingRisk), crushingRisk ? crushingRisk.factors : missing)
  );
}
