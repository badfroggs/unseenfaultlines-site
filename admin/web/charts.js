(function () {
  "use strict";

  var DATA_URL = "data/charts.json";
  var state = { data: null, period: "all", range: { start: null, end: null, label: "All time" }, charts: {} };

  function byId(id) { return document.getElementById(id); }

  function parseISODate(s) {
    var m = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(String(s || ""));
    if (!m) return null;
    return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  }

  function fmtShortMonthDay(d) {
    var months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
    return months[d.getUTCMonth()] + " " + d.getUTCDate();
  }

  function fmtMonthYear(d) {
    var months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
    return months[d.getUTCMonth()] + " " + d.getUTCFullYear();
  }

  function periodKey(dateStr, bucket) {
    var d = parseISODate(dateStr);
    if (!d) return null;
    if (bucket === "daily") {
      return { key: dateStr, label: fmtShortMonthDay(d), sort: dateStr };
    }
    if (bucket === "monthly") {
      var y = d.getUTCFullYear();
      var m = d.getUTCMonth();
      var key = y + "-" + ("0" + (m + 1)).slice(-2);
      return { key: "M:" + key, label: fmtMonthYear(d), sort: key + "-01" };
    }
    return null;
  }

  function aggregate(data, metricKey, bucket, range, period) {
    var metric = (data.metrics || {})[metricKey] || {};
    var kind = metric.kind || "flow";
    var sites = data.sites || [];
    var days = data.days || [];
    var buckets = [];
    var bucketMap = Object.create(null);
    var firstDate = null;
    var lastDate = null;

    // Find the data extent inside the selected range without treating missing
    // calendar days as zero (or carrying level values forward).
    for (var i = 0; i < days.length; i++) {
      var day = days[i];
      if (!day || !parseISODate(day.date)) continue;
      if (range) {
        if (range.start && day.date < range.start) continue;
        if (range.end && day.date > range.end) continue;
      }
      if (firstDate === null || day.date < firstDate) firstDate = day.date;
      if (lastDate === null || day.date > lastDate) lastDate = day.date;
    }

    // Explicit range bounds retain leading/trailing gaps. All time starts at
    // the first real data date and ends at the selected range's end when known.
    var axisStart = range && range.start && parseISODate(range.start) ? range.start : firstDate;
    var axisEnd = range && range.end && parseISODate(range.end) ? range.end : lastDate;
    var cursor = parseISODate(axisStart);
    var axisEndDate = parseISODate(axisEnd);
    while (cursor && axisEndDate && cursor <= axisEndDate) {
      var dateStr = cursor.toISOString().slice(0, 10);
      var pk = periodKey(dateStr, bucket);
      if (pk) {
        var b = { key: pk.key, label: pk.label, sort: pk.sort, sites: {} };
        for (var s = 0; s < sites.length; s++) {
          b.sites[sites[s].key] = { sum: 0, hasAny: false, last: null, lastDate: null };
        }
        bucketMap[pk.key] = b;
        buckets.push(b);
      }
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }

    for (var i2 = 0; i2 < days.length; i2++) {
      var day2 = days[i2];
      if (!day2 || !parseISODate(day2.date)) continue;
      if (range) {
        if (range.start && day2.date < range.start) continue;
        if (range.end && day2.date > range.end) continue;
      }
      var pk2 = periodKey(day2.date, bucket);
      var b2 = pk2 ? bucketMap[pk2.key] : null;
      if (!b2) continue;
      for (var s2 = 0; s2 < sites.length; s2++) {
        var sk = sites[s2].key;
        var sv = day2[sk];
        var val = (sv && Object.prototype.hasOwnProperty.call(sv, metricKey)) ? sv[metricKey] : null;
        if (val === null || val === undefined || typeof val === "boolean") continue;
        var num = Number(val);
        if (!isFinite(num)) continue;
        var cell = b2.sites[sk];
        cell.hasAny = true;
        cell.sum += num;
        if (cell.lastDate === null || day2.date >= cell.lastDate) {
          cell.lastDate = day2.date;
          cell.last = num;
        }
      }
    }

    buckets.sort(function (a, b) { return a.sort < b.sort ? -1 : a.sort > b.sort ? 1 : 0; });
    var labels = [];
    for (var bi = 0; bi < buckets.length; bi++) labels.push(buckets[bi].label);

    var series = [];
    for (var si = 0; si < sites.length; si++) {
      var site = sites[si];
      var values = [];
      for (var bj = 0; bj < buckets.length; bj++) {
        var cell2 = buckets[bj].sites[site.key];
        if (!cell2.hasAny) {
          values.push(null);
        } else if (kind === "level") {
          values.push(cell2.last === null ? null : cell2.last);
        } else {
          values.push(cell2.sum);
        }
      }
      series.push({ key: site.key, name: site.name, color: site.color, values: values });
    }
    return { labels: labels, series: series };
  }
  function chartDefaults() {
    var tickColor = "#8FA3BF";
    var gridColor = "rgba(143,163,191,0.18)";
    var legendColor = "#C9D5E3";
    return {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: {
          display: true,
          position: "bottom",
          labels: { color: legendColor, boxWidth: 12, boxHeight: 12, padding: 12, font: { size: 12 } }
        },
        tooltip: {
          callbacks: {
            label: function (ctx) {
              var name = ctx.dataset.label || "";
              var v = ctx.parsed.y;
              if (v === null || v === undefined || (typeof v === "number" && isNaN(v))) {
                return name + ": no data";
              }
              return name + ": " + v;
            }
          }
        }
      },
      scales: {
        x: {
          ticks: { color: tickColor, maxRotation: 0, autoSkip: true, maxTicksLimit: 12, font: { size: 11 } },
          grid: { color: gridColor }
        },
        y: {
          ticks: { color: tickColor, font: { size: 11 } },
          grid: { color: gridColor },
          beginAtZero: true
        }
      }
    };
  }

  function makeLineChart(canvasId, agg) {
    var el = byId(canvasId);
    if (!el || typeof Chart === "undefined") return null;
    var cfg = chartDefaults();
    cfg.plugins.tooltip.mode = "index";
    var datasets = [];
    for (var i = 0; i < agg.series.length; i++) {
      var s = agg.series[i];
      datasets.push({
        label: s.name,
        data: s.values,
        borderColor: s.color,
        backgroundColor: s.color,
        pointBackgroundColor: s.color,
        pointRadius: agg.labels.length > 60 ? 0 : 2,
        pointHoverRadius: 3,
        borderWidth: 2,
        tension: 0.2,
        spanGaps: false,
        fill: false
      });
    }
    return new Chart(el.getContext("2d"), {
      type: "line",
      data: { labels: agg.labels, datasets: datasets },
      options: cfg
    });
  }

  function makeBarChart(canvasId, agg) {
    var el = byId(canvasId);
    if (!el || typeof Chart === "undefined") return null;
    var cfg = chartDefaults();
    cfg.scales.x.stacked = true;
    cfg.scales.y.stacked = true;
    // for stacked bars, null/NaN are skipped; treat null as absent by keeping null
    var datasets = [];
    for (var i = 0; i < agg.series.length; i++) {
      var s = agg.series[i];
      datasets.push({
        label: s.name,
        data: s.values,
        backgroundColor: s.color,
        borderColor: s.color,
        borderWidth: 0,
        borderRadius: 2
      });
    }
    return new Chart(el.getContext("2d"), {
      type: "bar",
      data: { labels: agg.labels, datasets: datasets },
      options: cfg
    });
  }

  function destroyCharts() {
    for (var k in state.charts) {
      if (state.charts[k] && typeof state.charts[k].destroy === "function") {
        try { state.charts[k].destroy(); } catch (e) {}
      }
    }
    state.charts = {};
  }

  function hasNumericPoints(agg) {
    for (var i = 0; i < agg.series.length; i++) {
      var values = agg.series[i].values;
      for (var j = 0; j < values.length; j++) {
        if (typeof values[j] === "number" && isFinite(values[j])) return true;
      }
    }
    return false;
  }

  function setChartEmpty(canvasId, empty) {
    var canvas = byId(canvasId);
    if (!canvas || !canvas.parentNode) return;
    var box = canvas.parentNode;
    var message = box.querySelector(".chart-box-empty");
    if (empty) {
      canvas.hidden = true;
      box.classList.add("has-empty");
      if (!message) {
        message = document.createElement("div");
        message.className = "chart-empty chart-box-empty";
        box.appendChild(message);
      }
      message.textContent = "No data for this period";
    } else {
      canvas.hidden = false;
      box.classList.remove("has-empty");
      if (message) message.parentNode.removeChild(message);
    }
  }

  function resetChartDisplays() {
    var ids = ["chartViewsLine", "chartViewsBar", "chartSubsLine", "chartSubsBar", "chartLikesLine", "chartLikesBar"];
    for (var i = 0; i < ids.length; i++) setChartEmpty(ids[i], false);
  }

  function renderNotes(data) {
    var map = { views: "notes-views", subscribers: "notes-subscribers", likes: "notes-likes" };
    for (var k in map) {
      var el = byId(map[k]);
      if (!el) continue;
      var metric = (data.metrics || {})[k] || {};
      var notes = metric.notes || [];
      el.textContent = notes.length ? notes.join(" ") : "";
    }
  }

  function renderCharts() {
    var data = state.data;
    if (!data) return;
    var bucket = "daily";
    destroyCharts();
    resetChartDisplays();

    var views = aggregate(data, "views", bucket, state.range, state.period);
    var subs = aggregate(data, "subscribers", bucket, state.range, state.period);
    var likes = aggregate(data, "likes", bucket, state.range, state.period);

    if (hasNumericPoints(views)) {
      state.charts.viewsLine = makeLineChart("chartViewsLine", views);
      state.charts.viewsBar = makeBarChart("chartViewsBar", views);
    } else {
      setChartEmpty("chartViewsLine", true);
      setChartEmpty("chartViewsBar", true);
    }
    if (hasNumericPoints(subs)) {
      state.charts.subsLine = makeLineChart("chartSubsLine", subs);
      state.charts.subsBar = makeBarChart("chartSubsBar", subs);
    } else {
      setChartEmpty("chartSubsLine", true);
      setChartEmpty("chartSubsBar", true);
    }
    if (hasNumericPoints(likes)) {
      state.charts.likesLine = makeLineChart("chartLikesLine", likes);
      state.charts.likesBar = makeBarChart("chartLikesBar", likes);
    } else {
      setChartEmpty("chartLikesLine", true);
      setChartEmpty("chartLikesBar", true);
    }

    renderNotes(data);
  }

  function setStatus(msg, isError) {
    var el = byId("chartsStatus");
    if (!el) return;
    el.textContent = msg || "";
    el.style.color = isError ? "#F2A6A6" : "#8FA3BF";
  }

  function onPeriodChange(event) {
    var detail = event.detail || {};
    var period = detail.period;
    if (["day", "week", "month", "year", "all"].indexOf(period) === -1) return;
    var range = detail.range || {};
    state.period = period;
    state.range = {
      start: typeof range.start === "string" ? range.start : null,
      end: typeof range.end === "string" ? range.end : null,
      label: range.label != null ? String(range.label) : ""
    };
    renderCharts();
  }

  function load() {
    window.addEventListener("uf:periodchange", onPeriodChange);
    if (typeof Chart === "undefined") {
      setStatus("Charts could not load (chart library missing).", true);
      return;
    }
    setStatus("Loading charts...", false);
    fetch(DATA_URL, { cache: "no-store" })
      .then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      })
      .then(function (data) {
        state.data = data;
        setStatus("", false);
        renderCharts();
      })
      .catch(function () {
        setStatus("Could not load chart data (data/charts.json).", true);
      });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", load);
  } else {
    load();
  }
})();
