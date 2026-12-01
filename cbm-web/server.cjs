'use strict';
const http = require('http');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PORT = process.env.PORT || 3789;
const BIN = process.env.CBM_BIN || 'codebase-memory-mcp';
const TOOL_TIMEOUT = 300_000;
const INDEX_TIMEOUT = 900_000;

function runTool(tool, args) {
  const argFile = path.join(os.tmpdir(), `cbm-args-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
  fs.writeFileSync(argFile, JSON.stringify(args || {}));
  try {
    const r = spawnSync(BIN, ['cli', tool, '--args-file', argFile], {
      encoding: 'utf8',
      timeout: tool === 'index_repository' ? INDEX_TIMEOUT : TOOL_TIMEOUT,
      windowsHide: true,
    });
    if (r.error) return { error: `spawn failed: ${r.error.message}` };
    if (r.status !== 0) {
      const msg = (r.stderr || '').split('\n').filter(l => l && !l.startsWith('level=info')).join('\n');
      return { error: msg || `exit ${r.status}` };
    }
    const out = (r.stdout || '').trim();
    try { return JSON.parse(out); } catch { return { raw: out }; }
  } finally {
    try { fs.unlinkSync(argFile); } catch {}
  }
}

function send(res, code, body) {
  const data = JSON.stringify(body);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(data);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const p = url.pathname;

  if (p === '/' || p === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(PAGE);
  }

  if (req.method === 'POST' && p === '/api') {
    let body = '';
    req.on('data', c => (body += c));
    req.on('end', () => {
      try {
        const { tool, args } = JSON.parse(body || '{}');
        if (!tool) return send(res, 400, { error: 'tool required' });
        send(res, 200, runTool(tool, args || {}));
      } catch (e) {
        send(res, 400, { error: `bad json: ${e.message}` });
      }
    });
    return;
  }

  if (p.startsWith('/api/')) {
    const tool = p.slice(5);
    const args = Object.fromEntries(url.searchParams.entries());
    for (const k of Object.keys(args)) {
      if (args[k] === 'true') args[k] = true;
      else if (args[k] === 'false') args[k] = false;
      else if (/^-?\d+$/.test(args[k])) args[k] = Number(args[k]);
      else if (args[k].startsWith('[')) { try { args[k] = JSON.parse(args[k]); } catch {} }
    }
    send(res, 200, runTool(tool, args));
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('not found');
});

server.listen(PORT, () => {
  console.log(`codebase-memory dashboard: http://localhost:${PORT}`);
});

