const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const P = require('./core/processes');
const session = require('./core/session');
const installed = require('./core/installed');
const webguard = require('./core/webguard');
const { Enforcer } = require('./core/enforcer');
const agent = require('./agent/agent');

if (!app.requestSingleInstanceLock()) app.quit();
const web = f => path.join(__dirname, 'ui', f);
const prefs = { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true };
let win, overlay, quitting = false;
const lastAi = new Map(), manual = new Map();
let appIndex = new Map();                       // app label (lowercase) -> { label, exes, icon, web }

const iconOf = async p => {
  try { const i = await app.getFileIcon(p, { size: 'large' }); return i.isEmpty() ? null : i.toDataURL(); } catch { return null; }
};

function createWindow() {
  win = new BrowserWindow({ width: 860, height: 820, title: 'Focus Blocker', webPreferences: prefs });
  win.loadFile(web('index.html'));
  // While blocks are active, closing the window only minimizes so enforcement keeps running.
  win.on('close', e => { if (!quitting && session.active().length) { e.preventDefault(); win.minimize(); } });
  win.on('closed', () => app.quit());
}

function showOverlay(p) {
  if (!overlay || overlay.isDestroyed()) {
    overlay = new BrowserWindow({ width: 560, height: 470, frame: false, alwaysOnTop: true, resizable: false, center: true,
      show: false, backgroundColor: '#141b34', webPreferences: prefs });
    overlay.loadFile(web('overlay.html'));
    overlay._last = p;
    overlay.webContents.once('did-finish-load', () => { overlay.webContents.send('overlay:update', overlay._last); overlay.show(); });
    return;
  }
  overlay._last = p;
  overlay.setAlwaysOnTop(true, 'screen-saver');
  overlay.webContents.send('overlay:update', p);
  overlay.show(); overlay.focus();
}

const changed = () => { webguard.sync(session.active()); if (win && !win.isDestroyed()) win.webContents.send('session:changed'); };

// One entry per app: installed apps (offline scan, incl. browser web apps) + running windows we could not match + manually added.
async function allApps(refresh) {
  const [inst, run, wins] = await Promise.all([
    refresh ? installed.refresh() : installed.get(), P.runningNames(),
    process.platform === 'win32' ? P.listApps() : Promise.resolve([])]);
  const list = inst.map(a => ({ label: a.name, exes: a.exes, icon: a.icon, web: a.web }));
  const known = new Set(list.flatMap(a => a.exes.map(e => e.toLowerCase())));
  for (const w of wins) if (!known.has(w.name.toLowerCase())) list.push({ label: w.name.replace(/\.exe$/i, ''), exes: [w.name], icon: null, web: null });
  for (const m of manual.values()) if (!list.some(a => a.label.toLowerCase() === m.label.toLowerCase())) list.push(m);
  const out = list.filter(a => a.web || (a.exes.length && !session.isProtected(a.exes[0])))
    .map(a => ({ ...a, running: a.exes.some(e => run.has(e.toLowerCase())) }))
    .sort((a, b) => (b.running - a.running) || a.label.localeCompare(b.label));
  appIndex = new Map(out.map(a => [a.label.toLowerCase(), a]));
  return out;
}
const find = n => appIndex.get(String(n).toLowerCase()) || manual.get(String(n).toLowerCase());
const resolve = items => (items || []).map(i => {
  const a = find(i.name); return a ? { name: a.label, minutes: i.minutes, exes: a.exes, web: a.web } : null;
}).filter(Boolean);

const onBlocked = async b => {
  const attempts = session.logAttempt(b.name);
  const p = { app: b.name, endsAt: b.endsAt, attempts, message: `${b.name} is blocked for now. Stay with what you are doing.` };
  showOverlay(p);                                   // instant, local, works offline
  if (!agent.available() || !session.smart()) return;
  if (Date.now() - (lastAi.get(b.name) || 0) < 30000) return;   // cost control
  lastAi.set(b.name, Date.now());
  try {                                             // optional, replaces the fixed message when it arrives
    const m = await agent.overlayMessage({ app: b.name, goal: session.goal(), attempts, minutesLeft: Math.ceil((b.endsAt - Date.now()) / 60000) });
    if (m) { p.message = m; showOverlay(p); }
  } catch {}
};

app.whenReady().then(() => {
  session.init(app.getPath('userData'));
  installed.init(app.getPath('userData'), iconOf);
  webguard.init(app.getPath('userData'), (name, endsAt) => onBlocked({ name, endsAt }));
  createWindow();
  const enforcer = new Enforcer(session);
  enforcer.on('blocked', onBlocked);
  enforcer.start();
  webguard.sync(session.active());
  setInterval(() => webguard.sync(session.active()), 5000);
});
app.on('before-quit', () => { quitting = true; webguard.stop(); });

ipcMain.handle('apps:list', (_, o) => allApps(o && o.refresh));
ipcMain.handle('apps:browse', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile'],
    filters: process.platform === 'win32' ? [{ name: 'Programs', extensions: ['exe'] }] : [] });
  if (r.canceled || !r.filePaths[0]) return null;
  const file = r.filePaths[0], exe = path.basename(file), label = exe.replace(/\.(exe|app)$/i, '');
  const a = { label, exes: [exe], icon: await iconOf(file), web: null };
  manual.set(label.toLowerCase(), a); return a;
});
ipcMain.handle('session:state', () => session.active());
ipcMain.handle('agent:status', () => ({ available: agent.available() }));
ipcMain.handle('agent:suggest', async (_, goal) => {
  try {
    const list = (await allApps()).slice(0, 200).map(a => ({ name: a.label, title: '' }));   // names only leave the PC
    return { ok: true, ...(await agent.suggest(String(goal || ''), list)) };
  } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('session:start', async (_, { items, goal, smart }) => {
  let res;
  if (smart && agent.available()) {
    // the agent only knows friendly names; this wrapper maps them to the app's exes / web app id
    const api = { start: (blocks, g, s) => session.start(resolve(blocks), g, s) };
    try { res = await agent.start({ goal, items }, api); } catch {}       // AI failed -> fall through to local
  }
  if (!res) res = { ...session.start(resolve(items), goal, false), via: 'local', note: smart ? 'AI unavailable, started locally.' : '' };
  changed(); return res;
});
ipcMain.handle('session:end', () => { session.end(); changed(); });
ipcMain.on('overlay:close', () => overlay && overlay.hide());