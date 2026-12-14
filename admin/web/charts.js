(function () {
  "use strict";

  var DATA_URL = "data/charts.json";
  var state = { data: null, bucket: "daily", charts: {} };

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

  function isoWeekStart(date) {
    // date is UTC midnight
    var d = new Date(date.getTime());
    var day = d.getUTCDay(); // 0 Sun .. 6 Sat
    var diff = (day === 0 ? -6 : 1 - day); // to Monday
    d.setUTCDate(d.getUTCDate() + diff);
    return d;
  }

  function periodKey(dateStr, bucket) {
    var d = parseISODate(dateStr);
    if (!d) return null;
    if (bucket === "daily") {
      return { key: dateStr, label: fmtShortMonthDay(d), sort: dateStr };
    }
    if (bucket === "weekly") {
      var ws = isoWeekStart(d);
      var key = ws.toISOString().slice(0, 10);
      return { key: "W:" + key, label: fmtShortMonthDay(ws), sort: key };
    }
    if (bucket === "monthly") {
      var y = d.getUTCFullYear();
      var m = d.getUTCMonth();
      var key = y + "-" + String(m + 1).padStart(2, "0");
      return { key: "M:" + key, label: fmtMonthYear(d), sort: key + "-01" };
    }
    if (bucket === "yearly") {
      var yy = String(d.getUTCFullYear());
      return { key: "Y:" + yy, label: yy, sort: yy + "-01-01" };
    }
    return null;
  }

  function aggregate(data, metricKey, bucket) {
    var metric = (data.metrics || {})[metricKey] || {};
    var kind = metric.kind || "flow";
    var sites = data.sites || [];
    var days = data.days || [];
    var buckets = [];
    var bucketMap = Object.create(null);

    for (var i = 0; i < days.length; i++) {
      var day = days[i];
      var pk = periodKey(day.date, bucket);
      if (!pk) continue;
      var b = bucketMap[pk.key];
      if (!b) {
        b = { key: pk.key, label: pk.label, sort: pk.sort, sites: {} };
        for (var s = 0; s < sites.length; s++) {
          b.sites[sites[s].key] = { sum: 0, hasAny: false, last: null, lastDate: null };
        }
        bucketMap[pk.key] = b;
        buckets.push(b);
      }
      for (var s2 = 0; s2 < sites.length; s2++) {
        var sk = sites[s2].key;
        var sv = day[sk];
        var val = (sv && Object.prototype.hasOwnProperty.call(sv, metricKey)) ? sv[metricKey] : null;
        if (val === null || val === undefined || typeof val === "boolean") continue;
        var num = Number(val);
        if (!isFinite(num)) continue;
        var cell = b.sites[sk];
        cell.hasAny = true;
        cell.sum += num;
        // last by date within bucket (days are sorted asc but be safe)
        if (cell.lastDate === null || day.date >= cell.lastDate) {
          cell.lastDate = day.date;
          cell.last = num;
        }
      }
    }

    buckets.sort(function (a, b) { return a.sort < b.sort ? -1 : a.sort > b.sort ? 1 : 0; });
    // Long ranges: Daily shows the last 90 days, Weekly the last 52 weeks (YouTube history starts in 2012).
    var limit = bucket === "daily" ? 90 : bucket === "weekly" ? 52 : 0;
    if (limit && buckets.length > limit) buckets = buckets.slice(buckets.length - limit);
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
          ticks: { color: tickColor, maxRotation: 0, autoSkip: true, maxTicksLimit: 6, font: { size: 11 } },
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
    var bucket = state.bucket;
    destroyCharts();

    var views = aggregate(data, "views", bucket);
    var subs = aggregate(data, "subscribers", bucket);
    var likes = aggregate(data, "likes", bucket);

    state.charts.viewsLine = makeLineChart("chartViewsLine", views);
    state.charts.viewsBar = makeBarChart("chartViewsBar", views);
    state.charts.subsLine = makeLineChart("chartSubsLine", subs);
    state.charts.subsBar = makeBarChart("chartSubsBar", subs);
    state.charts.likesLine = makeLineChart("chartLikesLine", likes);
    state.charts.likesBar = makeBarChart("chartLikesBar", likes);

    renderNotes(data);
  }

  function setStatus(msg, isError) {
    var el = byId("chartsStatus");
    if (!el) return;
    el.textContent = msg || "";
    el.style.color = isError ? "#F2A6A6" : "#8FA3BF";
  }

  function setActiveBucket(bucket) {
    state.bucket = bucket;
    var btns = document.querySelectorAll(".bucket-btn[data-bucket]");
    for (var i = 0; i < btns.length; i++) {
      var b = btns[i];
      var on = b.getAttribute("data-bucket") === bucket;
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    }
  }

  function wireToggle() {
    var btns = document.querySelectorAll(".bucket-btn[data-bucket]");
    for (var i = 0; i < btns.length; i++) {
      btns[i].addEventListener("click", function (e) {
        var bucket = e.currentTarget.getAttribute("data-bucket");
        if (!bucket || bucket === state.bucket) return;
        setActiveBucket(bucket);
        renderCharts();
      });
    }
  }

  function load() {
    wireToggle();
    setActiveBucket(state.bucket);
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
