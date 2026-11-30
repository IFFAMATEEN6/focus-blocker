const $ = s => document.querySelector(s);
const sel = new Map();               // app name -> minutes
let apps = [], blocks = [], aiOn = false;
const fmt = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

function logo(name, icon) {
  const d = el('div', 'ic' + (icon ? ' has' : ''));
  if (icon) { const i = el('img'); i.src = icon; i.alt = ''; d.append(i); } else d.textContent = name[0].toUpperCase();
  return d;
}
function row(name, icon, sub, blk) {
  const r = el('div', 'row'), nm = el('div', 'nm'), small = el('small', blk ? 'rem' : '', blk ? '' : sub);
  if (blk) small.dataset.end = blk.endsAt;
  nm.append(el('b', '', name), small);
  const mins = el('input'); mins.type = 'number'; mins.min = 1; mins.max = 720; mins.value = sel.get(name) || 30;
  mins.disabled = !!blk; mins.setAttribute('aria-label', 'Minutes for ' + name);
  mins.oninput = () => { if (sel.has(name)) sel.set(name, +mins.value); };
  const tg = el('button', 'tg'); tg.append(el('i')); tg.disabled = !!blk;
  tg.setAttribute('aria-label', 'Block ' + name); tg.setAttribute('aria-pressed', blk ? true : sel.has(name));
  tg.onclick = () => { sel.has(name) ? sel.delete(name) : sel.set(name, +mins.value || 30); render(); };
  r.append(logo(name, icon), nm, mins, el('span', '', 'min'), tg);
  return r;
}

function render() {
  const q = $('#q').value.toLowerCase(), list = $('#list'); list.replaceChildren();
  const blocked = new Set(blocks.map(b => b.name.toLowerCase()));
  blocks.forEach(b => { const a = apps.find(x => x.label.toLowerCase() === b.name.toLowerCase()); list.append(row(b.name, a && a.icon, '', b)); });
  apps.filter(a => !blocked.has(a.label.toLowerCase()) && a.label.toLowerCase().includes(q))
    .forEach(a => list.append(row(a.label, a.icon, a.web ? 'Browser web app' : a.running ? 'Running now' : '')));
  $('#count').textContent = sel.size + ' app' + (sel.size === 1 ? '' : 's') + ' selected';
  $('#start').disabled = !sel.size; $('#end').hidden = !blocks.length; tick();
}
function tick() {
  document.querySelectorAll('.rem').forEach(e => { e.textContent = 'Blocked, ' + fmt(+e.dataset.end - Date.now()) + ' left'; });
  if (blocks.some(b => b.endsAt <= Date.now())) refreshState();
}
async function refreshState() { blocks = await api.invoke('session:state'); render(); }
async function load(force) {
  $('#status').textContent = force ? 'Scanning installed apps (can take up to 30s)...' : 'Loading apps (first time can take ~30s)...';
  aiOn = (await api.invoke('agent:status')).available;
  $('#aiChip').textContent = aiOn ? 'AI ready' : 'No API key: local mode only';
  apps = await api.invoke('apps:list', { refresh: !!force });
  $('#status').textContent = apps.length + ' apps found';
  await refreshState();
}

$('#q').oninput = render; $('#refresh').onclick = () => load(true);
$('#add').onclick = async () => {
  const a = await api.invoke('apps:browse'); if (!a) return;
  apps = apps.filter(x => x.label !== a.label); apps.unshift({ ...a, running: false });
  sel.set(a.label, 30); render();
};
$('#suggest').onclick = async () => {
  $('#aiMsg').textContent = 'Thinking...';
  const r = await api.invoke('agent:suggest', $('#goal').value);
  if (!r.ok) return ($('#aiMsg').textContent = 'AI unavailable (offline or no key). Pick apps manually.');
  r.names.forEach(n => { const a = apps.find(x => x.label.toLowerCase() === String(n).toLowerCase()); if (a) sel.set(a.label, 30); });
  $('#aiMsg').textContent = r.reason || 'Suggestions selected. Adjust minutes, then start.'; render();
};
$('#start').onclick = async () => {
  const items = [...sel].map(([name, minutes]) => ({ name, minutes }));
  $('#status').textContent = 'Starting...';
  const r = await api.invoke('session:start', { items, goal: $('#goal').value, smart: $('#smart').checked });
  $('#status').textContent = `Blocking ${r.started.length} app(s) (${r.via})` + (r.skipped.length ? `, skipped: ${r.skipped.join(', ')}` : '') + (r.note ? '. ' + r.note : '');
  sel.clear(); refreshState();
};
$('#end').onclick = async () => { await api.invoke('session:end'); $('#status').textContent = 'Session ended.'; refreshState(); };
api.on('session:changed', refreshState);
setInterval(tick, 1000); load();