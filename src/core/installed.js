// Offline scan: one entry per app (name, all its exes, icon, optional browser web-app id).
// Cached in userData/apps-cache-v3.json.
const { execFile } = require('child_process');
const fs = require('fs'), path = require('path');
let cacheFile, iconFn, mem = null, pending = null;
const GENERIC = /^(update|updater|setup|install|installer|uninstall|unins\d*|node|electron|python|pythonw|java|javaw|cmd|powershell|conhost|crashpad_handler|crashreporter|dotnet|squirrel|vc_redist.*)\.exe$/i;
const SKIPNAME = /uninstall|readme|help|documentation|website|license|release notes|manual/i;
const REGSKIP = /redistributable|runtime|driver|update|sdk|framework|visual c\+\+|\.net|webview|vcredist|hotfix|service pack|language pack/i;
const roots = ['ProgramFiles', 'ProgramFiles(x86)', 'LOCALAPPDATA', 'APPDATA', 'ProgramData'].map(k => process.env[k]).filter(Boolean).map(p => p.toLowerCase());
const inside = d => roots.some(r => d.toLowerCase().startsWith(r + path.sep));   // strictly inside, never the root itself

const PS = String.raw`
$ErrorActionPreference='SilentlyContinue'
$out=@()
$sh=New-Object -ComObject WScript.Shell
$dirs=@("$env:ProgramData\Microsoft\Windows\Start Menu\Programs","$env:APPDATA\Microsoft\Windows\Start Menu\Programs")
foreach($d in $dirs){ Get-ChildItem -Path $d -Recurse -Filter *.lnk | ForEach-Object {
  $l=$sh.CreateShortcut($_.FullName); $t=$l.TargetPath
  if($t -and $t -like '*.exe'){
    $ic=($l.IconLocation -split ',')[0]; $id=''; $k='win32'
    if($l.Arguments -match '--app-id=([a-p]{32})'){ $id=$Matches[1]; $k='web' }
    $out+=[pscustomobject]@{kind=$k;name=$_.BaseName;exe=$t;icon=$ic;appId=$id} } } }
$keys=@('HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*','HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*','HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*')
foreach($k in $keys){ Get-ItemProperty $k | Where-Object {$_.DisplayName -and $_.DisplayIcon} | ForEach-Object {
  $p=($_.DisplayIcon -split ',')[0].Trim('"')
  if($p -like '*.exe'){ $out+=[pscustomobject]@{kind='reg';name=$_.DisplayName;exe=$p;icon=$p;appId=''} } } }
$names=@{}
Get-StartApps | ForEach-Object { if($_.AppID -like '*!*'){ $names[($_.AppID -split '!')[0]]=$_.Name } }
Get-AppxPackage | Where-Object {-not $_.IsFramework -and $_.InstallLocation -and $names.ContainsKey($_.PackageFamilyName)} | ForEach-Object {
  $m=$_.InstallLocation+'\AppxManifest.xml'
  if(Test-Path $m){ [xml]$x=Get-Content $m
    $exes=@(); $logo=''
    foreach($a in @($x.Package.Applications.Application)){
      if($a.Executable){ $exes+=[IO.Path]::GetFileName($a.Executable) }
      if(-not $logo -and $a.VisualElements.Square44x44Logo){ $logo=$a.VisualElements.Square44x44Logo } }
    $icon=''
    if($logo){ $p=Join-Path $_.InstallLocation $logo; $dir=Split-Path $p; $base=[IO.Path]::GetFileNameWithoutExtension($p)
      $f=Get-ChildItem $dir -Filter "$base*.png" | Sort-Object @{e={ if($_.Name -match 'scale-200|targetsize-48'){0}else{1} }},Name | Select-Object -First 1
      if($f){ $icon=$f.FullName } }
    $out+=[pscustomobject]@{kind='store';name=$names[$_.PackageFamilyName];exes=$exes;root=$_.InstallLocation;icon=$icon} } }
$out | ConvertTo-Json -Compress -Depth 4
`;

function scanWindows() {
  return new Promise(res => {
    const b64 = Buffer.from(PS, 'utf16le').toString('base64');
    execFile('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', b64],
      { maxBuffer: 80 * 1024 * 1024, windowsHide: true, timeout: 180000 }, (e, out) => {
        let rows = []; try { rows = JSON.parse(out || '[]'); } catch {}
        res(Array.isArray(rows) ? rows : [rows]);
      });
  });
}

function walk(dir, depth, acc) {            // exes inside an app's own folder (max 60)
  let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return acc; }
  for (const e of ents) {
    if (acc.length >= 60) break;
    if (e.isFile() && /\.exe$/i.test(e.name)) acc.push(e.name);
    else if (e.isDirectory() && depth > 0) walk(path.join(dir, e.name), depth - 1, acc);
  }
  return acc;
}

