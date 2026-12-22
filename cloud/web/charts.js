// Charts shared by the vet and admin pages. Chart.js does the drawing.

const COLORS = {
  green: "#2f5d50",
  greenLight: "#a9c0b6", // unfinished day or day with gaps
  brown: "#4a3426",
  brownSoft: "#6b5546",
  line: "#e6dccb",
  amber: "#855b00",
  band: "#ecc9c3", // normal band of the AI
};

Chart.defaults.font.family = 'system-ui, "Segoe UI", Roboto, sans-serif';
Chart.defaults.font.size = 13;
Chart.defaults.color = COLORS.brownSoft;
Chart.defaults.animation = false;
Chart.defaults.maintainAspectRatio = false;
Chart.defaults.interaction = { mode: "index", intersect: false };
Chart.defaults.plugins.legend.display = false;
Chart.defaults.plugins.tooltip.backgroundColor = COLORS.brown;

// Draws a chart in that <canvas>, removing the one from the last refresh.
// "description" is what a screen reader says.
function drawChart(id, description, config) {
  const canvas = document.getElementById(id);
  Chart.getChart(canvas)?.destroy();
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", description);
  new Chart(canvas, config);
}

// Thin horizontal grid only, and the unit written on the axis.
function valueAxis(unit, extra = {}) {
  return {
    title: { display: true, text: unit },
    grid: { color: COLORS.line },
    border: { display: false },
    ticks: { maxTicksLimit: 6 },
    ...extra,
  };
}

const dayAxis = {
  grid: { display: false },
  border: { color: COLORS.brownSoft },
  ticks: { maxRotation: 0, autoSkipPadding: 14 },
};

// Tooltip text such as "24.3 L". Unfinished days say so.
function valueTooltip(unit, totals) {
  return {
    callbacks: {
      label: (item) => {
        const partial = totals?.[item.dataIndex].partial ? " (incomplete day)" : "";
        return `${item.dataset.label}: ${item.formattedValue} ${unit}${partial}`;
      },
    },
  };
}

// One bar per day. totals comes from dailyTotals() and field says which value.
function drawDailyBars(id, name, unit, totals, field) {
  drawChart(id, `${name}, one bar per day`, {
    type: "bar",
    data: {
      labels: totals.map((total) => dayText(total.day)),
      datasets: [
        {
          label: name,
          data: totals.map((total) => total[field]),
          backgroundColor: totals.map((t) => (t.partial ? COLORS.greenLight : COLORS.green)),
          borderRadius: 4,
          maxBarThickness: 24,
        },
      ],
    },
    options: {
      scales: { x: dayAxis, y: valueAxis(unit, { beginAtZero: true }) },
      plugins: { tooltip: valueTooltip(unit, totals) },
    },
  });
}

// One point per day, joined by a line. A day without data leaves a gap.
function drawDailyLine(id, name, unit, totals, field, range) {
  drawChart(id, `${name}, one point per day`, {
    type: "line",
    data: {
      labels: totals.map((total) => dayText(total.day)),
      datasets: [
        {
          label: name,
          data: totals.map((total) => total[field]),
          borderColor: COLORS.green,
          backgroundColor: COLORS.green,
          borderWidth: 2,
          pointRadius: 3,
        },
      ],
    },
    options: {
      scales: { x: dayAxis, y: valueAxis(unit, range) },
      plugins: { tooltip: valueTooltip(unit) },
    },
  });
}

// Water added up during today against her average day.
function drawTodayAgainstNormal(id, rows, now) {
  const { today, normal } = cumulativeWater(rows, now);
  const line = (label, data, color, extra) => ({
    label,
    data,
    borderColor: color,
    backgroundColor: color,
    borderWidth: 2,
    pointRadius: 0,
    ...extra,
  });
  drawChart(id, "Litres drunk since midnight, today and on her average day", {
    type: "line",
    data: {
      datasets: [
        line("Today", today, COLORS.green, {
          borderWidth: 3,
          pointRadius: today.map((_, i) => (i === today.length - 1 ? 5 : 0)),
        }),
        line("Average of the 7 days before", normal, COLORS.brownSoft, { borderDash: [6, 4] }),
      ],
    },
    options: {
      interaction: { mode: "nearest", axis: "x", intersect: false },
      scales: {
        x: {
          type: "linear",
          min: 0,
          max: 24,
          grid: { display: false },
          ticks: { stepSize: 3, callback: (hour) => `${hour}:00` },
        },
        y: valueAxis("litres since midnight", { beginAtZero: true }),
      },
      plugins: {
        legend: { display: true, align: "start", labels: { usePointStyle: true, pointStyle: "line" } },
        tooltip: {
          callbacks: {
            title: (items) => `Until ${String(Math.floor(items[0].parsed.x)).padStart(2, "0")}:${String(Math.round((items[0].parsed.x % 1) * 60)).padStart(2, "0")}`,
            label: (item) => `${item.dataset.label}: ${item.parsed.y.toFixed(1)} L`,
          },
        },
      },
    },
  });
}

// Daily water with the normal band of the AI and the anomalous days marked.
function drawWaterBand(id, totals, band) {
  const bandOf = Object.fromEntries(band.map((entry) => [entry.day, entry]));
  const get = (total, field) => bandOf[total.day]?.[field] ?? null;
  const edge = { borderWidth: 0, pointRadius: 0, backgroundColor: COLORS.band };
  const anomalous = totals.map((total) => get(total, "anomalous"));
  drawChart(id, "Daily water with the normal band of the AI model", {
    type: "line",
    data: {
      labels: totals.map((total) => dayText(total.day)),
      datasets: [
        {
          label: "Water per day",
          data: totals.map((total) => (total.partial ? null : total.litres)),
          borderColor: COLORS.green,
          backgroundColor: COLORS.green,
          borderWidth: 2,
          pointRadius: 3,
        },
        {
          label: "Anomaly",
          data: totals.map((total, i) => (anomalous[i] ? total.litres : null)),
          showLine: false,
          backgroundColor: COLORS.amber,
          borderColor: "#fff",
          pointStyle: "triangle",
          pointRadius: 9,
          order: -1, // on top of the line
        },
        // The band is the space between these two lines.
        { ...edge, label: "Normal band, highest", data: totals.map((t) => get(t, "high")), fill: "+1" },
        { ...edge, label: "Normal band, lowest", data: totals.map((t) => get(t, "low")) },
      ],
    },
    options: {
      scales: { x: dayAxis, y: valueAxis("litres per day", { beginAtZero: true }) },
      plugins: { tooltip: valueTooltip("L") },
    },
  });
}

// One horizontal bar per sow.
function drawWaterBySow(id, farm) {
  const litres = farm.map((data) => (data.error ? null : data.water.today));
  drawChart(id, "Litres drunk today by each sow", {
    type: "bar",
    data: {
      labels: farm.map((data, i) => data.sow.sowId + (litres[i] === null ? " (no data)" : "")),
      datasets: [
        {
          label: "Water today",
          data: litres,
          backgroundColor: COLORS.green,
          borderRadius: 4,
          maxBarThickness: 22,
        },
      ],
    },
    options: {
      indexAxis: "y",
      scales: {
        x: valueAxis("litres today, until now", { beginAtZero: true }),
        y: { grid: { display: false }, border: { color: COLORS.brownSoft } },
      },
      plugins: { tooltip: valueTooltip("L") },
    },
  });
}