const PAGE = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>codebase-memory dashboard</title>
<style>
:root{--bg:#0d1117;--panel:#161b22;--border:#30363d;--text:#e6edf3;--dim:#8b949e;--accent:#58a6ff;--green:#3fb950;--red:#f85149;--yellow:#d29922}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:14px/1.5 -apple-system,Segoe UI,Roboto,sans-serif}
header{display:flex;align-items:center;gap:12px;padding:12px 20px;border-bottom:1px solid var(--border);position:sticky;top:0;background:var(--bg);z-index:10}
header h1{font-size:16px;margin:0;flex:0 0 auto}
header .spacer{flex:1}
select,button,input,textarea{background:var(--panel);color:var(--text);border:1px solid var(--border);border-radius:6px;padding:6px 10px;font:inherit}
button{cursor:pointer}
button:hover{border-color:var(--accent)}
button.primary{background:var(--accent);color:#0d1117;border:none;font-weight:600}
main{padding:20px;max-width:1400px;margin:0 auto}
.tabs{display:flex;gap:4px;margin-bottom:16px;flex-wrap:wrap}
.tab{padding:8px 16px;border:1px solid var(--border);border-radius:6px 6px 0 0;cursor:pointer;background:var(--panel);color:var(--dim)}
.tab.active{background:var(--accent);color:#0d1117;font-weight:600;border-color:var(--accent)}
.pane{display:none}
.pane.active{display:block}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px;margin-bottom:16px}
.card{background:var(--panel);border:1px solid var(--border);border-radius:8px;padding:14px}
.card h3{margin:0 0 6px;font-size:13px;color:var(--dim);text-transform:uppercase;letter-spacing:.5px}
.card .big{font-size:26px;font-weight:700}
.card .sub{color:var(--dim);font-size:12px}
table{width:100%;border-collapse:collapse;font-size:13px}
th,td{text-align:left;padding:6px 10px;border-bottom:1px solid var(--border);vertical-align:top}
th{color:var(--dim);font-weight:600;white-space:nowrap}
tr:hover td{background:rgba(88,166,255,.06)}
.mono{font-family:Consolas,monospace;font-size:12px}
code{background:var(--panel);border:1px solid var(--border);border-radius:4px;padding:1px 5px;font-family:Consolas,monospace;font-size:12px}
pre{background:var(--panel);border:1px solid var(--border);border-radius:8px;padding:14px;overflow:auto;max-height:600px;font-size:12px;font-family:Consolas,monospace;white-space:pre-wrap;word-break:break-word}
.row{display:flex;gap:10px;align-items:center;margin-bottom:12px;flex-wrap:wrap}
.badge{display:inline-block;padding:1px 8px;border-radius:10px;font-size:11px;background:var(--panel);border:1px solid var(--border);color:var(--dim)}
.badge.g{color:var(--green)}.badge.y{color:var(--yellow)}.badge.r{color:var(--red)}
.err{color:var(--red);border:1px solid var(--red);background:rgba(248,81,73,.08);border-radius:8px;padding:12px;white-space:pre-wrap}
.hidden{display:none}
summary{cursor:pointer;color:var(--accent)}
a{color:var(--accent);text-decoration:none}
a:hover{text-decoration:underline}
#projStats{display:flex;gap:16px;flex-wrap:wrap;margin-bottom:12px}
#projStats .stat{background:var(--panel);border:1px solid var(--border);border-radius:8px;padding:10px 16px;min-width:120px}
#projStats .stat .v{font-size:20px;font-weight:700}
#projStats .stat .l{font-size:11px;color:var(--dim);text-transform:uppercase}
</style>
</head>
<body>
<header>
  <h1>codebase-memory dashboard</h1>
  <select id="project"></select>
  <span class="spacer"></span>
  <span id="binStatus" class="badge"></span>
</header>
<main>
<div class="tabs">
  <div class="tab active" data-tab="overview">Overview</div>
  <div class="tab" data-tab="search">Search</div>
  <div class="tab" data-tab="trace">Trace</div>
  <div class="tab" data-tab="cypher">Cypher</div>
  <div class="tab" data-tab="changes">Changes</div>
  <div class="tab" data-tab="raw">Raw tools</div>
</div>

<div id="pane-overview" class="pane active">
  <div id="projStats"></div>
  <div class="grid" id="archCards"></div>
  <div class="card"><h3>Architecture clusters</h3><div id="clusters"></div></div>
  <div class="card" style="margin-top:12px"><h3>Entry points</h3><div id="entryPoints"></div></div>
</div>

<div id="pane-search" class="pane">
  <div class="row">
    <input id="q" placeholder="natural language or keyword, e.g. update settings" style="min-width:320px">
    <input id="namePat" placeholder="regex name pattern, e.g. .*Handler.*">
    <select id="label"><option value="">any label</option><option>Function</option><option>Method</option><option>Class</option><option>Route</option><option>Variable</option></select>
    <input id="filePat" placeholder="file pattern, e.g. *.go">
    <button id="btnSearch" class="primary">Search</button>
  </div>
  <div id="searchMeta" class="badge hidden"></div>
  <table id="searchResults" class="hidden"><thead><tr><th>Name</th><th>Type</th><th>File</th><th>Line</th><th></th></tr></thead><tbody></tbody></table>
  <pre id="snippet" class="hidden"></pre>
</div>

<div id="pane-trace" class="pane">
  <div class="row">
    <input id="fn" placeholder="function name" style="min-width:260px">
    <select id="direction"><option value="both">both</option><option value="inbound">inbound</option><option value="outbound">outbound</option></select>
    <select id="mode"><option value="calls">calls</option><option value="data_flow">data flow</option><option value="cross_service">cross service</option></select>
    <input id="depth" value="3" style="width:70px">
    <button id="btnTrace" class="primary">Trace</button>
  </div>
  <pre id="traceOut"></pre>
</div>

<div id="pane-cypher" class="pane">
  <div class="row">
    <textarea id="cypher" rows="4" style="flex:1" placeholder="MATCH (f:Function) WHERE f.qualified_name CONTAINS 'auth' RETURN f.qualified_name LIMIT 50">MATCH (f:Function) WHERE f.transitive_loop_depth >= 2 RETURN f.qualified_name, f.transitive_loop_depth ORDER BY f.transitive_loop_depth DESC LIMIT 25</textarea>
    <button id="btnCypher" class="primary">Run</button>
  </div>
  <div id="cypherOut"></div>
</div>

<div id="pane-changes" class="pane">
  <div class="row">
    <input id="since" value="HEAD~5" style="min-width:160px">
    <input id="depthC" value="2" style="width:70px">
    <button id="btnChanges" class="primary">Detect changes</button>
  </div>
  <pre id="changesOut"></pre>
</div>

<div id="pane-raw" class="pane">
  <div class="row">
    <select id="rawTool">
      <option value="get_architecture">get_architecture</option>
      <option value="get_graph_schema">get_graph_schema</option>
      <option value="search_code">search_code</option>
      <option value="get_code_snippet">get_code_snippet</option>
      <option value="index_status">index_status</option>
      <option value="detect_changes">detect_changes</option>
      <option value="list_projects">list_projects</option>
    </select>
    <input id="rawArgs" placeholder='args JSON, e.g. {"name_pattern":".*auth.*"}' style="min-width:380px">
    <button id="btnRaw" class="primary">Run</button>
  </div>
  <pre id="rawOut"></pre>
</div>
</main>

<script>
const $ = id => document.getElementById(id);
let projects = [];

async function api(tool, args = {}) {
  const r = await fetch('/api', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tool, args }) });
  return r.json();
}
function errBox(msg) { return '<div class="err">' + esc(String(msg)) + '</div>'; }
function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;' }[c])); }
function fmt(n) { return n == null ? '—' : Number(n).toLocaleString(); }
function showOut(el, obj) { el.innerHTML = obj && obj.error ? errBox(obj.error) : '<pre>' + esc(JSON.stringify(obj, null, 2)) + '</pre>'; }
function isObj(v) { return v && typeof v === 'object' && !Array.isArray(v); }

