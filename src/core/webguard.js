// Closes individual Chrome/Edge/Brave web-app windows (LinkedIn, Classroom...) without closing the browser.
// A hidden PowerShell loop checks windows every second and sends WM_CLOSE to matching ones. Windows only.
const { spawn } = require('child_process');
const fs = require('fs'), path = require('path');
let ps = null, scriptFile, rulesFile, key = '', onBlock = () => {};
const last = new Map();

const SCRIPT = String.raw`
$rulesFile=$args[0]; $parentPid=[int]$args[1]
Add-Type -TypeDefinition @"
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class WG {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [StructLayout(LayoutKind.Sequential, Pack=4)] struct PKEY { public Guid fmt; public uint pid; }
  [StructLayout(LayoutKind.Explicit, Size=24)] struct PV { [FieldOffset(0)] public ushort vt; [FieldOffset(8)] public IntPtr p; }
  [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IPS { [PreserveSig] int GetCount(out uint c); [PreserveSig] int GetAt(uint i, out PKEY k); [PreserveSig] int GetValue(ref PKEY k, out PV v); [PreserveSig] int SetValue(ref PKEY k, ref PV v); [PreserveSig] int Commit(); }
  [DllImport("shell32.dll")] static extern int SHGetPropertyStoreForWindow(IntPtr h, ref Guid riid, out IPS ps);
  [DllImport("ole32.dll")] static extern int PropVariantClear(ref PV v);
  public static string Aumid(long hwnd) {
    try {
      Guid iid = new Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"); IPS ps;
      if (SHGetPropertyStoreForWindow(new IntPtr(hwnd), ref iid, out ps) != 0 || ps == null) return "";
      PKEY k = new PKEY(); k.fmt = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"); k.pid = 5;
      PV v; if (ps.GetValue(ref k, out v) != 0) return "";
      string s = v.vt == 31 ? Marshal.PtrToStringUni(v.p) : ""; PropVariantClear(ref v); return s == null ? "" : s;
    } catch { return ""; }
  }
  public static List<string[]> Windows() {
    List<string[]> l = new List<string[]>();
    EnumWindows(delegate(IntPtr h, IntPtr x) {
      if (!IsWindowVisible(h)) return true;
      StringBuilder sb = new StringBuilder(512); GetWindowText(h, sb, 512);
      uint pid; GetWindowThreadProcessId(h, out pid);
      l.Add(new string[] { h.ToInt64().ToString(), pid.ToString(), sb.ToString() });
      return true;
    }, IntPtr.Zero);
    return l;
  }
}
"@
$bn='chrome','msedge','brave','vivaldi','opera','chromium'
$suffix='(Chrome|Edge|Brave|Chromium|Vivaldi|Opera)$'
while($true){
  if(-not (Get-Process -Id $parentPid -ErrorAction SilentlyContinue)){ break }
  try{ $rules=@(Get-Content $rulesFile -Raw | ConvertFrom-Json) }catch{ $rules=@() }
  $now=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  $act=@($rules | Where-Object { $_.endsAt -gt $now })
  if($act.Count){
    $pids=@{}; Get-Process -Name $bn -ErrorAction SilentlyContinue | ForEach-Object { $pids[[string]$_.Id]=1 }
    foreach($w in [WG]::Windows()){
      if(-not $pids.ContainsKey($w[1])){ continue }
      $au=[WG]::Aumid([int64]$w[0]); $title=[string]$w[2]
      foreach($r in $act){
        $hit=($au -and $au.Contains($r.appId))
        if(-not $hit -and $title -ne '' -and $title -notmatch $suffix){ $hit=$title.ToLower().Contains(([string]$r.name).ToLower().Replace(' (web app)','')) }
        if($hit){ [WG]::PostMessage([IntPtr][int64]$w[0],0x0010,[IntPtr]::Zero,[IntPtr]::Zero) | Out-Null
          Write-Output ('BLOCKED|'+$r.name+'|'+$r.endsAt); [Console]::Out.Flush() }
      }
    }
  }
  Start-Sleep -Milliseconds 1000
}
`;

function init(dir, cb) {
  onBlock = cb; scriptFile = path.join(dir, 'webguard.ps1'); rulesFile = path.join(dir, 'web-rules.json');
  try { fs.writeFileSync(scriptFile, SCRIPT); } catch {}
}
function start() {
  ps = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptFile, rulesFile, String(process.pid)], { windowsHide: true });
  let buf = '';
  ps.stdout.on('data', d => {
    buf += d; let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line.startsWith('BLOCKED|')) continue;
      const [, name, end] = line.split('|');
      if (Date.now() - (last.get(name) || 0) > 3000) { last.set(name, Date.now()); onBlock(name, Number(end)); }
    }
  });
  ps.stderr.on('data', d => console.error('[webguard]', String(d).slice(0, 300)));
  ps.on('exit', () => { ps = null; });
}
function stop() { if (ps) { try { ps.kill(); } catch {} ps = null; } key = ''; }
// call whenever blocks change (and every few seconds)
function sync(blocks) {
  if (process.platform !== 'win32') return;
  const rules = blocks.filter(b => b.web).map(b => ({ name: b.name, appId: b.web.appId, endsAt: b.endsAt }));
  if (!rules.length) return stop();
  const k = JSON.stringify(rules);
  if (k !== key) { key = k; try { fs.writeFileSync(rulesFile, k); } catch {} }
  if (!ps) start();
}
module.exports = { init, sync, stop };