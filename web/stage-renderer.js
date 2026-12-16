// Motion Sequence 2.0 — Unified Canvas Stage Renderer (Camera, Fluid, Zones, Physics, Hands, HUD)
// UMD dual-compatible (WKWebView file://, Browser, Node.js). Zero ES modules.
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MotionStageRenderer = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  const TAU = Math.PI * 2;
  const finite = Number.isFinite;
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const tr = (k, vars) => (root.MotionI18n?.t ? root.MotionI18n.t(k, vars) : k);
  const trItem = (obj) => (root.MotionI18n?.itemName ? root.MotionI18n.itemName(obj?.name, obj?.id || '') : (obj?.name || obj?.id || ''));

  const PALETTE = {
    bgOuter: '#0b0d11',
    bgCenter: '#171a23',
    bgEdge: '#0d0f14',
    copper: '#c9a870',
    copperDim: '#7d6748',
    amber: '#d4b47c',
    mint: '#67e8b8',
    rust: '#cf7d63',
    slate: '#8ab4ce',
    ivory: '#ece7de',
    mid: '#b3aba0'
  };

  const HAND_CHAINS = [
    ['wrist', 'thumbCMC', 'thumbMP', 'thumbIP', 'thumb'],
    ['wrist', 'indexMCP', 'indexPIP', 'indexDIP', 'index'],
    ['indexMCP', 'middleMCP', 'middlePIP', 'middleDIP', 'middle'],
    ['middleMCP', 'ringMCP', 'ringPIP', 'ringDIP', 'ring'],
    ['ringMCP', 'littleMCP', 'littlePIP', 'littleDIP', 'little'],
    ['littleMCP', 'wrist']
  ];
  const PALM_RING = ['wrist', 'thumbCMC', 'indexMCP', 'middleMCP', 'ringMCP', 'littleMCP'];

  const BODY_CHAINS = [
    ['nose', 'neck'],
    ['leftWrist', 'leftElbow', 'leftShoulder', 'rightShoulder', 'rightElbow', 'rightWrist'],
    ['leftShoulder', 'leftHip', 'rightHip', 'rightShoulder'],
    ['leftHip', 'leftKnee', 'leftAnkle'],
    ['rightHip', 'rightKnee', 'rightAnkle']
  ];

  // Transform normalized (x, y) rectangle vertices matching zones.js rotation convention
  function rectVerticesNorm(cx, cy, w, h, rotateDeg) {
    const a = (rotateDeg || 0) * Math.PI / 180;
    const ca = Math.cos(a), sa = Math.sin(a);
    const hw = w * 0.5, hh = h * 0.5;
    const local = [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]];
    return local.map(([lx, ly]) => [
      cx + lx * ca - ly * sa,
      cy + lx * sa + ly * ca
    ]);
  }

  function pointInRectNorm(px, py, cx, cy, w, h, rotateDeg) {
    const dx = px - cx, dy = py - cy;
    const a = (rotateDeg || 0) * Math.PI / 180;
    const ca = Math.cos(a), sa = Math.sin(a);
    const lx = dx * ca + dy * sa;
    const ly = -dx * sa + dy * ca;
    return Math.abs(lx) <= w * 0.5 && Math.abs(ly) <= h * 0.5;
  }

  function pointInPolygonNorm(px, py, pts) {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const xi = pts[i][0], yi = pts[i][1];
      const xj = pts[j][0], yj = pts[j][1];
      const hit = ((yi > py) !== (yj > py)) && (px < ((xj - xi) * (py - yi)) / (yj - yi) + xi);
      if (hit) inside = !inside;
    }
    return inside;
  }

  function zoneCenter(z, dynamicCenters) {
    const dyn = dynamicCenters && (dynamicCenters instanceof Map ? dynamicCenters.get(z.id) : dynamicCenters[z.id]);
    if (dyn && finite(dyn.x) && finite(dyn.y)) return { x: dyn.x, y: dyn.y };
    if (z.shape === 'polygon' && Array.isArray(z.points) && z.points.length > 0) {
      let sx = 0, sy = 0;
      for (const p of z.points) { sx += p[0]; sy += p[1]; }
      return { x: sx / z.points.length, y: sy / z.points.length };
    }
    return { x: finite(z.x) ? z.x : 0.5, y: finite(z.y) ? z.y : 0.5 };
  }

  class StageRenderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas ? canvas.getContext('2d') : null;
      this.aspect = 16 / 9;
      this._layout = { W: 800, H: 450, ox: 0, oy: 0, sw: 800, sh: 450 };

      this._trails = new Map();     // objId -> [[x, y], ...]
      this._shockwaves = [];        // { x, y, r, maxR, alpha, color }
      this._sparks = [];            // { x, y, vx, vy, life, ttl, color }
      this._seed = 173;
      this._lastEventSeen = 0;
      this._vibPhase = 0;
    }

    _rand() {
      this._seed = (Math.imul(this._seed, 1664525) + 1013904223) >>> 0;
      return this._seed / 4294967296;
    }

    resetEffects() {
      this._trails.clear();
      this._shockwaves = [];
      this._sparks = [];
    }

    burst(x, y, strength = 0.7, color = PALETTE.amber, count = 24) {
      const nx = clamp(finite(x) ? x : 0.5, 0, 1);
      const ny = clamp(finite(y) ? y : 0.5, 0, 1);
      const f = clamp(finite(strength) ? strength : 0.6, 0.15, 1.5);

      this._shockwaves.push({
        x: nx,
        y: ny,
        r: 0.008,
        maxR: 0.055 + f * 0.075,
        alpha: 0.85,
        color
      });
      if (this._shockwaves.length > 28) this._shockwaves.shift();

      for (let i = 0; i < count; i++) {
        const ang = (i + this._rand()) * (TAU / count);
        const spd = f * (0.14 + 0.36 * this._rand());
        const life = 0.38 + 0.52 * this._rand();
        this._sparks.push({
          x: nx,
          y: ny,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd,
          life,
          ttl: life,
          color
        });
      }
      if (this._sparks.length > 220) {
        this._sparks = this._sparks.slice(-220);
      }
    }

    _stepEffects(dtSec, aspect) {
      const dt = clamp(finite(dtSec) ? dtSec : 0.016, 0, 0.05);
      this._vibPhase += dt * 52;

      for (const sw of this._shockwaves) {
        sw.r += (sw.maxR - sw.r) * Math.min(1, dt * 8.5) + 0.04 * dt;
        sw.alpha -= dt * 2.1;
      }
      this._shockwaves = this._shockwaves.filter(sw => sw.alpha > 0.02);

      const drag = Math.exp(-3.2 * dt);
      for (const sp of this._sparks) {
        sp.vx *= drag;
        sp.vy *= drag;
        sp.x += (sp.vx * dt) / aspect;
        sp.y += sp.vy * dt;
        sp.ttl -= dt;
      }
      this._sparks = this._sparks.filter(sp => sp.ttl > 0);
    }

    _syncSize(aspect) {
      const canvas = this.canvas;
      if (!canvas) return null;
      const W = Math.max(200, canvas.clientWidth || canvas.width || 800);
      const H = Math.max(150, canvas.clientHeight || canvas.height || 450);
      const dpr = Math.min(2, root.devicePixelRatio || 1);
      const pw = Math.round(W * dpr), ph = Math.round(H * dpr);
      if (canvas.width !== pw || canvas.height !== ph) {
        canvas.width = pw;
        canvas.height = ph;
      }
      const a = finite(aspect) && aspect > 0.1 ? aspect : (16 / 9);
      this.aspect = a;
      const sh = Math.min(H, W / a);
      const sw = sh * a;
      const ox = (W - sw) * 0.5;
      const oy = (H - sh) * 0.5;
      this._layout = { W, H, ox, oy, sw, sh, dpr };
      return this._layout;
    }

    canvasToNorm(clientX, clientY) {
      if (!this.canvas) return { x: 0.5, y: 0.5, aspect: this.aspect, inside: false };
      const r = this.canvas.getBoundingClientRect();
      const { ox, oy, sw, sh } = this._layout;
      const rawX = (clientX - r.left - ox) / Math.max(1, sw);
      const rawY = (clientY - r.top - oy) / Math.max(1, sh);
      return {
        x: clamp(rawX, 0, 1),
        y: clamp(rawY, 0, 1),
        aspect: this.aspect,
        inside: rawX >= 0 && rawX <= 1 && rawY >= 0 && rawY <= 1
      };
    }

    hitTestZone(nx, ny, zones, dynamicCenters, aspect, handleOnly = false) {
      if (!Array.isArray(zones)) return null;
      const a = finite(aspect) && aspect > 0 ? aspect : this.aspect;
      // Check center handles first (highest priority, smallest target)
      for (let i = zones.length - 1; i >= 0; i--) {
        const z = zones[i];
        if (z.xExpr || z.yExpr) continue;
        const c = zoneCenter(z, dynamicCenters);
        const dist = Math.hypot((nx - c.x) * a, ny - c.y);
        if (dist <= 0.032) {
          return { zone: z, center: c, dx: nx - c.x, dy: ny - c.y, viaHandle: true };
        }
      }
      if (handleOnly) return null;

      for (let i = zones.length - 1; i >= 0; i--) {
        const z = zones[i];
        if (z.xExpr || z.yExpr) continue;
        const c = zoneCenter(z, dynamicCenters);
        let hit = false;
        if (z.shape === 'circle') {
          hit = Math.hypot((nx - c.x) * a, ny - c.y) <= (z.r || 0.1);
        } else if (z.shape === 'ellipse') {
          const rad = (z.rotate || 0) * Math.PI / 180;
          const dx = (nx - c.x) * a, dy = ny - c.y;
          const lx = dx * Math.cos(rad) + dy * Math.sin(rad);
          const ly = -dx * Math.sin(rad) + dy * Math.cos(rad);
          hit = Math.hypot(lx / Math.max(1e-4, z.rx || 0.1), ly / Math.max(1e-4, z.ry || 0.1)) <= 1;
        } else if (z.shape === 'rect' || z.shape === 'strip') {
          hit = pointInRectNorm(nx, ny, c.x, c.y, z.w || 0.2, z.h || 0.1, z.rotate || 0);
        } else if (z.shape === 'polygon' && Array.isArray(z.points) && z.points.length >= 3) {
          hit = pointInPolygonNorm(nx, ny, z.points);
        }
        if (hit) {
          return { zone: z, center: c, dx: nx - c.x, dy: ny - c.y, viaHandle: false };
        }
      }
      return null;
    }

    render(state) {
      const g = this.ctx;
      if (!g || !this.canvas) return;
      const snap = state.snapshot || { points: {}, signals: {}, states: {}, aspect: 16 / 9 };
      const layout = this._syncSize(snap.aspect || 16 / 9);
      if (!layout) return;
      const { W, H, ox, oy, sw, sh, dpr } = layout;

      this._stepEffects((state.dtMs || 16.67) / 1000, this.aspect);

      // Process physics events for bursts & shockwaves
      const physEvents = state.physics?.events || [];
      for (const ev of physEvents) {
        if (!ev) continue;
        if (ev.type === 'paddle_hit') {
          this.burst(ev.x, ev.y, ev.impact || 0.7, PALETTE.mint, 16);
        } else if (ev.type === 'wall_hit') {
          this.burst(ev.x, ev.y, ev.impact || 0.5, PALETTE.amber, 14);
        } else if (ev.type === 'ball_hit') {
          this.burst(ev.x, ev.y, ev.impact || 0.6, PALETTE.ivory, 14);
        } else if (ev.type === 'arrow_launch' || ev.type === 'pluck') {
          this.burst(ev.x, ev.y, ev.tension || ev.impact || 0.65, PALETTE.amber, 16);
        } else if (ev.type === 'arrow_hit') {
          this.burst(ev.x, ev.y, ev.impact || 0.75, PALETTE.rust, 20);
        } else if (ev.type === 'orbit_launch') {
          this.burst(ev.x, ev.y, 0.7, PALETTE.mint, 18);
        }
      }

      // Process combo/sequence actions for bursts
      const actions = state.logic?.actions || [];
      for (const act of actions) {
        if (act && (act.type === 'midi_note' || act.type === 'audio_cue')) {
          if (act.cue === 'glass' || act.type === 'midi_note') {
            this.burst(act.x ?? 0.5, act.y ?? 0.45, 0.55, PALETTE.mint, 18);
          }
        }
      }

      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.fillStyle = PALETTE.bgOuter;
      g.fillRect(0, 0, W, H);

      g.save();
      g.translate(ox, oy);

      // Clip stage frame
      g.beginPath();
      g.rect(0, 0, sw, sh);
      g.clip();

      // 1. Background / Camera Mirror Backdrop
      this._drawBackdrop(g, sw, sh, state);

      // 2. Fluid Glow + Sparks + Shockwaves
      this._drawFluidAndParticles(g, sw, sh);

      // 3. Layer 1B: Screen Zones (circle, ellipse, rect, strip, polygon)
      this._drawZones(g, sw, sh, state);

      // 4. Layer 2: Physics Objects (ball, paddle, string, arrow)
      this._drawPhysics(g, sw, sh, state, snap);

      // 5. Bimanual 21-point Hand Skeletons + L/R Badges + Pinch Rings
      this._drawHandsAndPose(g, sw, sh, snap, state);

      // 5b. TUIO 2.0 / 1.1 Spatial Pointers & Tokens
      this._drawTuioEntities(g, sw, sh, snap);

      // 6. Clean Translucent HUD Overlay
      this._drawHud(g, sw, sh, state, snap);

      g.restore();

      // Subtle copper border around fitted 16:9 stage
      g.strokeStyle = 'rgba(125, 103, 72, 0.42)';
      g.lineWidth = 1;
      g.strokeRect(ox + 0.5, oy + 0.5, sw - 1, sh - 1);
    }

    _drawBackdrop(g, sw, sh, state) {
      if (state.backdrop && state.showCamera) {
        g.save();
        g.translate(sw, 0);
        g.scale(-1, 1);
        try {
          g.drawImage(state.backdrop, 0, 0, sw, sh);
        } catch (_) {}
        g.restore();
        // Soft low-stimulation dark scrim for crisp foreground legibility
        g.fillStyle = 'rgba(11, 13, 17, 0.42)';
        g.fillRect(0, 0, sw, sh);
      } else {
        const grad = g.createRadialGradient(sw * 0.5, sh * 0.48, 0, sw * 0.5, sh * 0.5, sw * 0.68);
        grad.addColorStop(0, PALETTE.bgCenter);
        grad.addColorStop(0.75, '#11141c');
        grad.addColorStop(1, PALETTE.bgEdge);
        g.fillStyle = grad;
        g.fillRect(0, 0, sw, sh);

        // Subtle architectural astrolabe & copper grid
        g.strokeStyle = 'rgba(125, 103, 72, 0.11)';
        g.lineWidth = 1;
        const cols = 16, rows = 9;
        g.beginPath();
        for (let c = 1; c < cols; c++) {
          const x = (c / cols) * sw;
          g.moveTo(x, 0);
          g.lineTo(x, sh);
        }
        for (let r = 1; r < rows; r++) {
          const y = (r / rows) * sh;
          g.moveTo(0, y);
          g.lineTo(sw, y);
        }
        g.stroke();

        // Center astrolabe crosshair
        g.strokeStyle = 'rgba(201, 168, 112, 0.16)';
        g.beginPath();
        g.arc(sw * 0.5, sh * 0.5, sh * 0.16, 0, TAU);
        g.moveTo(sw * 0.5 - 24, sh * 0.5);
        g.lineTo(sw * 0.5 + 24, sh * 0.5);
        g.moveTo(sw * 0.5, sh * 0.5 - 24);
        g.lineTo(sw * 0.5, sh * 0.5 + 24);
        g.stroke();
      }

      // World physics bounds frame
      const bnd = state.physics?.world?.bounds;
      if (bnd && (state.physics?.objects?.length || 0) > 0) {
        g.save();
        g.strokeStyle = 'rgba(201, 168, 112, 0.28)';
        g.setLineDash([5, 5]);
        g.lineWidth = 1;
        g.strokeRect(
          bnd.x0 * sw,
          bnd.y0 * sh,
          (bnd.x1 - bnd.x0) * sw,
          (bnd.y1 - bnd.y0) * sh
        );
        g.restore();
      }
    }

    _drawFluidAndParticles(g, sw, sh) {
      g.save();
      for (const swv of this._shockwaves) {
        g.globalAlpha = clamp(swv.alpha, 0, 1);
        g.strokeStyle = swv.color;
        g.lineWidth = 1.6;
        g.beginPath();
        g.arc(swv.x * sw, swv.y * sh, swv.r * sh, 0, TAU);
        g.stroke();
      }
      for (const sp of this._sparks) {
        g.globalAlpha = clamp(sp.ttl / sp.life, 0, 1) * 0.85;
        g.fillStyle = sp.color;
        g.beginPath();
        g.arc(sp.x * sw, sp.y * sh, 1.8, 0, TAU);
        g.fill();
      }
      g.restore();
    }

    _drawZones(g, sw, sh, state) {
      const zones = state.project?.zones || [];
      const zStates = state.zones || {};
      const dynCenters = state.dynamicCenters;

      for (const z of zones) {
        const zState = (zStates instanceof Map ? zStates.get(z.id) : zStates[z.id]) || { active: 0, u: 0, v: 0, hitTargets: [] };
        const active = Boolean(zState.active);
        const selected = state.selectedZoneId === z.id || state.hoveredZoneId === z.id;
        const c = zoneCenter(z, dynCenters);
        const cx = c.x * sw, cy = c.y * sh;
        const baseColor = z.color || PALETTE.copper;
        const strokeColor = active ? PALETTE.mint : (selected ? PALETTE.amber : baseColor);

        g.save();
        if (active) {
          g.shadowColor = 'rgba(103, 232, 184, 0.55)';
          g.shadowBlur = 14;
        }
        g.strokeStyle = strokeColor;
        g.lineWidth = active ? 2.1 : (selected ? 1.8 : 1.35);
        g.fillStyle = active ? 'rgba(103, 232, 184, 0.14)' : 'rgba(201, 168, 112, 0.06)';

        let labelX = cx, labelY = cy - 28;

        if (z.shape === 'circle') {
          const pr = (z.r || 0.1) * sh;
          g.beginPath();
          g.arc(cx, cy, pr, 0, TAU);
          g.fill();
          g.stroke();
          labelY = cy - pr - 10;
        } else if (z.shape === 'ellipse') {
          const rx = (z.rx || 0.12) * sh;
          const ry = (z.ry || 0.08) * sh;
          const rot = (z.rotate || 0) * Math.PI / 180;
          g.beginPath();
          g.ellipse(cx, cy, rx, ry, rot, 0, TAU);
          g.fill();
          g.stroke();
          labelY = cy - ry - 10;
        } else if (z.shape === 'rect' || z.shape === 'strip') {
          const wNorm = z.w || 0.2, hNorm = z.h || 0.1;
          const verts = rectVerticesNorm(c.x, c.y, wNorm, hNorm, z.rotate || 0);
          g.beginPath();
          verts.forEach(([vx, vy], idx) => {
            if (idx === 0) g.moveTo(vx * sw, vy * sh);
            else g.lineTo(vx * sw, vy * sh);
          });
          g.closePath();
          g.fill();
          g.stroke();

          if (z.shape === 'strip') {
            this._drawStripInternals(g, sw, sh, z, c, zState, active);
          }

          let minY = Infinity;
          for (const [, vy] of verts) if (vy * sh < minY) minY = vy * sh;
          labelY = minY - 10;
        } else if (z.shape === 'polygon' && Array.isArray(z.points) && z.points.length >= 3) {
          let shiftX = 0, shiftY = 0;
          if (finite(z.x) && finite(z.y)) {
            let sx = 0, sy = 0;
            for (const p of z.points) { sx += p[0]; sy += p[1]; }
            const pcx = sx / z.points.length, pcy = sy / z.points.length;
            shiftX = c.x - pcx;
            shiftY = c.y - pcy;
          }
          g.beginPath();
          let minY = Infinity;
          z.points.forEach((p, idx) => {
            const px = (p[0] + shiftX) * sw;
            const py = (p[1] + shiftY) * sh;
            if (py < minY) minY = py;
            if (idx === 0) g.moveTo(px, py);
            else g.lineTo(px, py);
          });
          g.closePath();
          g.fill();
          g.stroke();

          // Subtle polygon corner dots
          g.shadowBlur = 0;
          g.fillStyle = strokeColor;
          for (const p of z.points) {
            g.beginPath();
            g.arc((p[0] + shiftX) * sw, (p[1] + shiftY) * sh, 2.3, 0, TAU);
            g.fill();
          }
          labelY = minY - 10;
        }

        // Center drag handle (unless controlled by dynamic xExpr/yExpr)
        g.shadowBlur = 0;
        if (!z.xExpr && !z.yExpr) {
          g.beginPath();
          g.arc(cx, cy, selected ? 4.5 : 3.0, 0, TAU);
          g.fillStyle = selected ? PALETTE.amber : (active ? PALETTE.mint : 'rgba(201, 168, 112, 0.65)');
          g.fill();
          if (selected) {
            g.strokeStyle = PALETTE.amber;
            g.lineWidth = 1;
            g.beginPath();
            g.arc(cx, cy, 8.5, 0, TAU);
            g.stroke();
          }
        }

        // Label tag (avoid top-right mode badge [sw-182..sw, 0..32] and canvas edges)
        const label = (active ? '● ' : '') + trItem(z);
        g.font = '500 11px -apple-system, BlinkMacSystemFont, "PingFang TC", sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        const tw = g.measureText(label).width;
        const padX = clamp(labelX, tw * 0.5 + 10, sw - tw * 0.5 - 10);
        let ly = clamp(labelY, 14, sh - 34);
        const hitsTopRightBadge = (padX + tw * 0.5 + 8 >= sw - 182) && (ly - 9 <= 30);
        if (hitsTopRightBadge) {
          ly = 38;
        }
        g.fillStyle = 'rgba(14, 16, 20, 0.82)';
        g.fillRect(padX - tw * 0.5 - 6, ly - 9, tw + 12, 18);
        g.strokeStyle = active ? 'rgba(103, 232, 184, 0.45)' : 'rgba(125, 103, 72, 0.35)';
        g.lineWidth = 0.8;
        g.strokeRect(padX - tw * 0.5 - 6, ly - 9, tw + 12, 18);
        g.fillStyle = active ? PALETTE.mint : PALETTE.ivory;
        g.fillText(label, padX, ly);

        g.restore();
      }
    }

    _drawStripInternals(g, sw, sh, z, center, zState, active) {
      const wNorm = z.w || 0.1, hNorm = z.h || 0.4;
      const axis = z.axis || (wNorm >= hNorm ? 'horizontal' : 'vertical');
      const u = clamp(zState.u || 0, 0, 1);
      const a = (z.rotate || 0) * Math.PI / 180;
      const ca = Math.cos(a), sa = Math.sin(a);

      const toPx = (lx, ly) => [
        (center.x + lx * ca - ly * sa) * sw,
        (center.y + lx * sa + ly * ca) * sh
      ];

      g.save();
      g.shadowBlur = 0;

      // Progress fill inside strip along axis
      if (active) {
        let pVerts;
        if (axis === 'vertical') {
          const y0 = -hNorm * 0.5;
          const y1 = y0 + hNorm * u;
          pVerts = [
            toPx(-wNorm * 0.46, y0),
            toPx(wNorm * 0.46, y0),
            toPx(wNorm * 0.46, y1),
            toPx(-wNorm * 0.46, y1)
          ];
        } else {
          const x0 = -wNorm * 0.5;
          const x1 = x0 + wNorm * u;
          pVerts = [
            toPx(x0, -hNorm * 0.46),
            toPx(x1, -hNorm * 0.46),
            toPx(x1, hNorm * 0.46),
            toPx(x0, hNorm * 0.46)
          ];
        }
        g.fillStyle = 'rgba(103, 232, 184, 0.25)';
        g.beginPath();
        pVerts.forEach(([x, y], i) => (i === 0 ? g.moveTo(x, y) : g.lineTo(x, y)));
        g.closePath();
        g.fill();
      }

      // Axis guideline + directional arrow + tick marks
      const [sX, sY] = axis === 'vertical' ? toPx(0, -hNorm * 0.38) : toPx(-wNorm * 0.38, 0);
      const [eX, eY] = axis === 'vertical' ? toPx(0, hNorm * 0.38) : toPx(wNorm * 0.38, 0);

      g.strokeStyle = active ? 'rgba(103, 232, 184, 0.72)' : 'rgba(201, 168, 112, 0.42)';
      g.lineWidth = 1.2;
      g.beginPath();
      g.moveTo(sX, sY);
      g.lineTo(eX, eY);
      g.stroke();

      // Tick marks (25%, 50%, 75%)
      for (const frac of [0.25, 0.5, 0.75]) {
        const [t1x, t1y] = axis === 'vertical'
          ? toPx(-wNorm * 0.22, -hNorm * 0.5 + hNorm * frac)
          : toPx(-wNorm * 0.5 + wNorm * frac, -hNorm * 0.22);
        const [t2x, t2y] = axis === 'vertical'
          ? toPx(wNorm * 0.22, -hNorm * 0.5 + hNorm * frac)
          : toPx(-wNorm * 0.5 + wNorm * frac, hNorm * 0.22);
        g.beginPath();
        g.moveTo(t1x, t1y);
        g.lineTo(t2x, t2y);
        g.stroke();
      }

      // Direction arrowhead at end of axis
      const ang = Math.atan2(eY - sY, eX - sX);
      g.beginPath();
      g.moveTo(eX, eY);
      g.lineTo(eX - 6 * Math.cos(ang - 0.5), eY - 6 * Math.sin(ang - 0.5));
      g.moveTo(eX, eY);
      g.lineTo(eX - 6 * Math.cos(ang + 0.5), eY - 6 * Math.sin(ang + 0.5));
      g.stroke();

      // Live indicator bar/bead + u% readout
      if (active) {
        const [bx, by] = axis === 'vertical'
          ? toPx(0, -hNorm * 0.5 + hNorm * u)
          : toPx(-wNorm * 0.5 + wNorm * u, 0);
        g.fillStyle = PALETTE.mint;
        g.beginPath();
        g.arc(bx, by, 4.5, 0, TAU);
        g.fill();

        g.font = '600 10px "SF Mono", Menlo, monospace';
        g.fillStyle = PALETTE.ivory;
        g.textAlign = 'center';
        g.fillText(`u=${Math.round(u * 100)}%`, bx, by - 11);
      }
      g.restore();
    }

    _drawPhysics(g, sw, sh, state, snap) {
      const objs = state.physics?.objects || [];
      if (objs.length === 0) return;

      for (const obj of objs) {
        if (obj.type === 'ball') this._drawBall(g, sw, sh, obj, snap);
        else if (obj.type === 'paddle') this._drawPaddle(g, sw, sh, obj);
        else if (obj.type === 'string') this._drawString(g, sw, sh, obj);
        else if (obj.type === 'arrow') this._drawArrow(g, sw, sh, obj);
      }
    }

    _drawBall(g, sw, sh, ball, snap) {
      if (!ball.active) return;
      const bx = ball.x * sw, by = ball.y * sh;
      const br = (ball.radius || 0.036) * sh;
      const color = ball.color || PALETTE.amber;

      // Update & draw trajectory trail
      let tr = this._trails.get(ball.id);
      if (!tr) { tr = []; this._trails.set(ball.id, tr); }
      const last = tr[0];
      if (!last || Math.hypot(last[0] - ball.x, last[1] - ball.y) > 0.004) {
        tr.unshift([ball.x, ball.y]);
        if (tr.length > 20) tr.length = 20;
      }

      if (tr.length > 1) {
        g.save();
        for (let i = 1; i < tr.length; i++) {
          const alpha = (1 - i / tr.length) * 0.42;
          g.strokeStyle = ball.held ? `rgba(103, 232, 184, ${alpha})` : `rgba(212, 180, 124, ${alpha})`;
          g.lineWidth = Math.max(1, (1 - i / tr.length) * br * 0.55);
          g.beginPath();
          g.moveTo(tr[i - 1][0] * sw, tr[i - 1][1] * sh);
          g.lineTo(tr[i][0] * sw, tr[i][1] * sh);
          g.stroke();
        }
        g.restore();
      }

      // Orbit slingshot guides when held in orbit_launch mode
      if (ball.interactMode === 'orbit_launch' && ball.held && ball.heldBy) {
        const handPt = snap.points?.[ball.heldBy + '.pinch'] || snap.points?.[ball.heldBy + '.index'];
        if (handPt) {
          const hx = handPt[0] * sw, hy = handPt[1] * sh;
          const orbR = (ball.orbitRadius || 0.085) * sh;

          g.save();
          // Dashed circular orbit track
          g.strokeStyle = 'rgba(103, 232, 184, 0.55)';
          g.lineWidth = 1.4;
          g.setLineDash([5, 4]);
          g.beginPath();
          g.arc(hx, hy, orbR, 0, TAU);
          g.stroke();

          // Tether line from finger to orbiting ball
          g.setLineDash([]);
          g.strokeStyle = 'rgba(212, 180, 124, 0.65)';
          g.lineWidth = 1.3;
          g.beginPath();
          g.moveTo(hx, hy);
          g.lineTo(bx, by);
          g.stroke();

          // Instantaneous tangent launch arrow
          const theta = ball.orbitAngle || 0;
          const sign = (ball.omega || 0) >= 0 ? 1 : -1;
          const tx = -Math.sin(theta) * sign;
          const ty = Math.cos(theta) * sign;
          const speedFrac = clamp(Math.abs(ball.omega || 0) / Math.max(1, ball.maxOmega || 14), 0.25, 1);
          const arrowLen = (24 + 44 * speedFrac);
          const ax = bx + tx * arrowLen, ay = by + ty * arrowLen;
          const tangAng = Math.atan2(ty, tx);

          g.strokeStyle = PALETTE.mint;
          g.lineWidth = 2;
          g.beginPath();
          g.moveTo(bx, by);
          g.lineTo(ax, ay);
          g.lineTo(ax - 8 * Math.cos(tangAng - 0.45), ay - 8 * Math.sin(tangAng - 0.45));
          g.moveTo(ax, ay);
          g.lineTo(ax - 8 * Math.cos(tangAng + 0.45), ay - 8 * Math.sin(tangAng + 0.45));
          g.stroke();
          g.restore();
        }
      }

      // Draw sphere with warm metallic shading
      g.save();
      if (ball.held || (ball.impact || 0) > 0.05) {
        g.shadowColor = ball.held ? PALETTE.mint : color;
        g.shadowBlur = ball.held ? 18 : 14;
      }
      const grad = g.createRadialGradient(bx - br * 0.32, by - br * 0.32, br * 0.12, bx, by, br);
      grad.addColorStop(0, '#fff7e6');
      grad.addColorStop(0.45, color);
      grad.addColorStop(1, '#3b2e1e');
      g.fillStyle = grad;
      g.beginPath();
      g.arc(bx, by, br, 0, TAU);
      g.fill();

      g.strokeStyle = ball.held ? PALETTE.mint : 'rgba(236, 231, 222, 0.55)';
      g.lineWidth = ball.held ? 2 : 1.2;
      g.stroke();

      if ((ball.impact || 0) > 0.04) {
        g.shadowBlur = 0;
        g.strokeStyle = `rgba(103, 232, 184, ${clamp(ball.impact, 0, 1)})`;
        g.lineWidth = 2;
        g.beginPath();
        g.arc(bx, by, br + 6 + (1 - ball.impact) * 10, 0, TAU);
        g.stroke();
      }
      g.restore();
    }

    _drawPaddle(g, sw, sh, pad) {
      const px = pad.x * sw, py = pad.y * sh;
      const pw = (pad.width || 0.16) * sh;
      const ph = (pad.height || 0.026) * sh;
      const color = pad.color || PALETTE.copper;

      g.save();
      g.translate(px, py);
      g.rotate(pad.angle || 0);

      if (!pad.active) {
        g.globalAlpha = 0.28;
        g.setLineDash([4, 4]);
        g.strokeStyle = color;
        g.lineWidth = 1.2;
        g.strokeRect(-pw * 0.5, -ph * 0.5, pw, ph);
        g.restore();
        return;
      }

      if ((pad.impact || 0) > 0.04) {
        g.shadowColor = PALETTE.mint;
        g.shadowBlur = 16;
      }

      const r = Math.min(ph * 0.45, 8);
      g.beginPath();
      g.moveTo(-pw * 0.5 + r, -ph * 0.5);
      g.lineTo(pw * 0.5 - r, -ph * 0.5);
      g.quadraticCurveTo(pw * 0.5, -ph * 0.5, pw * 0.5, -ph * 0.5 + r);
      g.lineTo(pw * 0.5, ph * 0.5 - r);
      g.quadraticCurveTo(pw * 0.5, ph * 0.5, pw * 0.5 - r, ph * 0.5);
      g.lineTo(-pw * 0.5 + r, ph * 0.5);
      g.quadraticCurveTo(-pw * 0.5, ph * 0.5, -pw * 0.5, ph * 0.5 - r);
      g.lineTo(-pw * 0.5, -ph * 0.5 + r);
      g.quadraticCurveTo(-pw * 0.5, -ph * 0.5, -pw * 0.5 + r, -ph * 0.5);
      g.closePath();

      const grad = g.createLinearGradient(0, -ph * 0.5, 0, ph * 0.5);
      grad.addColorStop(0, '#ece0c8');
      grad.addColorStop(0.35, color);
      grad.addColorStop(1, '#3a2d20');
      g.fillStyle = grad;
      g.fill();

      g.strokeStyle = (pad.impact || 0) > 0.04 ? PALETTE.mint : 'rgba(236, 231, 222, 0.65)';
      g.lineWidth = 1.5;
      g.stroke();

      // Center grip notch
      g.shadowBlur = 0;
      g.fillStyle = PALETTE.bgOuter;
      g.beginPath();
      g.arc(0, 0, 2.8, 0, TAU);
      g.fill();
      g.restore();
    }

    _drawString(g, sw, sh, str) {
      if (!str.active) return;
      const ax = str.ax * sw, ay = str.ay * sh;
      const bx = str.bx * sw, by = str.by * sh;
      const mx = (ax + bx) * 0.5, my = (ay + by) * 0.5;
      const color = str.color || PALETTE.amber;

      g.save();

      // Anchor copper posts
      for (const [px, py] of [[ax, ay], [bx, by]]) {
        g.fillStyle = '#2b241c';
        g.strokeStyle = color;
        g.lineWidth = 1.6;
        g.beginPath();
        g.arc(px, py, 5, 0, TAU);
        g.fill();
        g.stroke();
      }

      if (str.held) {
        const pullX = (str.pullX ?? str.x) * sw;
        const pullY = (str.pullY ?? str.y) * sh;
        const tension = clamp(str.tension || 0, 0, 1);

        // Tension glow V-line
        g.shadowColor = tension > 0.6 ? PALETTE.mint : PALETTE.amber;
        g.shadowBlur = 8 + tension * 10;
        g.strokeStyle = tension > 0.72 ? PALETTE.mint : color;
        g.lineWidth = 2.0 + tension * 1.2;
        g.beginPath();
        g.moveTo(ax, ay);
        g.lineTo(pullX, pullY);
        g.lineTo(bx, by);
        g.stroke();

        // Aiming dashed line from bow midpoint along aimAngle
        g.shadowBlur = 0;
        const aim = str.aimAngle || 0;
        const aimLen = (0.18 + tension * 0.45) * sh;
        const endX = mx + Math.cos(aim) * aimLen;
        const endY = my + Math.sin(aim) * aimLen;
        g.strokeStyle = 'rgba(103, 232, 184, 0.65)';
        g.setLineDash([5, 4]);
        g.lineWidth = 1.4;
        g.beginPath();
        g.moveTo(pullX, pullY);
        g.lineTo(endX, endY);
        g.stroke();
        g.setLineDash([]);

        // Aim arrowhead
        g.beginPath();
        g.moveTo(endX, endY);
        g.lineTo(endX - 7 * Math.cos(aim - 0.45), endY - 7 * Math.sin(aim - 0.45));
        g.moveTo(endX, endY);
        g.lineTo(endX - 7 * Math.cos(aim + 0.45), endY - 7 * Math.sin(aim + 0.45));
        g.stroke();

        // Charge percentage badge
        const pct = Math.round(tension * 100) + '%';
        g.font = '600 11px "SF Mono", Menlo, monospace';
        g.fillStyle = 'rgba(14, 16, 20, 0.85)';
        g.fillRect(pullX - 20, pullY - 26, 40, 17);
        g.fillStyle = tension > 0.7 ? PALETTE.mint : PALETTE.amber;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(pct, pullX, pullY - 17.5);
      } else if ((str.vibration || 0) > 0.01) {
        // Sinusoidal string vibration animation
        const dx = bx - ax, dy = by - ay;
        const len = Math.max(1, Math.hypot(dx, dy));
        const nx = -dy / len, ny = dx / len;
        const amp = str.vibration * 18 * Math.sin(this._vibPhase);

        g.strokeStyle = PALETTE.mint;
        g.shadowColor = PALETTE.mint;
        g.shadowBlur = 10 * str.vibration;
        g.lineWidth = 1.8;
        g.beginPath();
        const segs = 24;
        for (let i = 0; i <= segs; i++) {
          const u = i / segs;
          const env = Math.sin(u * Math.PI);
          const px = ax + dx * u + nx * amp * env;
          const py = ay + dy * u + ny * amp * env;
          if (i === 0) g.moveTo(px, py);
          else g.lineTo(px, py);
        }
        g.stroke();
      } else {
        // Resting string with midpoint grab ring
        g.strokeStyle = color;
        g.lineWidth = 1.6;
        g.beginPath();
        g.moveTo(ax, ay);
        g.lineTo(bx, by);
        g.stroke();

        g.strokeStyle = 'rgba(212, 180, 124, 0.35)';
        g.lineWidth = 1;
        g.beginPath();
        g.arc(mx, my, 8, 0, TAU);
        g.stroke();
      }
      g.restore();
    }

    _drawArrow(g, sw, sh, arrow) {
      if (!arrow.active) {
        this._trails.delete(arrow.id);
        return;
      }
      const ax = arrow.x * sw, ay = arrow.y * sh;
      const len = (arrow.length || 0.065) * sh;
      const ang = arrow.angle || 0;
      const color = arrow.color || PALETTE.ivory;

      // Trail
      let tr = this._trails.get(arrow.id);
      if (!tr) { tr = []; this._trails.set(arrow.id, tr); }
      const last = tr[0];
      if (!arrow.stuck && (!last || Math.hypot(last[0] - arrow.x, last[1] - arrow.y) > 0.004)) {
        tr.unshift([arrow.x, arrow.y]);
        if (tr.length > 16) tr.length = 16;
      }
      if (tr.length > 1) {
        g.save();
        for (let i = 1; i < tr.length; i++) {
          g.strokeStyle = `rgba(212, 180, 124, ${(1 - i / tr.length) * 0.45})`;
          g.lineWidth = 1.6;
          g.beginPath();
          g.moveTo(tr[i - 1][0] * sw, tr[i - 1][1] * sh);
          g.lineTo(tr[i][0] * sw, tr[i][1] * sh);
          g.stroke();
        }
        g.restore();
      }

      g.save();
      g.translate(ax, ay);
      g.rotate(ang);
      if (!arrow.stuck) {
        g.shadowColor = PALETTE.amber;
        g.shadowBlur = 8;
      }
      // Shaft
      g.strokeStyle = color;
      g.lineWidth = 2.2;
      g.beginPath();
      g.moveTo(-len * 0.72, 0);
      g.lineTo(len * 0.28, 0);
      g.stroke();

      // Arrowhead
      g.fillStyle = arrow.stuck ? PALETTE.mint : PALETTE.amber;
      g.beginPath();
      g.moveTo(len * 0.36, 0);
      g.lineTo(len * 0.08, -4.5);
      g.lineTo(len * 0.14, 0);
      g.lineTo(len * 0.08, 4.5);
      g.closePath();
      g.fill();

      // Fletching feathers
      g.strokeStyle = PALETTE.copper;
      g.lineWidth = 1.3;
      g.beginPath();
      g.moveTo(-len * 0.56, 0);
      g.lineTo(-len * 0.76, -4.2);
      g.moveTo(-len * 0.56, 0);
      g.lineTo(-len * 0.76, 4.2);
      g.stroke();
      g.restore();
    }

    _drawHandsAndPose(g, sw, sh, snap, state) {
      const pts = snap.points || {};
      const sigs = snap.signals || {};
      const minConf = finite(snap.minConfidence) ? snap.minConfidence : 0.45;

      // Optional body pose skeleton (e.g. imported v1 recipe)
      g.save();
      g.strokeStyle = 'rgba(138, 180, 206, 0.45)';
      g.lineWidth = 1.6;
      for (const chain of BODY_CHAINS) {
        g.beginPath();
        let started = false;
        for (const j of chain) {
          const p = pts['body.' + j];
          if (!p || (p[2] ?? 1) < minConf) { started = false; continue; }
          if (!started) { g.moveTo(p[0] * sw, p[1] * sh); started = true; }
          else g.lineTo(p[0] * sw, p[1] * sh);
        }
        g.stroke();
      }
      g.restore();

      // Hands (21-point skeleton + palm polygon + L/R badge + pinch ring)
      for (const side of ['L', 'R']) {
        const present = sigs[side + '.present'];
        const hasAny = Object.keys(pts).some(k => k.startsWith(side + '.'));
        if (present === 0 || !hasAny) continue;

        const baseColor = side === 'L' ? PALETTE.slate : PALETTE.amber;
        const pinching = (sigs[side + '.pinching'] || 0) >= 0.5;
        const pinchVal = clamp(sigs[side + '.pinch'] || 0, 0, 1);

        g.save();
        g.lineCap = 'round';
        g.lineJoin = 'round';

        // Translucent palm polygon
        const palmPts = PALM_RING.map(j => pts[side + '.' + j]).filter(p => p && (p[2] ?? 1) >= minConf);
        if (palmPts.length >= 4) {
          g.beginPath();
          palmPts.forEach(([x, y], idx) => (idx === 0 ? g.moveTo(x * sw, y * sh) : g.lineTo(x * sw, y * sh)));
          g.closePath();
          g.fillStyle = side === 'L' ? 'rgba(138, 180, 206, 0.10)' : 'rgba(212, 180, 124, 0.10)';
          g.fill();
        }

        // Bone chains
        g.strokeStyle = baseColor;
        g.lineWidth = 1.9;
        for (const chain of HAND_CHAINS) {
          g.beginPath();
          let started = false;
          for (const j of chain) {
            const p = pts[side + '.' + j];
            if (!p || (p[2] ?? 1) < minConf) { started = false; continue; }
            if (!started) { g.moveTo(p[0] * sw, p[1] * sh); started = true; }
            else g.lineTo(p[0] * sw, p[1] * sh);
          }
          g.stroke();
        }

        // Joint nodes
        for (const [k, p] of Object.entries(pts)) {
          if (!k.startsWith(side + '.') || k === side + '.pinch' || k === side + '.palm') continue;
          if ((p[2] ?? 1) < minConf) continue;
          const isTip = k.endsWith('.thumb') || k.endsWith('.index');
          g.beginPath();
          g.arc(p[0] * sw, p[1] * sh, isTip ? 3.5 : 2.1, 0, TAU);
          g.fillStyle = isTip ? PALETTE.ivory : baseColor;
          g.fill();
        }

        // Pinch ring between thumb and index
        const thumb = pts[side + '.thumb'];
        const index = pts[side + '.index'];
        const pinchPt = pts[side + '.pinch'] || (thumb && index ? [(thumb[0] + index[0]) * 0.5, (thumb[1] + index[1]) * 0.5, 1] : null);
        if (pinchPt) {
          const px = pinchPt[0] * sw, py = pinchPt[1] * sh;
          const gapPx = thumb && index ? Math.hypot((thumb[0] - index[0]) * sw, (thumb[1] - index[1]) * sh) : 14;
          const ringR = clamp(gapPx * 0.52, 7, 22);

          if (pinching) {
            g.shadowColor = PALETTE.mint;
            g.shadowBlur = 14;
          }
          g.strokeStyle = pinching ? PALETTE.mint : 'rgba(236, 231, 222, 0.6)';
          g.lineWidth = pinching ? 2.4 : 1.3;
          g.beginPath();
          g.arc(px, py, ringR, 0, TAU);
          g.stroke();

          if (pinchVal > 0.05) {
            g.strokeStyle = pinching ? PALETTE.mint : baseColor;
            g.lineWidth = 2.5;
            g.beginPath();
            g.arc(px, py, ringR + 3, -Math.PI / 2, -Math.PI / 2 + pinchVal * TAU);
            g.stroke();
          }

          if (pinching) {
            g.fillStyle = 'rgba(103, 232, 184, 0.25)';
            g.beginPath();
            g.arc(px, py, ringR * 0.7, 0, TAU);
            g.fill();
          }
          g.shadowBlur = 0;
        }

        // L / R badge near wrist
        const badgeRef = pts[side + '.wrist'] || pts[side + '.palm'];
        if (badgeRef) {
          const bx = badgeRef[0] * sw;
          const by = clamp(badgeRef[1] * sh + 16, 12, sh - 12);
          g.fillStyle = 'rgba(14, 16, 20, 0.85)';
          g.strokeStyle = pinching ? PALETTE.mint : baseColor;
          g.lineWidth = 1.2;
          g.beginPath();
          g.arc(bx, by, 9, 0, TAU);
          g.fill();
          g.stroke();

          g.font = '700 10px "SF Mono", Menlo, monospace';
          g.fillStyle = pinching ? PALETTE.mint : PALETTE.ivory;
          g.textAlign = 'center';
          g.textBaseline = 'middle';
          g.fillText(side, bx, by + 0.5);
        }

        // Virtual mouse active hand halo
        if (state.inputMode === 'mouse' && state.mouseHand === side && pinchPt) {
          g.strokeStyle = 'rgba(212, 180, 124, 0.45)';
          g.setLineDash([3, 3]);
          g.lineWidth = 1;
          g.beginPath();
          g.arc(pinchPt[0] * sw, pinchPt[1] * sh, 28, 0, TAU);
          g.stroke();
          g.setLineDash([]);
        }
        g.restore();
      }
    }

    _drawTuioEntities(g, sw, sh, snap) {
      const pts = snap?.points || {};
      const sigs = snap?.signals || {};
      g.save();
      for (const [key, pt] of Object.entries(pts)) {
        if (!Array.isArray(pt) || pt.length < 2) continue;
        if (key.startsWith('tuio:ptr:')) {
          const id = key.slice(9);
          const px = pt[0] * sw;
          const py = pt[1] * sh;
          const press = clamp(finite(sigs[`tuio.ptr.${id}.press`]) ? sigs[`tuio.ptr.${id}.press`] : 0.7, 0.1, 2.0);
          const r = 10 + press * 8;
          g.strokeStyle = PALETTE.mint;
          g.lineWidth = 1.6;
          g.beginPath();
          g.arc(px, py, r, 0, TAU);
          g.stroke();
          g.fillStyle = 'rgba(103, 232, 184, 0.20)';
          g.fill();
          g.beginPath();
          g.arc(px, py, 3, 0, TAU);
          g.fillStyle = PALETTE.ivory;
          g.fill();
          g.font = '600 10px "SF Mono", Menlo, monospace';
          g.fillStyle = PALETTE.mint;
          g.textAlign = 'left';
          g.textBaseline = 'bottom';
          g.fillText(`T#${id}`, px + r + 3, py - 2);
        } else if (key.startsWith('tuio:tok:')) {
          const id = key.slice(9);
          const px = pt[0] * sw;
          const py = pt[1] * sh;
          const ang = finite(sigs[`tuio.tok.${id}.angle`]) ? sigs[`tuio.tok.${id}.angle`] : 0;
          const cId = sigs[`tuio.tok.${id}.cId`] ?? id;
          g.save();
          g.translate(px, py);
          g.rotate(ang);
          g.strokeStyle = PALETTE.copper;
          g.fillStyle = 'rgba(201, 168, 112, 0.18)';
          g.lineWidth = 1.6;
          g.fillRect(-13, -13, 26, 26);
          g.strokeRect(-13, -13, 26, 26);
          g.beginPath();
          g.moveTo(0, 0);
          g.lineTo(13, 0);
          g.stroke();
          g.restore();
          g.font = '600 10px "SF Mono", Menlo, monospace';
          g.fillStyle = PALETTE.amber;
          g.textAlign = 'center';
          g.textBaseline = 'top';
          g.fillText(`TOK#${cId}`, px, py + 16);
        }
      }
      g.restore();
    }

    _drawHud(g, sw, sh, state, snap) {
      g.save();
      const states = snap.states || {};
      const stateEntries = Object.entries(states);

      // Top-left Gate state lamps
      if (stateEntries.length > 0) {
        let xOff = 12;
        const yOff = 14;
        g.font = '500 10.5px "SF Mono", Menlo, monospace';
        g.textBaseline = 'middle';
        for (const [k, val] of stateEntries) {
          const on = Boolean(val);
          const txt = `${k}:${on ? 'ON' : 'OFF'}`;
          const w = g.measureText(txt).width + 20;
          g.fillStyle = on ? 'rgba(24, 52, 43, 0.82)' : 'rgba(14, 16, 20, 0.72)';
          g.strokeStyle = on ? 'rgba(103, 232, 184, 0.6)' : 'rgba(125, 103, 72, 0.42)';
          g.lineWidth = 1;
          g.fillRect(xOff, yOff - 9, w, 18);
          g.strokeRect(xOff, yOff - 9, w, 18);

          g.fillStyle = on ? PALETTE.mint : PALETTE.copperDim;
          g.beginPath();
          g.arc(xOff + 8, yOff, 3, 0, TAU);
          g.fill();

          g.fillStyle = on ? PALETTE.mint : PALETTE.mid;
          g.textAlign = 'left';
          g.fillText(txt, xOff + 15, yOff + 0.5);
          xOff += w + 6;
        }
      }

      // Top-right mode badge
      const isEdit = state.workspaceMode === 'edit';
      const modeText = isEdit
        ? tr('stage.hudEdit')
        : (state.simPlaying ? tr('stage.hudSimPlay') : tr('stage.hudPerform'));
      g.font = '500 10.5px -apple-system, BlinkMacSystemFont, "PingFang TC", "Hiragino Sans", "Apple SD Gothic Neo", sans-serif';
      const mw = g.measureText(modeText).width + 16;
      g.fillStyle = isEdit ? 'rgba(54, 42, 24, 0.85)' : 'rgba(14, 16, 20, 0.72)';
      g.strokeStyle = isEdit ? 'rgba(212, 180, 124, 0.7)' : 'rgba(125, 103, 72, 0.4)';
      g.lineWidth = 1;
      g.fillRect(sw - mw - 12, 5, mw, 18);
      g.strokeRect(sw - mw - 12, 5, mw, 18);
      g.fillStyle = isEdit ? PALETTE.amber : PALETTE.mid;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(modeText, sw - 12 - mw * 0.5, 14.5);

      // Bottom-left interaction hint
      const hint = state.inputMode === 'mouse'
        ? tr('stage.hudMouseHint', { hand: state.mouseHand })
        : tr('stage.hudDragHint');
      g.font = '10.5px -apple-system, BlinkMacSystemFont, "PingFang TC", "Hiragino Sans", "Apple SD Gothic Neo", sans-serif';
      const hw = g.measureText(hint).width + 14;
      g.fillStyle = 'rgba(14, 16, 20, 0.68)';
      g.fillRect(10, sh - 24, hw, 17);
      g.fillStyle = 'rgba(179, 171, 160, 0.85)';
      g.textAlign = 'left';
      g.textBaseline = 'middle';
      g.fillText(hint, 17, sh - 15);

      g.restore();
    }
  }

  return {
    StageRenderer
  };
});
