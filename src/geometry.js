// Displayed, rotation-corrected coordinates throughout. x and y are fractions
// of the image, never of the editor or of the encoded (unrotated) frame.
const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, k) => a + (b - a) * k;
const EPS = 0.00001;
const REVIEW_CONFIDENCE = .56;
const byTime = (a, b) => a.t - b.t;
const times = item => item.t;
const asIs = item => item;
function lowerBound(items, t, key = times) {
  let l = 0, r = items.length;
  while (l < r) {
    const m = (l + r) >>> 1;
    if (key(items[m]) < t) l = m + 1;
    else r = m;
  }
  return l;
}
function nearest(items, t, key = times) {
  const i = lowerBound(items, t, key);
  return i && (i === items.length || t - key(items[i - 1]) <= key(items[i]) - t) ? items[i - 1] : items[i];
}
function sample(points, t, cuts = []) {
  const i = lowerBound(points, t);
  if (!i) return points[0] || { x: .5, y: .5, w: 0, h: 0, c: 0 };
  const a = points[i - 1], b = points[i];
  if (!b) return a;
  const jump = cuts[lowerBound(cuts, a.t + EPS, asIs)];
  if (jump <= b.t + EPS) return t < jump - EPS ? a : b;
  const k = clamp((t - a.t) / Math.max(EPS, b.t - a.t));
  return { t, x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k), c: lerp(a.c ?? 1, b.c ?? 1, k),
    w: lerp(a.w || 0, b.w || 0, k), h: lerp(a.h || 0, b.h || 0, k) };
}
function gapAt(gaps, t) {
  const g = gaps[lowerBound(gaps, t + EPS, item => item.a) - 1];
  return g && t < g.b - EPS ? g : null;
}
function outputSize(s) {
  const short = s.quality;
  const long = Math.round(short * 16 / 9);
  return s.ratio === '9:16' ? [short, long] : s.ratio === '16:9' ? [long, short] : [short, short];
}
function panels(s, sourceAspect) {
  const [w, h] = outputSize(s), aspect = w / h;
  const entire = { x: 0, y: 0, w: 1, h: 1 };
  if (s.layout === 'solo') return { detail: entire };
  if (aspect > 1) {
    const cut = clamp(sourceAspect / aspect, .28, .63);
    return { full: { x: 0, y: 0, w: cut, h: 1 }, detail: { x: cut, y: 0, w: 1 - cut, h: 1 } };
  }
  const cut = clamp(aspect / sourceAspect, .25, .5);
  return { full: { x: 0, y: 0, w: 1, h: cut }, detail: { x: 0, y: cut, w: 1, h: 1 - cut } };
}
function cropFor(p, aspect, srcAspect, zoom) {
  const w = Math.min(1, aspect / srcAspect) / zoom;
  const h = Math.min(1, srcAspect / aspect) / zoom;
  return { x: clamp(p.x - w / 2, 0, 1 - w), y: clamp(p.y - h / 2, 0, 1 - h), w, h };
}
function keptSpans(subject, start, end, limit = Infinity) {
  const spans = [];
  let cursor = start, offset = 0;
  function keep(b) {
    const duration = Math.min(b - cursor, limit - offset);
    if (duration > EPS) {
      spans.push({ a: cursor, b: cursor + duration, offset });
      offset += duration;
    }
  }
  for (const g of subject.gaps) {
    if (g.mode !== 'cut' || g.b <= start || g.a >= end) continue;
    keep(g.a);
    cursor = Math.max(cursor, g.b);
  }
  keep(end);
  return spans;
}

