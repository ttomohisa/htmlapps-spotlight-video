// The portable edit list contains no pixels, file handles, appearance models
// or face descriptors. Timings are seconds relative to the first video frame.
const defaultSettings = Object.freeze({
  layout: 'duo', guide: true, ratio: '9:16', zoom: 1.35, follow: 'smooth', speed: 3,
  stabilize: 0, mask: false, quality: 1080, bitrate: 'standard', audio: true,
  tracking: 'auto', matchFaces: true, absence: 'wide'
});
const preferenceKey = APP_CONFIG.slug + ':settings';
const draftKey = APP_CONFIG.slug + ':session';
const byStart = (a, b) => a.a - b.a;
const safeStem = (text, fallback = 'Spotlight', budget = 184) => {
  let name = String(text ?? '').replace(/(?:\.(?:mp4|json))+$/i, '')
    .replace(/[<>:"/\\|?*\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu, '_')
    .trim().replace(/^[. ]+|[. ]+$/g, '');
  let used=0, limited='';
  for (const ch of name) {
    const cp=ch.codePointAt(0);
    used+=cp<128 ? 1 : cp<2048 ? 2 : cp<65536 ? 3 : 4;
    if (used>budget) break;
    limited+=ch;
  }
  name=limited.replace(/[. ]+$/, '');
  return !name || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(name) ? fallback : name;
};
function check(ok) {
  if (!ok) throw new Error('invalidProject');
}
function inRange(value, min, max) {
  check(Number.isFinite(value) && value >= min && value <= max);
  return value;
}
function choice(value, choices) { check(choices.includes(value)); return value; }
function settingsFrom(s) {
  return {
    layout: choice(s.layout, ['duo', 'solo']), ratio: choice(s.ratio, ['9:16', '16:9', '1:1']),
    guide: s.guide===undefined ? false : choice(s.guide, [false, true]),
    zoom: inRange(s.zoom, 1, 5), follow: choice(s.follow, ['smooth', 'lock']),
    speed: choice(s.speed, [1,2,3,4,5]), stabilize: inRange(s.stabilize, 0, 100),
    mask: choice(s.mask, [false, true]), quality: choice(s.quality, [720, 1080, 1440, 2160]),
    bitrate: choice(s.bitrate, ['standard', 'high']), audio: choice(s.audio, [true, false]),
    tracking: choice(s.tracking, ['auto', 'patch']), matchFaces: choice(s.matchFaces, [true, false]),
    absence: choice(s.absence, ['wide', 'hold', 'cut', 'center'])
  };
}
function preferences() {
  try { return settingsFrom({ ...defaultSettings, ...JSON.parse(readStorage(preferenceKey) || '{}'), mask: false }); }
  catch { return { ...defaultSettings }; }
}
function makeSubject(id) {
  return { id, name: '', anchors: [], path: [], gaps: [], cuts: [], checked: [] };
}
function makeProject(media) {
  return { kind: 'SpotlightVideo', version: 1, source: media.identity, start: 0, end: media.duration,
    selected: 1, filename: safeStem(media.file.name.replace(/\.[^.]+$/, ''),'Spotlight',76) + '-spotlight',
    settings: preferences(), subjects: [makeSubject(1)], motion: [], faces: [] };
}
const currentSubject = p => p.subjects.find(s => s.id === p.selected);
const withSubject = (p, subject) => ({ ...p, subjects: p.subjects.map(s => s.id === subject.id ? subject : s) });
function saveText(p, t) {
  return JSON.stringify({ ...p, playhead: t }, (key, value) =>
    typeof value === 'number' && !Number.isInteger(value) ? +value.toFixed(7) : value);
}
function readProject(text, media) {
  let raw;
  try { raw = JSON.parse(text); } catch { throw new Error('invalidProject'); }
  check(raw && raw.kind === 'SpotlightVideo' && raw.version === 1 && raw.source);
  const src = media.identity;
  if (!['w','h','size','tag','frames'].every(k => raw.source[k] === src[k])) throw new Error('wrongVideo');
  const duration = media.duration;
  const time = n => Math.min(duration, inRange(n, 0, duration + EPS));
  const unit = n => inRange(n, 0, 1);
  function list(v, max, map) { check(Array.isArray(v) && v.length <= max); return v.map(map); }
  function timed(v, map, key = times) {
    const arr = list(v, 1000000, map);
    for (let i = 1; i < arr.length; i++) check(key(arr[i - 1]) < key(arr[i]));
    return arr;
  }
  function intervals(v, modes) {
    let last = -EPS;
    return list(v, 100000, g => {
      const a = time(g.a), b = time(g.b);
      check(a < b && a >= last - EPS);
      last = b;
      return modes ? { a, b, mode: choice(g.mode, ['wide','cut','hold','center']) } : { a, b };
    });
  }
  const point = v => ({ t: time(v.t), x: unit(v.x), y: unit(v.y) });
  const subjects = list(raw.subjects, 64, s => {
    check(Number.isSafeInteger(s.id) && s.id >= 1 && s.id <= 1000000 && typeof s.name === 'string' && s.name.length <= 80);
    return { id: s.id, name: s.name, anchors: timed(s.anchors, point),
      path: timed(s.path, v => ({ ...point(v), w: unit(v.w), h: unit(v.h), c: unit(v.c) })),
      cuts: timed(s.cuts, time, asIs), gaps: intervals(s.gaps, true), checked: intervals(s.checked, false) };
  });
  check(subjects.length && new Set(subjects.map(s => s.id)).size === subjects.length);
  check(subjects.some(s => s.id === raw.selected));
  const start = time(raw.start), end = time(raw.end);
  check(end > start && typeof raw.filename === 'string' && raw.filename.length <= 160);
  const motion = timed(raw.motion, m => ({ t: time(m.t), x: inRange(m.x, -.5, .5), y: inRange(m.y, -.5, .5) }));
  const faces = timed(raw.faces, v => ({ t: time(v.t), boxes: list(v.boxes, 120, b => ({
    x: unit(b.x), y: unit(b.y), w: inRange(b.w, .00001, 1), h: inRange(b.h, .00001, 1)
  })) }));
  return { project: { kind: 'SpotlightVideo', version: 1, source: src, start, end, selected: raw.selected,
    subjects, settings: settingsFrom(raw.settings), motion, faces, filename: raw.filename }, t: time(raw.playhead) };
}
function addInterval(items, range) {
  const kept = [];
  for (const g of items) {
    if (g.b <= range.a || g.a >= range.b) kept.push(g);
    else {
      if (g.a < range.a - EPS) kept.push({ ...g, b: range.a });
      if (g.b > range.b + EPS) kept.push({ ...g, a: range.b });
    }
  }
  return kept.concat(range).sort(byStart);
}
function addAnchor(subject, pos) {
  const anchors = subject.anchors.filter(p => Math.abs(p.t - pos.t) > EPS);
  const g = gapAt(subject.gaps, pos.t);
  const gaps = !g ? subject.gaps : subject.gaps.flatMap(item =>
    item !== g ? [item] : g.a < pos.t - EPS ? [{ ...g, b: pos.t }] : []);
  return { ...subject, anchors: anchors.concat(pos).sort(byTime), gaps };
}
function trackingRange(project, subject, t, local) {
  const { anchors } = subject;
  const anchor = nearest(anchors, t);
  const i = anchors.indexOf(anchor);
  const a = local && i > 0 ? anchors[i - 1].t : Math.min(project.start, anchor.t);
  const b = local && i + 1 < anchors.length ? anchors[i + 1].t : Math.max(project.end, anchor.t);
  return { a, b, anchor };
}
function replaceTimed(items, replacement, range) {
  return items.filter(p => p.t < range.a - EPS || p.t > range.b + EPS).concat(replacement).sort(byTime);
}
function commitAnalysis(project, subject, report, range) {
  let p = project;
  if (report.path.length) {
    p = withSubject(p, { ...subject, path: replaceTimed(subject.path, report.path, range),
      checked: subject.checked.filter(g => g.b <= range.a || g.a >= range.b) });
  }
  if (report.faces.length) p = { ...p, faces: replaceTimed(p.faces, report.faces, range) };
  if (report.motion.length) p = { ...p, motion: replaceTimed(p.motion, report.motion, range) };
  return p;
}
// Edit snapshots share immutable paths and detection arrays, so undoing
// a change of framing does not duplicate a long analysis.
function historyStack() {
  const back = [], forward = [];
  return {
    record(p) { back.push(p); if (back.length > 40) back.shift(); forward.length = 0; },
    undo(p) { if (!back.length) return p; forward.push(p); return back.pop(); },
    redo(p) { if (!forward.length) return p; back.push(p); return forward.pop(); },
    clear() { back.length = forward.length = 0; },
    get canUndo() { return !!back.length; }, get canRedo() { return !!forward.length; }
  };
}
