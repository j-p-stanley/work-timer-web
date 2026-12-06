'use strict';
// Work Timer web app. Timer is stored as a start timestamp + accumulated ms (never a ticking
// count), so it survives the app being closed. Logic follows the Android TimerState/WorkLog.
const $ = s => document.querySelector(s);
const ls = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } };
const put = (k, v) => localStorage.setItem(k, JSON.stringify(v));
const pad = n => String(n).padStart(2, '0');
const hms = ms => { const s = Math.floor(ms / 1000); return pad(Math.floor(s / 3600)) + ':' + pad(Math.floor(s / 60) % 60) + ':' + pad(s % 60); };
const hours = ms => (ms / 3600000).toFixed(2);
const clock = t => { const d = new Date(t); return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()); };
const hm = t => { const d = new Date(t); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
const dayKey = t => { const d = new Date(t); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
const dayStart = key => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
const nextDay = key => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d + 1).getTime(); };
const nice = key => new Date(dayStart(key)).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const weekStart = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.getTime(); };
const cleanJob = j => (j || '').replace(/[,\n\r]/g, ' ').trim();
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---- state ----
let S = ls('wt.state', { running: false, acc: 0, startWall: 0, job: '', life: true });
let LOG = ls('wt.log', []);          // [[startMs, endMs, jobId], ...]
let JOBS = ls('wt.jobs', {});        // id -> {name, hidden}
let MAIL = ls('wt.mail', { to: '', lastSent: 0 });
const save = () => { put('wt.state', S); put('wt.log', LOG); put('wt.jobs', JOBS); put('wt.mail', MAIL); };
// Pick up changes made in another tab/window.
addEventListener('storage', () => { S = ls('wt.state', S); LOG = ls('wt.log', LOG); JOBS = ls('wt.jobs', JOBS); MAIL = ls('wt.mail', MAIL); render(); });

const jobName = id => (id && JOBS[id] ? JOBS[id].name : id) || '';
const sinceStart = () => S.running ? Math.max(0, Date.now() - S.startWall) : 0;
const elapsed = () => S.acc + sinceStart();

function start() { if (S.running) return; S.running = true; S.startWall = Date.now(); }
function pause() {
  if (!S.running) return;
  const d = sinceStart(); S.acc += d; S.running = false;
  if (d >= 1000) LOG.push([S.startWall, S.startWall + d, cleanJob(S.job)]);
}
function tap() { if (S.running) pause(); else { if (S.life) { S.acc = 0; S.life = false; } start(); } save(); render(); }
function toLife() { pause(); S.acc = 0; S.life = true; save(); render(); }
function setJob(id) {
  if (S.running && id !== S.job) { pause(); S.job = id; start(); } else S.job = id;
  save(); render();
}

// ---- segments ----
function segments() {
  const all = LOG.map(([s, e, j]) => ({ s, e, j, live: false }));
  if (S.running) all.push({ s: S.startWall, e: S.startWall + sinceStart(), j: S.job, live: true });
  return all;
}
/** Pieces clipped to local days: {key -> [{s,e,j,live,orig}]} */
function byDay(segs) {
  const out = {};
  for (const g of segs) {
    let s = g.s;
    while (s < g.e) {
      const k = dayKey(s), e = Math.min(g.e, nextDay(k));
      (out[k] = out[k] || []).push({ s, e, j: g.j, live: g.live && e === g.e, orig: g });
      s = e;
    }
  }
  for (const k in out) out[k].sort((a, b) => a.s - b.s);
  return out;
}
const total = list => list.reduce((t, p) => t + p.e - p.s, 0);

