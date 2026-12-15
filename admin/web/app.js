/* Unseen Faultlines Admin dashboard - reads ./data/stats.json and renders. No dependencies. */
(function () {
  'use strict';
  var DATA_URL = './data/stats.json';
  var PLATFORM_ORDER = ['youtube', 'x', 'bluesky', 'facebook', 'instagram', 'tiktok', 'rumble'];
  var PLATFORM_COLORS = { youtube: '#E89B2D', x: '#8FA3BF', bluesky: '#5AA9E6', facebook: '#7B8FB8', instagram: '#D08A6A', tiktok: '#4FD1C5', rumble: '#9BD35A' };
  var PLATFORM_LABELS = { youtube: 'YouTube', x: 'X', bluesky: 'Bluesky', facebook: 'Facebook', instagram: 'Instagram', tiktok: 'TikTok', rumble: 'Rumble' };
  var PERIODS = ['day', 'week', 'month', 'year', 'all'];
  var NO_PERIOD_DATA = 'No data for this period';
  var state = { data: null, period: 'all', episodeFilter: 'all', sortKey: 'published', sortDir: 'desc' };
  var denverFormatter = null;

  function $(id) { return document.getElementById(id); }
  function esc(s) { return s == null ? '' : String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;'); }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function safeArr(v) { return Array.isArray(v) ? v : []; }
  function safeObj(v) { return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; }
  function fmtNum(v) {
    if (!isNum(v)) return '—';
    var abs = Math.abs(v), sign = v < 0 ? '-' : '';
    if (abs >= 1000000) { var m = abs / 1000000; return sign + (m >= 10 ? m.toFixed(1) : m.toFixed(2).replace(/0$/,'').replace(/\.0$/,'')) + 'M'; }
    if (abs >= 10000) { var k = abs / 1000; return sign + (k >= 100 ? Math.round(k) : k.toFixed(1).replace(/\.0$/,'')) + 'K'; }
    return v.toLocaleString('en-US');
  }
  function fmtNumFull(v) { return isNum(v) ? v.toLocaleString('en-US') : 'not available'; }
  function fmtDelta(v) { return isNum(v) ? ((v > 0 ? '+' : '') + fmtNum(v)) : null; }
  function parseDate(s) {
    if (!s) return null;
    var m = String(s).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return new Date(Date.UTC(+m[1], +m[2]-1, +m[3]));
    var d = new Date(s); return isNaN(d.getTime()) ? null : d;
  }
  function dateTs(s) { var d = parseDate(s); return d ? d.getTime() : 0; }
  var MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  function fmtDate(iso) { var localDay = denverDay(iso), d = parseDate(localDay || iso); return d ? MONTHS[d.getUTCMonth()] + ' ' + d.getUTCDate() + ', ' + d.getUTCFullYear() : (iso ? String(iso) : '—'); }
  function fmtDateShort(iso) { var d = parseDate(iso); return d ? MONTHS[d.getUTCMonth()] + ' ' + d.getUTCDate() : (iso ? String(iso) : '—'); }
  function setText(id, t) { var el = $(id); if (el) el.textContent = t; }
  function showError() { var el = $('dataError'); if (el) el.hidden = false; }
  function selectedPeriod(data) {
    var periods = safeObj(safeObj(data).periods);
    return safeObj(periods[state.period] || periods.all);
  }
  function selectedRange(data) {
    var range = safeObj(selectedPeriod(data).range);
    return {
      start: typeof range.start === 'string' ? range.start : null,
      end: typeof range.end === 'string' ? range.end : null,
      label: range.label != null ? String(range.label) : (state.period === 'all' ? 'All time' : '')
    };
  }
  function denverDay(value) {
    if (value == null || value === '') return null;
    var text = String(value);
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
    var date = new Date(text);
    if (isNaN(date.getTime())) return null;
    try {
      if (!denverFormatter) {
        denverFormatter = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Denver', year: 'numeric', month: '2-digit', day: '2-digit' });
      }
      if (typeof denverFormatter.formatToParts === 'function') {
        var values = {};
        denverFormatter.formatToParts(date).forEach(function (part) { values[part.type] = part.value; });
        if (values.year && values.month && values.day) return values.year + '-' + values.month + '-' + values.day;
      }
      var match = denverFormatter.format(date).match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
      if (match) return match[3] + '-' + ('0' + match[1]).slice(-2) + '-' + ('0' + match[2]).slice(-2);
    } catch (e) {}
    return null;
  }
  function inSelectedPeriod(value, data) {
    if (state.period === 'all') return true;
    var day = denverDay(value), range = selectedRange(data || state.data || {});
    return !!day && (!range.start || day >= range.start) && (!range.end || day <= range.end);
  }
  function emptyMessage(allTimeMessage) { return state.period === 'all' ? allTimeMessage : NO_PERIOD_DATA; }

  var overviewCards = [];
  var overviewHasRendered = false;
  function setOverviewValue(el, tile, animate) {
    if (el._ufAnimation) {
      cancelAnimationFrame(el._ufAnimation);
      el._ufAnimation = null;
    }
    var next = isNum(tile.value) ? tile.value : null;
    var previous = isNum(el._ufDisplayValue) ? el._ufDisplayValue : null;
    var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.classList.toggle('summary-value-muted', next === null);
    if (next === null) {
      el._ufDisplayValue = null;
      el.textContent = tile.text != null ? tile.text : 'No data';
      return;
    }
    if (!animate || previous === null || previous === next || reduced) {
      el._ufDisplayValue = next;
      el.textContent = fmtNumFull(next);
      return;
    }
    var start = null;
    function frame(now) {
      if (start === null) start = now;
      var progress = Math.min(1, (now - start) / 700);
      var eased = 1 - Math.pow(1 - progress, 3);
      var shown = Math.round(previous + (next - previous) * eased);
      el._ufDisplayValue = shown;
      el.textContent = fmtNumFull(shown);
      if (progress < 1) el._ufAnimation = requestAnimationFrame(frame);
      else {
        el._ufAnimation = null;
        el._ufDisplayValue = next;
        el.textContent = fmtNumFull(next);
      }
    }
    el._ufAnimation = requestAnimationFrame(frame);
  }
  function closeTileDetails(card) {
    var panel = card.querySelector('.tile-details'), btn = card.querySelector('.more-details-btn');
    if (panel) panel.hidden = true;
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }
  function closeAllTileDetails(except) {
    overviewCards.forEach(function (c) { if (c !== except) closeTileDetails(c); });
  }
  function bindCardDetails() {
    var grid = $('platformGrid');
    if (!grid || grid._ufDetailsBound) return;
    grid._ufDetailsBound = true;
    function closeAll(except) {
      grid.querySelectorAll('.card-note-more').forEach(function (w) {
        if (w === except) return;
        w.querySelector('.tile-details').hidden = true;
        w.querySelector('.more-details-btn').setAttribute('aria-expanded', 'false');
      });
    }
    grid.addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('.card-note-more .more-details-btn, .card-note-more .tile-details-close') : null;
      if (!btn) return;
      var wrap = btn.closest('.card-note-more'), panel = wrap.querySelector('.tile-details'), toggle = wrap.querySelector('.more-details-btn');
      var open = panel.hidden;
      closeAll(wrap);
      if (btn.classList.contains('tile-details-close')) open = false;
      panel.hidden = !open;
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    document.addEventListener('click', function (e) { if (!(e.target.closest && e.target.closest('.card-note-more'))) closeAll(null); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeAll(null); });
  }
  function bindTileDetails() {
    var host = $('summaryStrip');
    if (!host || host._ufDetailsBound) return;
    host._ufDetailsBound = true;
    host.addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('.more-details-btn, .tile-details-close') : null;
      if (!btn) return;
      var card = btn.closest('.summary-card');
      var panel = card.querySelector('.tile-details');
      if (btn.classList.contains('tile-details-close') || !panel.hidden) { closeTileDetails(card); return; }
      closeAllTileDetails(card);
      panel.hidden = false;
      btn.setAttribute('aria-expanded', 'true');
      // Keep the popover inside the viewport on narrow screens.
      panel.style.left = ''; panel.style.right = '';
      var r = panel.getBoundingClientRect();
      if (r.right > window.innerWidth - 8) { panel.style.left = 'auto'; panel.style.right = '0'; }
    });
    document.addEventListener('click', function (e) {
      if (!(e.target.closest && e.target.closest('.summary-card'))) closeAllTileDetails(null);
    });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeAllTileDetails(null); });
  }

  function renderOverview(data) {
    var host = $('summaryStrip');
    if (!host) return;
    var tiles = safeArr(selectedPeriod(data).tiles).slice(0, 6);
    if (overviewCards.length !== tiles.length) {
      host.innerHTML = tiles.map(function () {
        return '<div class="summary-card"><p class="summary-label"></p>' +
          '<p class="summary-value"></p>' +
          '<button type="button" class="more-details-btn" aria-expanded="false">More details…</button>' +
          '<div class="tile-details" role="dialog" hidden><button type="button" class="tile-details-close" aria-label="Close details">×</button><p class="tile-details-text"></p></div></div>';
      }).join('');
      overviewCards = Array.prototype.slice.call(host.querySelectorAll('.summary-card'));
      overviewHasRendered = false;
    }
    tiles.forEach(function (raw, index) {
      var tile = safeObj(raw), card = overviewCards[index];
      card.querySelector('.summary-label').textContent = tile.label || '';
      var detail = tile.detail || tile.note || 'No details available.';
      var summary = tile.note && tile.note !== detail ? tile.note + '. ' : '';
      card.querySelector('.tile-details-text').textContent = summary + detail;
      closeTileDetails(card);
      setOverviewValue(card.querySelector('.summary-value'), tile, overviewHasRendered);
    });
    overviewHasRendered = true;
  }

  function statusPill(status) {
    var map = { ok: ['OK','status-ok'], partial: ['Partial','status-partial'], unavailable: ['Unavailable','status-unavailable'], 'connect-later': ['Connect later','status-connect-later'] };
    var s = map[status] || map.unavailable;
    return '<span class="status-pill ' + s[1] + '"><span class="status-dot" aria-hidden="true"></span>' + esc(s[0]) + '</span>';
  }
  function deltaHtml(value, suffix) {
    if (!isNum(value)) return '';
    var cls = value > 0 ? 'pos' : (value < 0 ? 'neg' : 'zero');
    return '<span class="delta ' + cls + '">' + esc(fmtDelta(value)) + ' ' + esc(suffix) + '</span>';
  }

  function renderPlatforms(data) {
    var container = $('platformGrid'); if (!container) return;
    var platforms = safeObj(data.platforms), connectMap = {}, periodCards = safeObj(selectedPeriod(data).cards);
    safeArr(data.connectLater).forEach(function (it) { if (it && it.platform) connectMap[it.platform] = safeArr(it.steps); });
    var html = '';
    PLATFORM_ORDER.forEach(function (key) {
      var p = safeObj(platforms[key]), name = p.name || PLATFORM_LABELS[key] || key;
      var handle = p.handle || '', url = p.url || '', status = p.status || 'unavailable';
      var note = p.note || '', metrics = safeArr(p.metrics), isConnect = status === 'connect-later';
      if (state.period !== 'all') note = selectedRange(data).label + ': values for this period; metrics without dated data show No data.';
      html += '<article class="platform-card' + (isConnect ? ' connect-later' : '') + '"><div class="card-top"><div class="card-title">';
      html += '<h3 class="platform-name">' + esc(name) + '</h3>';
      if (handle) html += '<p class="platform-handle">' + (url ? '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + esc(handle) + '</a>' : esc(handle)) + '</p>';
      html += '</div>' + statusPill(status) + '</div><div class="metrics">';
      if (state.period !== 'all') {
        var card = safeObj(periodCards[key]);
        [['followers', 'Followers gained'], ['views', key === 'x' ? 'Views / impressions' : 'Views'], ['likes', 'Likes'], ['posts', 'Posts published']].forEach(function (metric) {
          var value = card[metric[0]], hasValue = isNum(value);
          html += '<div class="metric"><span class="metric-label">' + esc(metric[1]) + '</span>' +
            '<span class="metric-value' + (hasValue ? '' : ' is-null period-no-data') + '" title="' + esc(hasValue ? fmtNumFull(value) : NO_PERIOD_DATA) + '">' +
            (hasValue ? esc(fmtNum(value)) : NO_PERIOD_DATA) + '</span></div>';
        });
      } else if (!metrics.length) {
        html += '<div class="metric"><span class="metric-label">Metrics</span><span class="metric-value is-null">No data</span><div class="metric-deltas"><span class="delta-note">No data</span></div></div>';
      } else {
        metrics.forEach(function (m) {
          if (!m) return;
          var val = m.value, nc = isNum(val) ? '' : ' is-null';
          html += '<div class="metric"><span class="metric-label">' + esc(m.label || m.key || 'Metric') + '</span>';
          var noDataText = 'No data';
          html += '<span class="metric-value' + nc + '" title="' + esc(isNum(val) ? fmtNumFull(val) : noDataText) + '">' + (isNum(val) ? esc(fmtNum(val)) : noDataText) + '</span>';
          var change7Note = typeof m.change7Note === 'string' ? m.change7Note : null;
          var change30Note = typeof m.change30Note === 'string' ? m.change30Note : null;
          // Older stats have one shared changeNote. Prefer it for the 30-day
          // delta, whose "30d" suffix must not misstate a shorter baseline.
          if (!change7Note && !change30Note && m.changeNote) {
            if (isNum(m.change30)) change30Note = String(m.changeNote);
            else if (isNum(m.change7)) change7Note = String(m.changeNote);
          }
          html += '<div class="metric-deltas">' + deltaHtml(m.change7,change7Note || '7d') + deltaHtml(m.change30,change30Note || '30d');
          if (!isNum(val)) html += '<span class="delta-note">No data</span>';
          else if (m.changeNote && !change7Note && !change30Note && (isNum(m.change7) || isNum(m.change30))) html += '<span class="delta-note" title="' + esc(m.changeNote) + '">' + esc(m.changeNote) + '</span>';
          html += '</div></div>';
        });
      }
      html += '</div>';
      if (note && note.length > 100) {
        html += '<div class="card-note card-note-more"><button type="button" class="more-details-btn" aria-expanded="false">More details…</button>' +
          '<div class="tile-details" role="dialog" hidden><button type="button" class="tile-details-close" aria-label="Close details">×</button><p class="tile-details-text">' + esc(note) + '</p></div></div>';
      } else if (note) html += '<p class="card-note">' + esc(note) + '</p>';
      if (isConnect && connectMap[key] && connectMap[key].length) {
        html += '<ul class="connect-steps">'; connectMap[key].forEach(function (s) { html += '<li>' + esc(s) + '</li>'; }); html += '</ul>';
      }
      html += '</article>';
    });
    container.innerHTML = html;
  }

  function niceTicks(min, max, count) {
    if (max <= min) max = min + 1;
    var span = max - min, step = Math.pow(10, Math.floor(Math.log(span / count) / Math.LN10));
    var err = (count * step) / span;
    if (err <= 0.15) step *= 10; else if (err <= 0.35) step *= 5; else if (err <= 0.75) step *= 2;
    var ticks = [], start = Math.floor(min / step) * step;
    for (var t = start; t <= max + step * 0.5; t += step) { if (t >= min - step * 0.01) ticks.push(Math.round(t * 1000) / 1000); }
    return ticks.length ? ticks : [min, max];
  }

  function dailyChartDates(series, range) {
    var first = null, last = null;
    series.forEach(function (s) {
      safeArr(s.points).forEach(function (p) {
        if (!p || !isNum(p.value)) return;
        var day = denverDay(p.date);
        if (!day) return;
        if (first === null || day < first) first = day;
        if (last === null || day > last) last = day;
      });
    });
    var rangeStart = range && range.start ? denverDay(range.start) : null;
    var rangeEnd = range && range.end ? denverDay(range.end) : null;
    var start = rangeStart || first, end = rangeEnd || last;
    var cursor = parseDate(start), endDate = parseDate(end), dates = [];
    while (cursor && endDate && cursor <= endDate) {
      dates.push(cursor.toISOString().slice(0, 10));
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return dates;
  }

  function renderLineChart(containerId, series, opts) {
    var el = $(containerId); if (!el) return;
    opts = opts || {};
    var plotSeries = series.map(function (s) {
      var points = [];
      safeArr(s.points).forEach(function (p) {
        var day = p ? denverDay(p.date) : null;
        if (p && day && isNum(p.value)) points.push({date:day, value:p.value});
      });
      return {name:s.name, color:s.color, points:points};
    });
    var dates = dailyChartDates(plotSeries, opts.range);
    var idxMap={}; dates.forEach(function(d,i){ idxMap[d]=i; });
    var all = [];
    plotSeries.forEach(function (s) {
      s.points = s.points.filter(function (p) { return Object.prototype.hasOwnProperty.call(idxMap, p.date); });
      s.points.forEach(function (p) { all.push(p); });
    });
    if (!all.length) { el.innerHTML = '<div class="chart-empty">' + NO_PERIOD_DATA + '</div>'; return; }
    var W=640,H=280,m={t:18,r:20,b:36,l:58}, iw=W-m.l-m.r, ih=H-m.t-m.b;
    var yMax=0; all.forEach(function(p){ if(p.value>yMax) yMax=p.value; }); if (yMax<=0) yMax=1; yMax*=1.15;
    var yTicks = niceTicks(0, yMax, 4); yMax = yTicks[yTicks.length-1] || yMax;
    function xFor(date){ if(dates.length===1) return m.l+iw/2; var i=idxMap[date]; if(i===undefined) i=0; return m.l + (i/(dates.length-1))*iw; }
    function yFor(v){ var t=(v-0)/(yMax||1); return m.t + ih - t*ih; }
    var svg = '<svg viewBox="0 0 '+W+' '+H+'" role="img" aria-label="Line chart showing '+esc(opts.valueLabel||'values')+' over time">';
    svg += '<rect x="0" y="0" width="'+W+'" height="'+H+'" fill="transparent"/>';
    yTicks.forEach(function(t){ var y=yFor(t); svg += '<line x1="'+m.l+'" y1="'+y.toFixed(1)+'" x2="'+(W-m.r)+'" y2="'+y.toFixed(1)+'" stroke="#1a2f4d" stroke-width="1"/>';
      svg += '<text x="'+(m.l-10)+'" y="'+(y+4).toFixed(1)+'" text-anchor="end" font-size="11" fill="#8FA3BF" font-family="Barlow, sans-serif">'+esc(fmtNum(t))+'</text>'; });
    var step = dates.length > 6 ? Math.ceil(dates.length/6) : 1;
    for (var i=0;i<dates.length;i++){ if(i%step!==0 && i!==dates.length-1) continue; if(i!==dates.length-1 && (dates.length-1-i)<step && i%step!==0) continue;
      var x=xFor(dates[i]); svg += '<text x="'+x.toFixed(1)+'" y="'+(H-8)+'" text-anchor="middle" font-size="11" fill="#8FA3BF" font-family="Barlow, sans-serif">'+esc(fmtDateShort(dates[i]))+'</text>'; }
    if (dates.length===1) svg += '<text x="'+(m.l+iw/2).toFixed(1)+'" y="'+(m.t+14)+'" text-anchor="middle" font-size="12" fill="#8FA3BF" font-family="Barlow, sans-serif">More history builds up daily</text>';
    plotSeries.forEach(function(s){
      if(!s.points.length) return;
      var byDate={};
      s.points.forEach(function(p){ byDate[p.date]=p; });
      var segments=[], segment=[];
      dates.forEach(function(day){
        if(Object.prototype.hasOwnProperty.call(byDate, day)) {
          segment.push(byDate[day]);
        } else if(segment.length) {
          // A missing calendar day is a null gap: finish this segment rather
          // than connecting real points through a day with no value.
          segments.push(segment); segment=[];
        }
      });
      if(segment.length) segments.push(segment);
      segments.forEach(function(pts){
        if(pts.length<2) return;
        var d=''; pts.forEach(function(p,idx){ d += (idx===0?'M':'L')+xFor(p.date).toFixed(1)+' '+yFor(p.value).toFixed(1)+' '; });
        svg += '<path d="'+d.trim()+'" fill="none" stroke="'+esc(s.color)+'" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>';
      });
      s.points.forEach(function(p){ var x=xFor(p.date), y=yFor(p.value); svg += '<circle cx="'+x.toFixed(1)+'" cy="'+y.toFixed(1)+'" r="3.5" fill="'+esc(s.color)+'" stroke="#0A1628" stroke-width="1.5"><title>'+esc(s.name)+': '+esc(fmtNumFull(p.value))+' ('+esc(fmtDate(p.date))+')</title></circle>'; });
    });
    svg += '<line x1="'+m.l+'" y1="'+m.t+'" x2="'+m.l+'" y2="'+(m.t+ih)+'" stroke="#2a4266" stroke-width="1"/>';
    svg += '<line x1="'+m.l+'" y1="'+(m.t+ih)+'" x2="'+(W-m.r)+'" y2="'+(m.t+ih)+'" stroke="#2a4266" stroke-width="1"/></svg>';
    el.innerHTML = svg;
  }
  function renderLegend(containerId, series) {
    var el=$(containerId); if(!el) return; if(!series||!series.length){ el.innerHTML=''; return; }
    var html=''; series.forEach(function(s){ html += '<span class="legend-item"><span class="legend-swatch" style="background:'+esc(s.color)+'"></span>'+esc(s.legendName||s.name)+'</span>'; }); el.innerHTML=html;
  }
  function renderCharts(data) {
    var history = safeArr(data.history).filter(function (h) { return h && inSelectedPeriod(h.date, data); }).slice().sort(function(a,b){ return dateTs(a.date)-dateTs(b.date); });
    var range = selectedRange(data);
    var ytPoints=[]; history.forEach(function(h){ var yt=safeObj(h.youtube); if(isNum(yt.views)) ytPoints.push({date:h.date, value:yt.views}); });
    renderLineChart('chartYtViews', [{name:'Views', color:'#E89B2D', points:ytPoints}], {valueLabel:'views', range:range});
    var fSeries=[];
    ['youtube', 'facebook', 'instagram', 'x', 'bluesky', 'tiktok', 'rumble'].forEach(function(key){
      var pts=[]; history.forEach(function(h){ var obj=safeObj(h[key]); var v=isNum(obj.subscribers)?obj.subscribers:obj.followers; if(isNum(v)) pts.push({date:h.date,value:v}); });
      var name=PLATFORM_LABELS[key]||key;
      fSeries.push({name:name, legendName:name+(pts.length?'':' (no data)'), color:PLATFORM_COLORS[key]||'#8FA3BF', points:pts});
    });
    renderLineChart('chartFollowers', fSeries, {valueLabel:'followers', range:range});
    renderLegend('followersLegend', fSeries);
  }

  function cellNum(v){ return isNum(v) ? esc(v.toLocaleString('en-US')) : '<span class="muted">No data</span>'; }
  function cellDelta(v){ if(!isNum(v)) return '<span class="muted">No data</span>'; var cls=v>0?'pos':(v<0?'neg':'zero'); return '<span class="delta '+cls+'">'+esc(fmtDelta(v))+'</span>'; }
  function cellPct(v){ return isNum(v) ? esc(v.toFixed(1).replace(/\.0$/,''))+'%' : '<span class="muted">No data</span>'; }
  function cellHours(v){ return isNum(v) ? esc(v.toLocaleString('en-US',{minimumFractionDigits:0,maximumFractionDigits:1})) : '<span class="muted">No data</span>'; }

  function updateEpisodeChangeHeader(data) {
    var th = document.querySelector('#episodesTable th[data-sort="viewsChange1d"]');
    if (!th) return;
    var prev = safeObj(safeObj(data && data.platforms).youtube).episodesPrevSnapshot;
    var label = prev ? 'Change since previous snapshot (' + prev + ')' : 'Change since previous snapshot';
    var ind = th.querySelector('.sort-indicator');
    th.textContent = label + ' ';
    if (ind) th.appendChild(ind);
    th.setAttribute('title', label);
  }

  function renderEpisodes() {
    updateEpisodeChangeHeader(state.data || {});
    var data = state.data || {};
    var filtered = safeArr(data.episodes).filter(function(ep){ return ep && inSelectedPeriod(ep.published, data) && (state.episodeFilter==='all' || ep.type===state.episodeFilter); });
    var key=state.sortKey, dir=state.sortDir==='asc'?1:-1;
    filtered.sort(function(a,b){
      var av=a[key], bv=b[key], aN=(av==null||av===''), bN=(bv==null||bv==='');
      if(aN&&bN) return 0; if(aN) return 1; if(bN) return -1;
      if(key==='published') return (dateTs(av)-dateTs(bv))*dir;
      if(typeof av==='number' && typeof bv==='number') return (av-bv)*dir;
      return String(av).localeCompare(String(bv), undefined, {sensitivity:'base'})*dir;
    });
    var tbody=$('episodesBody'); if(!tbody) return;
    if(!filtered.length){ tbody.innerHTML='<tr><td colspan="9" class="empty-cell">'+esc(emptyMessage('No videos to show.'))+'</td></tr>'; return; }
    var html='';
    filtered.forEach(function(ep){
      var title=ep.title||'Untitled', url=ep.url||'';
      var titleHtml = url ? '<a href="'+esc(url)+'" target="_blank" rel="noopener noreferrer">'+esc(title)+'</a>' : esc(title);
      html += '<tr><td>'+titleHtml+'</td>';
      html += '<td>'+(ep.type?'<span class="type-badge">'+esc(ep.type)+'</span>':'<span class="muted">No data</span>')+'</td>';
      html += '<td class="num">'+(ep.published?esc(fmtDate(ep.published)):'<span class="muted">No data</span>')+'</td>';
      html += '<td class="num">'+cellNum(ep.views)+'</td><td class="num">'+cellDelta(ep.viewsChange1d)+'</td>';
      html += '<td class="num">'+cellNum(ep.likes)+'</td><td class="num">'+cellNum(ep.comments)+'</td>';
      html += '<td class="num">'+cellPct(ep.avgViewPct)+'</td><td class="num">'+cellHours(ep.watchHours)+'</td></tr>';
    });
    tbody.innerHTML = html; updateSortIndicators();
  }
  function updateSortIndicators(){
    document.querySelectorAll('#episodesTable th.sortable').forEach(function(th){
      var key=th.getAttribute('data-sort'), ind=th.querySelector('.sort-indicator'), active=key===state.sortKey;
      th.classList.toggle('sorted', active); th.classList.toggle('desc', active && state.sortDir==='desc'); th.classList.toggle('asc', active && state.sortDir==='asc');
      th.setAttribute('aria-sort', active ? (state.sortDir==='asc'?'ascending':'descending') : 'none');
      if(ind) ind.textContent = active ? (state.sortDir==='asc'?'▲':'▼') : '';
    });
  }
  function bindTableSort(){
    document.querySelectorAll('#episodesTable th.sortable').forEach(function(th){
      th.setAttribute('tabindex','0'); th.setAttribute('role','button');
      function activate(){ var key=th.getAttribute('data-sort'); if(state.sortKey===key){ state.sortDir = state.sortDir==='asc'?'desc':'asc'; } else { state.sortKey=key; state.sortDir=(key==='title'||key==='type')?'asc':'desc'; } renderEpisodes(); }
      th.addEventListener('click', activate);
      th.addEventListener('keydown', function(e){ if(e.key==='Enter'||e.key===' '){ e.preventDefault(); activate(); } });
    });
  }
  function bindFilters(){
    var btns=document.querySelectorAll('.filter-btn[data-filter]');
    btns.forEach(function(btn){ btn.addEventListener('click', function(){ state.episodeFilter = btn.getAttribute('data-filter')||'all'; btns.forEach(function(b){ b.classList.toggle('active', b===btn); }); renderEpisodes(); }); });
  }

  // Coming up: schedule table with per-platform status dots (YT / FB / X / IG / TikTok / Rumble).
  var SCHED_PLATFORMS=[['yt','YouTube'],['fb','Facebook'],['x','X'],['ig','Instagram'],['tt','TikTok'],['ru','Rumble']];
  var SCHED_ICONS={
    yt:'M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z',
    fb:'M9.101 23.691v-7.98H6.627v-3.667h2.474v-1.58c0-4.085 1.848-5.978 5.858-5.978.401 0 .955.042 1.468.103a8.68 8.68 0 0 1 1.141.195v3.325a8.623 8.623 0 0 0-.653-.036 26.805 26.805 0 0 0-.733-.009c-.707 0-1.259.096-1.675.309a1.686 1.686 0 0 0-.679.622c-.258.42-.374.995-.374 1.752v1.297h3.919l-.386 2.103-.287 1.564h-3.246v8.245C19.396 23.238 24 18.179 24 12.044c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.628 3.874 10.35 9.101 11.647Z',
    ig:'M7.0301.084c-1.2768.0602-2.1487.264-2.911.5634-.7888.3075-1.4575.72-2.1228 1.3877-.6652.6677-1.075 1.3368-1.3802 2.127-.2954.7638-.4956 1.6365-.552 2.914-.0564 1.2775-.0689 1.6882-.0626 4.947.0062 3.2586.0206 3.6671.0825 4.9473.061 1.2765.264 2.1482.5635 2.9107.308.7889.72 1.4573 1.388 2.1228.6679.6655 1.3365 1.0743 2.1285 1.38.7632.295 1.6361.4961 2.9134.552 1.2773.056 1.6884.069 4.9462.0627 3.2578-.0062 3.668-.0207 4.9478-.0814 1.28-.0607 2.147-.2652 2.9098-.5633.7889-.3086 1.4578-.72 2.1228-1.3881.665-.6682 1.0745-1.3378 1.3795-2.1284.2957-.7632.4966-1.636.552-2.9124.056-1.2809.0692-1.6898.063-4.948-.0063-3.2583-.021-3.6668-.0817-4.9465-.0607-1.2797-.264-2.1487-.5633-2.9117-.3084-.7889-.72-1.4568-1.3876-2.1228C21.2982 1.33 20.628.9208 19.8378.6165 19.074.321 18.2017.1197 16.9244.0645 15.6471.0093 15.236-.005 11.977.0014 8.718.0076 8.31.0215 7.0301.0839m.1402 21.6932c-1.17-.0509-1.8053-.2453-2.2287-.408-.5606-.216-.96-.4771-1.3819-.895-.422-.4178-.6811-.8186-.9-1.378-.1644-.4234-.3624-1.058-.4171-2.228-.0595-1.2645-.072-1.6442-.079-4.848-.007-3.2037.0053-3.583.0607-4.848.05-1.169.2456-1.805.408-2.2282.216-.5613.4762-.96.895-1.3816.4188-.4217.8184-.6814 1.3783-.9003.423-.1651 1.0575-.3614 2.227-.4171 1.2655-.06 1.6447-.072 4.848-.079 3.2033-.007 3.5835.005 4.8495.0608 1.169.0508 1.8053.2445 2.228.408.5608.216.96.4754 1.3816.895.4217.4194.6816.8176.9005 1.3787.1653.4217.3617 1.056.4169 2.2263.0602 1.2655.0739 1.645.0796 4.848.0058 3.203-.0055 3.5834-.061 4.848-.051 1.17-.245 1.8055-.408 2.2294-.216.5604-.4763.96-.8954 1.3814-.419.4215-.8181.6811-1.3783.9-.4224.1649-1.0577.3617-2.2262.4174-1.2656.0595-1.6448.072-4.8493.079-3.2045.007-3.5825-.006-4.848-.0608M16.953 5.5864A1.44 1.44 0 1 0 18.39 4.144a1.44 1.44 0 0 0-1.437 1.4424M5.8385 12.012c.0067 3.4032 2.7706 6.1557 6.173 6.1493 3.4026-.0065 6.157-2.7701 6.1506-6.1733-.0065-3.4032-2.771-6.1565-6.174-6.1498-3.403.0067-6.156 2.771-6.1496 6.1738M8 12.0077a4 4 0 1 1 4.008 3.9921A3.9996 3.9996 0 0 1 8 12.0077',
    x:'M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z',
    tt:'M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z',
    ru:'M14.4528 13.5458c.8064-.6542.9297-1.8381.2756-2.6445a1.8802 1.8802 0 0 0-.2756-.2756 21.2127 21.2127 0 0 0-4.3121-2.776c-1.066-.51-2.256.2-2.4261 1.414a23.5226 23.5226 0 0 0-.14 5.5021c.116 1.23 1.292 1.964 2.372 1.492a19.6285 19.6285 0 0 0 4.5062-2.704v-.008zm6.9322-5.4002c2.0335 2.228 2.0396 5.637.014 7.8723A26.1487 26.1487 0 0 1 8.2946 23.846c-2.6848.6713-5.4168-.914-6.1662-3.5781-1.524-5.2002-1.3-11.0803.17-16.3045.772-2.744 3.3521-4.4661 6.0102-3.832 4.9242 1.174 9.5443 4.196 13.0764 8.0121v.002z'
  };
  function schedIcon(key, name){
    var path=SCHED_ICONS[key];
    if(!path) return '<span class="sr-only">'+esc(name)+'</span><abbr title="'+esc(name)+'">'+esc(key.toUpperCase())+'</abbr>';
    return '<span class="sched-platform-icon" aria-label="'+esc(name)+'" title="'+esc(name)+'"><svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true" focusable="false"><path d="'+esc(path)+'"/></svg></span><span class="sr-only">'+esc(name)+'</span>';
  }
  var SCHED_STAGES={
    backlog:{label:'Backlog',cls:'st-backlog'},
    in_progress:{label:'In progress',cls:'st-progress'},
    scheduled:{label:'Scheduled',cls:'st-scheduled'},
    posted:{label:'Posted',cls:'st-posted'},
    canceled:{label:'Canceled',cls:'st-canceled'},
    failed:{label:'Failed',cls:'st-failed'},
    nodata:{label:'No data',cls:'st-nodata'}
  };
  var SCHED_ACTIVE={backlog:1,in_progress:1,scheduled:1};
  var schedShowHidden=false;
  function schedStageFromStatus(st){
    var s=String(st||'').toLowerCase();
    if(s==='scheduled') return 'scheduled';
    if(s==='planned') return 'backlog';
    if(s==='posted'||s==='published'||s==='live') return 'posted';
    return 'nodata';
  }
  function renderUpcoming(data){
    var box=$('upcomingList'); if(!box) return; var items=safeArr(data.upcoming).filter(function(it){return !!it;});
    if(!items.length){ box.innerHTML='<p class="muted" style="padding:14px 20px;">Nothing scheduled yet.</p>'; return; }
    function platsOf(it){ var p=it.platforms||{}; var o={}; SCHED_PLATFORMS.forEach(function(pp){ o[pp[0]]=SCHED_STAGES[p[pp[0]]]?p[pp[0]]:(pp[0]==='yt'?schedStageFromStatus(it.status):'nodata'); }); return o; }
    function isFinished(it){ var p=platsOf(it); return !SCHED_PLATFORMS.some(function(pp){ return SCHED_ACTIVE[p[pp[0]]]; }); }
    var hiddenCount=items.filter(isFinished).length;
    function dot(name,val){ var s=SCHED_STAGES[val]||SCHED_STAGES.nodata; var lab=name+': '+s.label; return '<span class="dot '+s.cls+'" title="'+esc(lab)+'" aria-label="'+esc(lab)+'" role="img"></span>'; }
    function shortDate(it){ if(!it.date) return it.when?esc(it.when):'—'; var d=parseDate(it.date); if(!d) return esc(it.date); var wd=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][d.getUTCDay()]; return '<span class="sd-wd">'+wd+'</span> '+MONTHS[d.getUTCMonth()]+' '+d.getUTCDate(); }
    var rows=items.map(function(it){
      var p=platsOf(it); var fin=isFinished(it);
      var cells=SCHED_PLATFORMS.map(function(pp){ return '<td class="c-plat">'+dot(pp[1],p[pp[0]])+'</td>'; }).join('');
      return '<tr'+(fin?' class="is-finished"':'')+'><td class="c-date">'+shortDate(it)+'</td>'+
        '<td class="c-title"><p class="upcoming-title">'+esc(it.title||'Untitled')+'</p><p class="upcoming-meta">'+(it.type?'<span class="type-badge">'+esc(it.type)+'</span>':'')+(it.status?esc(it.status):'')+'</p></td>'+cells+'</tr>';
    }).join('');
    var legend=['backlog','in_progress','scheduled','posted','canceled','failed','nodata'].map(function(k){ return '<span class="leg"><span class="dot '+SCHED_STAGES[k].cls+'" aria-hidden="true"></span>'+SCHED_STAGES[k].label+'</span>'; }).join('');
    box.innerHTML='<table class="sched-table"><thead><tr><th scope="col" class="c-date">Date</th><th scope="col" class="c-title">Title</th>'+
      SCHED_PLATFORMS.map(function(pp){ return '<th scope="col" class="c-plat" title="'+esc(pp[1])+'">'+schedIcon(pp[0],pp[1])+'</th>'; }).join('')+
      '</tr></thead><tbody id="upcomingBody"'+(schedShowHidden?' class="show-finished"':'')+'>'+rows+'</tbody></table>'+
      '<div class="sched-footer"><div class="sched-legend" aria-label="Status colors">'+legend+'</div>'+
      '<button type="button" id="schedToggle" class="sched-toggle" aria-expanded="'+schedShowHidden+'">'+(schedShowHidden?'Hide finished':'Show hidden ('+hiddenCount+')')+'</button></div>';
    var btn=$('schedToggle');
    if(btn) btn.addEventListener('click', function(){ schedShowHidden=!schedShowHidden; renderUpcoming(data); var b=$('schedToggle'); if(b) b.focus(); });
  }
  function renderXPosts(data){
    var tbody=$('xPostsBody'); if(!tbody) return; var posts=safeArr(data.xPosts).filter(function(p){ return p && inSelectedPeriod(p.at, data); });
    if(!posts.length){ tbody.innerHTML='<tr><td colspan="6" class="empty-cell">'+esc(emptyMessage('No recent posts.'))+'</td></tr>'; return; }
    var html=''; posts.forEach(function(p){ if(!p) return; html += '<tr><td class="post-date">'+esc(fmtDate(p.at))+'</td><td class="post-text">'+esc(p.text||'')+(p.isReply?'<span class="post-flag">Reply</span>':'')+'</td><td class="num">'+cellNum(p.impressions)+'</td><td class="num">'+cellNum(p.likes)+'</td><td class="num">'+cellNum(p.reposts)+'</td><td class="num">'+cellNum(p.replies)+'</td></tr>'; });
    tbody.innerHTML=html;
  }
  function renderBskyPosts(data){
    var tbody=$('bskyPostsBody'); if(!tbody) return; var posts=safeArr(data.bskyPosts).filter(function(p){ return p && inSelectedPeriod(p.at, data); });
    if(!posts.length){ tbody.innerHTML='<tr><td colspan="5" class="empty-cell">'+esc(emptyMessage('No recent posts.'))+'</td></tr>'; return; }
    var html=''; posts.forEach(function(p){ if(!p) return; html += '<tr><td class="post-date">'+esc(fmtDate(p.at))+'</td><td class="post-text">'+esc(p.text||'')+'</td><td class="num">'+cellNum(p.likes)+'</td><td class="num">'+cellNum(p.reposts)+'</td><td class="num">'+cellNum(p.replies)+'</td></tr>'; });
    tbody.innerHTML=html;
  }

  function renderTrafficSources(data) {
    var panel = $('trafficPanel'); if (!panel) return;
    if (state.period !== 'all') {
      panel.hidden = false;
      setText('trafficPanelSub', '');
      var empty = $('trafficBlocks');
      if (empty) empty.innerHTML = '<p class="traffic-empty period-empty">' + NO_PERIOD_DATA + '</p>';
      return;
    }
    var platforms = safeObj(data.platforms);
    var blocks = [];

    function addBlock(siteName, items, range) {
      var total = 0;
      safeArr(items).forEach(function (s) { if (s && isNum(s.views)) total += s.views; });
      var rows = '';
      safeArr(items).forEach(function (s) {
        if (!s) return;
        var label = s.label || 'Source';
        var val = isNum(s.views) ? s.views : null;
        var pct = (isNum(val) && total > 0) ? (val / total * 100) : null;
        var pctText = pct != null ? pct.toFixed(1) + '%' : '?';
        var barW = pct != null ? Math.max(0, Math.min(100, pct)) : 0;
        rows += '<li class="traffic-row">'
          + '<div class="traffic-row-main"><span class="traffic-label">' + esc(label) + '</span>'
          + '<span class="traffic-metrics"><span class="traffic-views">' + (isNum(val) ? esc(fmtNum(val)) : '?') + ' views</span>'
          + '<span class="traffic-pct">' + esc(pctText) + '</span></span></div>'
          + '<div class="traffic-bar" aria-hidden="true"><span class="traffic-bar-fill" style="width:' + barW.toFixed(1) + '%"></span></div>'
          + '</li>';
      });
      if (rows) blocks.push({ siteName: siteName, range: range || '', rows: rows });
    }

    var yt = safeObj(platforms.youtube);
    var ytExtras = safeObj(yt.extras);
    addBlock('YouTube', safeArr(ytExtras.trafficSources), ytExtras.trafficRange || '');

    var ig = safeObj(platforms.instagram);
    var igExtras = safeObj(ig.extras);
    var breakdowns = safeArr(igExtras.breakdowns);
    if (breakdowns.length) {
      var b = safeObj(breakdowns[0]);
      var parts = safeArr(b.parts).map(function (p) { return { label: p.label, views: p.value }; }).filter(function (p) { return p.label; });
      addBlock('Instagram', parts, igExtras.breakdownRange || 'Instagram: last 28 days');
    }

    var fbP = safeObj(platforms.facebook);
    var fbExtras = safeObj(fbP.extras);
    var fbBreakdowns = safeArr(fbExtras.breakdowns);
    if (fbBreakdowns.length) {
      var fbB = safeObj(fbBreakdowns[0]);
      var fbParts = safeArr(fbB.parts).map(function (p) { return { label: p.label, views: p.value }; }).filter(function (p) { return p.label; });
      addBlock('Facebook', fbParts, fbExtras.breakdownRange || 'Facebook: last 28 days');
    }

    if (!blocks.length) { panel.hidden = true; return; }
    panel.hidden = false;
    var sub = $('trafficPanelSub');
    var ranges = [];
    blocks.forEach(function (b) { if (b.range) ranges.push(b.range); });
    if (sub) sub.textContent = ranges.length ? ranges.join(' · ') : 'Where views came from.';
    var container = $('trafficBlocks');
    if (!container) return;
    var html = '';
    blocks.forEach(function (b) {
      html += '<div class="traffic-block">'
        + '<p class="traffic-site">' + esc(b.siteName) + '</p>'
        + '<ul class="traffic-list">' + b.rows + '</ul>'
        + '</div>';
    });
    container.innerHTML = html;
  }

  function renderPlatformVideos(data) {
    var host = $('platformVideos'); if (!host) return;
    var pv = safeObj(data.platformVideos);
    var html = '';
    ['tiktok', 'rumble'].forEach(function (key) {
      var vids = safeArr(pv[key]).filter(function(v){ return v && inSelectedPeriod(v.published, data); });
      var name = PLATFORM_LABELS[key];
      function nd(v) { return isNum(v) ? esc(v.toLocaleString('en-US')) : '<span class="muted">No data</span>'; }
      var rows = '';
      vids.forEach(function (v) {
        if (!v) return;
        var url = v.url && /^https?:\/\//i.test(v.url) ? v.url : '';
        var title = url ? '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + esc(v.title || 'Untitled') + '</a>' : esc(v.title || 'Untitled');
        rows += '<tr><td class="post-text">' + title + '</td><td>' + (v.kind ? '<span class="type-badge">' + esc(v.kind) + '</span>' : '<span class="muted">No data</span>') + '</td><td class="post-date">' + (v.published ? esc(fmtDate(v.published)) : '<span class="muted">No data</span>') + '</td><td class="num">' + nd(v.views) + '</td><td class="num">' + nd(v.likes) + '</td><td class="num">' + nd(v.comments) + '</td></tr>';
      });
      if (!rows) rows = '<tr><td colspan="6" class="empty-cell">' + esc(emptyMessage('No data')) + '</td></tr>';
      html += '<article class="panel"><div class="panel-head"><h3>' + esc(name) + '</h3><p class="panel-sub">Videos listed on ' + esc(name) + ', most views first</p></div>' +
        '<div class="table-wrap" tabindex="0"><table class="data-table compact"><thead><tr><th>Title</th><th>Type</th><th>Published</th><th class="num">Views</th><th class="num">Likes</th><th class="num">Comments</th></tr></thead><tbody>' + rows + '</tbody></table></div></article>';
    });
    host.innerHTML = html;
  }

  function renderWebsiteCard(data) {
    var host = $('websiteCardSlot'); if (!host) return;
    var website = safeObj(data.website);
    var periods = safeObj(website.periods);
    var period = safeObj(periods[state.period]);
    var range = selectedRange(data);
    var trackingStart = '2026-12-15';
    var rangeEnd = range.end || null;
    var unavailable = !website.available || !period || period.hasData !== true || (rangeEnd && rangeEnd < trackingStart);
    var actualStart = typeof period.start === 'string' ? period.start : null;
    var actualEnd = typeof period.end === 'string' ? period.end : null;
    var requestedStart = range.start || trackingStart;
    var clamped = !!(actualStart && requestedStart && actualStart > requestedStart);

    var title = 'Website';
    var subtitle = 'unseenfaultlines.com';
    var noteShort = 'Website traffic only, not included in Total views. Tracking began Dec 15, 2026.';
    var noteDetail = 'Website traffic only, not included in Total views. Tracking began Dec 15, 2026. Source: Cloudflare Web Analytics, refreshed each morning. Days are counted in Mountain Time. No data before tracking began.';

    var html = '<article class="platform-card website-card">';
    html += '<div class="card-top"><div class="card-title">';
    html += '<h3 class="platform-name">' + esc(title) + '</h3>';
    html += '<p class="platform-handle">' + esc(subtitle) + '</p>';
    html += '</div>' + (website.available ? statusPill(unavailable ? 'partial' : 'ok').replace('>Partial<', '>No data yet<') : '') + '</div>';

    if (unavailable) {
      html += '<div class="metrics">';
      html += '<div class="metric"><span class="metric-label">Visits</span><span class="metric-value is-null">No data</span></div>';
      html += '<div class="metric"><span class="metric-label">Page views</span><span class="metric-value is-null">No data</span></div>';
      html += '</div>';
    }
    if (unavailable) {
      html += '<div class="website-lists">';
      html += '<div class="website-list-block"><p class="extras-title">Top pages</p><p class="website-empty">No data</p></div>';
      html += '<div class="website-list-block"><p class="extras-title">Top referrers</p><p class="website-empty">No data</p></div>';
      html += '</div>';
    } else {
      var visits = isNum(period.visits) ? period.visits : null;
      var pageViews = isNum(period.pageViews) ? period.pageViews : null;
      html += '<div class="metrics">';
      html += '<div class="metric"><span class="metric-label">Visits</span><span class="metric-value' + (visits === null ? ' is-null' : '') + '" title="' + esc(visits === null ? 'No data' : fmtNumFull(visits)) + '">' + (visits === null ? 'No data' : esc(fmtNum(visits))) + '</span></div>';
      html += '<div class="metric"><span class="metric-label">Page views</span><span class="metric-value' + (pageViews === null ? ' is-null' : '') + '" title="' + esc(pageViews === null ? 'No data' : fmtNumFull(pageViews)) + '">' + (pageViews === null ? 'No data' : esc(fmtNum(pageViews))) + '</span></div>';
      html += '</div>';

      if (clamped && actualStart && actualEnd) {
        html += '<p class="card-note website-covered">Covers ' + esc(fmtDate(actualStart)) + ' – ' + esc(fmtDate(actualEnd)) + '.</p>';
      } else if (actualStart && actualEnd) {
        html += '<p class="card-note website-covered">Covers ' + esc(fmtDate(actualStart)) + ' – ' + esc(fmtDate(actualEnd)) + '.</p>';
      }

      function renderRankedList(items, labelKey, labelName, emptyLabel) {
        var rows = '';
        var list = safeArr(items).slice(0, 5);
        if (!list.length) {
          return '<div class="website-list-block"><p class="extras-title">' + esc(labelName) + '</p><p class="website-empty">' + esc(emptyLabel) + '</p></div>';
        }
        list.forEach(function (item) {
          var it = safeObj(item);
          var label = it[labelKey];
          var views = isNum(it.pageViews) ? it.pageViews : null;
          rows += '<li><span class="website-list-label" title="' + esc(label == null ? '' : String(label)) + '">' + esc(label == null ? '' : String(label)) + '</span>' +
            '<span class="ex-val">' + (views === null ? 'No data' : esc(fmtNum(views))) + '</span></li>';
        });
        return '<div class="website-list-block"><p class="extras-title">' + esc(labelName) + '</p><ul class="extras-list website-list">' + rows + '</ul></div>';
      }

      html += '<div class="website-lists">';
      html += renderRankedList(period.topPages, 'path', 'Top pages', 'No data');
      html += renderRankedList(period.referrers, 'host', 'Top referrers', 'No data');
      html += '</div>';
    }

    html += '<div class="card-note card-note-more"><p class="website-note-short">' + esc(noteShort) + '</p>' +
      '<button type="button" class="more-details-btn" aria-expanded="false">More details…</button>' +
      '<div class="tile-details" role="dialog" hidden><button type="button" class="tile-details-close" aria-label="Close details">×</button>' +
      '<p class="tile-details-text">' + esc(noteDetail) + '</p></div></div>';
    html += '</article>';
    host.innerHTML = html;
  }

  function updatePeriodControls(data) {
    var range = selectedRange(data || {});
    document.querySelectorAll('.bucket-btn[data-period]').forEach(function (btn) {
      var active = btn.getAttribute('data-period') === state.period;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    setText('periodRangeLabel', range.label);
  }
  function emitPeriodChange(range) {
    var detail = { period: state.period, range: { start: range.start, end: range.end, label: range.label } };
    var event;
    if (typeof window.CustomEvent === 'function') event = new window.CustomEvent('uf:periodchange', { detail: detail });
    else {
      event = document.createEvent('CustomEvent');
      event.initCustomEvent('uf:periodchange', false, false, detail);
    }
    window.dispatchEvent(event);
  }
  function renderPeriod(data) {
    var range = selectedRange(data);
    updatePeriodControls(data);
    renderOverview(data);
    renderPlatforms(data);
    renderWebsiteCard(data);
    renderTrafficSources(data);
    renderCharts(data);
    renderEpisodes();
    renderUpcoming(data);
    renderXPosts(data);
    renderBskyPosts(data);
    renderPlatformVideos(data);
    emitPeriodChange(range);
  }
  function selectPeriod(period) {
    if (PERIODS.indexOf(period) === -1) return;
    state.period = period;
    if (state.data) renderPeriod(state.data);
    else updatePeriodControls({});
  }
  function bindPeriodFilter() {
    document.querySelectorAll('.bucket-btn[data-period]').forEach(function (btn) {
      btn.addEventListener('click', function () { selectPeriod(btn.getAttribute('data-period') || 'all'); });
    });
  }
  function renderAll(data){
    state.data=data; setText('generatedLabel', data.generatedLabel || (data.generatedAt ? fmtDate(data.generatedAt) : 'not available'));
    renderPeriod(data);
  }
  var REC_URL = './data/recommendations.json';
  function recDecision(v){ var s=String(v||'').trim().toLowerCase(); return s==='approved'?'approved':(s==='denied'?'denied':(s==='pending'?'pending':'unknown')); }
  function recStage(v){ var s=String(v||'').trim().toLowerCase().replace(/[_\s]+/g,'-'); if(s==='not-started'||s==='notstarted') return 'not-started'; if(s==='in-progress'||s==='inprogress') return 'in-progress'; if(s==='done'||s==='complete'||s==='completed') return 'done'; return 'unknown'; }
  function pickNewestRecommendation(data) {
    var obj = safeObj(data);
    // New format: {items: [...]}. Also accept legacy single-note shape.
    var raw = Array.isArray(obj.items) ? obj.items.slice() : (obj.text || obj.note || obj.summary ? [obj] : []);
    var items = [];
    for (var i = 0; i < raw.length; i++) {
      var it = safeObj(raw[i]);
      if (!it || (!it.note && !it.summary && !it.text)) continue;
      items.push({ item: it, idx: i, date: String(it.date || ''), current: it.current === true, decision: recDecision(it.decision), stage: recStage(it.stage) });
    }
    if (!items.length) return null;
    items.sort(function(a,b){ if(a.date !== b.date) return a.date < b.date ? 1 : -1; return b.idx - a.idx; }); // newest first, tie=last in list
    for (var j = 0; j < items.length; j++) { if (items[j].current) return items[j].item; }
    for (var k = 0; k < items.length; k++) { if (items[k].decision === 'approved' && items[k].stage === 'in-progress') return items[k].item; }
    return items[0].item;
  }
  function renderRecommendation(data){
    var section = $('aiNote');
    var textEl = $('aiNoteText');
    var metaEl = $('aiNoteMeta');
    var linkEl = $('aiNoteLink');
    if (!section || !textEl) return;
    var note = pickNewestRecommendation(data);
    if (!note) { section.hidden = true; return; }
    var text = '';
    if (typeof note.note === 'string' && note.note.trim()) text = note.note.trim();
    else if (typeof note.summary === 'string' && note.summary.trim()) text = note.summary.trim();
    else if (typeof note.text === 'string' && note.text.trim()) text = note.text.trim(); // legacy
    if (!text) { section.hidden = true; return; }
    textEl.textContent = text; // textContent only (no innerHTML of data)
    var from = typeof note.from === 'string' ? note.from.trim() : '';
    var date = typeof note.date === 'string' ? note.date.trim() : '';
    var dm = date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (dm) date = MONTHS[+dm[2]-1] + ' ' + (+dm[3]) + ', ' + dm[1];
    var meta = [from, date].filter(Boolean).join(' · ');
    if (metaEl) { metaEl.textContent = meta; metaEl.hidden = !meta; }
    if (linkEl) {
      var link = typeof note.link === 'string' ? note.link.trim() : '';
      if (link && /^https?:\/\//i.test(link)) {
        var label = (typeof note.label === 'string' && note.label.trim()) ? note.label.trim() : 'Read more';
        linkEl.textContent = label;
        linkEl.setAttribute('href', link);
        linkEl.hidden = false;
      } else {
        linkEl.removeAttribute('href');
        linkEl.hidden = true;
      }
    }
    section.hidden = false;
  }
  function loadRecommendation(){
    return fetch(REC_URL, { cache: 'no-store' })
      .then(function(res){ if(!res.ok) throw new Error('HTTP '+res.status); return res.json(); })
      .then(function(data){ renderRecommendation(safeObj(data)); })
      .catch(function(err){ console.warn('Recommendation note not shown:', err); var section = $('aiNote'); if (section) section.hidden = true; });
  }

  function init(){
    bindPeriodFilter(); bindTileDetails(); bindCardDetails(); bindFilters(); bindTableSort();
    loadRecommendation(); // separate fetch; failure must not trigger the page error
    fetch(DATA_URL, { cache: 'no-store' })
      .then(function(res){ if(!res.ok) throw new Error('HTTP '+res.status); return res.json(); })
      .then(function(data){ renderAll(safeObj(data)); })
      .catch(function(err){
        console.error('Failed to load stats:', err); showError();
        setText('generatedLabel','not available');
        $('summaryStrip').innerHTML='<div class="panel period-empty">No data loaded.</div>';
        $('platformGrid').innerHTML='<div class="panel" style="padding:20px;color:#8FA3BF;">No data loaded.</div>';
        $('chartYtViews').innerHTML='<div class="chart-empty">No data loaded.</div>';
        $('chartFollowers').innerHTML='<div class="chart-empty">No data loaded.</div>';
        $('episodesBody').innerHTML='<tr><td colspan="9" class="empty-cell">No data loaded.</td></tr>';
        $('upcomingList').innerHTML='<p class="muted" style="padding:14px 20px;">No data loaded.</p>';
        $('xPostsBody').innerHTML='<tr><td colspan="6" class="empty-cell">No data loaded.</td></tr>';
        $('bskyPostsBody').innerHTML='<tr><td colspan="5" class="empty-cell">No data loaded.</td></tr>';
      });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
