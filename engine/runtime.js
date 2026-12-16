(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MotionRuntime = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  const finite = Number.isFinite;
  const KEY_RE = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;
  const ZONE_SHAPES = new Set(['circle', 'ellipse', 'rect', 'strip', 'polygon']);
  const RULE_TYPES = new Set(['gate', 'latch', 'combo']);
  const OBJ_TYPES = new Set(['ball', 'paddle', 'string', 'arrow']);

  function resolveDep(name, relPath) {
    if (root && root[name]) return root[name];
    if (typeof require === 'function') {
      try {
        const mod = require(relPath);
        if (root && !root[name]) root[name] = mod;
        return mod;
      } catch (_) {
        return null;
      }
    }
    return null;
  }

  function isPlainObject(v) {
    return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
  }

  function isValidKey(s) {
    return typeof s === 'string' && KEY_RE.test(s);
  }

  function validateActionList(actions, ctxLabel, exprEngine) {
    if (actions === undefined) return;
    if (!Array.isArray(actions)) {
      throw new Error(ctxLabel + ' 動作清單必須為陣列');
    }
    for (let i = 0; i < actions.length; i++) {
      const a = actions[i];
      if (!isPlainObject(a) || typeof a.type !== 'string') {
        throw new Error(ctxLabel + ' 第 ' + (i + 1) + ' 個動作缺少 type');
      }
      if (a.type === 'midi_note') {
        if (!Number.isInteger(a.note) || a.note < 0 || a.note > 127) {
          throw new Error(ctxLabel + ' midi_note 音高須為 0–127 整數');
        }
        if (a.channel !== undefined && (!Number.isInteger(a.channel) || a.channel < 1 || a.channel > 16)) {
          throw new Error(ctxLabel + ' midi_note 通道須為 1–16');
        }
        if (Array.isArray(a.chord)) {
          for (const cn of a.chord) {
            if (!Number.isInteger(cn) || cn < 0 || cn > 127) {
              throw new Error(ctxLabel + ' midi_note chord 音高須為 0–127 整數');
            }
          }
        }
      } else if (a.type === 'osc_msg') {
        if (typeof a.address !== 'string' || !a.address.startsWith('/')) {
          throw new Error(ctxLabel + ' osc_msg address 須以 / 開頭');
        }
      } else if (a.type === 'set_state') {
        if (typeof a.key !== 'string' || !a.key.trim()) {
          throw new Error(ctxLabel + ' set_state 缺少 key');
        }
      } else if (a.type === 'audio_cue') {
        if (typeof a.cue !== 'string' && typeof a.voice !== 'string') {
          throw new Error(ctxLabel + ' audio_cue 缺少 cue 或 voice');
        }
      }
      if (a.when && exprEngine && typeof exprEngine.validate === 'function') {
        exprEngine.validate(a.when);
      }
    }
  }

  const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

  function assertSafeJsonTree(node, path = 'project', depth = 0) {
    if (depth > 32) {
      throw new Error('專案結構巢狀層數過深：' + path);
    }
    if (node === null || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        assertSafeJsonTree(node[i], `${path}[${i}]`, depth + 1);
      }
      return;
    }
    for (const k of Object.getOwnPropertyNames(node)) {
      if (FORBIDDEN_KEYS.has(k)) {
        throw new Error(`偵測到不安全之保留鍵名：${path}.${k}`);
      }
      assertSafeJsonTree(node[k], `${path}.${k}`, depth + 1);
    }
  }

  function validateProject(proj) {
    if (!isPlainObject(proj)) {
      throw new Error('專案必須為物件');
    }
    assertSafeJsonTree(proj, 'project');
    if (proj.v !== 2) {
      throw new Error(proj.v === 1
        ? '偵測到 v1 舊版配方，請先呼叫 MotionRuntime.importV1Recipe(proj) 升級為 v2'
        : '專案版本必須為 v: 2');
    }
    if (!isValidKey(proj.id)) {
      throw new Error('專案 id 格式錯誤（須英文字母開頭，最長 64 字元）');
    }

    const defaultChannel = proj.defaultChannel ?? proj.channel ?? 1;
    if (!Number.isInteger(defaultChannel) || defaultChannel < 1 || defaultChannel > 16) {
      throw new Error('專案預設 MIDI 通道必須為 1–16');
    }

    const exprEngine = resolveDep('MotionExpr', './expr.js');
    const Patchbay = resolveDep('MotionPatchbay', './patchbay.js');

    if (proj.bus !== undefined) {
      if (!isPlainObject(proj.bus)) throw new Error('bus 設定必須為物件');
      if (proj.bus.minConfidence !== undefined && (!finite(proj.bus.minConfidence) || proj.bus.minConfidence < 0 || proj.bus.minConfidence > 1)) {
        throw new Error('bus.minConfidence 須介於 0–1');
      }
      if (proj.bus.pinchEnter !== undefined && proj.bus.pinchExit !== undefined && proj.bus.pinchEnter >= proj.bus.pinchExit) {
        throw new Error('bus.pinchEnter 必須小於 bus.pinchExit');
      }
    }

    // Zones
    const zones = proj.zones ?? [];
    if (!Array.isArray(zones)) throw new Error('zones 必須為陣列');
    const zoneIds = new Set();
    for (let i = 0; i < zones.length; i++) {
      const z = zones[i];
      if (!isPlainObject(z) || !isValidKey(z.id)) {
        throw new Error('第 ' + (i + 1) + ' 個區域缺少有效 id');
      }
      if (zoneIds.has(z.id)) throw new Error('區域名稱 id 重複：' + z.id);
      zoneIds.add(z.id);

      if (!ZONE_SHAPES.has(z.shape)) {
        throw new Error('區域 ' + z.id + ' 的 shape 無效：' + z.shape);
      }
      if (z.shape === 'circle') {
        if (!finite(z.x) || !finite(z.y) || !finite(z.r) || z.r <= 0) {
          throw new Error('圓形區域 ' + z.id + ' 需有效的 x, y 與 r > 0');
        }
      } else if (z.shape === 'ellipse') {
        if (!finite(z.x) || !finite(z.y) || !finite(z.rx) || z.rx <= 0 || !finite(z.ry) || z.ry <= 0) {
          throw new Error('橢圓區域 ' + z.id + ' 需有效的 x, y, rx > 0, ry > 0');
        }
      } else if (z.shape === 'rect' || z.shape === 'strip') {
        if (!finite(z.x) || !finite(z.y) || !finite(z.w) || z.w <= 0 || !finite(z.h) || z.h <= 0) {
          throw new Error('矩形/長方條區域 ' + z.id + ' 需有效的 x, y, w > 0, h > 0');
        }
        if (z.shape === 'strip' && z.axis !== undefined && z.axis !== 'horizontal' && z.axis !== 'vertical') {
          throw new Error('長方條區域 ' + z.id + ' 的 axis 僅支援 horizontal 或 vertical');
        }
      } else if (z.shape === 'polygon') {
        if (!Array.isArray(z.points) || z.points.length < 3) {
          throw new Error('多邊形區域 ' + z.id + ' 至少須有 3 個頂點');
        }
        for (const pt of z.points) {
          if (!Array.isArray(pt) || pt.length < 2 || !finite(pt[0]) || !finite(pt[1])) {
            throw new Error('多邊形區域 ' + z.id + ' 頂點座標必須為有限數字');
          }
        }
      }
      if (z.exitMargin !== undefined && (!finite(z.exitMargin) || z.exitMargin < 0 || z.exitMargin > 0.5)) {
        throw new Error('區域 ' + z.id + ' 的 exitMargin 須介於 0–0.5');
      }
      if (exprEngine && typeof exprEngine.validate === 'function') {
        if (z.xExpr !== undefined && z.xExpr !== null && z.xExpr !== '') exprEngine.validate(z.xExpr);
        if (z.yExpr !== undefined && z.yExpr !== null && z.yExpr !== '') exprEngine.validate(z.yExpr);
      }
    }

    // Rules
    const rules = proj.rules ?? [];
    if (!Array.isArray(rules)) throw new Error('rules 必須為陣列');
    const ruleIds = new Set();
    for (let i = 0; i < rules.length; i++) {
      const r = rules[i];
      if (!isPlainObject(r) || !isValidKey(r.id)) {
        throw new Error('第 ' + (i + 1) + ' 條規則缺少有效 id');
      }
      if (ruleIds.has(r.id)) throw new Error('規則 id 重複：' + r.id);
      ruleIds.add(r.id);

      if (!RULE_TYPES.has(r.type)) throw new Error('規則 ' + r.id + ' 的 type 須為 gate/latch/combo');
      if (r.when === undefined || r.when === null || r.when === '') {
        throw new Error('規則 ' + r.id + ' 缺少 when 條件表達式');
      }
      if (exprEngine && typeof exprEngine.validate === 'function') {
        exprEngine.validate(r.when);
        if (r.require !== undefined && r.require !== null && r.require !== '') {
          exprEngine.validate(r.require);
        }
      }
      for (const tk of ['dwellMs', 'dropGraceMs', 'releaseMs', 'cooldownMs']) {
        if (r[tk] !== undefined && (!finite(r[tk]) || r[tk] < 0)) {
          throw new Error('規則 ' + r.id + ' 的 ' + tk + ' 不得為負數');
        }
      }
      validateActionList(r.onEnter, '規則 ' + r.id + ' onEnter', exprEngine);
      validateActionList(r.onExit, '規則 ' + r.id + ' onExit', exprEngine);
      validateActionList(r.actions, '規則 ' + r.id + ' actions', exprEngine);
    }

    // Sequences
    const sequences = proj.sequences ?? [];
    if (!Array.isArray(sequences)) throw new Error('sequences 必須為陣列');
    const seqIds = new Set();
    for (let i = 0; i < sequences.length; i++) {
      const s = sequences[i];
      if (!isPlainObject(s) || !isValidKey(s.id)) {
        throw new Error('第 ' + (i + 1) + ' 條序列缺少有效 id');
      }
      if (seqIds.has(s.id)) throw new Error('序列 id 重複：' + s.id);
      seqIds.add(s.id);

      if (exprEngine && typeof exprEngine.validate === 'function' && s.require !== undefined && s.require !== null && s.require !== '') {
        exprEngine.validate(s.require);
      }
      if (!Array.isArray(s.steps) || s.steps.length === 0) {
        throw new Error('序列 ' + s.id + ' 至少須包含 1 個步驟');
      }
      const stepIds = new Set();
      for (let j = 0; j < s.steps.length; j++) {
        const st = s.steps[j];
        if (!isPlainObject(st) || !isValidKey(st.id)) {
          throw new Error('序列 ' + s.id + ' 第 ' + (j + 1) + ' 步缺少有效 id');
        }
        if (stepIds.has(st.id)) throw new Error('序列 ' + s.id + ' 的步驟 id 重複：' + st.id);
        stepIds.add(st.id);

        if (st.when === undefined || st.when === null || st.when === '') {
          throw new Error('序列 ' + s.id + ' 步驟 ' + st.id + ' 缺少 when 條件');
        }
        if (exprEngine && typeof exprEngine.validate === 'function') {
          exprEngine.validate(st.when);
        }
        for (const tk of ['dwellMs', 'dropGraceMs', 'releaseMs', 'windowMs']) {
          if (st[tk] !== undefined && (!finite(st[tk]) || st[tk] < 0)) {
            throw new Error('序列 ' + s.id + ' 步驟 ' + st.id + ' 的 ' + tk + ' 不得為負數');
          }
        }
        validateActionList(st.onStep, '序列 ' + s.id + ' 步驟 ' + st.id + ' onStep', exprEngine);
      }
      validateActionList(s.onComplete, '序列 ' + s.id + ' onComplete', exprEngine);
    }

    // Physics
    if (proj.physics !== undefined) {
      if (!isPlainObject(proj.physics)) throw new Error('physics 設定必須為物件');
      const w = proj.physics.world;
      if (w !== undefined) {
        if (!isPlainObject(w)) throw new Error('physics.world 必須為物件');
        if (w.gravity !== undefined && !finite(w.gravity)) throw new Error('world.gravity 必須為有限數字');
        if (w.airDrag !== undefined && (!finite(w.airDrag) || w.airDrag < 0)) throw new Error('world.airDrag 不得為負數');
        if (w.wallRestitution !== undefined && (!finite(w.wallRestitution) || w.wallRestitution < 0)) {
          throw new Error('world.wallRestitution 不得為負數');
        }
        if (w.bounds !== undefined) {
          const b = w.bounds;
          if (!isPlainObject(b) || !finite(b.x0) || !finite(b.y0) || !finite(b.x1) || !finite(b.y1) || b.x0 >= b.x1 || b.y0 >= b.y1) {
            throw new Error('world.bounds 邊界範圍無效（須滿足 x0 < x1 且 y0 < y1）');
          }
        }
        if (w.gravityExpr !== undefined && w.gravityExpr !== null && w.gravityExpr !== '' && exprEngine && typeof exprEngine.validate === 'function') {
          exprEngine.validate(w.gravityExpr);
        }
      }
      const objs = proj.physics.objects ?? [];
      if (!Array.isArray(objs)) throw new Error('physics.objects 必須為陣列');
      const objIds = new Set();
      for (let i = 0; i < objs.length; i++) {
        const o = objs[i];
        if (!isPlainObject(o) || !isValidKey(o.id)) {
          throw new Error('第 ' + (i + 1) + ' 個物理物件缺少有效 id');
        }
        if (objIds.has(o.id)) throw new Error('物理物件 id 重複：' + o.id);
        objIds.add(o.id);
        if (!OBJ_TYPES.has(o.type)) throw new Error('物理物件 ' + o.id + ' 的 type 無效：' + o.type);
        if (o.type === 'ball' && o.radius !== undefined && (!finite(o.radius) || o.radius <= 0)) {
          throw new Error('球體 ' + o.id + ' 半徑必須大於 0');
        }
        if (o.type === 'paddle' && ((o.width !== undefined && o.width <= 0) || (o.height !== undefined && o.height <= 0))) {
          throw new Error('擋板 ' + o.id + ' 寬高必須大於 0');
        }
      }
    }

    // Routes
    const routes = proj.routes ?? [];
    if (Patchbay && typeof Patchbay.validateRoutes === 'function') {
      Patchbay.validateRoutes(routes, defaultChannel);
    }

    return proj;
  }

  function v1ExprToV2Expr(expr) {
    if (typeof expr === 'number') return expr;
    if (typeof expr === 'string') return ['sig', expr];
    if (!Array.isArray(expr) || expr.length === 0) {
      throw new Error('無效的 v1 表達式：' + JSON.stringify(expr));
    }
    const [op, ...args] = expr;
    switch (op) {
      case 'x':
      case 'y':
      case 'bearing':
      case 'angle':
      case 'area':
        return [op, ...args.map(String)];
      case 'distance':
        return ['dist', ...args.map(String)];
      case 'clamp':
        return args.length === 1
          ? ['clamp', v1ExprToV2Expr(args[0]), 0, 1]
          : ['clamp', ...args.map(v1ExprToV2Expr)];
      case 'add':
      case 'sub':
      case 'mul':
      case 'div':
      case 'min':
      case 'max':
      case 'atan2':
      case 'abs':
      case 'sin':
      case 'cos':
      case 'tan':
      case 'rad':
      case 'deg':
        return [op, ...args.map(v1ExprToV2Expr)];
      default:
        throw new Error('不支援的 v1 運算子：' + op);
    }
  }

  function v1ExprToV2String(expr) {
    if (typeof expr === 'number') return String(expr);
    if (typeof expr === 'string') return `sig('${expr}')`;
    if (!Array.isArray(expr) || expr.length === 0) {
      throw new Error('無效的 v1 表達式：' + JSON.stringify(expr));
    }
    const [op, ...args] = expr;
    const pt = k => `'${String(k)}'`;
    switch (op) {
      case 'x': return `x(${pt(args[0])})`;
      case 'y': return `y(${pt(args[0])})`;
      case 'distance': return `dist(${pt(args[0])}, ${pt(args[1])})`;
      case 'bearing': return `bearing(${pt(args[0])}, ${pt(args[1])})`;
      case 'angle': return `angle(${pt(args[0])}, ${pt(args[1])}, ${pt(args[2])})`;
      case 'area': return `area(${pt(args[0])}, ${pt(args[1])}, ${pt(args[2])})`;
      case 'add': return `${v1ExprToV2String(args[0])} + ${v1ExprToV2String(args[1])}`;
      case 'sub': return `${v1ExprToV2String(args[0])} - ${v1ExprToV2String(args[1])}`;
      case 'mul': return `${v1ExprToV2String(args[0])} * ${v1ExprToV2String(args[1])}`;
      case 'div': return `${v1ExprToV2String(args[0])} / ${v1ExprToV2String(args[1])}`;
      case 'clamp':
        return args.length === 1
          ? `clamp(${v1ExprToV2String(args[0])}, 0, 1)`
          : `clamp(${args.map(v1ExprToV2String).join(', ')})`;
      case 'min':
      case 'max':
      case 'atan2':
      case 'abs':
      case 'sin':
      case 'cos':
      case 'tan':
      case 'rad':
      case 'deg':
        return `${op}(${args.map(v1ExprToV2String).join(', ')})`;
      default:
        throw new Error('不支援的 v1 運算子：' + op);
    }
  }

  function buildV1EventActions(evt, ch) {
    const actions = [];
    if (!evt) return actions;
    if (Number.isInteger(evt.note) && evt.voice !== 'off') {
      actions.push({
        type: 'midi_note',
        channel: ch,
        note: evt.note,
        chord: Array.isArray(evt.chord) ? evt.chord.slice() : [],
        velocity: evt.velocity ?? 100,
        durationMs: evt.duration ?? 390
      });
    }
    actions.push({
      type: 'osc_msg',
      address: '/motion/1/fire',
      args: [evt.x ?? 0.5, evt.y ?? 0.5, evt.force ?? 1, evt.note ?? 60]
    });
    actions.push({
      type: 'audio_cue',
      cue: evt.voice || 'glass',
      voice: evt.voice || 'glass',
      visual: evt.visual || 'fireworks',
      note: evt.note,
      chord: Array.isArray(evt.chord) ? evt.chord.slice() : [],
      velocity: evt.velocity ?? 100,
      durationMs: evt.duration ?? 390,
      x: evt.x ?? 0.5,
      y: evt.y ?? 0.5,
      force: evt.force ?? 1
    });
    return actions;
  }

  function importV1Recipe(v1Score) {
    if (!isPlainObject(v1Score) || v1Score.v !== 1) {
      throw new Error('importV1Recipe 僅接受 v === 1 的 Motion 舊版配方');
    }
    assertSafeJsonTree(v1Score, 'v1');
    const ch = Number.isInteger(v1Score.channel) ? v1Score.channel : 1;
    const zones = [];
    const baseSteps = [];
    const exitMargin = finite(v1Score.exitMargin) ? v1Score.exitMargin : 0;
    const maxGapMs = finite(v1Score.maxGap) ? v1Score.maxGap : 145;
    const releaseMs = finite(v1Score.release) ? v1Score.release : 85;
    const cooldownMs = finite(v1Score.cooldown) ? v1Score.cooldown : 700;
    const dropGraceMs = Math.min(45, maxGapMs);

    const steps = Array.isArray(v1Score.steps) ? v1Score.steps : [];
    for (let si = 0; si < steps.length; si++) {
      const st = steps[si];
      const conds = [];
      const all = Array.isArray(st.all) ? st.all : [];
      for (let ci = 0; ci < all.length; ci++) {
        const c = all[ci];
        if (c.point) {
          const safePt = String(c.point).replace(/[^A-Za-z0-9_]/g, '_');
          const zId = `${st.id}_z${ci}_${safePt}`;
          zones.push({
            id: zId,
            name: `${st.name || st.id} · ${c.point}`,
            shape: 'ellipse',
            x: c.x,
            y: c.y,
            rx: c.rx,
            ry: c.ry,
            rotate: c.rotate ?? 0,
            targets: [c.point],
            exitMargin
          });
          conds.push(['inZone', c.point, zId]);
        } else {
          const v2e = v1ExprToV2Expr(c.expr);
          conds.push(['and', ['gte', v2e, c.min], ['lte', v2e, c.max]]);
        }
      }
      baseSteps.push({
        id: st.id,
        name: st.name || st.id,
        when: conds.length === 0 ? true : (conds.length === 1 ? conds[0] : ['and', ...conds]),
        dwellMs: finite(st.hold) ? st.hold : 0,
        dropGraceMs,
        releaseMs,
        windowMs: finite(st.window) ? st.window : 3000
      });
    }

    const sequences = [];
    if (v1Score.fork && Array.isArray(v1Score.fork.cases) && baseSteps.length > 0) {
      const forkExpr = v1ExprToV2Expr(v1Score.fork.expr);
      for (const fc of v1Score.fork.cases) {
        const branchSteps = structuredClone(baseSteps);
        const last = branchSteps[branchSteps.length - 1];
        last.when = ['and', last.when, ['gte', forkExpr, fc.min], ['lte', forkExpr, fc.max]];
        const mergedEvent = { ...(v1Score.event || {}), ...(fc.event || {}) };
        sequences.push({
          id: `${v1Score.id}_${fc.id}`,
          name: `${v1Score.displayName || v1Score.id} (${fc.id})`,
          maxGapMs,
          cooldownMs,
          steps: branchSteps,
          onComplete: buildV1EventActions(mergedEvent, ch)
        });
      }
    } else {
      sequences.push({
        id: v1Score.id,
        name: v1Score.displayName || v1Score.id,
        maxGapMs,
        cooldownMs,
        steps: baseSteps,
        onComplete: buildV1EventActions(v1Score.event, ch)
      });
    }

    const routes = (Array.isArray(v1Score.maps) ? v1Score.maps : []).map(m => {
      const smooth = finite(m.smooth) ? m.smooth : 0;
      return {
        id: m.id,
        name: m.id,
        enabled: true,
        source: v1ExprToV2Expr(m.expr),
        gate: null,
        whenGatedOff: 'zero',
        inMin: 0,
        inMax: 1,
        deadzone: 0,
        curve: 'linear',
        invert: false,
        outMin: 0,
        outMax: 1,
        attackMs: finite(m.attack) ? m.attack : smooth,
        releaseMs: finite(m.release) ? m.release : smooth,
        target: {
          type: 'midi_cc',
          channel: m.channel ?? ch,
          cc: m.cc,
          bits: m.bits ?? 7
        }
      };
    });

    const v2 = {
      v: 2,
      id: v1Score.id,
      name: v1Score.displayName || v1Score.id,
      defaultChannel: ch,
      bus: {
        minConfidence: finite(v1Score.minConfidence) ? v1Score.minConfidence : 0.45
      },
      zones,
      rules: [],
      sequences,
      physics: {
        world: {
          gravity: 0.85,
          gravityExpr: null,
          airDrag: 0.08,
          wallRestitution: 0.86,
          bounds: { x0: 0.02, y0: 0.04, x1: 0.98, y1: 0.96 }
        },
        objects: []
      },
      routes,
      legacyMeta: {
        importedFromV1: true,
        sourcePoint: v1Score.source || 'body.rightWrist'
      }
    };

    return v2;
  }

  function exprMentionsPhysics(exprInput, objZoneIds) {
    if (!exprInput) return false;
    const text = typeof exprInput === 'string' ? exprInput : JSON.stringify(exprInput);
    if (/\bobj\./.test(text) || /obj:/.test(text) || /anyObject/.test(text)) return true;
    for (const zid of objZoneIds) {
      if (text.includes(`'${zid}'`) || text.includes(`"${zid}"`) || text.includes(`zone.${zid}.`)) {
        return true;
      }
    }
    return false;
  }

  function syncStatesToSnapshotAndBus(bus, snapshot, statesObj) {
    if (!statesObj || typeof statesObj !== 'object') return;
    for (const [k, v] of Object.entries(statesObj)) {
      snapshot.states[k] = v;
      snapshot.signals['state.' + k] = typeof v === 'boolean' ? (v ? 1 : 0) : (finite(Number(v)) ? Number(v) : 0);
      if (bus && typeof bus.setState === 'function') {
        bus.setState(k, v);
      }
    }
  }

  function zonesToObject(zones) {
    if (!zones || typeof zones.getStates !== 'function') return {};
    const m = zones.getStates();
    if (m instanceof Map) {
      const out = Object.create(null);
      for (const [k, v] of m.entries()) out[k] = v;
      return out;
    }
    return m || {};
  }

  class MotionRuntime {
    constructor(project = {}) {
      const SignalBus = resolveDep('MotionSignalBus', './signal-bus.js');
      const Zones = resolveDep('MotionZones', './zones.js');
      const Logic = resolveDep('MotionLogic', './logic.js');
      const Physics = resolveDep('MotionPhysics', './physics.js');
      const Patchbay = resolveDep('MotionPatchbay', './patchbay.js');

      if (!SignalBus || !Zones || !Logic || !Physics || !Patchbay) {
        const missing = [
          !SignalBus && 'MotionSignalBus (signal-bus.js)',
          !Zones && 'MotionZones (zones.js)',
          !Logic && 'MotionLogic (logic.js)',
          !Physics && 'MotionPhysics (physics.js)',
          !Patchbay && 'MotionPatchbay (patchbay.js)'
        ].filter(Boolean);
        throw new Error('MotionRuntime 缺少相依模組：' + missing.join(', '));
      }

      this.project = structuredClone(project);
      resolveDep('MotionStandards', './standards.js');
      const defaultChannel = this.project.defaultChannel ?? this.project.channel ?? 1;

      this.bus = new SignalBus(this.project.bus || {});
      this.zones = new Zones(this.project.zones || []);
      this.physics = new Physics(this.project.physics || {});
      this.patchbay = new Patchbay({
        routes: this.project.routes || [],
        defaultChannel,
        zones: this.zones
      });

      const objZoneIds = new Set();
      for (const z of (this.project.zones || [])) {
        if (Array.isArray(z.targets) && z.targets.some(t => t === 'anyObject' || String(t).startsWith('obj:'))) {
          objZoneIds.add(z.id);
        }
      }

      const mainRules = [], objRules = [];
      for (const r of (this.project.rules || [])) {
        if (exprMentionsPhysics(r.when, objZoneIds) || exprMentionsPhysics(r.require, objZoneIds)) {
          objRules.push(r);
        } else {
          mainRules.push(r);
        }
      }

      const mainSeqs = [], objSeqs = [];
      for (const s of (this.project.sequences || [])) {
        const hasObj = exprMentionsPhysics(s.require, objZoneIds)
          || (Array.isArray(s.steps) && s.steps.some(st => exprMentionsPhysics(st.when, objZoneIds)));
        if (hasObj) {
          objSeqs.push(s);
        } else {
          mainSeqs.push(s);
        }
      }

      this.logic = new Logic({ rules: mainRules, sequences: mainSeqs });
      this._objLogic = (objRules.length > 0 || objSeqs.length > 0)
        ? new Logic({ rules: objRules, sequences: objSeqs })
        : null;
      this._ruleOrder = (this.project.rules || []).map(r => r.id);
      this._seqOrder = (this.project.sequences || []).map(s => s.id);
      this._lastMs = null;
      this._lastSnapshot = null;
    }

    reset() {
      this.bus.reset();
      if (typeof this.zones.reset === 'function') this.zones.reset();
      if (typeof this.logic.reset === 'function') this.logic.reset();
      if (this._objLogic && typeof this._objLogic.reset === 'function') this._objLogic.reset();
      this.physics.reset();
      this.patchbay.reset();
      this._lastMs = null;
      this._lastSnapshot = null;
    }

    ingestCamera(frame) {
      return this.bus.ingestCamera(frame);
    }

    ingestMidi(msg) {
      return this.bus.ingestMidi(msg);
    }

    ingestOsc(msg) {
      return this.bus.ingestOsc(msg);
    }

    ingestTuio(msg) {
      return this.bus.ingestTuio(msg);
    }

    ingestMidi2Ump(words, tMs) {
      return this.bus.ingestMidi2Ump(words, tMs);
    }

    getOscQueryHostInfo(opts) {
      const std = resolveDep('MotionStandards', './standards.js');
      return std?.OSCQuery?.buildHostInfo ? std.OSCQuery.buildHostInfo(opts) : null;
    }

    getOscQueryTree(opts) {
      const std = resolveDep('MotionStandards', './standards.js');
      return std?.OSCQuery?.buildTree ? std.OSCQuery.buildTree(this, opts) : null;
    }

    queryOscQuery(reqPath = '/', queryStr = '', opts = {}) {
      const std = resolveDep('MotionStandards', './standards.js');
      if (!std?.OSCQuery?.query) return { status: 404, body: { error: 'OSCQuery unavailable' } };
      return std.OSCQuery.query(this.getOscQueryTree(opts), this.getOscQueryHostInfo(opts), reqPath, queryStr);
    }

    setSignal(key, value, conf = 1) {
      return this.bus.setSignal(key, value, conf);
    }

    setState(key, value) {
      return this.bus.setState(key, value);
    }

    getSnapshot() {
      return this._lastSnapshot || this.bus.snapshot();
    }

    flushAll() {
      return this.patchbay.flushAll();
    }

    step(nowMs, opts = {}) {
      const t = finite(nowMs) ? nowMs : (this._lastMs === null ? 0 : this._lastMs + 16.6667);
      const dtMs = this._lastMs === null ? null : Math.max(0, t - this._lastMs);
      const dtSec = dtMs === null ? 0 : Math.min(0.1, dtMs / 1000);
      this._lastMs = t;

      const suppressed = Boolean(opts?.suppressed);

      // 1. Snapshot Signal Bus
      const snapshot = this.bus.snapshot();
      if (!snapshot.signals) snapshot.signals = {};
      if (!snapshot.points) snapshot.points = {};
      if (!snapshot.states) snapshot.states = {};
      snapshot.t = finite(snapshot.t) ? Math.max(snapshot.t, t) : t;
      snapshot.aspect = finite(snapshot.aspect) ? snapshot.aspect : 16 / 9;

      // 2. First Zones Update (hands & external points)
      this.zones.update(snapshot);

      // 3. Pre-Physics Logic Update (gates, latches, hand sequences)
      const res1 = this.logic.update(snapshot, this.zones) || { states: {}, actions: [], ruleStates: [], seqStates: [] };
      syncStatesToSnapshotAndBus(this.bus, snapshot, res1.states);
      const actions1 = Array.isArray(res1.actions) ? res1.actions : [];
      for (const act of actions1) {
        if (act && act.type === 'set_state' && typeof act.key === 'string') {
          syncStatesToSnapshotAndBus(this.bus, snapshot, { [act.key]: act.value });
        }
      }

      // 4. Physics Step (substeps, grab/orbit/paddle/bow, obj.* telemetry)
      const physicsRes = this.physics.step(dtSec, snapshot, actions1, this.zones);

      // 5. Post-Physics Zones Update & Object-Triggered Logic Update
      let res2 = null;
      if (this.physics.objects.length > 0) {
        this.zones.update(snapshot);
        if (this._objLogic) {
          res2 = this._objLogic.update(snapshot, this.zones) || { states: {}, actions: [], ruleStates: [], seqStates: [] };
          syncStatesToSnapshotAndBus(this.bus, snapshot, res2.states);
          for (const act of (res2.actions || [])) {
            if (!act) continue;
            if (act.type === 'set_state' && typeof act.key === 'string') {
              syncStatesToSnapshotAndBus(this.bus, snapshot, { [act.key]: act.value });
            } else if (act.type === 'apply_impulse' || act.type === 'applyImpulse') {
              this.physics.applyImpulse(act);
            } else if (act.type === 'spawn_arrow' || act.type === 'spawnArrow') {
              this.physics.spawnArrow({ ...act, aspect: snapshot.aspect });
            } else if (act.type === 'reset_physics' || act.type === 'resetPhysics') {
              this.physics.resetPhysics(act.targetId || act.id);
            }
          }
        }
      }

      // Merge logic results preserving project order
      const allActions = [...actions1, ...(res2?.actions || [])];
      const combinedStates = { ...snapshot.states, ...(res1.states || {}), ...(res2?.states || {}) };
      const ruleMap = new Map();
      for (const rs of [...(res1.ruleStates || []), ...(res2?.ruleStates || [])]) {
        if (rs && rs.id) ruleMap.set(rs.id, rs);
      }
      const seqMap = new Map();
      for (const ss of [...(res1.seqStates || []), ...(res2?.seqStates || [])]) {
        if (ss && ss.id) seqMap.set(ss.id, ss);
      }
      const logicSummary = {
        states: combinedStates,
        actions: allActions,
        ruleStates: this._ruleOrder.map(id => ruleMap.get(id)).filter(Boolean),
        seqStates: this._seqOrder.map(id => seqMap.get(id)).filter(Boolean)
      };

      // 6. Patchbay Update (Path A modulation & discrete action dispatch)
      const patchbayRes = this.patchbay.update(snapshot, dtMs, allActions, suppressed, this.zones);

      // Apply paramWrites & stateWrites back to physics / bus
      if (!suppressed) {
        for (const [path, val] of Object.entries(patchbayRes.paramWrites || {})) {
          if (path.startsWith('state.')) {
            this.bus.setState(path.slice(6), val);
          } else {
            this.physics.setParam(path, val);
          }
        }
        if (Object.keys(patchbayRes.stateWrites || {}).length > 0) {
          syncStatesToSnapshotAndBus(this.bus, snapshot, patchbayRes.stateWrites);
        }
      }

      this._lastSnapshot = snapshot;

      return {
        t,
        dtMs: dtMs ?? 0,
        snapshot,
        zones: zonesToObject(this.zones),
        logic: logicSummary,
        physics: physicsRes,
        patchbay: patchbayRes,
        midi: patchbayRes.midi,
        midi2: patchbayRes.midi2 || [],
        osc: patchbayRes.osc,
        audioCues: patchbayRes.audioCues,
        routeValues: patchbayRes.routeValues,
        suppressed
      };
    }
  }

  MotionRuntime.validateProject = validateProject;
  MotionRuntime.importV1Recipe = importV1Recipe;
  MotionRuntime.v1ExprToV2String = v1ExprToV2String;
  return MotionRuntime;
});