document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => {
  document.querySelectorAll('.tab').forEach(x => x.classList.remove('active'));
  document.querySelectorAll('.pane').forEach(x => x.classList.remove('active'));
  t.classList.add('active');
  $('pane-' + t.dataset.tab).classList.add('active');
}));

async function loadProjects() {
  const data = await api('list_projects');
  if (data.error) { $('binStatus').textContent = 'ERR'; $('binStatus').classList.add('r'); return; }
  projects = data.projects || [];
  $('binStatus').textContent = projects.length + ' indexed';
  $('project').innerHTML = projects.map(p => '<option>' + p.name + '</option>').join('');
  loadOverview();
}

async function loadOverview() {
  const name = $('project').value;
  if (!name) return;
  const [status, arch] = await Promise.all([
    api('index_status', { project: name }),
    api('get_architecture', { project: name }),
  ]);
  const p = projects.find(x => x.name === name) || {};
  const nodes = status && status.nodes != null ? status.nodes : p.nodes;
  const edges = status && status.edges != null ? status.edges : p.edges;
  $('projStats').innerHTML =
    '<div class="stat"><div class="v">' + fmt(nodes) + '</div><div class="l">nodes</div></div>' +
    '<div class="stat"><div class="v">' + fmt(edges) + '</div><div class="l">edges</div></div>' +
    '<div class="stat"><div class="v">' + (p.git && p.git.branch ? esc(p.git.branch) : '—') + '</div><div class="l">branch</div></div>' +
    '<div class="stat"><div class="v">' + (status && status.indexed_files != null ? fmt(status.indexed_files) : '—') + '</div><div class="l">files</div></div>';
  if (arch && arch.error) { $('archCards').innerHTML = errBox(arch.error); return; }
  const a = arch;
  const cards = [];
  if (a.packages) cards.push(['packages', a.packages.length]);
  if (a.languages) cards.push(['languages', Object.keys(a.languages).length]);
  if (a.routes) cards.push(['routes', Array.isArray(a.routes) ? a.routes.length : '—']);
  if (a.entry_points) cards.push(['entry points', Array.isArray(a.entry_points) ? a.entry_points.length : '—']);
  $('archCards').innerHTML = cards.map(([l, v]) => '<div class="card"><h3>' + l + '</h3><div class="big">' + fmt(v) + '</div></div>').join('') || '<div class="card">no overview data</div>';
  const cl = a.clusters || [];
  $('clusters').innerHTML = cl.length ? '<table><thead><tr><th>Label</th><th>Members</th><th>Cohesion</th><th>Top nodes</th></tr></thead><tbody>' +
    cl.map(c => '<tr><td><b>' + esc(c.label || c.id || '?') + '</b></td><td>' + fmt(c.member_count || (c.top_nodes || []).length) + '</td><td>' + (c.cohesion_score != null ? c.cohesion_score.toFixed(2) : '—') + '</td><td class="mono">' + esc((c.top_nodes || []).slice(0, 3).join(', ')) + '</td></tr>').join('') + '</tbody></table>'
    : '<div class="sub">no clusters</div>';
  const ep = a.entry_points || [];
  $('entryPoints').innerHTML = ep.length ? '<table><thead><tr><th>Name</th><th>File</th></tr></thead><tbody>' +
    ep.slice(0, 30).map(e => '<tr><td class="mono">' + esc(typeof e === 'string' ? e : (e.qualified_name || e.name || JSON.stringify(e))) + '</td><td class="mono">' + esc(e.file_path || '') + '</td></tr>').join('') + '</tbody></table>'
    : '<div class="sub">none</div>';
}

