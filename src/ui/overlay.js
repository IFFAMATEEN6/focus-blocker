let end = 0, total = 1;
const fmt = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
api.on('overlay:update', p => {
  document.getElementById('a').textContent = p.app + ' is blocked';
  document.getElementById('m').textContent = p.message;
  if (end !== p.endsAt) { end = p.endsAt; total = Math.max(1, end - Date.now()); }
  tick();
});
function tick() {
  const left = end - Date.now();
  document.getElementById('t').textContent = fmt(left);
  document.getElementById('p').style.width = Math.min(100, 100 - (left / total) * 100) + '%';
}
setInterval(tick, 1000);
document.getElementById('b').onclick = () => api.send('overlay:close');
