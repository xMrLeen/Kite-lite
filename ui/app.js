'use strict';
/* Chorus Lite, the page. It draws only when something changed and keeps no timer running while nothing happens. */

// ── small helpers ──
const $ = (s, r = document) => r.querySelector(s);
/** builds an element; text is always set as text, never as markup */
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat().filter(x => x != null && x !== false));
  return el;
}
const ICONS = {
  terms: '<path d="M3 5h18v14H3z"/><path d="m7 9 3 3-3 3M13 15h4"/>',
  agents: '<circle cx="12" cy="8" r="3.5"/><path d="M5 20a7 7 0 0 1 14 0"/>',
  tasks: '<path d="M4 4h4v16H4zM10 4h4v10h-4zM16 4h4v13h-4z"/>',
  changes: '<path d="M12 4v8M8 8h8M8 18h8"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  x: '<path d="m6 6 12 12M18 6 6 18"/>',
  max: '<path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7"/>',
  min: '<path d="M20 10h-6V4M4 14h6v6M14 10l7-7M10 14l-7 7"/>',
  side: '<path d="M3 5h18v14H3zM9 5v14"/>',
  all: '<path d="M21 4 3 11l7 2.5L12.5 21 21 4zM10 13.500 21 4"/>',
  refresh: '<path d="M20 11a8 8 0 1 0-2 6M20 4v7h-7"/>',
  folder: '<path d="M3 6h6l2 2h10v11H3z"/>',
};
function icon(name) {
  const s = document.createElement('template');
  s.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`; // constants from above only
  return s.content.firstChild;
}
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const baseName = p => p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || p;
let toastTimer = 0;
function toast(text) {
  const t = $('#toast'); t.textContent = text; t.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 3600);
}

// ── the bridge to the app ──
let requestId = 0;
const waiting = new Map();
const send = (cmd, args) => window.ipc.postMessage(JSON.stringify({ cmd, args }));
const call = (cmd, args) => new Promise((resolve, reject) => {
  const id = ++requestId;
  waiting.set(id, { resolve, reject });
  window.ipc.postMessage(JSON.stringify({ id, cmd, args }));
});
window.__reply = (id, ok, value) => {
  const w = waiting.get(id); if (!w) return;
  waiting.delete(id);
  ok ? w.resolve(value) : w.reject(new Error(value));
};

// ── state ──
const DEFAULTS = { theme: 'dark', font: 13, agent: 'claude', extra: {}, flash: true, side: true };
let S = { projects: [], active: null, panes: [], tasks: [], view: 'terms', settings: { ...DEFAULTS } };
let AGENTS = [];
const R = new Map(); // pane id → what lives only while the app runs
const bySid = new Map();
let focused = null, maxed = null;

let saveTimer = 0;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => call('save', { state: S }).catch(e => toast('Could not save: ' + e.message)), 300);
}
const project = id => S.projects.find(p => p.id === id);
const activeProject = () => project(S.active);
const pane = id => S.panes.find(p => p.id === id);
const projectPanes = id => S.panes.filter(p => p.project === id);
const agentName = id => (AGENTS.find(a => a.id === id) || { name: id }).name;
const isLive = id => !!(R.get(id) && R.get(id).live);
const statusOf = id => { const r = R.get(id); return !r || !r.sid ? 'off' : r.status; };
const paneTitle = p => p.name || (R.get(p.id) && R.get(p.id).title) || agentName(p.agent);
const LABEL = { needs: 'Needs you', working: 'Working', done: 'Done', error: 'Stopped with an error', idle: 'Ready', off: 'Not running' };

// ── terminals ──
const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
function termTheme() {
  const light = S.settings.theme === 'light';
  return {
    background: css('--panel'), foreground: css('--text'), cursor: css('--text'), cursorAccent: css('--panel'),
    selectionBackground: light ? '#b7d3f5' : '#3a4a66',
    ...(light ? { black: '#1a1e26', white: '#6b7280', brightWhite: '#4b5563', yellow: '#8a6100', brightYellow: '#a87600', green: '#157a3a', brightGreen: '#15803d', cyan: '#0e7490', brightCyan: '#0891b2' } : {}),
  };
}

function paneElement(p) {
  const r = R.get(p.id) || {};
  if (r.el) return r;
  R.set(p.id, r);
  r.lamp = h('i', { class: 'lamp off' });
  r.titleEl = h('span', { class: 'pane-title', title: 'Double-click to rename', ondblclick: () => rename(p) });
  r.stateEl = h('span', { class: 'pane-state' });
  r.maxBtn = h('button', { class: 'ib', title: 'Full size (Ctrl+Shift+F)', 'aria-label': 'Full size', onclick: () => toggleMax(p.id) }, icon('max'));
  r.body = h('div', { class: 'pane-body' });
  r.el = h('div', { class: 'pane', 'data-id': p.id, onmousedown: () => focusPane(p.id, false) },
    h('div', { class: 'pane-head' }, r.lamp, r.titleEl, h('span', { class: 'pane-agent' }), r.stateEl, r.maxBtn,
      h('button', { class: 'ib', title: 'Close (Ctrl+Shift+W)', 'aria-label': 'Close', onclick: () => closePane(p.id) }, icon('x'))),
    r.body);
  $('#grid').append(r.el);
  return r;
}

/** a restored terminal costs nothing until you wake it */
function showAsleep(p, r) {
  r.body.replaceChildren(h('div', { class: 'pane-note' },
    h('p', {}, `${agentName(p.agent)} is not running.`),
    h('div', { class: 'row' },
      p.agent !== 'shell' && h('button', { class: 'btn solid', onclick: () => start(p, { resume: true }) }, 'Resume last session'),
      h('button', { class: p.agent === 'shell' ? 'btn solid' : 'btn', onclick: () => start(p, {}) }, p.agent === 'shell' ? 'Start' : 'Start fresh'))));
}

function disposeTerm(r) {
  if (r.sid) { bySid.delete(r.sid); if (r.live) send('kill', { sid: r.sid }); }
  r.observer?.disconnect(); r.gl = null; r.term?.dispose();
  r.end?.remove(); r.ask?.remove();
  Object.assign(r, { term: null, sid: null, live: false, observer: null, end: null, ask: null, prompt: null, promptKey: '' });
}

function fit(r) {
  if (!r.term || !r.el.offsetParent) return;
  try { r.fit.fit(); } catch { /* not measurable yet */ }
}

async function start(p, { resume = false, prompt = '' }) {
  const r = paneElement(p), dir = project(p.project);
  if (!dir) return;
  disposeTerm(r);
  const host = h('div', { class: 'term' });
  r.body.replaceChildren(host);
  const term = new Terminal({
    fontFamily: '"Cascadia Mono", Consolas, monospace', fontSize: S.settings.font, lineHeight: 1.15, theme: termTheme(),
    scrollback: 4000, cursorBlink: false, windowsPty: { backend: 'conpty', buildNumber: 26100 },
  });
  const fitter = new FitAddon.FitAddon();
  term.loadAddon(fitter);
  term.loadAddon(new WebLinksAddon.WebLinksAddon((_e, url) => send('openUrl', { url })));
  term.open(host);
  const sid = uid();
  Object.assign(r, {
    term, fit: fitter, sid, live: true, status: 'idle', since: Date.now(), lastOut: 0, burstStart: 0, burst: 0,
    worked: false, asked: !!prompt, answered: '', resizedAt: Date.now(), title: '', typeIn: '',
  });
  bySid.set(sid, p.id);
  term.onData(d => { send('write', { sid, data: d }); if (d.includes('\r')) r.asked = true; });
  term.onResize(({ cols, rows }) => { r.resizedAt = Date.now(); send('resize', { sid, cols, rows }); });
  term.onTitleChange(t => {
    // agents name their window after the task; shells name it after their own path
    const clean = t.replace(/^[^\p{L}\p{N}]+/u, '').trim();
    if (p.agent !== 'shell' && clean && !/\.exe$|^claude( code)?$|^codex$/i.test(clean)) { r.title = clean; refresh(); }
  });
  term.attachCustomKeyEventHandler(e => terminalKey(e, r));
  host.addEventListener('contextmenu', e => {
    e.preventDefault();
    if (term.hasSelection()) { navigator.clipboard.writeText(term.getSelection()); term.clearSelection(); }
    else navigator.clipboard.readText().then(t => t && term.paste(t)).catch(() => {});
  });
  let pending = 0;
  r.observer = new ResizeObserver(() => { clearTimeout(pending); pending = setTimeout(() => { fit(r); gpu(r); }, 50); });
  r.observer.observe(host);
  fit(r); gpu(r);
  render();
  if (focused === p.id) term.focus();
  try {
    const { typeIn } = await call('spawn', { sid, agent: p.agent, cwd: dir.path, cols: term.cols, rows: term.rows, resume, prompt, extra: S.settings.extra[p.agent] || '' });
    if (r.sid === sid) r.typeIn = typeIn;
  } catch (e) {
    if (r.sid !== sid) return;
    r.live = false; setStatus(p, r, 'error');
    term.write(`\x1b[31m${e.message}\x1b[0m\r\n`);
  }
  tick();
}

/** the GPU renderer for terminals that are on screen; hidden ones give it back */
function gpu(r) {
  const visible = r.term && r.el.offsetParent;
  if (visible && !r.gl) {
    try {
      r.gl = new WebglAddon.WebglAddon();
      r.gl.onContextLoss(() => { r.gl?.dispose(); r.gl = null; });
      r.term.loadAddon(r.gl);
    } catch { r.gl = null; }
  } else if (!visible && r.gl) { r.gl.dispose(); r.gl = null; }
}

const APP_KEY = e => (e.ctrlKey && !e.altKey && (e.code === 'KeyK' && !e.shiftKey || /^Digit[1-4]$/.test(e.code) && !e.shiftKey ||
  e.shiftKey && ['KeyP', 'KeyT', 'KeyF', 'KeyW', 'KeyA', 'KeyB', 'BracketLeft', 'BracketRight'].includes(e.code)));
function terminalKey(e, r) {
  if (APP_KEY(e)) return false;
  if (e.ctrlKey && e.code === 'KeyV') return false; // the browser pastes
  if (e.ctrlKey && e.code === 'KeyC' && r.term.hasSelection()) {
    if (e.type === 'keydown') { navigator.clipboard.writeText(r.term.getSelection()); r.term.clearSelection(); e.preventDefault(); }
    return false;
  }
  if (e.shiftKey && e.key === 'Enter') { // a new line in the agent's input
    if (e.type === 'keydown') send('write', { sid: r.sid, data: '\x1b\r' });
    e.preventDefault();
    return false;
  }
  return true;
}

window.__out = batch => {
  let left = 1;
  const done = () => { if (--left === 0) send('ack'); };
  for (const [sid, data, code] of batch) {
    const id = bySid.get(sid), r = id && R.get(id);
    if (!r || !r.term) continue;
    if (data === null) { ended(pane(id), r, code); continue; }
    const now = Date.now();
    if (now - r.lastOut > 1000) r.burstStart = now;
    r.lastOut = now;
    if (now - r.resizedAt > 1500) { // a redraw after resizing is not work
      r.burst = now - r.burstStart;
      if (r.burst > 1200 && r.asked) r.worked = true;
    }
    const bin = atob(data), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    left++;
    r.term.write(bytes, done);
  }
  done();
  tick();
};

function ended(p, r, code) {
  r.live = false; r.exitCode = code;
  setStatus(p, r, StatusCore.classify({ exited: true, exitCode: code }));
  r.end = h('div', { class: 'pane-end' }, h('span', {}, code ? `Ended with code ${code}.` : 'Ended.'),
    p.agent !== 'shell' && h('button', { class: 'btn', onclick: () => start(p, { resume: true }) }, 'Resume'),
    h('button', { class: 'btn', onclick: () => start(p, {}) }, 'Start again'));
  r.el.append(r.end);
}

// ── status ──
function screenLines(term) {
  const buf = term.buffer.active, end = buf.baseY + term.rows, out = [];
  for (let y = Math.max(0, end - 48); y < end; y++) out.push(buf.getLine(y)?.translateToString(true) ?? '');
  while (out.length && !out[out.length - 1].trim()) out.pop(); // the empty rows under a short screen are not the screen's end
  return out;
}
/** the last line worth showing outside the terminal */
function lastLine(r) {
  if (!r || !r.term) return '';
  const buf = r.term.buffer.active, lines = [];
  for (let y = Math.max(0, buf.baseY + r.term.rows - 48); y < buf.baseY + r.term.rows; y++) {
    const line = buf.getLine(y); if (!line) continue;
    const text = line.translateToString(true);
    if (line.isWrapped && lines.length) lines[lines.length - 1] += text; else lines.push(text); // one sentence, not its last few letters
  }
  for (let i = lines.length - 1; i >= 0; i--) {
    const t = StatusCore.clean(lines[i]).trim();
    if (t.length > 3 && /\p{L}{3}/u.test(t) && !/shortcuts|esc to|^[>❯]/i.test(t)) return t;
  }
  return '';
}

let ticker = 0;
function tick() { if (!ticker) ticker = setInterval(evaluate, 500); }
function evaluate() {
  const now = Date.now();
  let busy = false;
  for (const p of S.panes) {
    const r = R.get(p.id);
    if (!r || !r.live) continue;
    const quiet = r.lastOut ? now - r.lastOut : Infinity;
    if (r.typeIn && r.lastOut && quiet > 2000) { const text = r.typeIn; r.typeIn = ''; submit(r, text); }
    if (quiet < 20000 || r.typeIn) busy = true;
    const lines = screenLines(r.term);
    const next = StatusCore.classify({ lines, quietMs: quiet, burstMs: r.burst, worked: r.worked });
    setStatus(p, r, next, lines);
    if (next === 'working') { busy = true; r.stateEl.textContent = `Working ${clock(now - r.since)}`; }
  }
  if (!busy) { clearInterval(ticker); ticker = 0; }
}
const clock = ms => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;

const promptKey = q => q ? JSON.stringify([q.question, q.command, q.options.map(o => o.label)]) : '';
function setStatus(p, r, next, lines) {
  let prompt = next === 'needs' && lines ? StatusCore.parsePrompt(lines) : null;
  // a question already answered may stay on screen for a while (a plain script, a slow redraw): it is not asked again
  if (prompt && promptKey(prompt) === r.answered) { prompt = null; next = r.worked ? 'done' : 'idle'; }
  else if (lines && r.answered && promptKey(StatusCore.parsePrompt(lines)) !== r.answered) r.answered = ''; // it has left the screen
  // a finished agent you are looking at is simply ready
  if (next === 'done' && r.live && focused === p.id && S.view === 'terms' && document.hasFocus() && r.status !== 'working') next = 'idle';
  const changed = r.status !== next;
  if (changed) {
    const was = r.status;
    r.status = next; r.since = Date.now();
    if ((next === 'needs' || next === 'done' && was === 'working') && !document.hasFocus() && S.settings.flash) send('attention');
    if (was === 'working' && S.view === 'changes' && p.project === S.active) renderChanges();
  }
  const key = promptKey(prompt);
  if (key !== (r.promptKey || '')) {
    r.prompt = prompt; r.promptKey = key;
    r.ask?.remove(); r.ask = null;
    if (prompt) { r.ask = askBar(p, r); r.el.append(r.ask); }
  }
  if (changed || key) paintPane(p, r);
  if (changed) refresh();
}

/** answers a prompt, but only if the screen still shows the one you read */
function answer(p, n) {
  const r = R.get(p.id);
  if (!r || !r.live || !r.prompt) return;
  const now = StatusCore.parsePrompt(screenLines(r.term));
  if (promptKey(now) !== r.promptKey) return toast('The question changed. Read it again.');
  send('write', { sid: r.sid, data: StatusCore.keysFor(now, n) });
  r.asked = true;
  r.answered = r.promptKey;
  r.ask?.remove(); r.ask = null; r.prompt = null; r.promptKey = '';
  setStatus(p, r, 'idle');
}

function askBar(p, r) {
  const q = r.prompt, roles = StatusCore.roles(q), command = q.command.join('\n');
  const { risks } = StatusCore.analyse(command);
  const button = (n, label, cls) => h('button', { class: 'btn ' + cls, onclick: e => { e.stopPropagation(); answer(p, n); } }, label);
  const known = roles.once != null && roles.deny != null;
  return h('div', { class: 'ask' },
    h('div', { class: 'ask-q' }, [q.title, q.question].filter(Boolean).join(': ') || 'Waiting for your answer'),
    command && h('pre', {}, command),
    risks.length > 0 && h('div', { class: 'ask-risk' }, `Careful: ${risks.join(', ')}`),
    h('div', { class: 'row' }, known
      ? [button(roles.once, 'Allow once', 'solid'), roles.always != null && button(roles.always, q.options.find(o => o.n === roles.always).label.slice(0, 48), ''), button(roles.deny, 'Deny', 'danger')]
      : q.options.map(o => button(o.n, o.label.slice(0, 60), ''))));
}

function paintPane(p, r) {
  const st = statusOf(p.id);
  r.lamp.className = 'lamp ' + st;
  r.el.classList.toggle('needs', st === 'needs');
  r.stateEl.className = 'pane-state st-' + st;
  r.stateEl.textContent = st === 'working' ? `Working ${clock(Date.now() - r.since)}` : st === 'idle' || st === 'off' ? '' : LABEL[st];
  const title = paneTitle(p);
  r.titleEl.textContent = title;
  $('.pane-agent', r.el).textContent = title === agentName(p.agent) ? '' : agentName(p.agent);
}

function submit(r, text) {
  r.term.paste(text); // bracketed paste keeps several lines in one message
  const sid = r.sid;
  r.asked = true;
  setTimeout(() => { if (r.sid === sid) send('write', { sid, data: '\r' }); }, 200);
}

// ── panes and projects ──
function addPane(agent, opts = {}) {
  const dir = opts.project || S.active;
  if (!project(dir)) return addProject();
  const p = { id: uid(), project: dir, agent, name: opts.name || '' };
  S.panes.push(p);
  S.active = dir; focused = p.id; maxed = null;
  paneElement(p);
  go('terms');
  start(p, opts);
  save();
  return p;
}
async function closePane(id) {
  const p = pane(id); if (!p) return;
  if (['working', 'needs'].includes(statusOf(id)) && !await confirmBox('Close this agent?', `${paneTitle(p)} is ${statusOf(id) === 'needs' ? 'waiting for an answer' : 'still working'}. Closing stops it.`, 'Close')) return;
  const r = R.get(id);
  if (r) { disposeTerm(r); r.el?.remove(); R.delete(id); }
  S.panes = S.panes.filter(x => x.id !== id);
  S.tasks.forEach(t => { if (t.pane === id) t.pane = null; });
  if (maxed === id) maxed = null;
  if (focused === id) focused = projectPanes(S.active)[0]?.id || null;
  save(); render();
  if (focused) focusPane(focused);
}
function focusPane(id, grab = true) {
  focused = id;
  for (const [k, r] of R) r.el?.classList.toggle('focused', k === id);
  const r = R.get(id);
  if (!r) return;
  if (r.status === 'done' && r.live) { r.status = 'idle'; r.worked = false; paintPane(pane(id), r); refresh(); }
  if (grab) r.term?.focus();
}
function jump(id) {
  const p = pane(id); if (!p) return;
  S.active = p.project; if (maxed && maxed !== id) maxed = id;
  focused = id;
  go('terms');
  focusPane(id);
  save();
}
function toggleMax(id) {
  maxed = maxed === id ? null : id;
  if (maxed) focused = id;
  render();
  focusPane(id);
}
async function rename(p) {
  const name = await promptBox('Rename', paneTitle(p), 'Rename');
  if (name == null) return;
  p.name = name.trim();
  paintPane(p, R.get(p.id)); refresh(); save();
}

function openFolder(path) {
  let dir = S.projects.find(x => x.path.toLowerCase() === path.toLowerCase());
  if (!dir) { dir = { id: uid(), name: baseName(path), path }; S.projects.push(dir); }
  S.active = dir.id; maxed = null;
  go('terms'); save();
}
async function addProject() {
  const path = await call('pickFolder', { title: 'Open a project folder' });
  if (path) openFolder(path);
}
async function removeProject(dir) {
  const running = projectPanes(dir.id).filter(p => isLive(p.id)).length;
  if (!await confirmBox(`Remove ${dir.name}?`, `The folder stays on your disk.${running ? ` ${running} running terminal(s) will be stopped.` : ''}`, 'Remove')) return;
  for (const p of projectPanes(dir.id)) { const r = R.get(p.id); if (r) { disposeTerm(r); r.el?.remove(); R.delete(p.id); } }
  S.panes = S.panes.filter(p => p.project !== dir.id);
  S.projects = S.projects.filter(x => x !== dir);
  if (S.active === dir.id) S.active = S.projects[0]?.id || null;
  save(); render();
}
function selectProject(id) {
  S.active = id; maxed = null;
  focused = projectPanes(id)[0]?.id || null;
  if (S.view !== 'changes') S.view = 'terms';
  go(S.view); save();
  if (focused && S.view === 'terms') focusPane(focused);
}

// ── drawing the frame ──
const VIEWS = [['terms', 'Terminals'], ['agents', 'Agents'], ['tasks', 'Tasks'], ['changes', 'Changes']];

let refreshQueued = false;
function refresh() {
  if (refreshQueued) return;
  refreshQueued = true;
  queueMicrotask(() => {
    refreshQueued = false;
    const needs = S.panes.filter(p => statusOf(p.id) === 'needs');
    $('#nav').replaceChildren(...VIEWS.map(([v, label], i) => h('button', { class: 'nav-item' + (S.view === v ? ' on' : ''), title: `${label} (Ctrl+${i + 1})`, onclick: () => go(v) },
      icon(v), h('span', {}, label), v === 'agents' && needs.length > 0 && h('b', { class: 'count' }, String(needs.length)))));
    $('#projects').replaceChildren(...S.projects.map(dir => {
      const states = projectPanes(dir.id).map(p => statusOf(p.id)), n = states.filter(s => s === 'needs').length;
      const top = ['working', 'error', 'done', 'idle'].find(s => states.includes(s));
      return h('button', { class: 'nav-item' + (dir.id === S.active ? ' on' : ''), title: dir.path, onclick: () => selectProject(dir.id) },
        icon('folder'), h('span', {}, dir.name),
        n ? h('b', { class: 'count' }, String(n)) : top && h('i', { class: 'lamp ' + top }),
        h('span', { class: 'ib', title: 'Remove project', onclick: e => { e.stopPropagation(); removeProject(dir); } }, icon('x')));
    }));
    $('#lamps').replaceChildren(...S.panes.filter(p => R.get(p.id)?.sid).map(p => h('button', {
      title: `${paneTitle(p)} in ${project(p.project)?.name}: ${LABEL[statusOf(p.id)]}`, 'aria-label': `${paneTitle(p)}: ${LABEL[statusOf(p.id)]}`, onclick: () => jump(p.id),
    }, h('i', { class: 'lamp ' + statusOf(p.id) }))));
    document.title = needs.length ? `(${needs.length}) Chorus Lite` : 'Chorus Lite';
    if (S.view === 'agents') renderAgents();
    if (S.view === 'tasks' && !dragging) renderTasks();
  });
}

function go(view) {
  S.view = view;
  for (const [v] of VIEWS) $('#v-' + v).hidden = v !== view;
  render();
}

function render() {
  const dir = activeProject();
  const label = VIEWS.find(v => v[0] === S.view)[1];
  $('#viewTitle').textContent = ['terms', 'changes'].includes(S.view) ? dir?.name || label : label;
  $('#actions').replaceChildren();
  if (S.view === 'terms') {
    if (dir) $('#actions').append(
      h('button', { class: 'btn', title: 'Send one message to every agent here (Ctrl+Shift+A)', onclick: askAll }, icon('all'), 'Ask all'),
      h('button', { class: 'btn solid', title: 'New terminal (Ctrl+Shift+T)', onclick: e => agentMenu(e.currentTarget, (a, o) => addPane(a, o)) }, icon('plus'), 'New agent'));
    renderGrid();
  } else if (S.view === 'agents') renderAgents();
  else if (S.view === 'tasks') renderTasks();
  else if (S.view === 'changes') renderChanges();
  refresh();
}

function renderGrid() {
  const dir = activeProject(), list = dir ? projectPanes(dir.id) : [];
  if (maxed && !list.some(p => p.id === maxed)) maxed = null;
  const shown = maxed ? list.filter(p => p.id === maxed) : list;
  const grid = $('#grid'), empty = $('#empty');
  const n = shown.length, wide = grid.clientWidth > 1500;
  const cols = n <= 1 ? 1 : n === 3 && wide ? 3 : n <= 4 ? 2 : n <= 9 ? 3 : 4;
  grid.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
  for (const p of S.panes) {
    const r = paneElement(p);
    r.el.hidden = !shown.includes(p);
    r.el.style.gridColumn = n === 3 && cols === 2 && p === shown[2] ? 'span 2' : '';
    r.el.classList.toggle('focused', p.id === focused);
    r.maxBtn.replaceChildren(icon(maxed === p.id ? 'min' : 'max'));
    if (!r.sid && !r.body.firstChild) showAsleep(p, r);
    paintPane(p, r);
  }
  empty.hidden = list.length > 0;
  if (!empty.hidden) {
    const found = AGENTS.filter(a => a.found);
    const main = found.find(a => a.id === S.settings.agent) || found[0];
    empty.replaceChildren(...(dir ? [
      h('h2', {}, `Start an agent in ${dir.name}`),
      h('p', {}, 'Each one runs in its own terminal in this folder. You see at a glance which one needs you.'),
      h('div', { class: 'row' }, found.map(a => h('button', { class: a === main ? 'btn solid' : 'btn', onclick: () => addPane(a.id) }, a.name))),
      main && main.id !== 'shell' && h('button', { class: 'btn', onclick: () => addPane(main.id, { resume: true }) }, `Resume your last ${main.name} session`),
    ] : [
      h('h2', {}, 'Open a project folder'),
      h('p', {}, 'Choose the folder your agents should work in. You can also drop one onto this window.'),
      h('button', { class: 'btn solid', onclick: addProject }, icon('folder'), 'Open folder'),
    ]).filter(Boolean));
  }
  requestAnimationFrame(() => { for (const p of S.panes) { const r = R.get(p.id); if (r?.term) { fit(r); gpu(r); } } });
}

function renderAgents() {
  const view = $('#v-agents');
  const groups = [['Needs you', ['needs']], ['Working', ['working']], ['Ready', ['done', 'idle', 'error']], ['Not running', ['off']]];
  const box = h('div', { class: 'list-in' });
  for (const [label, states] of groups) {
    const list = S.panes.filter(p => states.includes(statusOf(p.id)));
    if (!list.length) continue;
    box.append(h('h2', { class: 'group' }, label));
    for (const p of list) {
      const r = R.get(p.id), st = statusOf(p.id);
      box.append(h('div', { class: 'card ' + st },
        h('button', { class: 'card-main', onclick: () => jump(p.id) }, h('i', { class: 'lamp ' + st }),
          h('span', { class: 'card-text' }, h('b', {}, paneTitle(p)), h('small', {}, st === 'needs' ? '' : lastLine(r) || agentName(p.agent))),
          h('span', { class: 'card-side' }, h('span', { class: 'st-' + st }, LABEL[st]), h('small', {}, project(p.project)?.name || ''))),
        st === 'needs' && r.prompt && askBar(p, r)));
    }
  }
  if (!S.panes.length) box.append(h('div', { class: 'empty' }, h('h2', {}, 'No agents yet'), h('p', {}, 'Start one in Terminals and it shows up here.'), h('button', { class: 'btn solid', onclick: () => go('terms') }, 'Go to Terminals')));
  const old = view.firstChild?.scrollTop || 0;
  const list = h('div', { class: 'list' }, box);
  view.replaceChildren(list);
  list.scrollTop = old;
}

// ── tasks ──
const COLUMNS = [['todo', 'To do'], ['doing', 'Doing'], ['done', 'Done']];
let dragging = null, taskDraft = '';
function renderTasks() {
  const view = $('#v-tasks'), typing = document.activeElement?.classList.contains('task-new');
  const board = h('div', { class: 'board' }, COLUMNS.map(([id, label]) => {
    const list = S.tasks.filter(t => t.col === id);
    return h('div', { class: 'col', 'data-col': id },
      h('h2', {}, label, h('small', {}, String(list.length))),
      id === 'todo' && h('input', {
        class: 'field task-new', placeholder: activeProject() ? `New task for ${activeProject().name}` : 'New task', value: taskDraft,
        oninput: e => { taskDraft = e.target.value; },
        onkeydown: e => {
          if (e.key !== 'Enter' || !taskDraft.trim()) return;
          S.tasks.unshift({ id: uid(), text: taskDraft.trim(), col: 'todo', project: S.active, pane: null });
          taskDraft = ''; save(); renderTasks();
        },
      }),
      h('div', { class: 'col-body' }, list.map(taskCard)));
  }));
  view.replaceChildren(board);
  if (typing) $('.task-new', view).focus();
}
function taskCard(t) {
  const p = t.pane && pane(t.pane), dir = project(t.project) || activeProject(), st = p ? statusOf(p.id) : '';
  return h('div', { class: 'task', onpointerdown: e => dragTask(e, t) },
    h('p', {}, t.text),
    h('div', { class: 'task-foot' },
      p ? [h('i', { class: 'lamp ' + st }), h('span', { class: 'grow' }, LABEL[st]), h('button', { class: 'btn', onclick: () => jump(p.id) }, 'Open')]
        : [h('span', { class: 'grow' }, dir?.name || 'No project'), t.col !== 'done' && h('button', {
          class: 'btn', onclick: e => agentMenu(e.currentTarget, agent => startTask(t, agent), true),
        }, 'Start')],
      h('button', { class: 'ib', title: 'Delete task', 'aria-label': 'Delete task', onclick: () => { S.tasks = S.tasks.filter(x => x !== t); save(); renderTasks(); } }, icon('x'))));
}
function startTask(t, agent) {
  const dir = project(t.project) || activeProject();
  if (!dir) return addProject();
  const p = addPane(agent, { project: dir.id, prompt: t.text, name: t.text.split('\n')[0].slice(0, 60) });
  t.col = 'doing'; t.project = dir.id; t.pane = p.id;
  save();
}
function dragTask(e, t) {
  if (e.button !== 0 || e.target.closest('button')) return;
  const card = e.currentTarget, x = e.clientX, y = e.clientY;
  const move = m => {
    if (!dragging && Math.hypot(m.clientX - x, m.clientY - y) < 6) return;
    dragging = t; card.classList.add('dragging');
    const over = document.elementFromPoint(m.clientX, m.clientY)?.closest('.col');
    document.querySelectorAll('.col').forEach(c => c.classList.toggle('over', c === over));
  };
  const up = m => {
    removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
    const over = dragging && document.elementFromPoint(m.clientX, m.clientY)?.closest('.col');
    dragging = null;
    if (over) { t.col = over.dataset.col; save(); }
    renderTasks();
  };
  addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
}

// ── changes ──
let chosen = '', changeRun = 0;
async function renderChanges() {
  const view = $('#v-changes'), dir = activeProject(), run = ++changeRun;
  $('#actions').replaceChildren(h('button', { class: 'btn', onclick: renderChanges }, icon('refresh'), 'Refresh'));
  const message = (title, text) => view.replaceChildren(h('div', { class: 'empty' }, h('h2', {}, title), h('p', {}, text)));
  if (!dir) return message('No project open', 'Open a folder to see what your agents changed in it.');
  if (view.dataset.dir !== dir.id) { view.dataset.dir = dir.id; chosen = ''; message('Reading changes', dir.path); }
  const st = await call('gitStatus', { cwd: dir.path });
  if (run !== changeRun || S.view !== 'changes') return;
  if (!st.repo) return message('No Git repository here', st.error || `Run "git init" in ${dir.name} to see changes.`);
  if (!st.files.length) return message('Nothing changed', `${st.branch} matches the last commit.`);
  const diff = h('div', { class: 'diff' });
  const show = async (f, button) => {
    chosen = f.path;
    files.querySelectorAll('.file').forEach(b => b.classList.toggle('on', b === button));
    try {
      const text = await call('gitDiff', { root: st.root, path: f.path, untracked: f.code === '??' });
      if (chosen !== f.path) return;
      diff.replaceChildren(...text.split('\n').slice(0, 4000).map(line => h('div', {
        class: /^(diff |index |--- |\+\+\+ |new file|deleted file)/.test(line) ? 'm' : line.startsWith('@@') ? 'h' : line.startsWith('+') ? 'a' : line.startsWith('-') ? 'd' : '',
      }, line)));
      diff.scrollTop = 0;
    } catch (e) { diff.replaceChildren(h('div', {}, e.message)); }
  };
  const files = h('div', { class: 'files' },
    h('h2', { class: 'group' }, `${st.total} changed on ${st.branch}`),
    st.files.map(f => {
      const b = h('button', { class: 'file', title: f.path, onclick: () => show(f, b) },
        h('span', { class: 'code' }, f.code === '??' ? 'new' : f.code), h('span', { class: 'name' }, '\u200e' + f.path),
        f.add > 0 && h('span', { class: 'plus' }, '+' + f.add), f.del > 0 && h('span', { class: 'minus' }, '−' + f.del));
      return b;
    }));
  view.replaceChildren(h('div', { class: 'changes' }, files, diff));
  const i = Math.max(0, st.files.findIndex(f => f.path === chosen));
  show(st.files[i], files.querySelectorAll('.file')[i]);
}

// ── menus and dialogs ──
let closeMenu = () => {};
function agentMenu(anchor, pick, plain = false) {
  closeMenu();
  const menu = h('div', { class: 'menu', role: 'menu' }, AGENTS.map(a => h('div', { class: 'menu-row' },
    h('button', { disabled: !a.found, onclick: () => { closeMenu(); pick(a.id, {}); } }, a.name, !a.found && h('small', {}, 'not installed')),
    !plain && a.found && a.id !== 'shell' && h('button', { class: 'side', onclick: () => { closeMenu(); pick(a.id, { resume: true }); } }, 'Resume'))));
  document.body.append(menu);
  const at = anchor.getBoundingClientRect();
  menu.style.left = Math.max(8, Math.min(at.left, innerWidth - menu.offsetWidth - 8)) + 'px';
  menu.style.top = Math.max(8, Math.min(at.bottom + 4, innerHeight - menu.offsetHeight - 8)) + 'px';
  const out = e => { if (!menu.contains(e.target)) closeMenu(); };
  setTimeout(() => addEventListener('pointerdown', out));
  closeMenu = () => { menu.remove(); removeEventListener('pointerdown', out); closeMenu = () => {}; };
  menu.querySelector('button:not(:disabled)')?.focus();
}

let closeDialog = () => {};
function dialog(build, cls = '') {
  closeDialog(); closeMenu();
  return new Promise(resolve => {
    const done = value => { scrim.remove(); closeDialog = () => {}; resolve(value); if (S.view === 'terms') R.get(focused)?.term?.focus(); };
    const box = h('div', { class: 'dialog ' + cls, role: 'dialog', 'aria-modal': 'true' });
    const scrim = h('div', { class: 'scrim', onpointerdown: e => { if (e.target === scrim) done(null); } }, box);
    closeDialog = () => done(null);
    box.append(...build(done).filter(Boolean));
    $('#layer').append(scrim);
    (box.querySelector('input, textarea') || box.querySelector('.solid'))?.focus();
  });
}
const confirmBox = (title, text, yes) => dialog(done => [h('h2', {}, title), h('p', {}, text),
  h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => done(false) }, 'Cancel'), h('button', { class: 'btn solid', onclick: () => done(true) }, yes))]);
const promptBox = (title, value, yes) => dialog(done => {
  const input = h('input', { class: 'field', value, onkeydown: e => e.key === 'Enter' && done(input.value) });
  setTimeout(() => input.select());
  return [h('h2', {}, title), input, h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => done(null) }, 'Cancel'), h('button', { class: 'btn solid', onclick: () => done(input.value) }, yes))];
});

async function askAll() {
  const targets = projectPanes(S.active).filter(p => isLive(p.id) && p.agent !== 'shell');
  if (!targets.length) return toast('Start an agent in this project first.');
  const text = await dialog(done => {
    const area = h('textarea', { class: 'field', placeholder: 'Message for every agent', onkeydown: e => { if (e.key === 'Enter' && e.ctrlKey) done(area.value); } });
    return [h('h2', {}, `Ask ${targets.length === 1 ? 'the agent' : `all ${targets.length} agents`}`), area,
      h('p', {}, 'Agents waiting on a question are skipped. Ctrl+Enter sends.'),
      h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => done(null) }, 'Cancel'), h('button', { class: 'btn solid', onclick: () => done(area.value) }, 'Send'))];
  });
  if (!text?.trim()) return;
  let sent = 0;
  for (const p of targets) if (statusOf(p.id) !== 'needs' && isLive(p.id)) { submit(R.get(p.id), text.trim()); sent++; }
  toast(`Sent to ${sent} agent${sent === 1 ? '' : 's'}.`);
  tick();
}

function applyTheme() {
  document.documentElement.dataset.theme = S.settings.theme;
  send('background', { light: S.settings.theme === 'light' });
  for (const r of R.values()) if (r.term) r.term.options.theme = termTheme();
}
function setFont(size) {
  S.settings.font = size;
  for (const r of R.values()) if (r.term) { r.term.options.fontSize = size; fit(r); }
  save();
}

function settings() {
  const C = S.settings;
  dialog(done => {
    return [h('h2', {}, 'Settings'), h('div', { class: 'set' },
      h('label', {}, 'Theme'), h('select', { class: 'field', onchange: e => { C.theme = e.target.value; applyTheme(); save(); } }, ['dark', 'light'].map(t => h('option', { value: t, selected: C.theme === t }, t === 'dark' ? 'Dark' : 'Light'))),
      h('label', {}, 'Terminal text size'), h('input', { class: 'field', type: 'number', min: 9, max: 22, value: C.font, onchange: e => setFont(Math.min(22, Math.max(9, +e.target.value || 13))) }),
      h('label', {}, 'Main agent'), h('select', { class: 'field', onchange: e => { C.agent = e.target.value; save(); render(); } }, AGENTS.map(a => h('option', { value: a.id, selected: C.agent === a.id }, a.name))),
      AGENTS.filter(a => a.found && a.id !== 'shell').flatMap(a => [h('label', {}, `${a.name} options`),
        h('input', { class: 'field', value: C.extra[a.id] || '', placeholder: a.id === 'claude' ? '--permission-mode auto' : 'Extra command line options', spellcheck: 'false', onchange: e => { C.extra[a.id] = e.target.value; save(); } })]),
      h('label', {}, 'Taskbar'), h('label', {}, h('input', { type: 'checkbox', checked: C.flash, onchange: e => { C.flash = e.target.checked; save(); } }), ' Flash when an agent needs you')),
    h('p', {}, 'Ctrl+K commands, Ctrl+1 to 4 views, Ctrl+Shift+T new agent, Ctrl+Shift+F full size, Ctrl+Shift+W close, Ctrl+Shift+[ and ] switch terminal, Shift+Enter new line.'),
    h('div', { class: 'row' }, h('button', { class: 'btn solid', onclick: () => done(null) }, 'Done'))];
  });
}

function palette() {
  if ($('.palette')) return closeDialog();
  const items = [
    ...VIEWS.map(([v, label]) => [`Go to ${label}`, '', () => go(v)]),
    ...S.panes.map(p => [paneTitle(p), `${project(p.project)?.name}, ${LABEL[statusOf(p.id)].toLowerCase()}`, () => jump(p.id)]),
    ...S.projects.map(d => [`Open ${d.name}`, d.path, () => selectProject(d.id)]),
    ...(activeProject() ? AGENTS.filter(a => a.found).map(a => [`New ${a.name}`, activeProject().name, () => addPane(a.id)]) : []),
    ['Add a project folder', '', addProject],
    ['Ask all agents', '', askAll],
    ['Switch between dark and light', '', () => { S.settings.theme = S.settings.theme === 'dark' ? 'light' : 'dark'; applyTheme(); save(); }],
    ['Settings', '', settings],
  ];
  dialog(done => {
    let hits = items, at = 0;
    const list = h('div', { class: 'palette-list' });
    const run = i => { const item = hits[i]; done(null); item?.[2](); };
    const draw = () => {
      list.replaceChildren(...hits.map(([name, hint], i) => h('button', { class: i === at ? 'on' : '', onclick: () => run(i) }, name, h('small', {}, hint))));
      list.children[at]?.scrollIntoView({ block: 'nearest' });
    };
    const input = h('input', {
      placeholder: 'Type a command, project or agent', spellcheck: 'false',
      oninput: () => { const words = input.value.toLowerCase().split(/\s+/); hits = items.filter(([n, hint]) => words.every(w => (n + ' ' + hint).toLowerCase().includes(w))); at = 0; draw(); },
      onkeydown: e => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); at = (at + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % (hits.length || 1); draw(); }
        else if (e.key === 'Enter') { e.preventDefault(); run(at); }
      },
    });
    draw();
    return [input, list];
  }, 'palette');
}

// ── keys, drops, closing ──
addEventListener('keydown', e => {
  if (e.key === 'Escape') { if ($('.menu')) closeMenu(); else if ($('.scrim')) closeDialog(); return; }
  if (!APP_KEY(e)) return;
  e.preventDefault();
  if (e.code === 'KeyK' || e.code === 'KeyP') return palette();
  if ($('.scrim')) return;
  if (e.code.startsWith('Digit')) return go(VIEWS[+e.code.slice(5) - 1][0]);
  if (e.code === 'KeyB') return toggleSide();
  if (e.code === 'KeyA') return askAll();
  if (e.code === 'KeyT') { if (S.view !== 'terms') go('terms'); const b = $('#actions .solid'); return b ? agentMenu(b, (a, o) => addPane(a, o)) : addProject(); }
  if (S.view !== 'terms') return;
  if (e.code === 'KeyF' && focused) return toggleMax(focused);
  if (e.code === 'KeyW' && focused) return closePane(focused);
  const list = projectPanes(S.active);
  if (list.length && e.code.startsWith('Bracket')) {
    const next = list[(list.findIndex(p => p.id === focused) + (e.code === 'BracketRight' ? 1 : -1) + list.length) % list.length];
    if (maxed) maxed = next.id;
    focused = next.id; render(); focusPane(next.id);
  }
}, true);
addEventListener('contextmenu', e => { if (!e.target.closest('input, textarea')) e.preventDefault(); });
addEventListener('focus', () => { if (S.view === 'terms' && focused) focusPane(focused, false); });

window.__drop = async (paths, x, y) => {
  const at = document.elementFromPoint(x / devicePixelRatio, y / devicePixelRatio);
  const id = at?.closest('.pane')?.dataset.id;
  if (id && isLive(id)) {
    R.get(id).term.paste(paths.map(p => (/\s/.test(p) ? `"${p}"` : p)).join(' ') + ' ');
    return focusPane(id);
  }
  for (const path of paths) if (await call('isDir', { path })) openFolder(path);
};
window.__closeAsked = async count => {
  const choice = await dialog(done => [h('h2', {}, `${count} terminal${count === 1 ? ' is' : 's are'} still running`),
    h('p', {}, 'Quitting stops them. You can resume agent sessions next time.'),
    h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => done(null) }, 'Cancel'),
      h('button', { class: 'btn', onclick: () => done('minimize') }, 'Minimize instead'), h('button', { class: 'btn solid', onclick: () => done('quit') }, 'Quit'))]);
  if (choice) send(choice);
};

function toggleSide() {
  S.settings.side = !S.settings.side;
  document.body.classList.toggle('no-side', !S.settings.side);
  save();
}

// ── start ──
(async () => {
  const boot = await call('ready');
  AGENTS = boot.agents;
  if (boot.state) S = { ...S, ...boot.state, settings: { ...DEFAULTS, ...boot.state.settings } };
  if (!VIEWS.some(v => v[0] === S.view)) S.view = 'terms'; // saved by another version
  if (!project(S.active)) S.active = S.projects[0]?.id || null;
  focused = projectPanes(S.active)[0]?.id || null;
  document.body.classList.toggle('no-side', !S.settings.side);
  $('#addProject').append(icon('plus')); $('#addProject').onclick = addProject;
  $('#sideToggle').append(icon('side')); $('#sideToggle').onclick = toggleSide;
  $('#settingsBtn').append(icon('gear'), h('span', {}, 'Settings')); $('#settingsBtn').onclick = settings;
  applyTheme();
  go(S.view);
})();
