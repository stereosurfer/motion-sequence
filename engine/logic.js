// Motion Sequence 2.0 — Layer 1B: Parallel Rules (Gate/Latch/Combo) & Sequences
// UMD dual-compatible (WKWebView / browser / Node.js). Depends on MotionExpr & MotionZones.
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.MotionLogic = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

  function getExpr() {
    if (root && root.MotionExpr) return root.MotionExpr;
    if (typeof require === 'function') return require('./expr.js');
    throw new Error('MotionLogic 需要載入 MotionExpr');
  }

  function isSafeKey(k) {
    return typeof k === 'string' && k.length > 0 && !FORBIDDEN_KEYS.has(k);
  }

  function compileOptional(Expr, exprInput) {
    if (exprInput === undefined || exprInput === null || exprInput === '') return null;
    return Expr.compile(exprInput);
  }

  function updateDwell(st, condTrue, t, dwellMs, dropGraceMs) {
    if (st.dropStart !== null && (t - st.dropStart) > dropGraceMs) {
      st.dwellStart = null;
      st.dropStart = null;
      st.dwellElapsed = 0;
    }

    if (condTrue) {
      st.dropStart = null;
      if (st.dwellStart === null) st.dwellStart = t;
      st.dwellElapsed = Math.max(0, t - st.dwellStart);
      return st.dwellElapsed >= dwellMs;
    }

    if (st.dwellStart !== null) {
      if (dropGraceMs > 0) {
        if (st.dropStart === null) st.dropStart = t;
        if ((t - st.dropStart) <= dropGraceMs) {
          return false;
        }
      }
      st.dwellStart = null;
      st.dropStart = null;
      st.dwellElapsed = 0;
    }
    return false;
  }

  function updateRelease(st, condTrue, t, releaseMs) {
    if (!condTrue) {
      if (st.releaseStart === null) st.releaseStart = t;
      if ((t - st.releaseStart) >= releaseMs) {
        st.releaseStart = null;
        return true;
      }
      return false;
    }
    st.releaseStart = null;
    return false;
  }

  function resetDwell(st) {
    st.dwellStart = null;
    st.dropStart = null;
    st.dwellElapsed = 0;
  }

  class MotionLogic {
    constructor(config) {
      const Expr = getExpr();
      const cfg = config && typeof config === 'object' ? config : {};
      const rawRules = Array.isArray(cfg.rules) ? cfg.rules : [];
      const rawSeqs = Array.isArray(cfg.sequences) ? cfg.sequences : [];

      this._rules = rawRules.map(r => {
        if (!r || typeof r !== 'object' || !isSafeKey(r.id)) {
          throw new Error('規則缺少有效的 id');
        }
        const type = r.type || 'gate';
        if (!['gate', 'latch', 'combo'].includes(type)) {
          throw new Error(`不支援的規則類型: ${type}`);
        }
        if (r.when === undefined || r.when === null || r.when === '') {
          throw new Error(`規則 ${r.id} 缺少 when 條件表達式`);
        }
        const stateKey = isSafeKey(r.stateKey)
          ? (r.stateKey.startsWith('state.') ? r.stateKey.slice(6) : r.stateKey)
          : (type === 'combo' ? null : r.id);

        return {
          id: r.id,
          name: r.name || r.id,
          type,
          stateKey,
          initialValue: Number.isFinite(r.initialValue) ? r.initialValue : 0,
          requireFn: compileOptional(Expr, r.require),
          whenFn: Expr.compile(r.when),
          dwellMs: Math.max(0, Number.isFinite(r.dwellMs) ? r.dwellMs : 0),
          dropGraceMs: Math.max(0, Number.isFinite(r.dropGraceMs) ? r.dropGraceMs : 0),
          releaseMs: Math.max(0, Number.isFinite(r.releaseMs) ? r.releaseMs : 0),
          cooldownMs: Math.max(0, Number.isFinite(r.cooldownMs) ? r.cooldownMs : 0),
          onEnter: Array.isArray(r.onEnter) ? r.onEnter : [],
          onExit: Array.isArray(r.onExit) ? r.onExit : [],
          actions: Array.isArray(r.actions) ? r.actions : []
        };
      });

      this._sequences = rawSeqs.map(s => {
        if (!s || typeof s !== 'object' || !isSafeKey(s.id)) {
          throw new Error('序列缺少有效的 id');
        }
        if (!Array.isArray(s.steps) || s.steps.length === 0) {
          throw new Error(`序列 ${s.id} 至少需要一個步驟`);
        }
        const steps = s.steps.map((st, idx) => {
          if (!st || typeof st !== 'object') {
            throw new Error(`序列 ${s.id} 步驟 ${idx} 無效`);
          }
          if (st.when === undefined || st.when === null || st.when === '') {
            throw new Error(`序列 ${s.id} 步驟 ${st.id || idx} 缺少 when 條件`);
          }
          return {
            id: isSafeKey(st.id) ? st.id : `step_${idx}`,
            name: st.name || st.id || `Step ${idx + 1}`,
            whenFn: Expr.compile(st.when),
            dwellMs: Math.max(0, Number.isFinite(st.dwellMs) ? st.dwellMs : 0),
            dropGraceMs: Math.max(0, Number.isFinite(st.dropGraceMs) ? st.dropGraceMs : 0),
            releaseMs: Math.max(0, Number.isFinite(st.releaseMs) ? st.releaseMs : 0),
            windowMs: Number.isFinite(st.windowMs) && st.windowMs > 0 ? st.windowMs : Infinity,
            onStep: Array.isArray(st.onStep) ? st.onStep : []
          };
        });

        return {
          id: s.id,
          name: s.name || s.id,
          requireFn: compileOptional(Expr, s.require),
          maxGapMs: Number.isFinite(s.maxGapMs) && s.maxGapMs > 0 ? s.maxGapMs : Infinity,
          cooldownMs: Math.max(0, Number.isFinite(s.cooldownMs) ? s.cooldownMs : 0),
          steps,
          onComplete: Array.isArray(s.onComplete) ? s.onComplete : []
        };
      });

      this.reset();
    }

    reset() {
      this._lastT = -Infinity;
      this._states = {};
      this._ruleRuntime = new Map();
      for (const r of this._rules) {
        if (r.stateKey) {
          this._states[r.stateKey] = r.initialValue;
        }
        this._ruleRuntime.set(r.id, {
          active: Boolean(r.initialValue),
          latched: Boolean(r.initialValue),
          waitingRelease: false,
          dwellStart: null,
          dropStart: null,
          dwellElapsed: 0,
          releaseStart: null,
          cooldownUntil: -Infinity,
          phase: r.initialValue ? (r.type === 'latch' ? 'latched' : 'active') : 'idle'
        });
      }

      this._seqRuntime = new Map();
      for (const s of this._sequences) {
        this._seqRuntime.set(s.id, {
          index: 0,
          lastT: -Infinity,
          dwellStart: null,
          dropStart: null,
          dwellElapsed: 0,
          releaseStart: null,
          waitingReleaseStep: null,
          deadline: Infinity,
          cooldownUntil: -Infinity,
          phase: 'seek'
        });
      }
    }

    _syncStateKey(snapshot, key, val) {
      if (!isSafeKey(key)) return;
      this._states[key] = val;
      snapshot.states[key] = val;
      snapshot.signals['state.' + key] = val;
      if (snapshot.confidence && typeof snapshot.confidence === 'object') {
        snapshot.confidence['state.' + key] = 1;
      }
    }

    _emitActions(list, sourceId, t, snapshot, out) {
      if (!list || list.length === 0) return;
      for (let i = 0; i < list.length; i++) {
        const act = list[i];
        if (!act || typeof act !== 'object') continue;
        if (act.type === 'set_state' && isSafeKey(act.key)) {
          const k = act.key.startsWith('state.') ? act.key.slice(6) : act.key;
          const v = typeof act.value === 'boolean' ? (act.value ? 1 : 0) : act.value;
          if (Number.isFinite(v)) this._syncStateKey(snapshot, k, v);
        }
        out.push({ ...act, sourceId, t });
      }
    }

    _stepRule(rule, st, t, exprCtx, snapshot, actionsOut) {
      const reqOk = rule.requireFn ? Boolean(rule.requireFn(exprCtx)) : true;

      if (rule.type === 'gate') {
        if (!reqOk) {
          resetDwell(st);
          st.releaseStart = null;
          if (st.active) {
            st.active = false;
            if (rule.stateKey) this._syncStateKey(snapshot, rule.stateKey, 0);
            this._emitActions(rule.onExit, rule.id, t, snapshot, actionsOut);
          }
          st.phase = 'blocked';
          return;
        }

        const cond = Boolean(rule.whenFn(exprCtx));
        if (st.active) {
          if (updateRelease(st, cond, t, rule.releaseMs)) {
            st.active = false;
            if (rule.stateKey) this._syncStateKey(snapshot, rule.stateKey, 0);
            this._emitActions(rule.onExit, rule.id, t, snapshot, actionsOut);
            if (rule.cooldownMs > 0) st.cooldownUntil = t + rule.cooldownMs;
            st.phase = 'idle';
          } else {
            st.phase = cond ? 'active' : 'releasing';
          }
          return;
        }

        if (t < st.cooldownUntil) {
          resetDwell(st);
          st.phase = 'cooldown';
          return;
        }

        if (updateDwell(st, cond, t, rule.dwellMs, rule.dropGraceMs)) {
          st.active = true;
          resetDwell(st);
          st.releaseStart = null;
          if (rule.stateKey) this._syncStateKey(snapshot, rule.stateKey, 1);
          this._emitActions(rule.onEnter, rule.id, t, snapshot, actionsOut);
          this._emitActions(rule.actions, rule.id, t, snapshot, actionsOut);
          st.phase = 'active';
        } else {
          st.phase = st.dwellStart !== null ? 'dwell' : 'idle';
        }
        return;
      }

      if (rule.type === 'latch') {
        const cond = reqOk ? Boolean(rule.whenFn(exprCtx)) : false;
        if (st.waitingRelease) {
          if (updateRelease(st, cond, t, rule.releaseMs)) {
            st.waitingRelease = false;
          }
        }
        if (!reqOk) {
          resetDwell(st);
          st.phase = 'blocked';
          return;
        }
        if (!st.waitingRelease && t >= st.cooldownUntil) {
          if (updateDwell(st, cond, t, rule.dwellMs, rule.dropGraceMs)) {
            st.latched = !st.latched;
            st.active = st.latched;
            st.waitingRelease = true;
            resetDwell(st);
            if (rule.cooldownMs > 0) st.cooldownUntil = t + rule.cooldownMs;
            if (rule.stateKey) this._syncStateKey(snapshot, rule.stateKey, st.latched ? 1 : 0);
            if (st.latched) {
              this._emitActions(rule.onEnter, rule.id, t, snapshot, actionsOut);
              this._emitActions(rule.actions, rule.id, t, snapshot, actionsOut);
            } else {
              this._emitActions(rule.onExit, rule.id, t, snapshot, actionsOut);
            }
            st.phase = st.latched ? 'latched' : 'idle';
            return;
          }
          st.phase = st.dwellStart !== null ? 'dwell' : (st.latched ? 'latched' : 'idle');
          return;
        }
        resetDwell(st);
        st.phase = st.waitingRelease ? 'release' : (t < st.cooldownUntil ? 'cooldown' : (st.latched ? 'latched' : 'idle'));
        return;
      }

      // combo
      const rawCond = Boolean(rule.whenFn(exprCtx));
      if (st.waitingRelease) {
        if (updateRelease(st, rawCond, t, rule.releaseMs)) {
          st.waitingRelease = false;
          if (st.active) {
            st.active = false;
            if (rule.stateKey) this._syncStateKey(snapshot, rule.stateKey, 0);
            this._emitActions(rule.onExit, rule.id, t, snapshot, actionsOut);
          }
        }
      }
      if (!reqOk) {
        resetDwell(st);
        if (st.active) {
          st.active = false;
          if (rule.stateKey) this._syncStateKey(snapshot, rule.stateKey, 0);
          this._emitActions(rule.onExit, rule.id, t, snapshot, actionsOut);
        }
        st.phase = 'blocked';
        return;
      }
      if (!st.waitingRelease && t >= st.cooldownUntil) {
        if (updateDwell(st, rawCond, t, rule.dwellMs, rule.dropGraceMs)) {
          st.active = true;
          st.waitingRelease = true;
          resetDwell(st);
          if (rule.cooldownMs > 0) st.cooldownUntil = t + rule.cooldownMs;
          if (rule.stateKey) this._syncStateKey(snapshot, rule.stateKey, 1);
          this._emitActions(rule.onEnter, rule.id, t, snapshot, actionsOut);
          this._emitActions(rule.actions, rule.id, t, snapshot, actionsOut);
          st.phase = 'fire';
          return;
        }
        st.phase = st.dwellStart !== null ? 'dwell' : 'idle';
        return;
      }
      resetDwell(st);
      st.phase = st.waitingRelease ? 'release' : (t < st.cooldownUntil ? 'cooldown' : 'idle');
    }

    _resetSequenceRuntime(st) {
      st.index = 0;
      resetDwell(st);
      st.releaseStart = null;
      st.waitingReleaseStep = null;
      st.deadline = Infinity;
    }

    _stepSequence(seq, st, t, exprCtx, snapshot, actionsOut) {
      if (st.lastT !== -Infinity && (t - st.lastT) > seq.maxGapMs) {
        this._resetSequenceRuntime(st);
      }
      st.lastT = t;

      const reqOk = seq.requireFn ? Boolean(seq.requireFn(exprCtx)) : true;
      if (!reqOk) {
        this._resetSequenceRuntime(st);
        st.phase = 'blocked';
        return;
      }

      if (st.index > 0 && t > st.deadline) {
        this._resetSequenceRuntime(st);
      }

      if (st.waitingReleaseStep) {
        const prevCond = Boolean(st.waitingReleaseStep.whenFn(exprCtx));
        if (updateRelease(st, prevCond, t, st.waitingReleaseStep.releaseMs)) {
          st.waitingReleaseStep = null;
        } else {
          st.phase = 'release';
          return;
        }
      }

      if (st.index === 0 && t < st.cooldownUntil) {
        resetDwell(st);
        st.phase = 'cooldown';
        return;
      }

      const step = seq.steps[st.index];
      const cond = Boolean(step.whenFn(exprCtx));
      if (updateDwell(st, cond, t, step.dwellMs, step.dropGraceMs)) {
        resetDwell(st);
        this._emitActions(step.onStep, `${seq.id}:${step.id}`, t, snapshot, actionsOut);

        if (st.index + 1 < seq.steps.length) {
          st.index++;
          const nextStep = seq.steps[st.index];
          st.deadline = nextStep.windowMs < Infinity ? t + nextStep.windowMs : Infinity;
          if (step.releaseMs > 0) {
            st.waitingReleaseStep = step;
          }
          st.phase = 'step';
        } else {
          this._emitActions(seq.onComplete, seq.id, t, snapshot, actionsOut);
          st.index = 0;
          st.deadline = Infinity;
          if (seq.cooldownMs > 0) st.cooldownUntil = t + seq.cooldownMs;
          if (step.releaseMs > 0) {
            st.waitingReleaseStep = step;
          }
          st.phase = 'fire';
        }
      } else {
        st.phase = st.dwellStart !== null ? 'dwell' : 'seek';
      }
    }

    update(snapshot, zoneCtx) {
      if (!snapshot || typeof snapshot !== 'object') {
        throw new Error('logic.update 需要有效的 snapshot 物件');
      }
      if (!snapshot.signals || typeof snapshot.signals !== 'object') snapshot.signals = {};
      if (!snapshot.states || typeof snapshot.states !== 'object') snapshot.states = {};

      const t = Number.isFinite(snapshot.t) ? snapshot.t : 0;

      // Keep bus-provided external states intact while syncing logic-owned states.
      for (const [k, v] of Object.entries(this._states)) {
        snapshot.states[k] = v;
        snapshot.signals['state.' + k] = v;
        if (snapshot.confidence && typeof snapshot.confidence === 'object') {
          snapshot.confidence['state.' + k] = 1;
        }
      }

      if (t < this._lastT) {
        return this._buildResult(snapshot, [], t);
      }
      this._lastT = t;

      const exprCtx = {
        snapshot,
        minConfidence: snapshot.minConfidence,
        inZone: zoneCtx && typeof zoneCtx.inZone === 'function' ? (tk, zid) => zoneCtx.inZone(tk, zid) : () => false,
        zoneU: zoneCtx && typeof zoneCtx.zoneU === 'function' ? (tk, zid) => zoneCtx.zoneU(tk, zid) : () => 0,
        zoneV: zoneCtx && typeof zoneCtx.zoneV === 'function' ? (tk, zid) => zoneCtx.zoneV(tk, zid) : () => 0
      };

      const actions = [];

      for (const rule of this._rules) {
        const st = this._ruleRuntime.get(rule.id);
        this._stepRule(rule, st, t, exprCtx, snapshot, actions);
      }

      for (const seq of this._sequences) {
        const st = this._seqRuntime.get(seq.id);
        this._stepSequence(seq, st, t, exprCtx, snapshot, actions);
      }

      return this._buildResult(snapshot, actions, t);
    }

    _buildResult(snapshot, actions, t) {
      const ruleStates = this._rules.map(r => {
        const st = this._ruleRuntime.get(r.id);
        return {
          id: r.id,
          name: r.name,
          type: r.type,
          active: st.active,
          stateKey: r.stateKey,
          value: r.stateKey ? (this._states[r.stateKey] ?? 0) : (st.active ? 1 : 0),
          phase: st.phase,
          dwellElapsedMs: st.dwellElapsed
        };
      });

      const seqStates = this._sequences.map(s => {
        const st = this._seqRuntime.get(s.id);
        const curStep = s.steps[st.index] || s.steps[0];
        return {
          id: s.id,
          name: s.name,
          phase: st.phase,
          stepIndex: st.index,
          totalSteps: s.steps.length,
          stepId: curStep.id,
          dwellElapsedMs: st.dwellElapsed,
          cooldownRemainingMs: st.cooldownUntil > t ? st.cooldownUntil - t : 0
        };
      });

      return {
        states: { ...snapshot.states },
        actions,
        ruleStates,
        seqStates
      };
    }
  }

  MotionLogic.MotionLogic = MotionLogic;
  return MotionLogic;
});
