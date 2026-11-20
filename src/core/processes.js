// OS layer: list apps, list running names, kill. No AI, no network.
const { execFile } = require('child_process');
const win = process.platform === 'win32';
const run = (cmd, args) => new Promise(res =>
  execFile(cmd, args, { maxBuffer: 10 * 1024 * 1024, windowsHide: true }, (e, out) => res(e ? '' : out)));

async function runningNames() {
  if (win) {
    const out = await run('tasklist', ['/fo', 'csv', '/nh']);
    return new Set(out.split(/\r?\n/).map(l => (l.match(/^"([^"]+)"/) || [])[1]).filter(Boolean).map(s => s.toLowerCase()));
  }
  const out = await run('ps', ['-axco', 'comm']);
  return new Set(out.split('\n').slice(1).map(s => s.trim().toLowerCase()).filter(Boolean));
}

// Apps the user can see (Windows: processes with a window). mac/linux: basic process names.
async function listApps() {
  if (win) {
    const out = await run('powershell', ['-NoProfile', '-Command',
      'Get-Process | Where-Object {$_.MainWindowTitle} | Select-Object Name,MainWindowTitle | ConvertTo-Json -Compress']);
    let rows = []; try { rows = JSON.parse(out || '[]'); } catch {}
    if (!Array.isArray(rows)) rows = [rows];
    const seen = new Map();
    for (const r of rows) { const name = r.Name + '.exe'; if (!seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), { name, title: r.MainWindowTitle }); }
    return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
  }
  return [...await runningNames()].sort().map(name => ({ name, title: '' }));
}

// force=false asks the app to close (unsaved work gets a chance); force=true ends it.
const kill = (name, force) => win
  ? run('taskkill', ['/IM', name, '/T', ...(force ? ['/F'] : [])])
  : run('pkill', [force ? '-9' : '-15', '-x', name]);

module.exports = { runningNames, listApps, kill };
