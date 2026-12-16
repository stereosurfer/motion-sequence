// Motion Sequence 2.0 — Layer 1A: Safe Expression Engine (Infix String + JSON Prefix)
// UMD dual-compatible (WKWebView / browser / Node.js). Tokenizer + Recursive-Descent AST, zero eval.
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.MotionExpr = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MAX_DEPTH = 32;
  const FORBIDDEN_SEGMENTS = new Set([
    '__proto__', 'constructor', 'prototype',
    '__defineGetter__', '__defineSetter__', '__lookupGetter__', '__lookupSetter__'
  ]);
  const FORBIDDEN_IDENTS = new Set([
    'eval', 'Function', 'globalThis', 'window', 'self', 'process',
    'require', 'module', 'exports', 'this', 'new', 'delete', 'typeof', 'void'
  ]);

  const CONSTANTS = {
    PI: Math.PI,
    TAU: Math.PI * 2,
    true: true,
    false: false
  };

  const clampFn = (v, lo = 0, hi = 1) => (v < lo ? lo : (v > hi ? hi : v));

  const MATH_FUNCS = {
    sin: { minArgs: 1, maxArgs: 1, fn: Math.sin },
    cos: { minArgs: 1, maxArgs: 1, fn: Math.cos },
    tan: { minArgs: 1, maxArgs: 1, fn: Math.tan },
    asin: { minArgs: 1, maxArgs: 1, fn: Math.asin },
    acos: { minArgs: 1, maxArgs: 1, fn: Math.acos },
    atan2: { minArgs: 2, maxArgs: 2, fn: Math.atan2 },
    hypot: { minArgs: 2, maxArgs: 8, fn: (...a) => Math.hypot(...a) },
    sqrt: { minArgs: 1, maxArgs: 1, fn: Math.sqrt },
    abs: { minArgs: 1, maxArgs: 1, fn: Math.abs },
    min: { minArgs: 1, maxArgs: 16, fn: (...a) => Math.min(...a) },
    max: { minArgs: 1, maxArgs: 16, fn: (...a) => Math.max(...a) },
    pow: { minArgs: 2, maxArgs: 2, fn: Math.pow },
    rad: { minArgs: 1, maxArgs: 1, fn: d => d * Math.PI / 180 },
    deg: { minArgs: 1, maxArgs: 1, fn: r => r * 180 / Math.PI },
    clamp: { minArgs: 1, maxArgs: 3, fn: (v, lo = 0, hi = 1) => clampFn(v, lo, hi) },
    lerp: { minArgs: 3, maxArgs: 3, fn: (a, b, t) => a + (b - a) * t },
    smoothstep: {
      minArgs: 3, maxArgs: 3,
      fn: (e0, e1, x) => {
        if (e0 === e1) return x >= e1 ? 1 : 0;
        const t = clampFn((x - e0) / (e1 - e0), 0, 1);
        return t * t * (3 - 2 * t);
      }
    },
    map: {
      minArgs: 5, maxArgs: 5,
      fn: (v, a, b, c, d) => (a === b ? NaN : c + (d - c) * ((v - a) / (b - a)))
    }
  };

  const GEOM_FUNCS = {
    x: 1,
    y: 1,
    dist: 2,
    distance: 2,
    bearing: 2,
    angle: 3,
    area: 3
  };

  const SPECIAL_FUNCS = new Set(['if', 'inZone', 'zoneU', 'zoneV', 'sig', 'state']);

  const PREFIX_BINOPS = {
    add: '+', sub: '-', mul: '*', div: '/', mod: '%', pow: '^',
    gt: '>', gte: '>=', lt: '<', lte: '<=', eq: '==', neq: '!='
  };

  function checkSafeName(name) {
    if (typeof name !== 'string' || !name) {
      throw new Error('識別碼或名稱不可為空');
    }
    if (FORBIDDEN_IDENTS.has(name) || FORBIDDEN_SEGMENTS.has(name)) {
      throw new Error(`禁止使用不安全的識別碼: ${name}`);
    }
    const parts = name.split(/[./]/);
    for (let i = 0; i < parts.length; i++) {
      if (FORBIDDEN_SEGMENTS.has(parts[i])) {
        throw new Error(`禁止存取原型相關屬性: ${name}`);
      }
    }
  }

  function isIdentStart(ch) {
    return (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || ch === '_';
  }

  function isIdentBody(ch) {
    return isIdentStart(ch) || (ch >= '0' && ch <= '9');
  }

  function isDigit(ch) {
    return ch >= '0' && ch <= '9';
  }

  function tokenize(src) {
    const tokens = [];
    let i = 0;
    const len = src.length;

    while (i < len) {
      const ch = src[i];
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
        i++;
        continue;
      }

      // Number literal: digits or leading '.' followed by digit
      if (isDigit(ch) || (ch === '.' && i + 1 < len && isDigit(src[i + 1]))) {
        const start = i;
        while (i < len && isDigit(src[i])) i++;
        if (i < len && src[i] === '.') {
          i++;
          while (i < len && isDigit(src[i])) i++;
        }
        if (i < len && (src[i] === 'e' || src[i] === 'E')) {
          i++;
          if (i < len && (src[i] === '+' || src[i] === '-')) i++;
          if (i >= len || !isDigit(src[i])) {
            throw new Error(`數字科學記號格式錯誤: ${src.slice(start, i + 1)}`);
          }
          while (i < len && isDigit(src[i])) i++;
        }
        const num = Number(src.slice(start, i));
        if (!Number.isFinite(num)) throw new Error(`數值超出有限範圍: ${src.slice(start, i)}`);
        tokens.push({ type: 'NUM', value: num });
        continue;
      }

      // String literal ('...' or "...")
      if (ch === "'" || ch === '"') {
        const quote = ch;
        i++;
        let str = '';
        let closed = false;
        while (i < len) {
          const c = src[i];
          if (c === '\\') {
            i++;
            if (i >= len) throw new Error('字串逸出字元未完成');
            const esc = src[i++];
            str += esc === 'n' ? '\n' : (esc === 't' ? '\t' : esc);
          } else if (c === quote) {
            i++;
            closed = true;
            break;
          } else {
            str += c;
            i++;
          }
        }
        if (!closed) throw new Error('字串常數缺少結尾引號');
        tokens.push({ type: 'STR', value: str });
        continue;
      }

      // Identifier (supports dots and OSC './path' segments like 'osc./xy1.0')
      if (isIdentStart(ch)) {
        const start = i;
        while (i < len && isIdentBody(src[i])) i++;
        let oscMode = false;
        while (i < len) {
          if (src[i] === '.') {
            if (i + 1 < len && src[i + 1] === '/') {
              oscMode = true;
              i += 2;
              while (i < len && (isIdentBody(src[i]) || src[i] === '/')) i++;
              continue;
            }
            if (i + 1 < len && isIdentBody(src[i + 1])) {
              oscMode = false;
              i++;
              while (i < len && isIdentBody(src[i])) i++;
              continue;
            }
            throw new Error(`識別碼格式錯誤（結尾不可為點）: ${src.slice(start, i + 1)}`);
          } else if (oscMode && src[i] === '/') {
            if (i + 1 < len && isIdentBody(src[i + 1])) {
              i++;
              while (i < len && (isIdentBody(src[i]) || src[i] === '/')) i++;
              continue;
            }
            break;
          } else {
            break;
          }
        }
        const ident = src.slice(start, i);
        checkSafeName(ident);
        if (Object.hasOwn(CONSTANTS, ident)) {
          const val = CONSTANTS[ident];
          tokens.push({ type: typeof val === 'boolean' ? 'BOOL' : 'NUM', value: val });
        } else {
          tokens.push({ type: 'IDENT', value: ident });
        }
        continue;
      }

      // Two-character operators
      const two = src.slice(i, i + 2);
      if (two === '>=' || two === '<=' || two === '==' || two === '!=' || two === '&&' || two === '||') {
        tokens.push({ type: 'OP', value: two });
        i += 2;
        continue;
      }

      if (two === '=>' || two === '++' || two === '--') {
        throw new Error(`不允許的運算子: ${two}`);
      }

      // Single-character operators and punctuation
      if ('+-*/%^><!?:(),'.includes(ch)) {
        tokens.push({ type: ch === '(' || ch === ')' || ch === ',' || ch === '?' || ch === ':' ? ch : 'OP', value: ch });
        i++;
        continue;
      }

      throw new Error(`表達式包含不允許的字元「${ch}」`);
    }

    tokens.push({ type: 'EOF', value: '' });
    return tokens;
  }

  function parseInfix(src) {
    const tokens = tokenize(src);
    if (tokens.length === 1) throw new Error('表達式不可為空');
    let pos = 0;
    const peek = () => tokens[pos];
    const next = () => tokens[pos++];

    function parseTernary(depth) {
      if (depth > MAX_DEPTH) throw new Error('表達式超過最大遞迴深度');
      const cond = parseOr(depth + 1);
      if (peek().type === '?') {
        next();
        const a = parseTernary(depth + 1);
        if (peek().type !== ':') throw new Error('三元條件運算子缺少冒號 ":"');
        next();
        const b = parseTernary(depth + 1);
        return { type: 'Ternary', cond, a, b };
      }
      return cond;
    }

    function parseOr(depth) {
      let left = parseAnd(depth + 1);
      while (peek().type === 'OP' && peek().value === '||') {
        next();
        const right = parseAnd(depth + 1);
        left = { type: 'BinOp', op: '||', left, right };
      }
      return left;
    }

    function parseAnd(depth) {
      let left = parseEquality(depth + 1);
      while (peek().type === 'OP' && peek().value === '&&') {
        next();
        const right = parseEquality(depth + 1);
        left = { type: 'BinOp', op: '&&', left, right };
      }
      return left;
    }

    function parseEquality(depth) {
      let left = parseRel(depth + 1);
      while (peek().type === 'OP' && (peek().value === '==' || peek().value === '!=')) {
        const op = next().value;
        const right = parseRel(depth + 1);
        left = { type: 'BinOp', op, left, right };
      }
      return left;
    }

    function parseRel(depth) {
      let left = parseAdd(depth + 1);
      while (peek().type === 'OP' && ['>', '>=', '<', '<='].includes(peek().value)) {
        const op = next().value;
        const right = parseAdd(depth + 1);
        left = { type: 'BinOp', op, left, right };
      }
      return left;
    }

    function parseAdd(depth) {
      let left = parseMul(depth + 1);
      while (peek().type === 'OP' && (peek().value === '+' || peek().value === '-')) {
        const op = next().value;
        const right = parseMul(depth + 1);
        left = { type: 'BinOp', op, left, right };
      }
      return left;
    }

    function parseMul(depth) {
      let left = parseUnary(depth + 1);
      while (peek().type === 'OP' && (peek().value === '*' || peek().value === '/' || peek().value === '%')) {
        const op = next().value;
        const right = parseUnary(depth + 1);
        left = { type: 'BinOp', op, left, right };
      }
      return left;
    }

    function parseUnary(depth) {
      if (depth > MAX_DEPTH) throw new Error('表達式超過最大遞迴深度');
      if (peek().type === 'OP' && (peek().value === '!' || peek().value === '-' || peek().value === '+')) {
        const op = next().value;
        const arg = parseUnary(depth + 1);
        if (op === '+') return arg;
        return { type: 'Unary', op, arg };
      }
      return parsePower(depth + 1);
    }

    function parsePower(depth) {
      const base = parsePrimary(depth + 1);
      if (peek().type === 'OP' && peek().value === '^') {
        next();
        const exp = parseUnary(depth + 1);
        return { type: 'BinOp', op: '^', left: base, right: exp };
      }
      return base;
    }

    function parsePrimary(depth) {
      if (depth > MAX_DEPTH) throw new Error('表達式超過最大遞迴深度');
      const tok = peek();
      if (tok.type === 'NUM' || tok.type === 'BOOL') {
        next();
        return { type: 'Lit', value: tok.value };
      }
      if (tok.type === 'STR') {
        next();
        checkSafeName(tok.value);
        return { type: 'Str', value: tok.value };
      }
      if (tok.type === '(') {
        next();
        const inner = parseTernary(depth + 1);
        if (peek().type !== ')') throw new Error('表達式括號未閉合');
        next();
        return inner;
      }
      if (tok.type === 'IDENT') {
        next();
        if (peek().type === '(') {
          next();
          const args = [];
          if (peek().type !== ')') {
            args.push(parseTernary(depth + 1));
            while (peek().type === ',') {
              next();
              args.push(parseTernary(depth + 1));
            }
          }
          if (peek().type !== ')') throw new Error(`函數 ${tok.value} 括號未閉合`);
          next();
          return validateCallNode(tok.value, args);
        }
        return { type: 'Ident', name: tok.value };
      }
      throw new Error(`非預期的記號: ${tok.value || tok.type}`);
    }

    const ast = parseTernary(0);
    if (peek().type !== 'EOF') {
      throw new Error(`表達式結尾有多餘的記號: ${peek().value}`);
    }
    return ast;
  }

  function extractLiteralName(node, fnName) {
    if (node.type === 'Str') {
      checkSafeName(node.value);
      return node.value;
    }
    if (node.type === 'Ident') {
      checkSafeName(node.name);
      return node.name;
    }
    throw new Error(`函數 ${fnName} 的名稱參數必須為字串或識別碼`);
  }

  function validateCallNode(fnName, args) {
    if (fnName === 'if') {
      if (args.length !== 3) throw new Error('函數 if 需要 3 個參數: if(cond, a, b)');
      return { type: 'Ternary', cond: args[0], a: args[1], b: args[2] };
    }
    if (Object.hasOwn(GEOM_FUNCS, fnName)) {
      const expected = GEOM_FUNCS[fnName];
      if (args.length !== expected) {
        throw new Error(`幾何函數 ${fnName} 需要 ${expected} 個參數`);
      }
      return { type: 'Geom', fn: fnName, names: args.map(a => extractLiteralName(a, fnName)) };
    }
    if (fnName === 'inZone') {
      if (args.length !== 2) throw new Error('函數 inZone 需要 2 個參數: inZone(target, zoneId)');
      return { type: 'Zone', fn: 'inZone', target: extractLiteralName(args[0], fnName), zoneId: extractLiteralName(args[1], fnName) };
    }
    if (fnName === 'zoneU' || fnName === 'zoneV') {
      if (args.length === 1) {
        return { type: 'Zone', fn: fnName, target: null, zoneId: extractLiteralName(args[0], fnName) };
      }
      if (args.length === 2) {
        return { type: 'Zone', fn: fnName, target: extractLiteralName(args[0], fnName), zoneId: extractLiteralName(args[1], fnName) };
      }
      throw new Error(`函數 ${fnName} 需要 1 或 2 個參數`);
    }
    if (fnName === 'sig' || fnName === 'state') {
      if (args.length !== 1) throw new Error(`函數 ${fnName} 需要 1 個參數`);
      const name = extractLiteralName(args[0], fnName);
      return fnName === 'state'
        ? { type: 'State', name: name.startsWith('state.') ? name.slice(6) : name }
        : { type: 'Sig', name };
    }
    if (Object.hasOwn(MATH_FUNCS, fnName)) {
      const spec = MATH_FUNCS[fnName];
      if (args.length < spec.minArgs || args.length > spec.maxArgs) {
        throw new Error(`函數 ${fnName} 參數數量錯誤（預期 ${spec.minArgs}..${spec.maxArgs}）`);
      }
      return { type: 'Call', fn: fnName, args };
    }
    if (!SPECIAL_FUNCS.has(fnName)) {
      throw new Error(`未知的函數名稱: ${fnName}`);
    }
    throw new Error(`不支援的函數呼叫: ${fnName}`);
  }

  function parsePrefix(expr, depth = 0) {
    if (depth > MAX_DEPTH) throw new Error('表達式超過最大遞迴深度');
    if (typeof expr === 'number') {
      if (!Number.isFinite(expr)) throw new Error('表達式不可包含非有限數值');
      return { type: 'Lit', value: expr };
    }
    if (typeof expr === 'boolean') {
      return { type: 'Lit', value: expr };
    }
    if (typeof expr === 'string') {
      checkSafeName(expr);
      if (Object.hasOwn(CONSTANTS, expr)) return { type: 'Lit', value: CONSTANTS[expr] };
      return { type: 'Ident', name: expr };
    }
    if (!Array.isArray(expr) || expr.length === 0) {
      throw new Error('JSON 前綴表達式格式錯誤，必須為非空陣列');
    }

    const [op, ...rawArgs] = expr;
    if (typeof op !== 'string' || !op) throw new Error('JSON 前綴表達式運算子無效');
    checkSafeName(op);

    if (Object.hasOwn(GEOM_FUNCS, op)) {
      const expected = GEOM_FUNCS[op];
      if (rawArgs.length !== expected) throw new Error(`幾何函數 ${op} 需要 ${expected} 個點名稱參數`);
      const names = rawArgs.map(a => {
        if (typeof a !== 'string') throw new Error(`幾何函數 ${op} 的點名稱必須為字串`);
        checkSafeName(a);
        return a;
      });
      return { type: 'Geom', fn: op, names };
    }

    if (op === 'inZone' || op === 'zoneU' || op === 'zoneV') {
      if (op === 'inZone' && rawArgs.length !== 2) throw new Error('inZone 需要 2 個參數');
      if ((op === 'zoneU' || op === 'zoneV') && rawArgs.length !== 1 && rawArgs.length !== 2) {
        throw new Error(`${op} 需要 1 或 2 個參數`);
      }
      for (const a of rawArgs) {
        if (typeof a !== 'string') throw new Error(`${op} 參數必須為字串`);
        checkSafeName(a);
      }
      return rawArgs.length === 1
        ? { type: 'Zone', fn: op, target: null, zoneId: rawArgs[0] }
        : { type: 'Zone', fn: op, target: rawArgs[0], zoneId: rawArgs[1] };
    }

    if (op === 'sig' || op === 'state') {
      if (rawArgs.length !== 1 || typeof rawArgs[0] !== 'string') {
        throw new Error(`${op} 需要 1 個字串參數`);
      }
      checkSafeName(rawArgs[0]);
      return op === 'state'
        ? { type: 'State', name: rawArgs[0].startsWith('state.') ? rawArgs[0].slice(6) : rawArgs[0] }
        : { type: 'Sig', name: rawArgs[0] };
    }

    if (op === 'if') {
      if (rawArgs.length !== 3) throw new Error('if 需要 3 個參數');
      return {
        type: 'Ternary',
        cond: parsePrefix(rawArgs[0], depth + 1),
        a: parsePrefix(rawArgs[1], depth + 1),
        b: parsePrefix(rawArgs[2], depth + 1)
      };
    }

    if (op === 'neg' || op === 'not') {
      if (rawArgs.length !== 1) throw new Error(`一元運算 ${op} 需要 1 個參數`);
      return { type: 'Unary', op: op === 'neg' ? '-' : '!', arg: parsePrefix(rawArgs[0], depth + 1) };
    }

    if (op === 'and' || op === 'or') {
      if (rawArgs.length < 2) throw new Error(`邏輯運算 ${op} 至少需要 2 個參數`);
      const sym = op === 'and' ? '&&' : '||';
      let node = parsePrefix(rawArgs[0], depth + 1);
      for (let i = 1; i < rawArgs.length; i++) {
        node = { type: 'BinOp', op: sym, left: node, right: parsePrefix(rawArgs[i], depth + 1) };
      }
      return node;
    }

    if (Object.hasOwn(PREFIX_BINOPS, op)) {
      if (rawArgs.length !== 2) throw new Error(`二元運算 ${op} 需要 2 個參數`);
      return {
        type: 'BinOp',
        op: PREFIX_BINOPS[op],
        left: parsePrefix(rawArgs[0], depth + 1),
        right: parsePrefix(rawArgs[1], depth + 1)
      };
    }

    if (Object.hasOwn(MATH_FUNCS, op)) {
      const spec = MATH_FUNCS[op];
      if (rawArgs.length < spec.minArgs || rawArgs.length > spec.maxArgs) {
        throw new Error(`函數 ${op} 參數數量錯誤`);
      }
      return {
        type: 'Call',
        fn: op,
        args: rawArgs.map(a => parsePrefix(a, depth + 1))
      };
    }

    throw new Error(`未知的 JSON 前綴運算子: ${op}`);
  }

  function parseToAst(exprInput) {
    if (typeof exprInput === 'number') {
      if (!Number.isFinite(exprInput)) throw new Error('表達式數值必須為有限數字');
      return { type: 'Lit', value: exprInput };
    }
    if (typeof exprInput === 'boolean') {
      return { type: 'Lit', value: exprInput };
    }
    if (typeof exprInput === 'string') {
      if (!exprInput.trim()) throw new Error('表達式字串不可為空');
      return parseInfix(exprInput);
    }
    if (Array.isArray(exprInput)) {
      return parsePrefix(exprInput, 0);
    }
    throw new Error('表達式格式錯誤，僅接受字串、數字、布林值或 JSON 前綴陣列');
  }

  function readPoint(ctx, name) {
    const snap = ctx && ctx.snapshot;
    const pts = snap && snap.points;
    if (!pts || !Object.hasOwn(pts, name)) return null;
    const p = pts[name];
    if (!Array.isArray(p) || p.length < 2) return null;
    if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) return null;
    const minConf = Number.isFinite(ctx.minConfidence)
      ? ctx.minConfidence
      : (Number.isFinite(snap.minConfidence) ? snap.minConfidence : 0.45);
    const conf = p.length >= 3 ? p[2] : 1;
    if (!Number.isFinite(conf) || conf < minConf) return null;
    return p;
  }

  function readSignal(ctx, name) {
    const snap = ctx && ctx.snapshot;
    if (!snap) return NaN;
    const sigs = snap.signals;
    if (sigs && Object.hasOwn(sigs, name)) {
      const confMap = snap.confidence;
      if (confMap && Object.hasOwn(confMap, name)) {
        const minConf = Number.isFinite(ctx.minConfidence)
          ? ctx.minConfidence
          : (Number.isFinite(snap.minConfidence) ? snap.minConfidence : 0.45);
        if (confMap[name] < minConf) return NaN;
      }
      const v = sigs[name];
      return Number.isFinite(v) ? v : NaN;
    }
    return NaN;
  }

  function readState(ctx, key) {
    const snap = ctx && ctx.snapshot;
    if (!snap) return 0;
    if (snap.states && Object.hasOwn(snap.states, key)) {
      const v = snap.states[key];
      return Number.isFinite(v) ? v : 0;
    }
    if (snap.signals && Object.hasOwn(snap.signals, 'state.' + key)) {
      const v = snap.signals['state.' + key];
      return Number.isFinite(v) ? v : 0;
    }
    return 0;
  }

  function toNum(v) {
    if (typeof v === 'boolean') return v ? 1 : 0;
    return typeof v === 'number' ? v : NaN;
  }

  function compileAst(node) {
    switch (node.type) {
      case 'Lit': {
        const v = node.value;
        return () => v;
      }
      case 'Str':
        return () => NaN;
      case 'Ident': {
        const name = node.name;
        if (name.startsWith('state.')) {
          const sk = name.slice(6);
          return ctx => readState(ctx, sk);
        }
        return ctx => readSignal(ctx, name);
      }
      case 'Sig': {
        const name = node.name;
        return ctx => readSignal(ctx, name);
      }
      case 'State': {
        const name = node.name;
        return ctx => readState(ctx, name);
      }
      case 'Unary': {
        const fn = compileAst(node.arg);
        if (node.op === '!') return ctx => !fn(ctx);
        return ctx => {
          const v = toNum(fn(ctx));
          return Number.isFinite(v) ? -v : NaN;
        };
      }
      case 'Ternary': {
        const cFn = compileAst(node.cond);
        const aFn = compileAst(node.a);
        const bFn = compileAst(node.b);
        return ctx => (cFn(ctx) ? aFn(ctx) : bFn(ctx));
      }
      case 'Zone': {
        const { fn, target, zoneId } = node;
        if (fn === 'inZone') {
          return ctx => Boolean(ctx && typeof ctx.inZone === 'function' && ctx.inZone(target, zoneId));
        }
        const sigSuffix = fn === 'zoneU' ? '.u' : '.v';
        return ctx => {
          if (target === null) {
            if (ctx && typeof ctx[fn] === 'function') {
              const v = ctx[fn](null, zoneId);
              if (Number.isFinite(v)) return v;
            }
            const s = readSignal(ctx, 'zone.' + zoneId + sigSuffix);
            return Number.isFinite(s) ? s : 0;
          }
          if (!ctx || typeof ctx[fn] !== 'function') return 0;
          const v = ctx[fn](target, zoneId);
          return Number.isFinite(v) ? v : 0;
        };
      }
      case 'Geom': {
        const { fn, names } = node;
        if (fn === 'x' || fn === 'y') {
          const idx = fn === 'x' ? 0 : 1;
          const ptName = names[0];
          return ctx => {
            const p = readPoint(ctx, ptName);
            return p ? p[idx] : NaN;
          };
        }
        if (fn === 'dist' || fn === 'distance' || fn === 'bearing') {
          const [n1, n2] = names;
          const isBearing = fn === 'bearing';
          return ctx => {
            const a = readPoint(ctx, n1);
            const b = readPoint(ctx, n2);
            if (!a || !b) return NaN;
            const aspect = Number.isFinite(ctx?.snapshot?.aspect) ? ctx.snapshot.aspect : 1;
            const dx = (b[0] - a[0]) * aspect;
            const dy = b[1] - a[1];
            const d = Math.hypot(dx, dy);
            if (!isBearing) return d;
            return d < 1e-7 ? NaN : Math.atan2(dy, dx) * 180 / Math.PI;
          };
        }
        if (fn === 'angle') {
          const [n1, n2, n3] = names;
          return ctx => {
            const a = readPoint(ctx, n1);
            const b = readPoint(ctx, n2);
            const c = readPoint(ctx, n3);
            if (!a || !b || !c) return NaN;
            const aspect = Number.isFinite(ctx?.snapshot?.aspect) ? ctx.snapshot.aspect : 1;
            const dx = (b[0] - a[0]) * aspect, dy = b[1] - a[1];
            const ux = (b[0] - c[0]) * aspect, vy = b[1] - c[1];
            if (Math.hypot(dx, dy) < 1e-7 || Math.hypot(ux, vy) < 1e-7) return NaN;
            return Math.atan2(Math.abs(dx * vy - dy * ux), dx * ux + dy * vy) * 180 / Math.PI;
          };
        }
        // area(p1, p2, p3)
        const [n1, n2, n3] = names;
        return ctx => {
          const a = readPoint(ctx, n1);
          const b = readPoint(ctx, n2);
          const c = readPoint(ctx, n3);
          if (!a || !b || !c) return NaN;
          const aspect = Number.isFinite(ctx?.snapshot?.aspect) ? ctx.snapshot.aspect : 1;
          const dx = (b[0] - a[0]) * aspect, dy = b[1] - a[1];
          const ux = (c[0] - a[0]) * aspect, vy = c[1] - a[1];
          return Math.abs(dx * vy - dy * ux) * 0.5;
        };
      }
      case 'Call': {
        const spec = MATH_FUNCS[node.fn];
        const argFns = node.args.map(compileAst);
        return ctx => {
          const vals = new Array(argFns.length);
          for (let i = 0; i < argFns.length; i++) {
            const v = toNum(argFns[i](ctx));
            if (!Number.isFinite(v)) return NaN;
            vals[i] = v;
          }
          const out = spec.fn(...vals);
          return Number.isFinite(out) ? out : NaN;
        };
      }
      case 'BinOp': {
        const lFn = compileAst(node.left);
        const rFn = compileAst(node.right);
        const op = node.op;
        if (op === '&&') return ctx => Boolean(lFn(ctx)) && Boolean(rFn(ctx));
        if (op === '||') return ctx => Boolean(lFn(ctx)) || Boolean(rFn(ctx));
        if (op === '==' || op === '!=') {
          const isEq = op === '==';
          return ctx => {
            const a = toNum(lFn(ctx));
            const b = toNum(rFn(ctx));
            if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
            return isEq ? a === b : a !== b;
          };
        }
        if (op === '>' || op === '>=' || op === '<' || op === '<=') {
          return ctx => {
            const a = toNum(lFn(ctx));
            const b = toNum(rFn(ctx));
            if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
            if (op === '>') return a > b;
            if (op === '>=') return a >= b;
            if (op === '<') return a < b;
            return a <= b;
          };
        }
        return ctx => {
          const a = toNum(lFn(ctx));
          const b = toNum(rFn(ctx));
          if (!Number.isFinite(a) || !Number.isFinite(b)) return NaN;
          let res = NaN;
          if (op === '+') res = a + b;
          else if (op === '-') res = a - b;
          else if (op === '*') res = a * b;
          else if (op === '/') res = b === 0 ? NaN : a / b;
          else if (op === '%') res = b === 0 ? NaN : a % b;
          else if (op === '^') res = Math.pow(a, b);
          return Number.isFinite(res) ? res : NaN;
        };
      }
      default:
        throw new Error(`不支援的 AST 節點類型: ${node.type}`);
    }
  }

  function validate(exprInput) {
    parseToAst(exprInput);
    return true;
  }

  function compile(exprInput) {
    const ast = parseToAst(exprInput);
    return compileAst(ast);
  }

  const MotionExpr = { compile, validate };
  MotionExpr.MotionExpr = MotionExpr;
  return MotionExpr;
});