function groupsWindows(rows) {
  const g = [];
  for (const r of rows) {
    if (!r || !r.name || SKIPNAME.test(r.name)) continue;
    if (r.kind === 'store') {
      const core = [].concat(r.exes || []).filter(Boolean);
      if (core.length) g.push({ name: r.name, core, extra: inside(r.root || '') ? walk(r.root, 1, []) : [], icon: r.icon, png: true });
    } else if (r.kind === 'web' && r.appId) {      // Chrome/Edge/Brave installed web app: NO exe, matched by window
      g.push({ name: r.name, core: [], extra: [], png: false, web: { appId: r.appId }, icon: r.icon && fs.existsSync(r.icon) ? r.icon : null });
    } else if (r.exe) {
      const reg = r.kind === 'reg', dir = path.dirname(r.exe);
      if (reg && (REGSKIP.test(r.name) || /\\windows\\(installer|system32)\\/i.test(r.exe) || !fs.existsSync(r.exe))) continue;
      g.push({ name: r.name, core: [path.basename(r.exe)], png: false, reg,
        extra: inside(dir) && !/windowsapps/i.test(dir) ? walk(dir, 2, []) : [],
        icon: r.icon && fs.existsSync(r.icon) ? r.icon : r.exe });
    }
  }
  return g;
}
function groupsMac() {
  const g = [];
  for (const d of ['/Applications', path.join(process.env.HOME || '', 'Applications')]) {
    try { for (const f of fs.readdirSync(d)) if (f.endsWith('.app')) g.push({ name: f.slice(0, -4), core: [f.slice(0, -4)], extra: [], icon: path.join(d, f), png: false }); } catch {}
  }
  return g;
}
function groupsLinux() {
  const g = [], d = '/usr/share/applications';
  try {
    for (const f of fs.readdirSync(d).filter(f => f.endsWith('.desktop'))) {
      const t = fs.readFileSync(path.join(d, f), 'utf8');
      const n = (t.match(/^Name=(.+)$/m) || [])[1], x = (t.match(/^Exec=(\S+)/m) || [])[1];
      if (n && x) g.push({ name: n, core: [path.basename(x)], extra: [], icon: null, png: false });
    }
  } catch {}
  return g;
}

async function finish(groups) {
  const lc = s => s.toLowerCase(), merged = new Map();
  for (const g of groups) {
    const k = (g.web ? 'web:' : '') + lc(g.name), prev = merged.get(k);
    if (prev) { prev.core.push(...g.core); prev.extra.push(...g.extra); prev.icon = prev.icon || g.icon; prev.reg = prev.reg && g.reg; }
    else merged.set(k, g);
  }
  let list = [...merged.values()];
  const owned = new Set();                                   // registry-only entries are dropped if a shortcut app already owns the exe
  list.filter(g => !g.reg).forEach(g => [...g.core, ...g.extra].forEach(e => owned.add(lc(e))));
  list = list.filter(g => !g.reg || !owned.has(lc(g.core[0])));
  const plain = new Set(list.filter(g => !g.web).map(g => lc(g.name)));
  const coreOwner = new Set(), extraCount = new Map();
  list.forEach(g => g.core.forEach(e => coreOwner.add(lc(e))));
  list.forEach(g => new Set(g.extra.map(lc)).forEach(e => extraCount.set(e, (extraCount.get(e) || 0) + 1)));
  const apps = [];
  for (const g of list) {
    const extra = g.extra.filter(e => !GENERIC.test(e) && !coreOwner.has(lc(e)) && extraCount.get(lc(e)) === 1);
    const exes = [...new Map([...g.core, ...extra].map(e => [lc(e), e])).values()];
    if (!exes.length && !g.web) continue;
    let icon = null;
    try {
      if (g.icon) icon = g.png ? 'data:image/png;base64,' + fs.readFileSync(g.icon).toString('base64') : iconFn ? await iconFn(g.icon) : null;
    } catch {}
    let name = g.name.replace(/^Microsoft\./, '');
    if (g.web && plain.has(lc(name))) name += ' (web app)';
    apps.push({ name, exes, icon, web: g.web || null });
  }
  return apps.sort((a, b) => a.name.localeCompare(b.name));
}

function refresh() {
  if (pending) return pending;
  pending = (async () => {
    const groups = process.platform === 'win32' ? groupsWindows(await scanWindows()) : process.platform === 'darwin' ? groupsMac() : groupsLinux();
    mem = await finish(groups);
    try { fs.writeFileSync(cacheFile, JSON.stringify({ at: Date.now(), apps: mem })); } catch {}
    return mem;
  })().finally(() => { pending = null; });
  return pending;
}
function init(dir, iconFunction) {
  iconFn = iconFunction; cacheFile = path.join(dir, 'apps-cache-v3.json');
  try { const c = JSON.parse(fs.readFileSync(cacheFile, 'utf8')); mem = c.apps; if (Date.now() - c.at > 864e5) refresh(); } catch {}
}
const get = async () => mem || refresh();

module.exports = { init, get, refresh };