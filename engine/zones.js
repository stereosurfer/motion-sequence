// Motion Sequence 2.0 — Layer 1B: Screen Zones (circle, ellipse, rect, strip, polygon)
// UMD dual-compatible (WKWebView / browser / Node.js). Depends on MotionExpr.
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.MotionZones = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  function getExpr() {
    if (root && root.MotionExpr) return root.MotionExpr;
    if (typeof require === 'function') return require('./expr.js');
    throw new Error('MotionZones 需要載入 MotionExpr');
  }

  function clamp01(v) {
    return v < 0 ? 0 : (v > 1 ? 1 : v);
  }

  function normalizePolygonPoints(rawPts) {
    if (!Array.isArray(rawPts) || rawPts.length < 3) {
      throw new Error('多邊形區域至少需要 3 個頂點');
    }
    const pts = [];
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    let sumX = 0, sumY = 0;
    for (let i = 0; i < rawPts.length; i++) {
      const p = rawPts[i];
      const x = Array.isArray(p) ? p[0] : (p && typeof p === 'object' ? p.x : NaN);
      const y = Array.isArray(p) ? p[1] : (p && typeof p === 'object' ? p.y : NaN);
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        throw new Error(`多邊形頂點 ${i} 座標無效`);
      }
      pts.push([x, y]);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      sumX += x;
      sumY += y;
    }
    return {
      pts,
      minX, maxX, minY, maxY,
      bboxW: Math.max(1e-6, maxX - minX),
      bboxH: Math.max(1e-6, maxY - minY),
      centroidX: sumX / pts.length,
      centroidY: sumY / pts.length
    };
  }

  function pointToSegmentDist(px, py, ax, ay, bx, by) {
    const abx = bx - ax, aby = by - ay;
    const lenSq = abx * abx + aby * aby;
    if (lenSq <= 1e-12) return Math.hypot(px - ax, py - ay);
    const t = clamp01(((px - ax) * abx + (py - ay) * aby) / lenSq);
    const cx = ax + t * abx, cy = ay + t * aby;
    return Math.hypot(px - cx, py - cy);
  }

  function pointInPolygon(px, py, pts) {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const xi = pts[i][0], yi = pts[i][1];
      const xj = pts[j][0], yj = pts[j][1];
      // Treat boundary points as inside.
      if (pointToSegmentDist(px, py, xi, yi, xj, yj) <= 1e-9) return true;
      const intersect = ((yi > py) !== (yj > py)) &&
        (px < ((xj - xi) * (py - yi)) / (yj - yi) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  function distToPolygonBoundary(px, py, pts) {
    let best = Infinity;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const d = pointToSegmentDist(px, py, pts[j][0], pts[j][1], pts[i][0], pts[i][1]);
      if (d < best) best = d;
    }
    return best;
  }

  function resolveSnapshotPoint(snapshot, key) {
    if (!snapshot || typeof key !== 'string') return null;
    const minConf = Number.isFinite(snapshot.minConfidence) ? snapshot.minConfidence : 0.45;

    // Physics / telemetry objects: 'obj:<id>'
    if (key.startsWith('obj:')) {
      const id = key.slice(4);
      const sigs = snapshot.signals;
      if (sigs && Object.hasOwn(sigs, 'obj.' + id + '.x') && Object.hasOwn(sigs, 'obj.' + id + '.y')) {
        if (Object.hasOwn(sigs, 'obj.' + id + '.active') && sigs['obj.' + id + '.active'] === 0) {
          return null;
        }
        const x = sigs['obj.' + id + '.x'];
        const y = sigs['obj.' + id + '.y'];
        if (Number.isFinite(x) && Number.isFinite(y)) return [x, y];
      }
      const pts = snapshot.points;
      if (pts && Object.hasOwn(pts, key)) {
        const p = pts[key];
        if (Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1])) {
          return [p[0], p[1]];
        }
      }
      return null;
    }

    const pts = snapshot.points;
    if (!pts || !Object.hasOwn(pts, key)) return null;
    const p = pts[key];
    if (!Array.isArray(p) || p.length < 2) return null;
    if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) return null;
    const conf = p.length >= 3 ? p[2] : 1;
    if (!Number.isFinite(conf) || conf < minConf) return null;
    return [p[0], p[1]];
  }

  function collectActiveObjectKeys(snapshot) {
    const keys = [];
    const seen = new Set();
    const sigs = snapshot && snapshot.signals;
    if (sigs && typeof sigs === 'object') {
      for (const k of Object.keys(sigs)) {
        if (k.startsWith('obj.') && k.endsWith('.x')) {
          const id = k.slice(4, -2);
          if (!id || id.includes('.')) continue;
          if (Object.hasOwn(sigs, 'obj.' + id + '.active') && sigs['obj.' + id + '.active'] === 0) continue;
          if (Number.isFinite(sigs[k]) && Number.isFinite(sigs['obj.' + id + '.y'])) {
            const targetKey = 'obj:' + id;
            if (!seen.has(targetKey)) {
              seen.add(targetKey);
              keys.push(targetKey);
            }
          }
        }
      }
    }
    const pts = snapshot && snapshot.points;
    if (pts && typeof pts === 'object') {
      for (const k of Object.keys(pts)) {
        if (k.startsWith('obj:') && !seen.has(k)) {
          seen.add(k);
          keys.push(k);
        }
      }
    }
    return keys;
  }

  function collectActiveTuioKeys(snapshot) {
    const keys = [];
    const pts = snapshot && snapshot.points;
    if (pts && typeof pts === 'object') {
      for (const k of Object.keys(pts)) {
        if (k.startsWith('tuio:ptr:') || k.startsWith('tuio:tok:') || k.startsWith('tuio:bnd:')) {
          keys.push(k);
        }
      }
    }
    return keys;
  }

  function handCandidatePoints(side) {
    return [side + '.palm', side + '.pinch', side + '.index', side + '.wrist'];
  }

  class MotionZones {
    constructor(zonesConfig) {
      const Expr = getExpr();
      const list = Array.isArray(zonesConfig) ? zonesConfig : [];
      this._zones = list.map(raw => {
        if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.id) {
          throw new Error('區域定義缺少有效的 id');
        }
        const shape = raw.shape || 'circle';
        if (!['circle', 'ellipse', 'rect', 'strip', 'polygon'].includes(shape)) {
          throw new Error(`不支援的區域形狀: ${shape}`);
        }
        const exitMargin = Number.isFinite(raw.exitMargin)
          ? Math.max(0, Math.min(0.5, raw.exitMargin))
          : 0;

        let poly = null;
        if (shape === 'polygon') {
          poly = normalizePolygonPoints(raw.points);
        }

        const compiled = {
          raw,
          id: raw.id,
          name: raw.name || raw.id,
          shape,
          x: Number.isFinite(raw.x) ? raw.x : (poly ? poly.centroidX : 0.5),
          y: Number.isFinite(raw.y) ? raw.y : (poly ? poly.centroidY : 0.5),
          r: Number.isFinite(raw.r) ? Math.max(1e-6, raw.r) : 0.1,
          rx: Number.isFinite(raw.rx) ? Math.max(1e-6, raw.rx) : 0.1,
          ry: Number.isFinite(raw.ry) ? Math.max(1e-6, raw.ry) : 0.1,
          w: Number.isFinite(raw.w) ? Math.max(1e-6, raw.w) : 0.2,
          h: Number.isFinite(raw.h) ? Math.max(1e-6, raw.h) : 0.1,
          rotate: Number.isFinite(raw.rotate) ? raw.rotate : 0,
          axis: raw.axis === 'vertical' || raw.axis === 'horizontal' ? raw.axis : null,
          poly,
          targets: Array.isArray(raw.targets) && raw.targets.length > 0 ? [...raw.targets] : ['anyHand'],
          exitMargin,
          xFn: raw.xExpr !== undefined && raw.xExpr !== null && raw.xExpr !== '' ? Expr.compile(raw.xExpr) : null,
          yFn: raw.yExpr !== undefined && raw.yExpr !== null && raw.yExpr !== '' ? Expr.compile(raw.yExpr) : null
        };
        return compiled;
      });

      this._zoneMap = new Map(this._zones.map(z => [z.id, z]));
      this.reset();
    }

    reset() {
      this._insideMap = new Map(); // key: `${zoneId}\0${targetKey}` -> boolean
      this._states = new Map();
      this._targetResults = new Map(); // key: `${zoneId}\0${targetKey}` -> { inside, u, v }
      this._evalCache = new Map();
      this._lastSnapshot = null;
      this._dynamicCenters = new Map();
    }

    _testGeometry(zone, px, py, aspect, wasInside) {
      const margin = wasInside ? zone.exitMargin : 0;
      const scale = 1 + margin;
      const center = this._dynamicCenters.get(zone.id) || { x: zone.x, y: zone.y };
      const cx = center.x, cy = center.y;

      if (zone.shape === 'circle') {
        const dx = (px - cx) * aspect;
        const dy = py - cy;
        const r = zone.r;
        const inside = Math.hypot(dx, dy) <= r * scale;
        const u = clamp01(dx / (2 * r) + 0.5);
        const v = clamp01(dy / (2 * r) + 0.5);
        return { inside, u, v };
      }

      if (zone.shape === 'ellipse') {
        const dx = (px - cx) * aspect;
        const dy = py - cy;
        const a = zone.rotate * Math.PI / 180;
        const ca = Math.cos(a), sa = Math.sin(a);
        const lx = dx * ca + dy * sa;
        const ly = -dx * sa + dy * ca;
        const inside = Math.hypot(lx / (zone.rx * scale), ly / (zone.ry * scale)) <= 1;
        const u = clamp01(lx / (2 * zone.rx) + 0.5);
        const v = clamp01(ly / (2 * zone.ry) + 0.5);
        return { inside, u, v };
      }

      if (zone.shape === 'rect' || zone.shape === 'strip') {
        const dx = px - cx;
        const dy = py - cy;
        const a = zone.rotate * Math.PI / 180;
        const ca = Math.cos(a), sa = Math.sin(a);
        const lx = dx * ca + dy * sa;
        const ly = -dx * sa + dy * ca;
        const hw = zone.w * 0.5 * scale;
        const hh = zone.h * 0.5 * scale;
        const inside = Math.abs(lx) <= hw && Math.abs(ly) <= hh;
        const rawU = clamp01(lx / zone.w + 0.5);
        const rawV = clamp01(ly / zone.h + 0.5);
        if (zone.shape === 'strip') {
          const axis = zone.axis || (zone.w >= zone.h ? 'horizontal' : 'vertical');
          return axis === 'vertical'
            ? { inside, u: rawV, v: rawU }
            : { inside, u: rawU, v: rawV };
        }
        return { inside, u: rawU, v: rawV };
      }

      // polygon
      const poly = zone.poly;
      const shiftX = cx - zone.x;
      const shiftY = cy - zone.y;
      const pts = (shiftX === 0 && shiftY === 0)
        ? poly.pts
        : poly.pts.map(p => [p[0] + shiftX, p[1] + shiftY]);

      let inside = pointInPolygon(px, py, pts);
      if (!inside && margin > 0) {
        const tol = margin * Math.max(poly.bboxW, poly.bboxH) * 0.5;
        if (distToPolygonBoundary(px, py, pts) <= tol) {
          inside = true;
        }
      }
      const u = clamp01((px - (poly.minX + shiftX)) / poly.bboxW);
      const v = clamp01((py - (poly.minY + shiftY)) / poly.bboxH);
      return { inside, u, v };
    }

    _evalConcreteTarget(zone, targetKey, snapshot, aspect) {
      const memKey = zone.id + '\0' + targetKey;
      if (this._evalCache.has(memKey)) return this._evalCache.get(memKey);

      const pt = resolveSnapshotPoint(snapshot, targetKey);
      let res;
      if (!pt) {
        this._insideMap.set(memKey, false);
        res = { inside: false, u: 0, v: 0 };
      } else {
        const wasInside = Boolean(this._insideMap.get(memKey));
        res = this._testGeometry(zone, pt[0], pt[1], aspect, wasInside);
        this._insideMap.set(memKey, res.inside);
      }
      this._evalCache.set(memKey, res);
      this._targetResults.set(memKey, res);
      return res;
    }

    _evalHandTarget(zone, side, snapshot, aspect) {
      const memKey = zone.id + '\0hand:' + side;
      if (this._evalCache.has(memKey)) return this._evalCache.get(memKey);

      const wasInside = Boolean(this._insideMap.get(memKey));
      const candidates = handCandidatePoints(side);
      let matched = null;
      for (const ptKey of candidates) {
        const pt = resolveSnapshotPoint(snapshot, ptKey);
        if (!pt) continue;
        const r = this._testGeometry(zone, pt[0], pt[1], aspect, wasInside);
        if (r.inside) {
          matched = r;
          break;
        }
      }
      const res = matched || { inside: false, u: 0, v: 0 };
      this._insideMap.set(memKey, res.inside);
      this._evalCache.set(memKey, res);
      this._targetResults.set(zone.id + '\0' + side, res);
      return res;
    }

    update(snapshot) {
      if (!snapshot || typeof snapshot !== 'object') {
        throw new Error('zones.update 需要有效的 snapshot 物件');
      }
      if (!snapshot.signals || typeof snapshot.signals !== 'object') {
        snapshot.signals = {};
      }
      this._lastSnapshot = snapshot;
      this._evalCache.clear();
      this._targetResults.clear();

      const aspect = Number.isFinite(snapshot.aspect) && snapshot.aspect > 0 ? snapshot.aspect : 1;
      const exprCtx = {
        snapshot,
        minConfidence: snapshot.minConfidence,
        inZone: (t, z) => this.inZone(t, z),
        zoneU: (t, z) => this.zoneU(t, z),
        zoneV: (t, z) => this.zoneV(t, z)
      };

      const objectKeys = collectActiveObjectKeys(snapshot);
      const tuioKeys = collectActiveTuioKeys(snapshot);

      for (const zone of this._zones) {
        let cx = zone.x, cy = zone.y;
        if (zone.xFn) {
          const vx = zone.xFn(exprCtx);
          if (Number.isFinite(vx)) cx = vx;
        }
        if (zone.yFn) {
          const vy = zone.yFn(exprCtx);
          if (Number.isFinite(vy)) cy = vy;
        }
        this._dynamicCenters.set(zone.id, { x: cx, y: cy });

        const hitTargets = [];
        const hitSet = new Set();
        let bestU = 0, bestV = 0;
        let hasUV = false;

        for (const tSpec of zone.targets) {
          if (tSpec === 'anyHand') {
            for (const side of ['L', 'R']) {
              const r = this._evalHandTarget(zone, side, snapshot, aspect);
              if (r.inside && !hitSet.has(side)) {
                hitSet.add(side);
                hitTargets.push(side);
                if (!hasUV) { bestU = r.u; bestV = r.v; hasUV = true; }
              }
            }
          } else if (tSpec === 'anyObject') {
            for (const objKey of objectKeys) {
              const r = this._evalConcreteTarget(zone, objKey, snapshot, aspect);
              if (r.inside && !hitSet.has(objKey)) {
                hitSet.add(objKey);
                hitTargets.push(objKey);
                if (!hasUV) { bestU = r.u; bestV = r.v; hasUV = true; }
              }
            }
          } else if (tSpec === 'anyTuio') {
            for (const tKey of tuioKeys) {
              const r = this._evalConcreteTarget(zone, tKey, snapshot, aspect);
              if (r.inside && !hitSet.has(tKey)) {
                hitSet.add(tKey);
                hitTargets.push(tKey);
                if (!hasUV) { bestU = r.u; bestV = r.v; hasUV = true; }
              }
            }
          } else if (tSpec === 'any') {
            for (const side of ['L', 'R']) {
              const r = this._evalHandTarget(zone, side, snapshot, aspect);
              if (r.inside && !hitSet.has(side)) {
                hitSet.add(side);
                hitTargets.push(side);
                if (!hasUV) { bestU = r.u; bestV = r.v; hasUV = true; }
              }
            }
            for (const tKey of tuioKeys) {
              const r = this._evalConcreteTarget(zone, tKey, snapshot, aspect);
              if (r.inside && !hitSet.has(tKey)) {
                hitSet.add(tKey);
                hitTargets.push(tKey);
                if (!hasUV) { bestU = r.u; bestV = r.v; hasUV = true; }
              }
            }
            for (const objKey of objectKeys) {
              const r = this._evalConcreteTarget(zone, objKey, snapshot, aspect);
              if (r.inside && !hitSet.has(objKey)) {
                hitSet.add(objKey);
                hitTargets.push(objKey);
                if (!hasUV) { bestU = r.u; bestV = r.v; hasUV = true; }
              }
            }
          } else if (tSpec === 'L' || tSpec === 'R') {
            const r = this._evalHandTarget(zone, tSpec, snapshot, aspect);
            if (r.inside && !hitSet.has(tSpec)) {
              hitSet.add(tSpec);
              hitTargets.push(tSpec);
              if (!hasUV) { bestU = r.u; bestV = r.v; hasUV = true; }
            }
          } else {
            const r = this._evalConcreteTarget(zone, tSpec, snapshot, aspect);
            if (r.inside && !hitSet.has(tSpec)) {
              hitSet.add(tSpec);
              hitTargets.push(tSpec);
              if (!hasUV) { bestU = r.u; bestV = r.v; hasUV = true; }
            }
          }
        }

        const active = hitTargets.length > 0 ? 1 : 0;
        const u = active ? bestU : 0;
        const v = active ? bestV : 0;

        this._states.set(zone.id, {
          active,
          u,
          v,
          hitTargets
        });

        snapshot.signals[`zone.${zone.id}.active`] = active;
        snapshot.signals[`zone.${zone.id}.u`] = u;
        snapshot.signals[`zone.${zone.id}.v`] = v;
        snapshot.signals[`zone.${zone.id}.count`] = hitTargets.length;
        if (snapshot.confidence && typeof snapshot.confidence === 'object') {
          snapshot.confidence[`zone.${zone.id}.active`] = 1;
          snapshot.confidence[`zone.${zone.id}.u`] = 1;
          snapshot.confidence[`zone.${zone.id}.v`] = 1;
          snapshot.confidence[`zone.${zone.id}.count`] = 1;
        }
      }

      return this._states;
    }

    _lookupTarget(targetKey, zoneId) {
      const zone = this._zoneMap.get(zoneId);
      if (!zone) return { inside: false, u: 0, v: 0 };

      if (targetKey === null || targetKey === undefined) {
        const st = this._states.get(zoneId);
        return st ? { inside: Boolean(st.active), u: st.u, v: st.v } : { inside: false, u: 0, v: 0 };
      }

      if (targetKey === 'anyHand') {
        const st = this._states.get(zoneId);
        if (st && st.hitTargets.some(t => t === 'L' || t === 'R' || t.startsWith('L.') || t.startsWith('R.'))) {
          return { inside: true, u: st.u, v: st.v };
        }
        if (!this._lastSnapshot) return { inside: false, u: 0, v: 0 };
        const aspect = Number.isFinite(this._lastSnapshot.aspect) && this._lastSnapshot.aspect > 0
          ? this._lastSnapshot.aspect : 1;
        for (const side of ['L', 'R']) {
          const r = this._evalHandTarget(zone, side, this._lastSnapshot, aspect);
          if (r.inside) return r;
        }
        return { inside: false, u: 0, v: 0 };
      }

      if (targetKey === 'anyObject') {
        const st = this._states.get(zoneId);
        if (st && st.hitTargets.some(t => t.startsWith('obj:'))) {
          return { inside: true, u: st.u, v: st.v };
        }
        if (!this._lastSnapshot) return { inside: false, u: 0, v: 0 };
        const aspect = Number.isFinite(this._lastSnapshot.aspect) && this._lastSnapshot.aspect > 0
          ? this._lastSnapshot.aspect : 1;
        for (const objKey of collectActiveObjectKeys(this._lastSnapshot)) {
          const r = this._evalConcreteTarget(zone, objKey, this._lastSnapshot, aspect);
          if (r.inside) return r;
        }
        return { inside: false, u: 0, v: 0 };
      }

      if (targetKey === 'anyTuio') {
        const st = this._states.get(zoneId);
        if (st && st.hitTargets.some(t => t.startsWith('tuio:'))) {
          return { inside: true, u: st.u, v: st.v };
        }
        if (!this._lastSnapshot) return { inside: false, u: 0, v: 0 };
        const aspect = Number.isFinite(this._lastSnapshot.aspect) && this._lastSnapshot.aspect > 0
          ? this._lastSnapshot.aspect : 1;
        for (const tKey of collectActiveTuioKeys(this._lastSnapshot)) {
          const r = this._evalConcreteTarget(zone, tKey, this._lastSnapshot, aspect);
          if (r.inside) return r;
        }
        return { inside: false, u: 0, v: 0 };
      }

      const memKey = zoneId + '\0' + targetKey;
      if (this._targetResults.has(memKey)) return this._targetResults.get(memKey);

      if (!this._lastSnapshot) return { inside: false, u: 0, v: 0 };
      const aspect = Number.isFinite(this._lastSnapshot.aspect) && this._lastSnapshot.aspect > 0
        ? this._lastSnapshot.aspect : 1;
      if (targetKey === 'L' || targetKey === 'R') {
        return this._evalHandTarget(zone, targetKey, this._lastSnapshot, aspect);
      }
      return this._evalConcreteTarget(zone, targetKey, this._lastSnapshot, aspect);
    }

    inZone(targetKey, zoneId) {
      return Boolean(this._lookupTarget(targetKey, zoneId).inside);
    }

    zoneU(targetKey, zoneId) {
      const r = this._lookupTarget(targetKey, zoneId);
      return r.inside ? r.u : 0;
    }

    zoneV(targetKey, zoneId) {
      const r = this._lookupTarget(targetKey, zoneId);
      return r.inside ? r.v : 0;
    }

    getStates() {
      const copy = new Map();
      for (const [k, v] of this._states.entries()) {
        copy.set(k, { active: v.active, u: v.u, v: v.v, hitTargets: [...v.hitTargets] });
      }
      return copy;
    }
  }

  MotionZones.MotionZones = MotionZones;
  return MotionZones;
});
