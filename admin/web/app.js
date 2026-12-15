/* Unseen Faultlines Admin dashboard - reads ./data/stats.json and renders. No dependencies. */
(function () {
  'use strict';
  var DATA_URL = './data/stats.json';
  var PLATFORM_ORDER = ['youtube', 'x', 'bluesky', 'facebook', 'instagram', 'tiktok', 'rumble'];
  var PLATFORM_COLORS = { youtube: '#E89B2D', x: '#8FA3BF', bluesky: '#5AA9E6', facebook: '#7B8FB8', instagram: '#D08A6A', tiktok: '#4FD1C5', rumble: '#9BD35A' };
  var PLATFORM_LABELS = { youtube: 'YouTube', x: 'X', bluesky: 'Bluesky', facebook: 'Facebook', instagram: 'Instagram', tiktok: 'TikTok', rumble: 'Rumble' };
  var state = { data: null, episodeFilter: 'all', sortKey: 'published', sortDir: 'desc' };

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
  function fmtDate(iso) { var d = parseDate(iso); return d ? MONTHS[d.getUTCMonth()] + ' ' + d.getUTCDate() + ', ' + d.getUTCFullYear() : (iso ? String(iso) : '—'); }
  function fmtDateShort(iso) { var d = parseDate(iso); return d ? MONTHS[d.getUTCMonth()] + ' ' + d.getUTCDate() : (iso ? String(iso) : '—'); }
  function setText(id, t) { var el = $(id); if (el) el.textContent = t; }
  function showError() { var el = $('dataError'); if (el) el.hidden = false; }

  function renderOverviewExtra(data) {
    var host = $('summaryExtra');
    if (!host) return;
    var tiles = safeArr(safeObj(data.overview).tiles);
    host.innerHTML = tiles.map(function (t) {
      var muted = t.text != null;
      var val = muted ? esc(t.text) : (isNum(t.value) ? esc(fmtNum(t.value)) : '—');
      return '<div class="summary-card"><p class="summary-label">' + esc(t.label) + '</p>' +
        '<p class="summary-value' + (muted ? ' summary-value-muted' : '') + '">' + val + '</p>' +
        '<p class="summary-note">' + esc(t.note || '') + '</p></div>';
    }).join('');
    host.hidden = !tiles.length;
  }

  function renderSummary(data) {
    var platforms = safeObj(data.platforms), total = 0, has = false, ytViews = null;
    PLATFORM_ORDER.forEach(function (key) {
      safeArr(safeObj(platforms[key]).metrics).forEach(function (m) {
        if (!m) return;
        if (m.key === 'followers' && isNum(m.value)) { total += m.value; has = true; }
        if (key === 'youtube' && m.key === 'views' && isNum(m.value)) ytViews = m.value;
      });
    });
    setText('sumFollowers', has ? fmtNum(total) : '—');
    setText('sumYtViews', isNum(ytViews) ? fmtNum(ytViews) : '—');
    setText('sumPosts', String(Object.keys(data.platforms||{}).reduce(function(t,k){var p=data.platforms[k];var m=((p&&p.metrics)||[]).filter(function(x){return x.key==='posts'||(k==='youtube'&&x.key==='videos');})[0];return t+(m&&m.value!=null?m.value:0);},0)));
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
    var platforms = safeObj(data.platforms), connectMap = {};
    safeArr(data.connectLater).forEach(function (it) { if (it && it.platform) connectMap[it.platform] = safeArr(it.steps); });
    var html = '';
    PLATFORM_ORDER.forEach(function (key) {
      var p = safeObj(platforms[key]), name = p.name || PLATFORM_LABELS[key] || key;
      var handle = p.handle || '', url = p.url || '', status = p.status || 'unavailable';
      var note = p.note || '', metrics = safeArr(p.metrics), extras = safeObj(p.extras), isConnect = status === 'connect-later';
      html += '<article class="platform-card' + (isConnect ? ' connect-later' : '') + '"><div class="card-top"><div class="card-title">';
      html += '<h3 class="platform-name">' + esc(name) + '</h3>';
      if (handle) html += '<p class="platform-handle">' + (url ? '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + esc(handle) + '</a>' : esc(handle)) + '</p>';
      html += '</div>' + statusPill(status) + '</div><div class="metrics">';
      if (!metrics.length) {
        html += '<div class="metric"><span class="metric-label">Metrics</span><span class="metric-value is-null">—</span><div class="metric-deltas"><span class="delta-note">not available</span></div></div>';
      } else {
        metrics.forEach(function (m) {
          if (!m) return;
          var val = m.value, nc = isNum(val) ? '' : ' is-null';
          html += '<div class="metric"><span class="metric-label">' + esc(m.label || m.key || 'Metric') + '</span>';
          var noDataText = (key === 'tiktok' || key === 'rumble') ? 'No data' : '—';
          html += '<span class="metric-value' + nc + '" title="' + esc(isNum(val) ? fmtNumFull(val) : noDataText) + '">' + (isNum(val) ? esc(fmtNum(val)) : noDataText) + '</span>';
          html += '<div class="metric-deltas">' + deltaHtml(m.change7,'7d') + deltaHtml(m.change30,'30d');
          if (!isNum(val) && key !== 'tiktok' && key !== 'rumble') html += '<span class="delta-note">not available</span>';
          else if (m.changeNote && (isNum(m.change7) || isNum(m.change30))) html += '<span class="delta-note" title="' + esc(m.changeNote) + '">' + esc(m.changeNote) + '</span>';
          html += '</div></div>';
        });
      }
      html += '</div>';
      if (note) html += '<p class="card-note">' + esc(note) + '</p>';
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

  function renderLineChart(containerId, series, opts) {
    var el = $(containerId); if (!el) return;
    opts = opts || {};
    var all = []; series.forEach(function (s) { safeArr(s.points).forEach(function (p) { all.push(p); }); });
    if (!all.length) { el.innerHTML = '<div class="chart-empty">No history yet. More history builds up daily.</div>'; return; }
    var W=640,H=280,m={t:18,r:20,b:36,l:58}, iw=W-m.l-m.r, ih=H-m.t-m.b;
    var dates=[], seen={}; all.forEach(function(p){ if(!seen[p.date]){ seen[p.date]=true; dates.push(p.date);} });
    dates.sort(function(a,b){ return dateTs(a)-dateTs(b); });
    var idxMap={}; dates.forEach(function(d,i){ idxMap[d]=i; });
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
    series.forEach(function(s){ var pts=safeArr(s.points).slice().sort(function(a,b){return dateTs(a.date)-dateTs(b.date);}); if(!pts.length) return;
      if(pts.length>=2){ var d=''; pts.forEach(function(p,idx){ d += (idx===0?'M':'L')+xFor(p.date).toFixed(1)+' '+yFor(p.value).toFixed(1)+' '; }); svg += '<path d="'+d.trim()+'" fill="none" stroke="'+esc(s.color)+'" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>'; }
      pts.forEach(function(p){ var x=xFor(p.date), y=yFor(p.value); svg += '<circle cx="'+x.toFixed(1)+'" cy="'+y.toFixed(1)+'" r="3.5" fill="'+esc(s.color)+'" stroke="#0A1628" stroke-width="1.5"><title>'+esc(s.name)+': '+esc(fmtNumFull(p.value))+' ('+esc(fmtDate(p.date))+')</title></circle>'; });
    });
    svg += '<line x1="'+m.l+'" y1="'+m.t+'" x2="'+m.l+'" y2="'+(m.t+ih)+'" stroke="#2a4266" stroke-width="1"/>';
    svg += '<line x1="'+m.l+'" y1="'+(m.t+ih)+'" x2="'+(W-m.r)+'" y2="'+(m.t+ih)+'" stroke="#2a4266" stroke-width="1"/></svg>';
    el.innerHTML = svg;
  }
  function renderLegend(containerId, series) {
    var el=$(containerId); if(!el) return; if(!series||!series.length){ el.innerHTML=''; return; }
    var html=''; series.forEach(function(s){ html += '<span class="legend-item"><span class="legend-swatch" style="background:'+esc(s.color)+'"></span>'+esc(s.name)+'</span>'; }); el.innerHTML=html;
  }
  function renderCharts(data) {
    var history = safeArr(data.history).slice().sort(function(a,b){ return dateTs(a.date)-dateTs(b.date); });
    var ytPoints=[]; history.forEach(function(h){ var yt=safeObj(h.youtube); if(isNum(yt.views)) ytPoints.push({date:h.date, value:yt.views}); });
    renderLineChart('chartYtViews', [{name:'Views', color:'#E89B2D', points:ytPoints}], {valueLabel:'views'});
    var fSeries=[];
    PLATFORM_ORDER.forEach(function(key){
      var pts=[]; history.forEach(function(h){ var obj=safeObj(h[key]); var v=isNum(obj.subscribers)?obj.subscribers:obj.followers; if(isNum(v)) pts.push({date:h.date,value:v}); });
      if(pts.length) fSeries.push({name:PLATFORM_LABELS[key]||key, color:PLATFORM_COLORS[key]||'#8FA3BF', points:pts});
    });
    renderLineChart('chartFollowers', fSeries, {valueLabel:'followers'});
    renderLegend('followersLegend', fSeries);
  }

  function cellNum(v){ return isNum(v) ? esc(v.toLocaleString('en-US')) : '<span class="muted">—</span>'; }
  function cellDelta(v){ if(!isNum(v)) return '<span class="muted">—</span>'; var cls=v>0?'pos':(v<0?'neg':'zero'); return '<span class="delta '+cls+'">'+esc(fmtDelta(v))+'</span>'; }
  function cellPct(v){ return isNum(v) ? esc(v.toFixed(1).replace(/\.0$/,''))+'%' : '<span class="muted">—</span>'; }
  function cellHours(v){ return isNum(v) ? esc(v.toLocaleString('en-US',{minimumFractionDigits:0,maximumFractionDigits:1})) : '<span class="muted">—</span>'; }

  function renderEpisodes() {
    var data = state.data || {};
    var filtered = safeArr(data.episodes).filter(function(ep){ return ep && (state.episodeFilter==='all' || ep.type===state.episodeFilter); });
    var key=state.sortKey, dir=state.sortDir==='asc'?1:-1;
    filtered.sort(function(a,b){
      var av=a[key], bv=b[key], aN=(av==null||av===''), bN=(bv==null||bv==='');
      if(aN&&bN) return 0; if(aN) return 1; if(bN) return -1;
      if(key==='published') return (dateTs(av)-dateTs(bv))*dir;
      if(typeof av==='number' && typeof bv==='number') return (av-bv)*dir;
      return String(av).localeCompare(String(bv), undefined, {sensitivity:'base'})*dir;
    });
    var tbody=$('episodesBody'); if(!tbody) return;
    if(!filtered.length){ tbody.innerHTML='<tr><td colspan="9" class="empty-cell">No videos to show.</td></tr>'; return; }
    var html='';
    filtered.forEach(function(ep){
      var title=ep.title||'Untitled', url=ep.url||'';
      var titleHtml = url ? '<a href="'+esc(url)+'" target="_blank" rel="noopener noreferrer">'+esc(title)+'</a>' : esc(title);
      html += '<tr><td>'+titleHtml+'</td>';
      html += '<td>'+(ep.type?'<span class="type-badge">'+esc(ep.type)+'</span>':'<span class="muted">—</span>')+'</td>';
      html += '<td class="num">'+esc(fmtDate(ep.published))+'</td>';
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

  // Coming up: schedule table with per-platform status dots (YT / FB / X / IG).
  var SCHED_PLATFORMS=[['yt','YouTube'],['fb','Facebook'],['x','X'],['ig','Instagram']];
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
      SCHED_PLATFORMS.map(function(pp){ return '<th scope="col" class="c-plat" title="'+pp[1]+'"><abbr title="'+pp[1]+'">'+pp[0].toUpperCase()+'</abbr></th>'; }).join('')+
      '</tr></thead><tbody id="upcomingBody"'+(schedShowHidden?' class="show-finished"':'')+'>'+rows+'</tbody></table>'+
      '<div class="sched-footer"><div class="sched-legend" aria-label="Status colors">'+legend+'</div>'+
      '<button type="button" id="schedToggle" class="sched-toggle" aria-expanded="'+schedShowHidden+'">'+(schedShowHidden?'Hide finished':'Show hidden ('+hiddenCount+')')+'</button></div>';
    var btn=$('schedToggle');
    if(btn) btn.addEventListener('click', function(){ schedShowHidden=!schedShowHidden; renderUpcoming(data); var b=$('schedToggle'); if(b) b.focus(); });
  }
  function renderXPosts(data){
    var tbody=$('xPostsBody'); if(!tbody) return; var posts=safeArr(data.xPosts);
    if(!posts.length){ tbody.innerHTML='<tr><td colspan="6" class="empty-cell">No recent posts.</td></tr>'; return; }
    var html=''; posts.forEach(function(p){ if(!p) return; html += '<tr><td class="post-date">'+esc(fmtDate(p.at))+'</td><td class="post-text">'+esc(p.text||'')+(p.isReply?'<span class="post-flag">Reply</span>':'')+'</td><td class="num">'+cellNum(p.impressions)+'</td><td class="num">'+cellNum(p.likes)+'</td><td class="num">'+cellNum(p.reposts)+'</td><td class="num">'+cellNum(p.replies)+'</td></tr>'; });
    tbody.innerHTML=html;
  }
  function renderBskyPosts(data){
    var tbody=$('bskyPostsBody'); if(!tbody) return; var posts=safeArr(data.bskyPosts);
    if(!posts.length){ tbody.innerHTML='<tr><td colspan="5" class="empty-cell">No recent posts.</td></tr>'; return; }
    var html=''; posts.forEach(function(p){ if(!p) return; html += '<tr><td class="post-date">'+esc(fmtDate(p.at))+'</td><td class="post-text">'+esc(p.text||'')+'</td><td class="num">'+cellNum(p.likes)+'</td><td class="num">'+cellNum(p.reposts)+'</td><td class="num">'+cellNum(p.replies)+'</td></tr>'; });
    tbody.innerHTML=html;
  }

  function renderTrafficSources(data) {
    var panel = $('trafficPanel'); if (!panel) return;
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
      var vids = safeArr(pv[key]);
      var name = PLATFORM_LABELS[key];
      function nd(v) { return isNum(v) ? esc(v.toLocaleString('en-US')) : '<span class="muted">No data</span>'; }
      var rows = '';
      vids.forEach(function (v) {
        if (!v) return;
        var url = v.url && /^https?:\/\//i.test(v.url) ? v.url : '';
        var title = url ? '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + esc(v.title || 'Untitled') + '</a>' : esc(v.title || 'Untitled');
        rows += '<tr><td class="post-text">' + title + '</td><td>' + (v.kind ? '<span class="type-badge">' + esc(v.kind) + '</span>' : '<span class="muted">No data</span>') + '</td><td class="post-date">' + (v.published ? esc(fmtDate(v.published)) : '<span class="muted">No data</span>') + '</td><td class="num">' + nd(v.views) + '</td><td class="num">' + nd(v.likes) + '</td><td class="num">' + nd(v.comments) + '</td></tr>';
      });
      if (!rows) rows = '<tr><td colspan="6" class="empty-cell">No data</td></tr>';
      html += '<article class="panel"><div class="panel-head"><h3>' + esc(name) + '</h3><p class="panel-sub">Videos listed on ' + esc(name) + ', most views first</p></div>' +
        '<div class="table-wrap" tabindex="0"><table class="data-table compact"><thead><tr><th>Title</th><th>Type</th><th>Published</th><th class="num">Views</th><th class="num">Likes</th><th class="num">Comments</th></tr></thead><tbody>' + rows + '</tbody></table></div></article>';
    });
    host.innerHTML = html;
  }

  function renderAll(data){
    state.data=data; setText('generatedLabel', data.generatedLabel || (data.generatedAt ? fmtDate(data.generatedAt) : 'not available'));
    renderSummary(data); renderOverviewExtra(data); renderPlatforms(data); renderTrafficSources(data); renderCharts(data); renderEpisodes(); renderUpcoming(data); renderXPosts(data); renderBskyPosts(data); renderPlatformVideos(data);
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
    bindFilters(); bindTableSort();
    loadRecommendation(); // separate fetch; failure must not trigger the page error
    fetch(DATA_URL, { cache: 'no-store' })
      .then(function(res){ if(!res.ok) throw new Error('HTTP '+res.status); return res.json(); })
      .then(function(data){ renderAll(safeObj(data)); })
      .catch(function(err){
        console.error('Failed to load stats:', err); showError();
        setText('generatedLabel','not available'); setText('sumFollowers','—'); setText('sumYtViews','—'); setText('sumPosts','—');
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
