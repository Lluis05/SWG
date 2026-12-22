// Worker page. Question it answers: is there a sow I have to check now?

const HISTORY_DAYS = 9; // enough for the 7-day comparison
const REFRESH_SECONDS = 10;

function render(farm) {
  // One item per active alarm: { data, alarm }
  const active = farm
    .filter((data) => !data.error)
    .flatMap((data) => data.activeAlarms.map((alarm) => ({ data, alarm })));
  // sortAlarms puts crushing first. Then we find the sow of each alarm.
  const sorted = sortAlarms(active.map((item) => item.alarm)).map((alarm) =>
    active.find((item) => item.alarm === alarm)
  );

  const failed = farm.filter((data) => data.error).length;
  document.getElementById("headline").textContent = headline(sorted, failed);
  fill("alarms", ...sorted.map(alarmBlock));
  fill("sows", ...farm.map(sowBlock));
}

function headline(active, failed) {
  const crushed = active.filter((item) => item.alarm.type === "crush");
  if (crushed.length > 0) {
    return `Go to ${crushed.map((item) => item.data.sow.sowId).join(", ")} now`;
  }
  if (active.length > 0) return "No crushing alarms. Some sows to check today.";
  if (failed > 0) return "Some sows could not be loaded";
  return "No active alarms. All sows are fine.";
}

// What to do, in one line.
function alarmDetail({ data, alarm }) {
  if (alarm.type === "crush") return "She lay down and a loud, high sound was heard.";
  if (alarm.type === "water") return `Today: ${waterCompareText(data.water).toLowerCase()}.`;
  if (alarm.type === "sensor") return "No temperature or humidity. Check the cable.";
  if (alarm.type === "offline") return "No data from this sow. Check the node and the phone.";
  return "";
}

function alarmBlock(item) {
  const { data, alarm } = item;
  const crush = alarm.type === "crush";
  const duration = durationText(Date.now() - new Date(alarm.start));
  return el(
    "article",
    { className: crush ? "alarm crush" : "alarm" },
    el(
      "div",
      { className: "alarm-title" },
      crush ? el("img", { src: "img/alert.svg", alt: "", width: 30, height: 30 }) : "",
      el("h2", {}, `${data.sow.sowId}: ${alarmName(alarm).toLowerCase()}`)
    ),
    el("p", {}, alarmDetail(item)),
    el("p", {}, `For ${duration} `, sowTag(data.sow)),
    alarm.attendedBy
      ? el("p", {}, `Attended by ${alarm.attendedBy}`)
      : backendButton("Mark as attended")
  );
}

function sowBlock(data) {
  const { sow, latest } = data;
  const title = el(
    "div",
    { className: "sow-title" },
    el("h3", {}, sow.sowId),
    sowState(data),
    el("div", {}, sowTag(sow))
  );
  if (data.error) return el("article", { className: "sow" }, title, el("p", {}, data.error));

  const connected = isConnected(latest, new Date());
  // Without a connection the last values are old, so we do not show them.
  const value = (text) => (connected ? text : "No data");
  const climate = (text) => (connected && latest.sensorError ? "Sensor error" : value(text));

  const fact = (name, text) => el("div", {}, el("dt", {}, name), el("dd", {}, text));
  return el(
    "article",
    { className: "sow" },
    title,
    el(
      "dl",
      { className: "facts" },
      fact("Posture", value(latest?.lying ? "Lying" : "Standing")),
      fact("Water today", litresText(data.water.today)),
      fact("Flow now", value(`${latest?.waterMlMin} mL/min`)),
      fact("Temperature", climate(`${latest?.tempC} °C`)),
      fact("Humidity", climate(`${latest?.humidity} %`)),
      fact("Node", connected ? "Connected" : "Disconnected")
    ),
    backendButton("Add note")
  );
}

renderHeader("worker.html");
startPage(HISTORY_DAYS, REFRESH_SECONDS, render);