$('project').addEventListener('change', loadOverview);

$('btnSearch').addEventListener('click', async () => {
  const args = { project: $('project').value };
  if ($('q').value.trim()) args.query = $('q').value.trim();
  if ($('namePat').value.trim()) args.name_pattern = $('namePat').value.trim();
  if ($('label').value) args.label = $('label').value;
  if ($('filePat').value.trim()) args.file_pattern = $('filePat').value.trim();
  const data = await api('search_graph', args);
  if (data.error) { $('searchMeta').classList.remove('hidden'); $('searchMeta').textContent = 'error'; $('searchResults').classList.add('hidden'); $('snippet').classList.add('hidden'); $('searchResults').previousElementSibling && 0; showOut($('snippet'), data); return; }
  const results = data.results || [];
  $('searchMeta').classList.remove('hidden');
  $('searchMeta').textContent = results.length + ' shown / ' + fmt(data.total) + (data.has_more ? ' (has more)' : '');
  $('searchResults').classList.remove('hidden');
  $('searchResults').querySelector('tbody').innerHTML = results.map(r =>
    '<tr><td class="mono">' + esc(r.qualified_name || r.name || r) + '</td><td>' + esc(r.label || r.type || '') + '</td><td class="mono">' + esc(r.file_path || r.file || '') + '</td><td>' + fmt(r.line || r.line_number) + '</td>' +
    '<td><a href="#" data-qn="' + esc((r.qualified_name || r.name || '').replace(/"/g, '&quot;')) + '">source</a></td></tr>').join('');
});

$('searchResults').addEventListener('click', async e => {
  const a = e.target.closest('a[data-qn]');
  if (!a) return;
  e.preventDefault();
  const data = await api('get_code_snippet', { project: $('project').value, qualified_name: a.dataset.qn });
  if (data.error) { $('snippet').innerHTML = errBox(data.error); }
  else { $('snippet').innerHTML = '<pre>' + esc(data.source || JSON.stringify(data, null, 2)) + '</pre>'; }
  $('snippet').classList.remove('hidden');
});

$('btnTrace').addEventListener('click', async () => {
  const data = await api('trace_path', { project: $('project').value, function_name: $('fn').value, direction: $('direction').value, mode: $('mode').value, depth: Number($('depth').value) || 3 });
  showOut($('traceOut'), data);
});

$('btnCypher').addEventListener('click', async () => {
  const data = await api('query_graph', { project: $('project').value, query: $('cypher').value });
  const out = $('cypherOut');
  if (data.error) { out.innerHTML = errBox(data.error); return; }
  const rows = data.results || data.rows || [];
  if (Array.isArray(rows) && rows.length && isObj(rows[0])) {
    const cols = Object.keys(rows[0]);
    out.innerHTML = '<table><thead><tr>' + cols.map(c => '<th>' + esc(c) + '</th>').join('') + '</tr></thead><tbody>' +
      rows.slice(0, 200).map(r => '<tr>' + cols.map(c => '<td class="mono">' + esc(JSON.stringify(r[c] ?? '')) + '</td>').join('') + '</tr>').join('') +
      '</tbody></table><div class="badge">' + fmt(data.total) + ' rows</div>';
  } else {
    out.innerHTML = '<pre>' + esc(JSON.stringify(data, null, 2)) + '</pre>';
  }
});

$('btnChanges').addEventListener('click', async () => {
  const data = await api('detect_changes', { project: $('project').value, since: $('since').value, depth: Number($('depthC').value) || 2 });
  showOut($('changesOut'), data);
});

$('btnRaw').addEventListener('click', async () => {
  let args = {};
  try { args = $('rawArgs').value.trim() ? JSON.parse($('rawArgs').value) : {}; }
  catch (e) { $('rawOut').innerHTML = errBox('bad args JSON: ' + e.message); return; }
  if (!$('rawTool').value.startsWith('list_') && !('project' in args)) args.project = $('project').value;
  const data = await api($('rawTool').value, args);
  showOut($('rawOut'), data);
});

loadProjects();
</script>
</body>
</html>`;