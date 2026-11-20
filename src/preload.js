const { contextBridge, ipcRenderer } = require('electron');
const INVOKE = ['apps:list', 'apps:browse', 'session:state', 'session:start', 'session:end', 'agent:status', 'agent:suggest'];
const EVENTS = ['session:changed', 'overlay:update'];
contextBridge.exposeInMainWorld('api', {
  invoke: (ch, arg) => INVOKE.includes(ch) ? ipcRenderer.invoke(ch, arg) : Promise.reject(new Error('blocked channel')),
  send: ch => { if (ch === 'overlay:close') ipcRenderer.send(ch); },
  on: (ch, cb) => { if (EVENTS.includes(ch)) ipcRenderer.on(ch, (_, d) => cb(d)); }
});
