(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MotionPhysics = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  const MAX_SUBSTEP = 1 / 180;
  const TWO_PI = Math.PI * 2;
  const finite = Number.isFinite;
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

  function getExprEngine() {
    if (root && root.MotionExpr) return root.MotionExpr;
    if (typeof require === 'function') {
      try {
        const mod = require('./expr.js');
        if (root && !root.MotionExpr) root.MotionExpr = mod;
        return mod;
      } catch (_) {
        return null;
      }
    }
    return null;
  }

  function compileExpr(exprInput) {
    if (exprInput === null || exprInput === undefined || exprInput === '') return null;
    if (typeof exprInput === 'number') {
      return finite(exprInput) ? () => exprInput : null;
    }
    const engine = getExprEngine();
    if (engine && typeof engine.compile === 'function') {
      return engine.compile(exprInput);
    }
    if (typeof exprInput === 'string') {
      const key = exprInput.trim();
      return ctx => {
        const v = ctx?.snapshot?.signals?.[key];
        return finite(v) ? v : NaN;
      };
    }
    return null;
  }

  function evalExpr(fn, snapshot, zoneCtx) {
    if (!fn) return NaN;
    try {
      const sigs = snapshot?.signals || {};
      const v = fn({
        snapshot,
        inZone: (t, z) => (zoneCtx && typeof zoneCtx.inZone === 'function')
          ? Boolean(zoneCtx.inZone(t, z))
          : (sigs['zone.' + z + '.active'] || 0) >= 0.5,
        zoneU: (t, z) => (zoneCtx && typeof zoneCtx.zoneU === 'function')
          ? zoneCtx.zoneU(t, z)
          : (finite(sigs['zone.' + z + '.u']) ? sigs['zone.' + z + '.u'] : 0),
        zoneV: (t, z) => (zoneCtx && typeof zoneCtx.zoneV === 'function')
          ? zoneCtx.zoneV(t, z)
          : (finite(sigs['zone.' + z + '.v']) ? sigs['zone.' + z + '.v'] : 0)
      });
      return typeof v === 'boolean' ? (v ? 1 : 0) : Number(v);
    } catch (_) {
      return NaN;
    }
  }

  function readSig(snapshot, key, fallback = NaN) {
    const v = snapshot?.signals?.[key];
    return finite(v) ? v : fallback;
  }

  function readPoint(snapshot, key, minConf = 0.45) {
    const pt = snapshot?.points?.[key];
    if (!Array.isArray(pt) || pt.length < 2) return null;
    const x = pt[0], y = pt[1], c = pt.length >= 3 ? pt[2] : 1;
    if (!finite(x) || !finite(y) || !finite(c) || c < minConf) return null;
    return [x, y, c];
  }

  function getHandInput(snapshot, side, minConf = 0.45) {
    const presentSig = readSig(snapshot, side + '.present', NaN);
    if (finite(presentSig) && presentSig < 0.5) return null;
    const pt = readPoint(snapshot, side + '.pinch', minConf)
      || readPoint(snapshot, side + '.index', minConf);
    if (!pt) {
      const ix = readSig(snapshot, side + '.indexX', NaN);
      const iy = readSig(snapshot, side + '.indexY', NaN);
      if (!finite(ix) || !finite(iy)) return null;
      return {
        side,
        x: ix,
        y: iy,
        pinching: isHandPinching(snapshot, side)
      };
    }
    return {
      side,
      x: pt[0],
      y: pt[1],
      pinching: isHandPinching(snapshot, side)
    };
  }

  function isHandPinching(snapshot, side) {
    const p = readSig(snapshot, side + '.pinching', NaN);
    if (finite(p)) return p >= 0.5;
    const strength = readSig(snapshot, side + '.pinch', NaN);
    if (finite(strength)) return strength >= 0.65;
    return false;
  }

  function candidateSides(bindHand) {
    if (bindHand === 'L' || bindHand === 'R') return [bindHand];
    return ['L', 'R'];
  }

  function normalizeAngle(rad) {
    if (!finite(rad)) return 0;
    let a = rad % TWO_PI;
    if (a > Math.PI) a -= TWO_PI;
    if (a < -Math.PI) a += TWO_PI;
    return a;
  }

  function angleToNorm(rad) {
    if (!finite(rad)) return 0;
    return (((rad % TWO_PI) + TWO_PI) % TWO_PI) / TWO_PI;
  }

  function segmentsIntersect(ax, ay, bx, by, cx, cy, dx, dy) {
    const ccw = (p1x, p1y, p2x, p2y, p3x, p3y) =>
      (p3y - p1y) * (p2x - p1x) > (p2y - p1y) * (p3x - p1x);
    return ccw(ax, ay, cx, cy, dx, dy) !== ccw(bx, by, cx, cy, dx, dy) &&
           ccw(ax, ay, bx, by, cx, cy) !== ccw(ax, ay, bx, by, dx, dy);
  }

  function cloneWorld(world) {
    const w = world || {};
    const b = w.bounds || {};
    return {
      gravity: finite(w.gravity) ? w.gravity : 0.85,
      gravityExpr: w.gravityExpr ?? null,
      airDrag: finite(w.airDrag) ? Math.max(0, w.airDrag) : 0.08,
      wallRestitution: finite(w.wallRestitution) ? Math.max(0, w.wallRestitution) : 0.86,
      bounds: {
        x0: finite(b.x0) ? b.x0 : 0.02,
        y0: finite(b.y0) ? b.y0 : 0.04,
        x1: finite(b.x1) ? b.x1 : 0.98,
        y1: finite(b.y1) ? b.y1 : 0.96
      }
    };
  }

  function initObjectState(src) {
    const base = structuredClone(src);
    base.id = String(base.id);
    base.type = base.type || 'ball';
    base.hits = 0;
    base.impact = 0;
    base.held = false;
    base.heldBy = null;

    if (base.type === 'ball') {
      base.x = finite(base.x) ? base.x : 0.5;
      base.y = finite(base.y) ? base.y : 0.5;
      base.z = finite(base.z) ? base.z : 0.5;
      base.vx = finite(base.vx) ? base.vx : 0;
      base.vy = finite(base.vy) ? base.vy : 0;
      base.vz = finite(base.vz) ? base.vz : 0;
      base.radius = finite(base.radius) && base.radius > 0 ? base.radius : 0.036;
      base.mass = finite(base.mass) && base.mass > 0 ? base.mass : 1;
      base.restitution = finite(base.restitution) ? base.restitution : 0.9;
      base.gravityScale = finite(base.gravityScale) ? base.gravityScale : 1;
      base.interactMode = base.interactMode || 'none';
      base.bindHand = base.bindHand || 'any';
      base.orbitRadius = finite(base.orbitRadius) && base.orbitRadius > 0 ? base.orbitRadius : 0.085;
      base.orbitAccel = finite(base.orbitAccel) ? base.orbitAccel : 6.5;
      base.maxOmega = finite(base.maxOmega) && base.maxOmega > 0 ? base.maxOmega : 14;
      base.grabDist = finite(base.grabDist) && base.grabDist > 0 ? base.grabDist : 0.14;
      base.orbitAngle = finite(base.orbitAngle) ? base.orbitAngle : 0;
      base.omega = finite(base.omega) ? base.omega : 0;
      base.angle = finite(base.angle) ? base.angle : 0;
      base.active = base.active !== false;
      base._samples = [];
    } else if (base.type === 'paddle') {
      base.x = finite(base.x) ? base.x : 0.5;
      base.y = finite(base.y) ? base.y : 0.5;
      base.z = 0;
      base.vx = 0;
      base.vy = 0;
      base.width = finite(base.width) && base.width > 0 ? base.width : 0.16;
      base.height = finite(base.height) && base.height > 0 ? base.height : 0.026;
      base.angle = finite(base.angle) ? base.angle : 0;
      base.omega = 0;
      base.angleOffset = finite(base.angleOffset) ? base.angleOffset : 0;
      base.bindTarget = base.bindTarget ?? null;
      base.angleFrom = base.angleFrom ?? null;
      base.restitution = finite(base.restitution) ? base.restitution : 1.05;
      base.velocityBoost = finite(base.velocityBoost) ? base.velocityBoost : 0.45;
      base.active = base.bindTarget ? false : base.active !== false;
      base._wasTracked = false;
      base._prevX = base.x;
      base._prevY = base.y;
      base._prevAngle = base.angle;
      base._targetX = base.x;
      base._targetY = base.y;
      base._targetAngle = base.angle;
    } else if (base.type === 'string') {
      base.ax = finite(base.ax) ? base.ax : 0.25;
      base.ay = finite(base.ay) ? base.ay : 0.3;
      base.bx = finite(base.bx) ? base.bx : 0.25;
      base.by = finite(base.by) ? base.by : 0.7;
      base.x = (base.ax + base.bx) * 0.5;
      base.y = (base.ay + base.by) * 0.5;
      base.z = 0;
      base.vx = 0;
      base.vy = 0;
      base.bindA = base.bindA ?? null;
      base.bindB = base.bindB ?? null;
      base.bindHand = base.bindHand || 'any';
      base.grabDist = finite(base.grabDist) && base.grabDist > 0 ? base.grabDist : 0.16;
      base.maxPull = finite(base.maxPull) && base.maxPull > 0 ? base.maxPull : 0.24;
      base.launchSpeed = finite(base.launchSpeed) ? base.launchSpeed : 2.8;
      base.spawnArrowId = base.spawnArrowId ?? null;
      base.tension = 0;
      base.vibration = 0;
      base.pullDist = 0;
      base.pullX = base.x;
      base.pullY = base.y;
      base.aimAngle = Math.atan2(base.ax - base.bx, base.by - base.ay);
      base.angle = base.aimAngle;
      base.active = base.active !== false;
      base._lastPluckMs = -Infinity;
    } else if (base.type === 'arrow') {
      base.x = finite(base.x) ? base.x : 0.25;
      base.y = finite(base.y) ? base.y : 0.5;
      base.z = 0;
      base.vx = finite(base.vx) ? base.vx : 0;
      base.vy = finite(base.vy) ? base.vy : 0;
      base.angle = finite(base.angle) ? base.angle : 0;
      base.length = finite(base.length) && base.length > 0 ? base.length : 0.06;
      base.gravityScale = finite(base.gravityScale) ? base.gravityScale : 0.55;
      base.active = Boolean(base.active);
      base.stickOnHit = Boolean(base.stickOnHit);
      base.ttlMs = finite(base.ttlMs) ? base.ttlMs : 4500;
      base.stuck = false;
      base.ageMs = 0;
    }
    return base;
  }

  class MotionPhysics {
    constructor(configOrWorld, objectsArg) {
      let worldCfg, objectsCfg;
      if (Array.isArray(objectsArg)) {
        worldCfg = configOrWorld;
        objectsCfg = objectsArg;
      } else if (configOrWorld && ('world' in configOrWorld || 'objects' in configOrWorld || 'physics' in configOrWorld)) {
        const src = configOrWorld.physics || configOrWorld;
        worldCfg = src.world;
        objectsCfg = src.objects;
      } else {
        worldCfg = configOrWorld;
        objectsCfg = [];
      }
      this._initialWorld = cloneWorld(worldCfg);
      this._initialObjects = Array.isArray(objectsCfg) ? objectsCfg.map(o => structuredClone(o)) : [];
      this._handHistory = { L: null, R: null };
      this._clockMs = 0;
      this.reset();
    }

    reset(targetId) {
      if (targetId) {
        const orig = this._initialObjects.find(o => o.id === targetId);
        const idx = this.objects.findIndex(o => o.id === targetId);
        if (orig && idx >= 0) {
          this.objects[idx] = initObjectState(orig);
          this._byId.set(targetId, this.objects[idx]);
        }
        return;
      }
      this.world = cloneWorld(this._initialWorld);
      this._gravityExprFn = compileExpr(this.world.gravityExpr);
      this.objects = this._initialObjects.map(initObjectState);
      this._byId = new Map();
      for (const obj of this.objects) this._byId.set(obj.id, obj);
      this._handHistory = { L: null, R: null };
      this._clockMs = 0;
    }

    resetPhysics(targetId) {
      this.reset(targetId);
    }

    getObject(id) {
      return this._byId.get(id) || null;
    }

    setParam(path, value) {
      if (typeof path !== 'string' || !finite(value)) return false;
      if (path.startsWith('world.')) {
        const key = path.slice(6);
        if (key.startsWith('bounds.')) {
          const bk = key.slice(7);
          if (bk in this.world.bounds) {
            this.world.bounds[bk] = value;
            return true;
          }
          return false;
        }
        if (key === 'gravity' || key === 'airDrag' || key === 'wallRestitution') {
          this.world[key] = key === 'gravity' ? value : Math.max(0, value);
          return true;
        }
        return false;
      }
      if (path.startsWith('obj.')) {
        const parts = path.slice(4).split('.');
        if (parts.length !== 2) return false;
        const obj = this._byId.get(parts[0]);
        if (!obj) return false;
        obj[parts[1]] = value;
        return true;
      }
      return false;
    }

    applyImpulse(opts = {}) {
      const targetId = opts.targetId || opts.objectId || opts.id;
      const vx = finite(opts.vx) ? opts.vx : (finite(opts.fx) ? opts.fx : (finite(opts.impulseX) ? opts.impulseX : 0));
      const vy = finite(opts.vy) ? opts.vy : (finite(opts.fy) ? opts.fy : (finite(opts.impulseY) ? opts.impulseY : 0));
      const vz = finite(opts.vz) ? opts.vz : (finite(opts.fz) ? opts.fz : 0);
      const omega = finite(opts.omega) ? opts.omega : 0;

      const list = targetId && targetId !== 'all'
        ? [this._byId.get(targetId)].filter(Boolean)
        : this.objects.filter(o => o.type === 'ball');

      for (const obj of list) {
        if (obj.type !== 'ball' && obj.type !== 'arrow') continue;
        obj.vx += vx;
        obj.vy += vy;
        if ('vz' in obj) obj.vz += vz;
        if ('omega' in obj) obj.omega += omega;
        if (obj.type === 'arrow' && !obj.active) obj.active = true;
      }
      return list.length > 0;
    }

    spawnArrow(opts = {}) {
      const aspect = finite(opts.aspect) ? clamp(opts.aspect, 0.1, 10) : 16 / 9;
      let arrow = null;
      const requestedId = opts.arrowId || opts.targetId || opts.id;
      if (requestedId) {
        arrow = this._byId.get(requestedId);
        if (!arrow) {
          arrow = this.objects.find(o => o.type === 'arrow' && o.pool === requestedId && !o.active)
            || this.objects.find(o => o.type === 'arrow' && o.pool === requestedId);
        }
      }
      if (!arrow && opts.stringId) {
        const str = this._byId.get(opts.stringId);
        if (str?.spawnArrowId) arrow = this._byId.get(str.spawnArrowId);
      }
      if (!arrow) {
        const id = requestedId || 'arrow_dynamic_' + (this.objects.length + 1);
        arrow = initObjectState({ id, type: 'arrow', name: id });
        this.objects.push(arrow);
        this._byId.set(id, arrow);
      }

      const str = opts.stringId ? this._byId.get(opts.stringId) : null;
      const sx = finite(opts.x) ? opts.x : (str ? str.x : arrow.x);
      const sy = finite(opts.y) ? opts.y : (str ? str.y : arrow.y);
      const angle = finite(opts.angle) ? opts.angle : (str ? str.aimAngle : arrow.angle);
      let vx = opts.vx, vy = opts.vy;
      if (!finite(vx) || !finite(vy)) {
        const spd = finite(opts.speed) ? opts.speed : (finite(opts.tension) ? opts.tension * (str?.launchSpeed ?? 2.8) : 2.2);
        vx = (Math.cos(angle) * spd) / aspect;
        vy = Math.sin(angle) * spd;
      }

      arrow.x = sx;
      arrow.y = sy;
      arrow.vx = vx;
      arrow.vy = vy;
      arrow.angle = Math.hypot(vx * aspect, vy) > 1e-6 ? Math.atan2(vy, vx * aspect) : angle;
      arrow.active = true;
      arrow.stuck = false;
      arrow.ageMs = 0;
      return arrow;
    }

    step(dtSec, snapshot, actions = [], zoneCtx = null) {
      const snap = snapshot || { t: this._clockMs, aspect: 16 / 9, points: {}, signals: {}, states: {} };
      if (!snap.signals) snap.signals = {};
      if (!snap.points) snap.points = {};
      const aspect = clamp(finite(snap.aspect) ? snap.aspect : 16 / 9, 0.1, 10);
      const rawDt = finite(dtSec) && dtSec > 0 ? Math.min(0.1, dtSec) : 0;
      const nowMs = finite(snap.t) ? snap.t : (this._clockMs += rawDt * 1000);
      const events = [];

      // Process external actions first
      if (Array.isArray(actions)) {
        for (const act of actions) {
          if (!act || !act.type) continue;
          if (act.type === 'apply_impulse' || act.type === 'applyImpulse') {
            this.applyImpulse(act);
          } else if (act.type === 'spawn_arrow' || act.type === 'spawnArrow') {
            this.spawnArrow({ ...act, aspect });
          } else if (act.type === 'reset_physics' || act.type === 'resetPhysics') {
            this.resetPhysics(act.targetId || act.id);
          }
        }
      }

      // Decay per-frame impact
      if (rawDt > 0) {
        const decay = Math.exp(-12 * rawDt);
        for (const obj of this.objects) {
          obj.impact *= decay;
          if (obj.impact < 1e-3) obj.impact = 0;
        }
      }

      // Dynamic gravity modulation
      let effGravity = this.world.gravity;
      if (this._gravityExprFn) {
        const gv = evalExpr(this._gravityExprFn, snap, zoneCtx);
        if (finite(gv)) effGravity = gv;
      }
      this.world.effectiveGravity = effGravity;

      // Observe hand landmarks & compute hand velocities
      const minConf = finite(snap.minConfidence) ? snap.minConfidence : 0.45;
      const hands = {};
      for (const side of ['L', 'R']) {
        const obs = getHandInput(snap, side, minConf);
        const prev = this._handHistory[side];
        if (obs) {
          let vx = 0, vy = 0, ax = 0, ay = 0;
          if (prev && rawDt > 0) {
            vx = clamp((obs.x - prev.x) * aspect / rawDt, -8, 8);
            vy = clamp((obs.y - prev.y) / rawDt, -8, 8);
            ax = clamp((vx - prev.vx) / rawDt, -30, 30);
            ay = clamp((vy - prev.vy) / rawDt, -30, 30);
          }
          hands[side] = { ...obs, vx, vy, ax, ay, prevX: prev ? prev.x : obs.x, prevY: prev ? prev.y : obs.y };
          this._handHistory[side] = { x: obs.x, y: obs.y, vx, vy };
        } else {
          hands[side] = null;
          this._handHistory[side] = null;
        }
      }

      // Update paddle targets before substeps (substeps interpolate to prevent tunneling)
      this._preparePaddles(snap, rawDt, aspect, minConf);

      // Update string endpoints, bow pull & pluck before substeps
      this._updateStrings(snap, hands, rawDt, nowMs, aspect, events, minConf);

      // Handle ball grabbing / orbit acquisition / release transitions
      this._updateBallInteractions(hands, rawDt, nowMs, aspect, events);

      // Run fixed-substep integration & collisions (substep <= 1/180 s)
      const subSteps = rawDt > 0 ? Math.max(1, Math.ceil(rawDt / MAX_SUBSTEP)) : 0;
      const h = subSteps > 0 ? rawDt / subSteps : 0;

      for (let s = 0; s < subSteps; s++) {
        const u = (s + 1) / subSteps;
        this._stepPaddlesSub(u, rawDt, aspect);
        this._stepBallsSub(h, effGravity, aspect, events);
        this._stepBallBallCollisions(aspect, events);
        this._stepBallPaddleCollisions(aspect, events);
        this._stepArrowsSub(h, rawDt / subSteps, effGravity, aspect, events);
      }

      // Sync final paddle velocities & positions when dt === 0
      if (subSteps === 0) {
        this._stepPaddlesSub(1, 0, aspect);
      }

      // Write all object telemetry to snapshot.signals and snapshot.points
      this._writeTelemetry(snap, aspect);

      return {
        world: this.world,
        objects: this.objects,
        events
      };
    }

    _preparePaddles(snap, dt, aspect, minConf = 0.45) {
      for (const obj of this.objects) {
        if (obj.type !== 'paddle') continue;
        obj._prevX = obj.x;
        obj._prevY = obj.y;
        obj._prevAngle = obj.angle;

        if (!obj.bindTarget) {
          obj.active = obj.active !== false;
          obj._targetX = obj.x;
          obj._targetY = obj.y;
          obj._targetAngle = obj.angle;
          obj.vx = 0;
          obj.vy = 0;
          obj.omega = 0;
          continue;
        }

        const pt = readPoint(snap, obj.bindTarget, minConf);
        if (!pt) {
          obj.active = false;
          obj._wasTracked = false;
          obj.vx = 0;
          obj.vy = 0;
          obj.omega = 0;
          obj._targetX = obj.x;
          obj._targetY = obj.y;
          obj._targetAngle = obj.angle;
          continue;
        }

        obj.active = true;
        obj._targetX = pt[0];
        obj._targetY = pt[1];

        let targetAngle = obj.angle;
        if (obj.angleFrom) {
          const sigVal = readSig(snap, obj.angleFrom, NaN);
          if (finite(sigVal)) targetAngle = sigVal + (obj.angleOffset || 0);
        }
        obj._targetAngle = targetAngle;

        if (!obj._wasTracked || dt <= 0) {
          obj.x = obj._targetX;
          obj.y = obj._targetY;
          obj._prevX = obj._targetX;
          obj._prevY = obj._targetY;
          obj.angle = obj._targetAngle;
          obj._prevAngle = obj._targetAngle;
          obj.vx = 0;
          obj.vy = 0;
          obj.omega = 0;
          obj._wasTracked = true;
        } else {
          const maxSpd = 6.0 / aspect;
          obj.vx = clamp((obj._targetX - obj._prevX) / dt, -maxSpd, maxSpd);
          obj.vy = clamp((obj._targetY - obj._prevY) / dt, -6.0, 6.0);
          const dAng = normalizeAngle(obj._targetAngle - obj._prevAngle);
          obj.omega = clamp(dAng / dt, -20, 20);
        }
      }
    }

    _stepPaddlesSub(u) {
      for (const obj of this.objects) {
        if (obj.type !== 'paddle' || !obj.active) continue;
        obj.x = obj._prevX + (obj._targetX - obj._prevX) * u;
        obj.y = obj._prevY + (obj._targetY - obj._prevY) * u;
        const dAng = normalizeAngle(obj._targetAngle - obj._prevAngle);
        obj.angle = normalizeAngle(obj._prevAngle + dAng * u);
      }
    }

    _updateBallInteractions(hands, dt, nowMs, aspect, events) {
      const heldSides = new Set();
      for (const b of this.objects) {
        if (b.type === 'ball' && b.held && b.heldBy) heldSides.add(b.heldBy);
      }

      for (const ball of this.objects) {
        if (ball.type !== 'ball' || !ball.active || ball.interactMode === 'none') continue;

        if (ball.held) {
          const h = hands[ball.heldBy];
          if (!h || !h.pinching) {
            // Release!
            this._releaseBall(ball, h, aspect, events);
          } else {
            // Continue holding
            this._holdBall(ball, h, dt, nowMs, aspect);
          }
          continue;
        }

        // Not held: look for pinching hand within grabDist
        let bestHand = null;
        let bestDist = Infinity;
        for (const side of candidateSides(ball.bindHand)) {
          if (heldSides.has(side)) continue;
          const h = hands[side];
          if (!h || !h.pinching) continue;
          const d = Math.hypot((ball.x - h.x) * aspect, ball.y - h.y);
          if (d <= ball.grabDist && d < bestDist) {
            bestDist = d;
            bestHand = h;
          }
        }

        if (bestHand) {
          ball.held = true;
          ball.heldBy = bestHand.side;
          heldSides.add(bestHand.side);
          if (ball.interactMode === 'orbit_launch') {
            const dx = (ball.x - bestHand.x) * aspect;
            const dy = ball.y - bestHand.y;
            const d = Math.hypot(dx, dy);
            ball.orbitAngle = d > 1e-5 ? Math.atan2(dy, dx) : 0;
            const tanX = -Math.sin(ball.orbitAngle);
            const tanY = Math.cos(ball.orbitAngle);
            const vTan = ball.vx * aspect * tanX + ball.vy * tanY;
            ball.omega = clamp(vTan / Math.max(0.01, ball.orbitRadius), -ball.maxOmega, ball.maxOmega);
            if (Math.abs(ball.omega) < 0.5) ball.omega = ball.omega < 0 ? -0.5 : 0.5;
          } else if (ball.interactMode === 'grab_throw') {
            ball._samples = [{ t: nowMs, x: bestHand.x, y: bestHand.y }];
          }
          this._holdBall(ball, bestHand, dt, nowMs, aspect);
          events.push({ type: 'grab', id: ball.id, hand: bestHand.side, x: ball.x, y: ball.y });
        }
      }
    }

    _holdBall(ball, hand, dt, nowMs, aspect) {
      if (ball.interactMode === 'orbit_launch') {
        const dir = ball.omega >= 0 ? 1 : -1;
        const tanX = -Math.sin(ball.orbitAngle);
        const tanY = Math.cos(ball.orbitAngle);
        // Tangential torque from finger acceleration + continuous orbital acceleration
        const fingerTorque = -(hand.ax * tanX + hand.ay * tanY) * 0.15 / Math.max(0.02, ball.orbitRadius);
        if (dt > 0) {
          ball.omega += dir * ball.orbitAccel * dt + fingerTorque * dt;
          ball.omega = clamp(ball.omega, -ball.maxOmega, ball.maxOmega);
          ball.orbitAngle = normalizeAngle(ball.orbitAngle + ball.omega * dt);
        }
        const rx = ball.orbitRadius / aspect;
        const ry = ball.orbitRadius;
        ball.x = hand.x + rx * Math.cos(ball.orbitAngle);
        ball.y = hand.y + ry * Math.sin(ball.orbitAngle);
        // Instantaneous tangential velocity in normalized coordinates
        ball.vx = (-Math.sin(ball.orbitAngle) * ball.omega * ball.orbitRadius) / aspect;
        ball.vy = Math.cos(ball.orbitAngle) * ball.omega * ball.orbitRadius;
        ball.angle = Math.atan2(ball.vy, ball.vx * aspect);
      } else if (ball.interactMode === 'grab_throw') {
        ball.x = hand.x;
        ball.y = hand.y;
        const a = ball._samples;
        a.push({ t: nowMs, x: hand.x, y: hand.y });
        while (a.length > 1 && nowMs - a[0].t > 115) a.shift();
        const span = (nowMs - a[0].t) / 1000;
        if (span >= 0.02) {
          ball.vx = clamp((hand.x - a[0].x) / span, -3.5 / aspect, 3.5 / aspect);
          ball.vy = clamp((hand.y - a[0].y) / span, -3.5, 3.5);
        } else {
          ball.vx = 0;
          ball.vy = 0;
        }
        if (Math.hypot(ball.vx * aspect, ball.vy) > 1e-4) {
          ball.angle = Math.atan2(ball.vy, ball.vx * aspect);
        }
      }
    }

    _releaseBall(ball, hand, aspect, events) {
      const prevHand = ball.heldBy;
      ball.held = false;
      ball.heldBy = null;
      if (ball.interactMode === 'orbit_launch') {
        const theta = ball.orbitAngle;
        ball.vx = (-Math.sin(theta) * ball.omega * ball.orbitRadius) / aspect;
        ball.vy = Math.cos(theta) * ball.omega * ball.orbitRadius;
        ball.angle = Math.atan2(ball.vy, ball.vx * aspect);
        events.push({
          type: 'orbit_launch',
          id: ball.id,
          hand: prevHand,
          x: ball.x,
          y: ball.y,
          vx: ball.vx,
          vy: ball.vy,
          omega: ball.omega
        });
      } else if (ball.interactMode === 'grab_throw') {
        const spd = Math.hypot(ball.vx * aspect, ball.vy);
        if (spd < 0.08) {
          ball.vx = 0;
          ball.vy = 0;
        }
        ball._samples = [];
        events.push({ type: 'release', id: ball.id, hand: prevHand, x: ball.x, y: ball.y });
      }
    }

    _stepBallsSub(h, gravity, aspect, events) {
      const bnd = this.world.bounds;
      const drag = Math.exp(-this.world.airDrag * h);

      for (const ball of this.objects) {
        if (ball.type !== 'ball' || !ball.active || ball.held) continue;

        ball.vx *= drag;
        ball.vy = ball.vy * drag + gravity * ball.gravityScale * h;
        ball.vz *= drag;

        ball.x += ball.vx * h;
        ball.y += ball.vy * h;
        ball.z = clamp(ball.z + ball.vz * h, 0, 1);

        const rx = ball.radius / aspect;
        const ry = ball.radius;
        const minX = Math.min((bnd.x0 + bnd.x1) * 0.5, bnd.x0 + rx);
        const maxX = Math.max((bnd.x0 + bnd.x1) * 0.5, bnd.x1 - rx);
        const minY = Math.min((bnd.y0 + bnd.y1) * 0.5, bnd.y0 + ry);
        const maxY = Math.max((bnd.y0 + bnd.y1) * 0.5, bnd.y1 - ry);
        const e = clamp(ball.restitution * this.world.wallRestitution, 0, 1.2);

        let wallHitSpeed = 0;
        if (ball.x < minX) {
          ball.x = minX;
          if (ball.vx < 0) {
            wallHitSpeed = Math.max(wallHitSpeed, Math.abs(ball.vx * aspect));
            ball.vx = -ball.vx * e;
          }
        } else if (ball.x > maxX) {
          ball.x = maxX;
          if (ball.vx > 0) {
            wallHitSpeed = Math.max(wallHitSpeed, Math.abs(ball.vx * aspect));
            ball.vx = -ball.vx * e;
          }
        }

        if (ball.y < minY) {
          ball.y = minY;
          if (ball.vy < 0) {
            wallHitSpeed = Math.max(wallHitSpeed, Math.abs(ball.vy));
            ball.vy = -ball.vy * e;
          }
        } else if (ball.y > maxY) {
          ball.y = maxY;
          if (ball.vy > 0) {
            wallHitSpeed = Math.max(wallHitSpeed, Math.abs(ball.vy));
            ball.vy = -ball.vy * e;
            if (Math.abs(ball.vy) < 0.03 && gravity * ball.gravityScale > 0) {
              ball.vy = 0;
            }
          }
        }

        if ((ball.z <= 0 && ball.vz < 0) || (ball.z >= 1 && ball.vz > 0)) {
          ball.vz = -ball.vz * e;
        }

        if (wallHitSpeed > 0.06) {
          const imp = clamp(wallHitSpeed / 2.2, 0, 1);
          ball.impact = Math.max(ball.impact, imp);
          ball.hits += 1;
          events.push({ type: 'wall_hit', id: ball.id, impact: imp, x: ball.x, y: ball.y });
        }

        const spd = Math.hypot(ball.vx * aspect, ball.vy);
        if (spd > 1e-4) ball.angle = Math.atan2(ball.vy, ball.vx * aspect);
      }
    }

    _stepBallBallCollisions(aspect, events) {
      const balls = this.objects.filter(o => o.type === 'ball' && o.active);
      for (let i = 0; i < balls.length; i++) {
        for (let j = i + 1; j < balls.length; j++) {
          const a = balls[i], b = balls[j];
          if (a.held && b.held) continue;
          const dx = (b.x - a.x) * aspect;
          const dy = b.y - a.y;
          const dist = Math.hypot(dx, dy);
          const minDist = a.radius + b.radius;
          if (dist >= minDist) continue;

          const nx = dist > 1e-9 ? dx / dist : 1;
          const ny = dist > 1e-9 ? dy / dist : 0;
          const overlap = minDist - dist;
          const invA = a.held ? 0 : 1 / a.mass;
          const invB = b.held ? 0 : 1 / b.mass;
          const invSum = invA + invB;
          if (invSum <= 0) continue;

          a.x -= (nx * overlap * (invA / invSum)) / aspect;
          a.y -= ny * overlap * (invA / invSum);
          b.x += (nx * overlap * (invB / invSum)) / aspect;
          b.y += ny * overlap * (invB / invSum);

          const rvx = (b.vx - a.vx) * aspect;
          const rvy = b.vy - a.vy;
          const vn = rvx * nx + rvy * ny;
          if (vn >= 0) continue;

          const e = Math.min(a.restitution, b.restitution);
          const impScalar = -(1 + e) * vn / invSum;

          if (!a.held) {
            a.vx -= (impScalar * invA * nx) / aspect;
            a.vy -= impScalar * invA * ny;
          }
          if (!b.held) {
            b.vx += (impScalar * invB * nx) / aspect;
            b.vy += impScalar * invB * ny;
          }

          const imp = clamp(Math.abs(vn) / 2.0, 0, 1);
          if (imp > 0.03) {
            a.impact = Math.max(a.impact, imp);
            b.impact = Math.max(b.impact, imp);
            a.hits += 1;
            b.hits += 1;
            events.push({ type: 'ball_hit', id: a.id, otherId: b.id, impact: imp, x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 });
          }
        }
      }
    }

    _stepBallPaddleCollisions(aspect, events) {
      const paddles = this.objects.filter(o => o.type === 'paddle' && o.active);
      const balls = this.objects.filter(o => o.type === 'ball' && o.active && !o.held);

      for (const pad of paddles) {
        const px = pad.x * aspect, py = pad.y;
        const hx = pad.width * 0.5, hy = pad.height * 0.5;
        const cos = Math.cos(pad.angle), sin = Math.sin(pad.angle);
        const ux = cos, uy = sin;
        const vxAxis = -sin, vyAxis = cos;

        for (const ball of balls) {
          const rx = ball.x * aspect - px;
          const ry = ball.y - py;
          const lx = rx * ux + ry * uy;
          const ly = rx * vxAxis + ry * vyAxis;

          const cx = clamp(lx, -hx, hx);
          const cy = clamp(ly, -hy, hy);
          const dlx = lx - cx;
          const dly = ly - cy;
          const distSq = dlx * dlx + dly * dly;

          if (distSq >= ball.radius * ball.radius) continue;

          let nlx, nly, pen;
          if (distSq > 1e-12) {
            const dist = Math.sqrt(distSq);
            nlx = dlx / dist;
            nly = dly / dist;
            pen = ball.radius - dist;
          } else {
            const penX = hx - Math.abs(lx);
            const penY = hy - Math.abs(ly);
            if (penX < penY) {
              nlx = lx >= 0 ? 1 : -1;
              nly = 0;
              pen = penX + ball.radius;
            } else {
              nlx = 0;
              nly = ly >= 0 ? 1 : -1;
              pen = penY + ball.radius;
            }
          }

          const nx = nlx * ux + nly * vxAxis;
          const ny = nlx * uy + nly * vyAxis;

          // Push ball outside paddle OBB
          ball.x += (nx * pen) / aspect;
          ball.y += ny * pen;

          // Compute paddle surface velocity at contact point
          const armX = cx * ux + cy * vxAxis;
          const armY = cx * uy + cy * vyAxis;
          const pVx = pad.vx * aspect - pad.omega * armY;
          const pVy = pad.vy + pad.omega * armX;

          const bVx = ball.vx * aspect;
          const bVy = ball.vy;
          const relVn = (bVx - pVx) * nx + (bVy - pVy) * ny;

          if (relVn < 0) {
            const e = pad.restitution;
            const boost = pad.velocityBoost;
            const tx = -ny, ty = nx;
            const pVt = pVx * tx + pVy * ty;
            const pVn = pVx * nx + pVy * ny;

            let newVx = bVx - (1 + e) * relVn * nx;
            let newVy = bVy - (1 + e) * relVn * ny;
            if (pVn > 0) {
              newVx += boost * 0.25 * pVn * nx;
              newVy += boost * 0.25 * pVn * ny;
            }
            newVx += boost * pVt * tx;
            newVy += boost * pVt * ty;

            const speed = Math.hypot(newVx, newVy);
            if (speed > 5.5) {
              const s = 5.5 / speed;
              newVx *= s;
              newVy *= s;
            }

            ball.vx = newVx / aspect;
            ball.vy = newVy;
            if (speed > 1e-4) ball.angle = Math.atan2(ball.vy, ball.vx * aspect);

            const imp = clamp(Math.abs(relVn) / 2.0, 0.06, 1);
            ball.impact = Math.max(ball.impact, imp);
            pad.impact = Math.max(pad.impact, imp);
            ball.hits += 1;
            pad.hits += 1;
            events.push({ type: 'paddle_hit', id: pad.id, ballId: ball.id, impact: imp, x: ball.x, y: ball.y });
          }
        }
      }
    }

    _updateStrings(snap, hands, dt, nowMs, aspect, events, minConf = 0.45) {
      for (const str of this.objects) {
        if (str.type !== 'string' || !str.active) continue;

        if (str.bindA) {
          const pA = readPoint(snap, str.bindA, minConf);
          if (pA) { str.ax = pA[0]; str.ay = pA[1]; }
        }
        if (str.bindB) {
          const pB = readPoint(snap, str.bindB, minConf);
          if (pB) { str.bx = pB[0]; str.by = pB[1]; }
        }

        const mx = (str.ax + str.bx) * 0.5;
        const my = (str.ay + str.by) * 0.5;
        str.x = mx;
        str.y = my;

        if (dt > 0 && str.vibration > 0) {
          str.vibration *= Math.exp(-3.5 * dt);
          if (str.vibration < 1e-3) str.vibration = 0;
        }

        const sides = candidateSides(str.bindHand);
        if (str.held) {
          const h = hands[str.heldBy];
          if (!h || !h.pinching) {
            // Release bow -> vibrate & launch arrow!
            const releasedTension = str.tension;
            const releaseAngle = str.aimAngle;
            const releaseX = mx;
            const releaseY = my;
            str.held = false;
            str.heldBy = null;
            str.tension = 0;
            str.pullDist = 0;
            str.pullX = mx;
            str.pullY = my;
            if (releasedTension > 0.03) {
              str.vibration = 1.0;
              str.impact = Math.max(str.impact, clamp(releasedTension, 0.2, 1));
              str.hits += 1;
              const arrow = this.spawnArrow({
                arrowId: str.spawnArrowId,
                stringId: str.id,
                x: releaseX,
                y: releaseY,
                angle: releaseAngle,
                speed: releasedTension * str.launchSpeed,
                aspect
              });
              events.push({
                type: 'arrow_launch',
                id: str.id,
                arrowId: arrow.id,
                tension: releasedTension,
                angle: releaseAngle,
                x: releaseX,
                y: releaseY
              });
            }
          } else {
            this._pullString(str, h, mx, my, aspect);
          }
          continue;
        }

        // Not held: check pinch acquisition
        let acquired = null;
        for (const side of sides) {
          const h = hands[side];
          if (!h || !h.pinching) continue;
          const d = Math.hypot((h.x - mx) * aspect, h.y - my);
          if (d <= str.grabDist) {
            acquired = h;
            break;
          }
        }

        if (acquired) {
          str.held = true;
          str.heldBy = acquired.side;
          this._pullString(str, acquired, mx, my, aspect);
          continue;
        }

        str.tension = 0;
        str.pullDist = 0;
        str.pullX = mx;
        str.pullY = my;

        // Check fast finger swipe (pluck) across string segment
        if (dt > 0 && nowMs - str._lastPluckMs >= 120) {
          for (const side of sides) {
            const h = hands[side];
            if (!h) continue;
            const hSpeed = Math.hypot(h.vx, h.vy);
            if (hSpeed > 0.55 && segmentsIntersect(str.ax, str.ay, str.bx, str.by, h.prevX, h.prevY, h.x, h.y)) {
              str.vibration = 1.0;
              str.impact = Math.max(str.impact, clamp(hSpeed / 2.5, 0.15, 1));
              str.hits += 1;
              str._lastPluckMs = nowMs;
              events.push({ type: 'pluck', id: str.id, hand: side, impact: str.impact, x: mx, y: my });
              break;
            }
          }
        }
      }
    }

    _pullString(str, hand, mx, my, aspect) {
      const dx = (hand.x - mx) * aspect;
      const dy = hand.y - my;
      const rawDist = Math.hypot(dx, dy);
      const pullDist = Math.min(rawDist, str.maxPull);
      str.pullDist = pullDist;
      str.tension = str.maxPull > 0 ? clamp(pullDist / str.maxPull, 0, 1) : 0;
      if (rawDist > 1e-5) {
        const s = pullDist / rawDist;
        str.pullX = mx + (dx * s) / aspect;
        str.pullY = my + dy * s;
        str.aimAngle = Math.atan2(-dy, -dx);
      } else {
        str.pullX = mx;
        str.pullY = my;
      }
      str.angle = str.aimAngle;
    }

    _stepArrowsSub(h, _rawH, gravity, aspect, events) {
      const bnd = this.world.bounds;
      const drag = Math.exp(-this.world.airDrag * 0.4 * h);

      for (const arrow of this.objects) {
        if (arrow.type !== 'arrow' || !arrow.active) continue;
        arrow.ageMs += h * 1000;
        if (arrow.ttlMs > 0 && arrow.ageMs >= arrow.ttlMs) {
          arrow.active = false;
          arrow.stuck = false;
          arrow.vx = 0;
          arrow.vy = 0;
          continue;
        }
        if (arrow.stuck) continue;

        arrow.vx *= drag;
        arrow.vy = arrow.vy * drag + gravity * arrow.gravityScale * h;
        arrow.x += arrow.vx * h;
        arrow.y += arrow.vy * h;

        const spd = Math.hypot(arrow.vx * aspect, arrow.vy);
        if (spd > 1e-4) arrow.angle = Math.atan2(arrow.vy, arrow.vx * aspect);

        let hitWall = false;
        let hitVx = 0, hitVy = 0;
        if (arrow.x <= bnd.x0) {
          arrow.x = bnd.x0;
          if (arrow.vx < 0) { hitWall = true; hitVx = arrow.vx * aspect; arrow.vx = -arrow.vx * 0.4; }
        } else if (arrow.x >= bnd.x1) {
          arrow.x = bnd.x1;
          if (arrow.vx > 0) { hitWall = true; hitVx = arrow.vx * aspect; arrow.vx = -arrow.vx * 0.4; }
        }
        if (arrow.y <= bnd.y0) {
          arrow.y = bnd.y0;
          if (arrow.vy < 0) { hitWall = true; hitVy = arrow.vy; arrow.vy = -arrow.vy * 0.4; }
        } else if (arrow.y >= bnd.y1) {
          arrow.y = bnd.y1;
          if (arrow.vy > 0) { hitWall = true; hitVy = arrow.vy; arrow.vy = -arrow.vy * 0.4; }
        }

        if (hitWall) {
          const imp = clamp(Math.hypot(hitVx, hitVy) / 2.2, 0.08, 1);
          arrow.impact = Math.max(arrow.impact, imp);
          arrow.hits += 1;
          if (arrow.stickOnHit) {
            arrow.stuck = true;
            arrow.vx = 0;
            arrow.vy = 0;
          }
          events.push({ type: 'arrow_hit', id: arrow.id, impact: imp, x: arrow.x, y: arrow.y });
        }
      }
    }

    _writeTelemetry(snap, aspect) {
      const sig = snap.signals;
      const pts = snap.points;
      for (const obj of this.objects) {
        const prefix = 'obj.' + obj.id + '.';
        const vx = finite(obj.vx) ? obj.vx : 0;
        const vy = finite(obj.vy) ? obj.vy : 0;
        const speed = Math.hypot(vx * aspect, vy);
        const angle = finite(obj.angle) ? obj.angle : 0;

        sig[prefix + 'x'] = obj.x;
        sig[prefix + 'y'] = obj.y;
        sig[prefix + 'z'] = finite(obj.z) ? obj.z : 0;
        sig[prefix + 'vx'] = vx;
        sig[prefix + 'vy'] = vy;
        sig[prefix + 'speed'] = speed;
        sig[prefix + 'angle'] = angle;
        sig[prefix + 'angleNorm'] = angleToNorm(angle);
        sig[prefix + 'orbitAngle'] = finite(obj.orbitAngle) ? obj.orbitAngle : 0;
        sig[prefix + 'omega'] = finite(obj.omega) ? obj.omega : 0;
        sig[prefix + 'tension'] = finite(obj.tension) ? obj.tension : 0;
        sig[prefix + 'vibration'] = finite(obj.vibration) ? obj.vibration : 0;
        sig[prefix + 'pullDist'] = finite(obj.pullDist) ? obj.pullDist : 0;
        sig[prefix + 'impact'] = finite(obj.impact) ? obj.impact : 0;
        sig[prefix + 'held'] = obj.held ? 1 : 0;
        sig[prefix + 'active'] = obj.active ? 1 : 0;
        sig[prefix + 'hits'] = obj.hits || 0;

        if (obj.active) {
          pts['obj:' + obj.id] = [obj.x, obj.y, 1];
        } else {
          delete pts['obj:' + obj.id];
        }
      }
    }
  }

  return MotionPhysics;
});