// ---- rendering ----
function renderButton() {
  const b = $('#btn'), st = S.running ? 'work' : S.life ? 'life' : 'brk';
  b.className = st;
  $('#btn-state').textContent = { work: 'Work', life: 'Life', brk: 'Break' }[st];
  $('#btn-time').textContent = S.life ? '00:00:00' : hms(elapsed());
  $('#btn-since').textContent = S.running ? 'since ' + hm(S.startWall) : '';
}
function renderJobs() {
  const sel = $('#job'), cur = S.job || '';
  const opts = [['', '— none —']].concat(Object.entries(JOBS).filter(([id, j]) => !j.hidden || id === cur).map(([id, j]) => [id, j.name]));
  opts.push(['+', '+ New activity…']);
  sel.innerHTML = opts.map(([v, n]) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(n)}</option>`).join('');
}
let openDay = null;
function renderRecords() {
  $('#status').textContent = S.running ? 'Recording since ' + clock(S.startWall) + (S.job ? ' · ' + jobName(S.job) : '')
    : S.life ? 'Not working' : 'On a break · ' + hms(S.acc) + ' so far';
  const days = byDay(segments());
  const now = Date.now(), thisWk = weekStart(now);
  // This week always shows Mon–Fri; other days/weeks only when they have time.
  for (let i = 0; i < 5; i++) { const k = dayKey(thisWk + i * 86400000 + 3600000 * 12); if (dayStart(k) <= now) days[k] = days[k] || []; }
  const keys = Object.keys(days).sort().reverse();
  if (!keys.length) { $('#days').innerHTML = '<div class="empty">No records yet. Tap the button to start.</div>'; return; }
  const weeks = [];
  for (const k of keys) { const w = weekStart(dayStart(k)); let wk = weeks[weeks.length - 1]; if (!wk || wk.w !== w) weeks.push(wk = { w, keys: [] }); wk.keys.push(k); }
  $('#days').innerHTML = weeks.map(wk => {
    const wt = wk.keys.reduce((t, k) => t + total(days[k]), 0);
    return `<section class="week"><h2><span>Week of ${new Date(wk.w).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</span><span class="tt">${hms(wt)}</span></h2>` +
      wk.keys.map(k => `<div class="day"><div class="row" data-day="${k}"><span>${nice(k)}</span><span class="tt">${hms(total(days[k]))}</span></div>` +
        (openDay === k ? days[k].map((p, i) => `<div class="seg${p.live ? ' live' : ''}" data-day="${k}" data-i="${i}"><span>${hm(p.s)} – ${p.live ? 'now' : hm(p.e)}<span class="j">${esc(jobName(p.j))}</span></span><span class="tt">${hms(p.e - p.s)}</span></div>`).join('') || '<div class="seg"><span>Nothing recorded</span></div>' : '') +
        '</div>').join('') + '</section>';
  }).join('');
  renderRecords.days = days;
}
function render() { renderButton(); renderJobs(); if (!$('#records-view').hidden) renderRecords(); }

// ---- dialogs ----
function dialog(html, handlers = {}) {
  const d = $('#dlg'), f = $('#dlg-form');
  f.innerHTML = html;
  f.onclick = e => { const a = e.target.dataset.act; if (a && handlers[a]) { e.preventDefault(); if (handlers[a](f, e.target) !== false) d.close(); } };
  d.showModal();
  return f;
}
const ask = (title, label, value, type, ok) => dialog(`<h3>${esc(title)}</h3><label>${esc(label)}<input name="v" type="${type}" value="${esc(value)}"></label><div class="btns"><button class="plain" value="x">Cancel</button><button data-act="ok">OK</button></div>`, { ok: f => ok(f.v.value.trim()) });
const toInput = t => { const d = new Date(t); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()); };
const fromInput = v => v ? new Date(v).getTime() : NaN;
const jobOptions = cur => '<option value="">— none —</option>' + Object.entries(JOBS).filter(([id, j]) => !j.hidden || id === cur).map(([id, j]) => `<option value="${esc(id)}"${id === cur ? ' selected' : ''}>${esc(j.name)}</option>`).join('');

function newJob(name) {
  name = cleanJob(name); if (!name) return '';
  const hit = Object.entries(JOBS).find(([, j]) => j.name.toLowerCase() === name.toLowerCase());
  if (hit) { hit[1].hidden = false; save(); return hit[0]; }
  let n = 1; while (JOBS['j' + n]) n++;
  JOBS['j' + n] = { name, hidden: false }; save(); return 'j' + n;
}

function editEntry(seg) {
  const live = seg.live, o = seg.orig;
  dialog(`<h3>${live ? 'Current run' : 'Edit entry'}</h3>
    <label>Start<input name="s" type="datetime-local" value="${toInput(o.s)}"></label>
    ${live ? '' : `<label>End<input name="e" type="datetime-local" value="${toInput(o.e)}"></label>`}
    <label>Activity<select name="j">${jobOptions(o.j)}</select></label>
    <div class="btns">${live ? '' : '<button class="danger" data-act="del">Delete</button>'}<button class="plain" value="x">Cancel</button><button data-act="ok">Save</button></div>`, {
    del: () => { if (!confirm('Delete this entry?')) return false; LOG = LOG.filter(r => !(r[0] === o.s && r[1] === o.e)); save(); render(); },
    ok: f => {
      const s = f.s.value === toInput(o.s) ? o.s : fromInput(f.s.value), j = f.j.value;
      if (live) {
        if (!(s < Date.now())) { alert('Start must be in the past.'); return false; }
        S.startWall = s; S.job = j; save(); render(); return;
      }
      const e = f.e.value === toInput(o.e) ? o.e : fromInput(f.e.value);
      if (!(e > s)) { alert('End must be after start.'); return false; }
      const r = LOG.find(r => r[0] === o.s && r[1] === o.e);
      if (r) { r[0] = s; r[1] = e; r[2] = j; } save(); render();
    }
  });
}
function addEntry() {
  const k = openDay || dayKey(Date.now()), base = dayStart(k) + 9 * 3600000;
  dialog(`<h3>Add entry</h3>
    <label>Start<input name="s" type="datetime-local" value="${toInput(base)}"></label>
    <label>End<input name="e" type="datetime-local" value="${toInput(base + 3600000)}"></label>
    <label>Activity<select name="j">${jobOptions('')}</select></label>
    <div class="btns"><button class="plain" value="x">Cancel</button><button data-act="ok">Add</button></div>`, {
    ok: f => {
      const s = fromInput(f.s.value), e = fromInput(f.e.value);
      if (!(e > s)) { alert('End must be after start.'); return false; }
      LOG.push([s, e, f.j.value]); openDay = dayKey(s); save(); render();
    }
  });
}
function activities() {
  const rows = Object.entries(JOBS).filter(([, j]) => !j.hidden);
  dialog(`<h3>Activities</h3><div class="list">${rows.map(([id, j]) => `<button data-act="edit" data-id="${esc(id)}">${esc(j.name)}</button>`).join('') || '<p>None yet.</p>'}</div>
    <div class="btns"><button class="plain" value="x">Done</button><button data-act="add">+ Add</button></div>`, {
    add: () => { setTimeout(() => ask('New activity', 'Name', '', 'text', v => { newJob(v); render(); activities(); })); },
    edit: (f, t) => {
      const id = t.dataset.id, j = JOBS[id];
      setTimeout(() => dialog(`<h3>${esc(j.name)}</h3><label>Name<input name="v" value="${esc(j.name)}"></label>
        <div class="btns"><button class="danger" data-act="hide">Remove</button><button class="plain" value="x">Cancel</button><button data-act="ok">Save</button></div>`, {
        hide: () => { j.hidden = true; if (S.job === id && !S.running) S.job = ''; save(); render(); setTimeout(activities); },
        ok: f2 => { const v = cleanJob(f2.v.value); if (v) j.name = v; save(); render(); setTimeout(activities); }
      }));
    }
  });
}

// ---- export (mirrors Android Mailer) ----
function exportData(from, to) {
  const days = byDay(segments());
  const keys = Object.keys(days).filter(k => (!from || k >= from) && (!to || k <= to) && total(days[k]) > 0).sort();
  if (!keys.length) return null;
  const usesJobs = segments().some(g => g.j);
  let sheet = usesJobs ? 'Date,Activity,Total (HH:MM:SS),Hours\n' : 'Date,Total (HH:MM:SS),Hours\n';
  let detail = 'Date,Start,End,Duration (HH:MM:SS),Activity\n', body = '', sum = 0;
  for (const k of keys) {
    const t = total(days[k]); sum += t;
    body += nice(k) + '   ' + hms(t) + '\n';
    if (usesJobs) {
      const per = {};
      for (const p of days[k]) per[p.j] = (per[p.j] || 0) + p.e - p.s;
      for (const j of Object.keys(per).sort()) sheet += `${k},${jobName(j)},${hms(per[j])},${hours(per[j])}\n`;
    } else sheet += `${k},${hms(t)},${hours(t)}\n`;
    for (const p of days[k]) detail += `${k},${clock(p.s)},${p.live ? 'running' : clock(p.e)},${hms(p.e - p.s)},${jobName(p.j)}\n`;
  }
  body += `\nTotal ${hms(sum)} (${hours(sum)} h)`;
  const range = keys[0] === keys[keys.length - 1] ? keys[0] : keys[0] + '_to_' + keys[keys.length - 1];
  return { sheet, detail, body, range };
}
function periods() {
  const now = new Date(), today = dayKey(now), wk = weekStart(now);
  const m1 = new Date(now.getFullYear(), now.getMonth(), 1), pm1 = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  return [
    [MAIL.lastSent ? 'Since last sent (' + nice(dayKey(MAIL.lastSent)) + ')' : 'All new records', MAIL.lastSent ? dayKey(MAIL.lastSent) : '', today],
    ['This week', dayKey(wk), today],
    ['Last week', dayKey(wk - 7 * 86400000 + 3600000 * 12), dayKey(wk - 86400000 + 3600000 * 12)],
    ['This month', dayKey(m1), today],
    ['Last month', dayKey(pm1), dayKey(m1.getTime() - 86400000 + 3600000 * 12)],
    ['Everything', '', '']];
}
function emailMenu() {
  if (!MAIL.to) return setAddress(emailMenu);
  const ps = periods();
  dialog(`<h3>Email records to ${esc(MAIL.to)}</h3><label>Period<select name="p">${ps.map((p, i) => `<option value="${i}">${esc(p[0])}</option>`).join('')}</select></label>
    <div class="btns"><button class="plain" data-act="addr">Change address</button><button class="plain" data-act="files">Share CSV files</button><button data-act="mail">Email</button></div>`, {
    addr: () => { setTimeout(() => setAddress(emailMenu)); },
    mail: f => send(ps[f.p.value], false),
    files: f => send(ps[f.p.value], true)
  });
}
function setAddress(then) {
  ask('Work email address', 'Send records to', MAIL.to, 'email', v => {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) { alert('That doesn\'t look like an email address.'); return false; }
    MAIL.to = v; save(); if (then) setTimeout(then);
  });
}
async function send(p, asFiles) {
  const x = exportData(p[1], p[2]);
  if (!x) { alert('Nothing recorded in that period.'); return false; }
  const subject = 'Timesheet ' + x.range.replace('_to_', ' to ');
  if (asFiles) {
    const files = [new File([x.sheet], 'Timesheet_' + x.range + '.csv', { type: 'text/csv' }), new File([x.detail], 'StartStop_' + x.range + '.csv', { type: 'text/csv' })];
    if (navigator.canShare && navigator.canShare({ files })) {
      try { await navigator.share({ files, title: subject, text: x.body }); } catch { return; }
    } else { files.forEach(download); }
  } else {
    const body = x.body + '\n\n--- Timesheet ---\n' + x.sheet + '\n--- Start/stop ---\n' + x.detail;
    location.href = 'mailto:' + encodeURIComponent(MAIL.to) + '?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body);
  }
  MAIL.lastSent = Date.now(); save();
}
function download(file) { const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }

// ---- backup / restore (same file format as the Android app) ----
async function backup() {
  let csv = 'start_ms,end_ms,job\n';
  for (const [id, j] of Object.entries(JOBS)) csv += `#job,${id},${j.name}\n`;
  for (const r of LOG) csv += r.join(',') + '\n';
  const f = new File([csv], 'WorkTimer-log.csv', { type: 'text/csv' });
  if (navigator.canShare && navigator.canShare({ files: [f] })) { try { await navigator.share({ files: [f], title: 'Work Timer backup' }); } catch { } }
  else download(f);
}
function restore(text) {
  const have = new Set(LOG.map(r => r[0] + ',' + r[1])); let added = 0;
  for (const line of text.split(/\r?\n/)) {
    const p = line.split(',');
    if (p[0] === '#job' && p.length >= 3) { if (!JOBS[p[1]]) JOBS[p[1]] = { name: p.slice(2).join(',').trim(), hidden: false }; continue; }
    const s = +p[0], e = +p[1];
    if (p.length >= 2 && s && e > s && !have.has(s + ',' + e)) { LOG.push([s, e, (p.slice(2).join(',') || '').trim()]); have.add(s + ',' + e); added++; }
  }
  save(); render(); alert(added + ' record' + (added === 1 ? '' : 's') + ' restored.');
}

function menu() {
  dialog(`<h3>Menu</h3><div class="list">
    <button data-act="mail">Email records</button>
    <button data-act="addr">Work email address</button>
    <button data-act="acts">Activities</button>
    <button data-act="bak">Back up all records</button>
    <button data-act="res">Restore from backup</button>
    </div><p style="font-size:13px;opacity:.6">Records are kept only on this phone. iOS can wipe a home-screen web app's data if it isn't opened for a few weeks, so email or back up regularly.</p>
    <div class="btns"><button class="plain" value="x">Close</button></div>`, {
    mail: () => { setTimeout(emailMenu); }, addr: () => { setTimeout(() => setAddress()); },
    acts: () => { setTimeout(activities); }, bak: () => { backup(); }, res: () => { $('#restore-file').click(); }
  });
}

// ---- wiring ----
let tapTimer = null;
$('#btn').addEventListener('click', () => {
  if (tapTimer) { clearTimeout(tapTimer); tapTimer = null; toLife(); return; }
  tapTimer = setTimeout(() => { tapTimer = null; tap(); }, 300);
});
$('#job').addEventListener('change', e => {
  const v = e.target.value;
  if (v === '+') { renderJobs(); ask('New activity', 'Name', '', 'text', n => { const id = newJob(n); if (id) setJob(id); }); }
  else setJob(v);
});
$('#days').addEventListener('click', e => {
  const seg = e.target.closest('.seg[data-i]'), row = e.target.closest('.row[data-day]');
  if (seg) editEntry(renderRecords.days[seg.dataset.day][+seg.dataset.i]);
  else if (row) { openDay = openDay === row.dataset.day ? null : row.dataset.day; renderRecords(); }
});
$('#add-entry').onclick = addEntry;
$('#menu-btn').onclick = menu;
$('#restore-file').onchange = async e => { const f = e.target.files[0]; if (f) restore(await f.text()); e.target.value = ''; };
function route() {
  const rec = location.hash === '#records';
  $('#records-view').hidden = !rec; $('#button-view').hidden = rec;
  $('#tab-records').classList.toggle('on', rec); $('#tab-button').classList.toggle('on', !rec);
  render();
}
addEventListener('hashchange', route);
document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });
setInterval(() => { renderButton(); if (S.running && !$('#records-view').hidden && !$('#dlg').open) renderRecords(); }, 1000);
route();
if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
