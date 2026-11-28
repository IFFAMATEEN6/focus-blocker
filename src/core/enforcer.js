// The part that actually blocks. Works fully offline.
// 1st detection: ask the app to close. Still running next tick: force close. Kills ALL exes of the app.
const EventEmitter = require('events');
const P = require('./processes');

class Enforcer extends EventEmitter {
  constructor(session) { super(); this.session = session; this.hits = new Map(); }
  start(ms = 1500) { this.timer = setInterval(() => this.tick(), ms); }
  stop() { clearInterval(this.timer); }
  async tick() {
    if (this.busy) return; this.busy = true;
    try {
      const act = this.session.active();
      if (!act.length) {
        const had = this.hits.size;
        this.hits.clear();
        if (had) this.emit('cleared', { name: null, remaining: 0 });
        return;
      }
      const running = await P.runningNames();
      for (const b of act) {
        const k = b.name.toLowerCase();
        const present = b.exes.filter(e => running.has(e.toLowerCase()));
        if (!present.length) {
          const was = this.hits.delete(k);
          if (was) this.emit('cleared', { name: b.name, remaining: this.hits.size });
          continue;
        }
        const n = (this.hits.get(k) || 0) + 1; this.hits.set(k, n);
        await Promise.all(present.map(e => P.kill(e, n > 1)));
        if (n === 1) this.emit('blocked', { name: b.name, endsAt: b.endsAt });
      }
    } finally { this.busy = false; }
  }
}
module.exports = { Enforcer };