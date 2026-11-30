// Session state, saved to disk so blocks survive restarts. No AI, no network.
// A block = one app (friendly name) with ALL its exe names.
const fs = require('fs'), path = require('path');
const PROTECTED = new Set(['explorer.exe', 'svchost.exe', 'csrss.exe', 'winlogon.exe', 'lsass.exe', 'services.exe',
  'dwm.exe', 'taskmgr.exe', 'cmd.exe', 'powershell.exe', 'electron.exe', 'finder', 'dock', 'loginwindow', 'launchd',
  'systemd', 'init', 'bash', 'zsh', 'sh']);
let file, st = { goal: '', smart: false, blocks: {}, attempts: {} };

function init(dir) {
  file = path.join(dir, 'session.json');
  try { st = { ...st, ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch {}
  prune();
}
const save = () => { try { fs.writeFileSync(file, JSON.stringify(st)); } catch {} };
function prune() {
  let changed = false;
  for (const k in st.blocks) if (st.blocks[k].endsAt <= Date.now()) { delete st.blocks[k]; changed = true; }
  if (changed) save();
}
const isProtected = n => PROTECTED.has(n.toLowerCase()) || n.toLowerCase() === path.basename(process.execPath).toLowerCase();

// items: [{ name, minutes, exes? }]  (exes defaults to [name])
// items: [{ name, minutes, exes?, web? }]. A web app has web.appId and no exes (it is closed by window, not by process).
function start(items, goal = '', smart = false) {
  const started = [], skipped = [];
  for (const it of items || []) {
    const name = String(it.name || '').trim(), min = Number(it.minutes);
    const list = Array.isArray(it.exes) ? it.exes : [name];
    const exes = [...new Set(list.map(e => String(e).trim()).filter(e => e && !isProtected(e)))];
    const web = it.web && /^[a-p]{32}$/.test(it.web.appId) ? { appId: it.web.appId } : null;
    if (!name || !(min >= 1 && min <= 720) || (!exes.length && !web)) { skipped.push(name || '?'); continue; }
    st.blocks[name.toLowerCase()] = { name, exes, web, endsAt: Date.now() + min * 60000 };
    started.push(name);
  }
  st.goal = goal; st.smart = smart; save();
  return { started, skipped };
}
const end = () => { st.blocks = {}; save(); };
const active = () => { prune(); return Object.values(st.blocks).map(b => b.exes ? b : { ...b, exes: [b.name] }); };
const logAttempt = name => { const k = name.toLowerCase(); st.attempts[k] = (st.attempts[k] || 0) + 1; save(); return st.attempts[k]; };

module.exports = { init, start, end, active, logAttempt, isProtected, goal: () => st.goal, smart: () => st.smart };