// Only confident observations may anchor the ends of a short occlusion.
// A plausible but uncertain detection might be a different person. Keep
// the original confidence so the interpolated stretch stays in Review.
function bridge(points, cuts) {
  let last = -1;
  for (let i = 0; i < points.length; i++) {
    if (points[i].c < REVIEW_CONFIDENCE) continue;
    const a = points[last], b = points[i];
    if (a && i > last + 1 && b.t - a.t <= 1.65 &&
        !(cuts[lowerBound(cuts, a.t + EPS, asIs)] <= b.t)) {
      for (let k = last + 1; k < i; k++) {
        const p = points[k], f = (p.t - a.t) / (b.t - a.t);
        p.x = lerp(a.x, b.x, f);
        p.y = lerp(a.y, b.y, f);
        p.bridged = true;
      }
    }
    last = i;
  }
  return points;
}
function reviewRanges(subject, start, end) {
  const list = [];
  for (const p of subject.path) {
    if (p.t < start || p.t >= end || p.c >= REVIEW_CONFIDENCE || gapAt(subject.gaps, p.t) || gapAt(subject.checked, p.t)) continue;
    const anchor = nearest(subject.anchors, p.t);
    if (anchor && Math.abs(anchor.t - p.t) < .115) continue;
    const last = list.at(-1);
    if (last && p.t - last.b <= .26) {
      last.b = Math.min(end, p.t + .08);
      if (p.c < last.c) { last.worst = p.t; last.c = p.c; }
    } else list.push({ a: Math.max(start, p.t - .08), b: Math.min(end, p.t + .08), worst: p.t, c: p.c });
  }
  return list;
}
function smoothPath(points, s, cuts, crop) {
  // Centre-weighted symmetric smoothing does not lag the performer. A cut
  // always breaks a window. A user keyframe is an exact constraint.
  const radius = [.88, .61, .4, .24, .13][s.speed - 1];
  const result = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const next = lowerBound(cuts, p.t + EPS, asIs);
    const lo = Math.max(cuts[next - 1] ?? 0, p.t - radius);
    const hi = Math.min((cuts[next] ?? Infinity) - EPS, p.t + radius);
    let x = 0, y = 0, total = 0;
    for (let j = lowerBound(points, lo - EPS); j < points.length && points[j].t <= hi; j++) {
      const q = points[j], k = Math.max(0, 1 - Math.abs(q.t - p.t) / radius);
      const weight = k * k * (q.manual ? 2 : .4 + .6 * q.c);
      total += weight; x += q.x * weight; y += q.y * weight;
    }
    if (!total || p.manual) { x = p.x; y = p.y; }
    else { x /= total; y /= total; }
    const last = result.at(-1);
    if (s.follow === 'lock' && last && !p.manual && last.t >= (cuts[next - 1] ?? 0) - EPS) {
      // Allow movement within a safe zone, shrink it for a large dancer.
      const dx = clamp(crop.w * .23 - p.w * .34, .01, crop.w * .23);
      const dy = clamp(crop.h * .21 - p.h * .18, .01, crop.h * .21);
      x = clamp(last.x, x - dx, x + dx);
      y = clamp(last.y, y - dy, y + dy);
    }
    result.push({ ...p, x, y });
  }
  return result;
}
function buildCamera(project, subject) {
  const { settings: s, source: src, motion } = project;
  const aspect = src.w / src.h;
  const [w, h] = outputSize(s);
  const layout = panels(s, aspect);
  const detailAspect = w * layout.detail.w / (h * layout.detail.h);
  const margin = .048 * s.stabilize / 100;
  const zoom = s.zoom / (1 - 2 * margin);
  const { cuts, anchors, path, gaps } = subject;
  const points = bridge(path.map(p => ({ ...p })), cuts);
  const merged = [];
  for (const p of points) {
    const a = nearest(anchors, p.t);
    if (a && Math.abs(a.t - p.t) < EPS) continue;
    // A manual fix immediately nudges neighbouring samples. A retrack can
    // then replace just the section between its two neighbouring anchors.
    if (a && Math.abs(a.t - p.t) < .48 &&
        !(cuts[lowerBound(cuts, Math.min(p.t, a.t) + EPS, asIs)] <= Math.max(p.t, a.t))) {
      const weight = (1 - Math.abs(p.t - a.t) / .48) ** 2;
      p.x = lerp(p.x, a.x, weight); p.y = lerp(p.y, a.y, weight);
    }
    merged.push(p);
  }
  for (const a of anchors) {
    const ref = nearest(points, a.t);
    merged.push({ t: a.t, x: a.x, y: a.y, w: ref?.w || 0, h: ref?.h || 0, manual: true, c: 1 });
  }
  merged.sort(byTime);
  const jitter = t => {
    const m = motion.length ? sample(motion, t, cuts) : { x: 0, y: 0 };
    return { x: clamp(m.x * s.stabilize / 100, -margin, margin),
      y: clamp(m.y * s.stabilize / 100, -margin, margin) };
  };
  // Smooth in a stabilized coordinate system, then add the current
  // high-frequency displacement back to the source window.
  const smoothed = smoothPath(merged.map(p => {
    const j = jitter(p.t);
    return { ...p, x: p.x - j.x, y: p.y - j.y };
  }), s, cuts, cropFor({ x: .5, y: .5 }, detailAspect, aspect, zoom));
  function pose(t) {
    const gap = gapAt(gaps, t);
    const point = sample(merged, t, cuts);
    const movement = jitter(t);
    const centre = { x: .5 + movement.x, y: .5 + movement.y };
    const stable = sample(smoothed, gap?.mode === 'hold' ? Math.max(0, gap.a - EPS * 2) : t, cuts);
    const focus = gap?.mode === 'center' ? centre : { x: stable.x + movement.x, y: stable.y + movement.y };
    return { point, gap, full: cropFor(centre, aspect, aspect, 1 / (1 - 2 * margin)),
      crop: cropFor(focus, detailAspect, aspect, zoom) };
  }
  return { pose, layout, aspect, project, subject, merged };
}
function canvasSize(canvas, w, h) {
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  return canvas;
}
const newCanvas = (w, h) => typeof document === 'undefined' ? new OffscreenCanvas(w,h) : canvasSize(document.createElement('canvas'), w, h);
function fitRect(r, aspect) {
  const w = Math.min(r.w, r.h * aspect), h = w / aspect;
  return { x: r.x + (r.w - w) / 2, y: r.y + (r.h - h) / 2, w, h };
}
function pixelRect(r, w, h) {
  const x = Math.round(r.x * w), y = Math.round(r.y * h);
  return { x, y, w: Math.round((r.x + r.w) * w) - x, h: Math.round((r.y + r.h) * h) - y };
}
// Map the actual close-up onto the visible part of the overview after
// stabilization and any letterboxing. Brackets never cover the detail panel.
function guideRect(full, crop, inside) {
  const x = clamp((crop.x - full.x) / full.w), y = clamp((crop.y - full.y) / full.h);
  const right = clamp((crop.x + crop.w - full.x) / full.w);
  const bottom = clamp((crop.y + crop.h - full.y) / full.h);
  return { x: inside.x + inside.w * x, y: inside.y + inside.h * y,
    w: inside.w * (right - x), h: inside.h * (bottom - y) };
}
function overviewRect(camera, w, h) {
  return fitRect(pixelRect(camera.layout.full, w, h), camera.aspect);
}
function drawGuide(g, box, scale) {
  const span = Math.min(box.w, box.h);
  if (span < 5) return;
  const line = clamp(scale / 215, 1, span / 12);
  const arm = Math.min(span * .22, line * 6);
  g.save();
  g.lineJoin = g.lineCap = 'round';
  g.beginPath();
  for (const dx of [1, -1]) for (const dy of [1, -1]) {
    const x = box.x + (dx === 1 ? 0 : box.w) + dx * line;
    const y = box.y + (dy === 1 ? 0 : box.h) + dy * line;
    g.moveTo(x + dx * arm, y);
    g.lineTo(x, y);
    g.lineTo(x, y + dy * arm);
  }
  g.strokeStyle = 'rgba(6,23,21,.72)'; g.lineWidth = line * 1.85; g.stroke();
  g.strokeStyle = '#abffdd'; g.lineWidth = line; g.stroke();
  g.restore();
}
function facesAt(frames, t) {
  const i = lowerBound(frames, t);
  const a = frames[i - 1], b = frames[i];
  if (!a || !b || b.t - a.t > .55) {
    const f = nearest(frames, t);
    return f && Math.abs(f.t - t) <= .26 ? f.boxes : [];
  }
  const k = clamp((t - a.t) / (b.t - a.t));
  const matches = new Set();
  const result = a.boxes.map(box => {
    let best, d = 1.65;
    for (const q of b.boxes) {
      if (matches.has(q)) continue;
      const distance = Math.hypot((box.x - q.x) / box.w, (box.y - q.y) / box.h);
      if (distance < d) { best = q; d = distance; }
    }
    if (!best) return box;
    matches.add(best);
    return { x: lerp(box.x, best.x, k), y: lerp(box.y, best.y, k),
      w: Math.max(box.w, best.w), h: Math.max(box.h, best.h) };
  });
  return result.concat(b.boxes.filter(box => !matches.has(box)));
}
function bystanders(camera, pose, t) {
  const all = facesAt(camera.project.faces, t);
  const p = pose.point;
  if (pose.gap || p.c < REVIEW_CONFIDENCE || !camera.subject.anchors.length) return all;
  // Only exempt a plausible face near the tracked performer. When unsure
  // mask everyone. Detection is never presented as a privacy guarantee.
  let keep, best = 1.04;
  for (const r of all) {
    if (r.y > p.y + r.h * .7) continue;
    const d = Math.hypot((p.x - r.x) / Math.max(p.w * .52, r.w * .86),
      (p.y - r.y) / Math.max(p.h * .58, r.h * 2.6));
    if (d < best) { keep = r; best = d; }
  }
  return all.filter(r => r !== keep);
}
function renderer() {
  let maskCanvas;
  const tiny = newCanvas(6, 7), backdrop = newCanvas(24, 24);
  const blur = tiny.getContext('2d'), bg = backdrop.getContext('2d');
  function masked(image, boxes) {
    if (!boxes.length) return image;
    const w = image.videoWidth || image.width, h = image.videoHeight || image.height;
    maskCanvas = canvasSize(maskCanvas || newCanvas(w, h), w, h);
    const g = maskCanvas.getContext('2d', { alpha: false });
    g.drawImage(image, 0, 0, w, h);
    for (const box of boxes) {
      const rw = box.w * w * 1.65, rh = box.h * h * 1.65;
      const x = box.x * w - rw / 2, y = box.y * h - rh / 2;
      blur.fillStyle = '#303334'; blur.fillRect(0, 0, 6, 7);
      blur.drawImage(image, x, y, rw, rh, 0, 0, 6, 7);
      // Two resampling passes provide a portable blur without relying on
      // context.filter support on iOS. Include motion margin around each face.
      g.save();
      g.beginPath(); g.ellipse(x + rw / 2, y + rh / 2, rw / 2, rh / 2, 0, 0, 2 * Math.PI);
      g.clip(); g.imageSmoothingEnabled = true;
      g.drawImage(tiny, x, y, rw, rh);
      g.restore();
    }
    return maskCanvas;
  }
  return (dest, frame, camera, t) => {
    const { layout, pose, project, aspect } = camera;
    const now = pose(t);
    const src = project.settings.mask ? masked(frame, bystanders(camera, now, t)) : frame;
    const w = src.videoWidth || src.width, h = src.videoHeight || src.height;
    const W = dest.width, H = dest.height;
    const g = dest.getContext('2d', { alpha: false });
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    const paint = (from, into) => {
      g.drawImage(src, from.x * w, from.y * h, from.w * w, from.h * h, into.x, into.y, into.w, into.h);
    };
    function wide(rect) {
      const inside = fitRect(rect, aspect);
      if (inside.w < rect.w - .1 || inside.h < rect.h - .1) {
        bg.drawImage(src, 0, 0, 24, 24);
        g.drawImage(backdrop, rect.x, rect.y, rect.w, rect.h);
        g.fillStyle = 'rgba(14,20,27,.64)';
        g.fillRect(rect.x, rect.y, rect.w, rect.h);
      }
      paint(now.full, inside);
      if (project.settings.guide && !now.gap && camera.subject.anchors.length) {
        drawGuide(g, guideRect(now.full, now.crop, inside), Math.min(W, H));
      }
    }
    if (now.gap?.mode === 'wide' || now.gap?.mode === 'cut') {
      wide({ x: 0, y: 0, w: W, h: H });
    } else {
      if (layout.full) wide(pixelRect(layout.full, W, H));
      const detail = pixelRect(layout.detail, W, H);
      paint(now.crop, detail);
      if (layout.full) {
        g.fillStyle = '#fff';
        const line = Math.max(1, Math.round(Math.min(W, H) / 450));
        if (detail.x) g.fillRect(detail.x - line / 2, 0, line, H);
        else g.fillRect(0, detail.y - line / 2, W, line);
      }
    }
    return now;
  };
}
