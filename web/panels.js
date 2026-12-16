// Motion Sequence 2.0 — Four Flat Inspector Panels (Path A, Path B, Layer 2 Physics, Multi-Source I/O)
// UMD dual-compatible (WKWebView file://, Browser, Node.js). Zero ES modules.
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MotionPanels = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  const finite = Number.isFinite;
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const tr = (k, vars) => (root.MotionI18n?.t ? root.MotionI18n.t(k, vars) : k);
  const trItem = (obj) => (root.MotionI18n?.itemName ? root.MotionI18n.itemName(obj?.name, obj?.id || '') : (obj?.name || obj?.id || ''));

  function el(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null) continue;
      if (k === 'className') node.className = v;
      else if (k === 'textContent') node.textContent = v;
      else if (k === 'hidden') node.hidden = Boolean(v);
      else if (k === 'disabled') node.disabled = Boolean(v);
      else if (k === 'dataset') {
        for (const [dk, dv] of Object.entries(v)) node.dataset[dk] = dv;
      } else if (k.startsWith('on') && typeof v === 'function') {
        node.addEventListener(k.slice(2).toLowerCase(), v);
      } else {
        node.setAttribute(k, String(v));
      }
    }
    for (const ch of (Array.isArray(children) ? children : [children])) {
      if (ch === undefined || ch === null) continue;
      node.append(typeof ch === 'string' ? document.createTextNode(ch) : ch);
    }
    return node;
  }

  function findNextFreeCC(routes, channel = 1, bits = 7) {
    const occupied = new Set();
    for (const r of (routes || [])) {
      const t = r?.target;
      if (!t || t.type !== 'midi_cc') continue;
      const rCh = t.channel ?? channel;
      if (rCh !== channel) continue;
      occupied.add(t.cc);
      if ((t.bits ?? 7) === 14) occupied.add(t.cc + 32);
    }
    const preferred = [1, 11, 74, 71, 10, 72, 73, 75, 21, 22, 23, 24, 16, 17, 18, 19];
    if (bits === 14) {
      for (const c of preferred) {
        if (c <= 31 && !occupied.has(c) && !occupied.has(c + 32)) return c;
      }
      for (let c = 1; c <= 31; c++) {
        if (!occupied.has(c) && !occupied.has(c + 32)) return c;
      }
      return 1;
    }
    for (const c of preferred) {
      if (c >= 0 && c <= 119 && !occupied.has(c)) return c;
    }
    for (let c = 1; c <= 119; c++) {
      if (!occupied.has(c)) return c;
    }
    return 1;
  }

  function formatTargetBadge(target, defaultChannel = 1) {
    if (!target) return '—';
    const ch = target.channel ?? defaultChannel;
    if (target.type === 'midi_cc') {
      if (target.bits === 32) return `CH${ch} 32b UMP CC${target.cc}`;
      if (target.bits === 14) return `CH${ch} 14b CC${target.cc}/${target.cc + 32}`;
      return `CH${ch} CC${target.cc}`;
    }
    if (target.type === 'midi_pb') return `CH${ch} PB`;
    if (target.type === 'midi_at') return `CH${ch} AT`;
    if (target.type === 'osc') return `OSC ${target.address}`;
    if (target.type === 'param') return `Param ${target.paramPath}`;
    return target.type;
  }

  function formatRouteValue(val, target) {
    if (!finite(val)) return '0';
    if (!target) return val.toFixed(2);
    if (target.type === 'midi_cc') {
      if (target.bits === 32) return clamp(val, 0, 1).toFixed(4);
      return target.bits === 14
        ? String(Math.round(clamp(val, 0, 1) * 16383))
        : String(Math.round(clamp(val, 0, 1) * 127));
    }
    if (target.type === 'midi_pb') return String(Math.round(clamp(val, 0, 1) * 16383));
    if (target.type === 'midi_at') return String(Math.round(clamp(val, 0, 1) * 127));
    return val.toFixed(2);
  }

  function shapeLabel(shape) {
    const key = {
      circle: 'panel.shape.circle',
      ellipse: 'panel.shape.ellipse',
      rect: 'panel.shape.rect',
      strip: 'panel.shape.strip',
      polygon: 'panel.shape.polygon'
    }[shape];
    return key ? tr(key) : shape;
  }

  function objTypeLabel(type) {
    const key = {
      ball: 'panel.phy.ball',
      paddle: 'panel.phy.paddle',
      string: 'panel.phy.string',
      arrow: 'panel.phy.arrow'
    }[type];
    return key ? tr(key) : type;
  }

  function phaseLabel(phase) {
    const key = {
      idle: 'panel.phase.idle',
      dwell: 'panel.phase.dwell',
      active: 'panel.phase.active',
      latched: 'panel.phase.latched',
      releasing: 'panel.phase.releasing',
      release: 'panel.phase.release',
      cooldown: 'panel.phase.cooldown',
      blocked: 'panel.phase.blocked',
      seek: 'panel.phase.seek',
      step: 'panel.phase.step',
      fire: 'panel.phase.fire'
    }[phase];
    return key ? tr(key) : tr('panel.phase.idle');
  }

  class StudioPanels {
    constructor(containers, callbacks) {
      this.containers = containers; // { routes, zones_logic, physics, io }
      this.cb = callbacks;
      this.activeTab = 'routes';
      this.expandedRoutes = new Set();
      this.expandedZones = new Set();
      this.expandedObjects = new Set();

      // Quick-add draft states
      this.newRouteDraft = {
        source: "1 - y('R.index')",
        targetType: 'midi_cc',
        cc: 75,
        bits: 7,
        address: '/motion/2/custom',
        paramPath: 'world.gravity'
      };
      this.bindDraft = {
        objId: '',
        prop: 'speed',
        targetType: 'midi_cc',
        address: '/motion/2/physics'
      };
      this.virtualState = {
        pedalLatched: false,
        gateOn: false,
        xyX: 0.50,
        xyY: 0.50,
        gravity: 0.60
      };

      // Live DOM reference caches (avoid rebuilding DOM at 60fps)
      this._routeRefs = new Map();
      this._zoneRefs = new Map();
      this._ruleRefs = new Map();
      this._seqRefs = new Map();
      this._objRefs = new Map();
      this._worldGravityBadge = null;
      this._ioRefs = {};
    }

    setTab(tabId) {
      this.activeTab = tabId;
      for (const [k, node] of Object.entries(this.containers)) {
        if (node) node.hidden = k !== tabId;
      }
    }

    renderAll(state) {
      this._renderRoutesTab(state);
      this._renderZonesLogicTab(state);
      this._renderPhysicsTab(state);
      this._renderIOTab(state);
      this.updateLive(state);
    }

    // ==================== TAB 1: PATH A ROUTES ====================
    _renderRoutesTab(state) {
      const rootEl = this.containers.routes;
      if (!rootEl) return;
      this._routeRefs.clear();
      const proj = state.project || { routes: [], defaultChannel: 1 };
      const routes = proj.routes || [];
      const defCh = proj.defaultChannel ?? 1;

      // Keep newRouteDraft CC collision-free
      this.newRouteDraft.cc = findNextFreeCC(routes, defCh, this.newRouteDraft.bits);

      let validationMsg = '';
      let conflictRows = new Set();
      if (root.MotionPatchbay?.validateRoutes) {
        try {
          root.MotionPatchbay.validateRoutes(routes, defCh);
        } catch (err) {
          validationMsg = err.message || '路由設定錯誤';
          if (Array.isArray(err.rows)) {
            for (const idx of err.rows) conflictRows.add(idx);
          }
        }
      }

      const head = el('div', { className: 'sectionHead' }, [
        el('span', { className: 'sectionTitle', textContent: tr('panel.routes.title', { n: routes.length }) }),
        el('div', { className: 'inlineRow' }, [
          el('span', { className: 'badge amber', textContent: tr('panel.routes.defCh', { ch: String(defCh).padStart(2, '0') }) }),
          el('button', {
            type: 'button',
            className: 'miniBtn',
            textContent: 'CH-',
            onclick: () => this.cb.onSetDefaultChannel(Math.max(1, defCh - 1))
          }),
          el('button', {
            type: 'button',
            className: 'miniBtn',
            textContent: 'CH+',
            onclick: () => this.cb.onSetDefaultChannel(Math.min(16, defCh + 1))
          })
        ])
      ]);

      const errBanner = validationMsg
        ? el('div', { className: 'errLine', textContent: '⚠ ' + validationMsg })
        : null;

      const list = el('div', { className: 'cardList' });
      if (routes.length === 0) {
        list.append(el('div', { className: 'modCard', textContent: tr('panel.routes.empty') }));
      }

      routes.forEach((r, idx) => {
        const expanded = this.expandedRoutes.has(r.id);
        const isEnabled = r.enabled !== false;
        const isConflict = conflictRows.has(idx);
        const targetBadge = formatTargetBadge(r.target, defCh);

        const card = el('div', {
          className: `modCard${isConflict ? ' conflict' : ''}`,
          dataset: { routeId: r.id }
        });

        const gateLamp = el('span', { className: 'lamp' });
        const gateText = el('span', {
          className: 'badge',
          textContent: r.gate ? `Gate: ${r.gate}` : tr('panel.routes.alwaysOn')
        });

        const btnExpand = el('button', {
          type: 'button',
          className: 'miniBtn',
          textContent: expanded ? '▾' : '▸',
          onclick: () => {
            if (expanded) this.expandedRoutes.delete(r.id);
            else this.expandedRoutes.add(r.id);
            this._renderRoutesTab(state);
          }
        });

        const btnEnable = el('button', {
          type: 'button',
          className: `miniBtn${isEnabled ? ' active' : ''}`,
          textContent: isEnabled ? tr('panel.routes.enabled') : tr('panel.routes.disabled'),
          onclick: () => this.cb.onUpdateRoute(r.id, { enabled: !isEnabled })
        });

        const gatedMode = r.whenGatedOff || 'zero';
        const btnHold = el('button', {
          type: 'button',
          className: `miniBtn${gatedMode === 'hold' ? ' active' : ''}`,
          textContent: gatedMode === 'hold' ? tr('panel.routes.hold') : tr('panel.routes.zero'),
          onclick: () => this.cb.onUpdateRoute(r.id, { whenGatedOff: gatedMode === 'hold' ? 'zero' : 'hold' })
        });

        const btnLearn = el('button', {
          type: 'button',
          className: 'miniBtn',
          textContent: tr('panel.routes.learn'),
          disabled: !r.target?.type?.startsWith('midi_'),
          onclick: () => this.cb.onTestRoute(r)
        });

        const btnDel = el('button', {
          type: 'button',
          className: 'miniBtn dangerBtn',
          textContent: tr('panel.routes.del'),
          onclick: () => this.cb.onDeleteRoute(r.id)
        });

        const meterFill = el('div', { className: 'meterFill' });
        const readout = el('span', { className: 'meterReadout', textContent: '0' });

        card.append(
          el('div', { className: 'cardHead' }, [
            el('div', { className: 'cardTitleWrap' }, [
              btnExpand,
              el('span', { className: 'cardName', textContent: trItem(r), title: trItem(r) }),
              el('span', { className: 'badge amber', textContent: targetBadge })
            ]),
            el('div', { className: 'inlineRow' }, [btnEnable, btnHold, btnLearn, btnDel])
          ]),
          el('div', { className: 'cardSub' }, [
            el('span', { className: 'monoMuted', textContent: `${tr('panel.routes.srcPrefix')}${typeof r.source === 'string' ? r.source : JSON.stringify(r.source)}` }),
            el('span', { className: 'inlineRow' }, [gateLamp, gateText])
          ]),
          el('div', { className: 'meterRow' }, [
            el('div', { className: 'meterTrack' }, meterFill),
            readout
          ])
        );

        if (expanded) {
          card.append(this._buildRouteEditor(r, defCh));
        }

        this._routeRefs.set(r.id, { card, meterFill, readout, gateLamp, target: r.target, enabled: isEnabled, hasGate: Boolean(r.gate) });
        list.append(card);
      });

      // Bottom Quick Add Route Box
      const addBox = this._buildQuickAddRouteBox(state);

      rootEl.replaceChildren(...[head, errBanner, list, addBox].filter(Boolean));
    }

    _buildRouteEditor(r, defCh) {
      const body = el('div', { className: 'cardBody' });
      const errOut = el('div', { className: 'errLine' });

      const nameIn = el('input', {
        type: 'text',
        value: r.name || r.id,
        onchange: e => this.cb.onUpdateRoute(r.id, { name: e.target.value })
      });
      const srcIn = el('input', {
        type: 'text',
        value: typeof r.source === 'string' ? r.source : JSON.stringify(r.source),
        onchange: e => {
          const val = e.target.value.trim();
          try {
            if (root.MotionExpr?.validate) root.MotionExpr.validate(val);
            errOut.textContent = '';
            this.cb.onUpdateRoute(r.id, { source: val });
          } catch (err) {
            errOut.textContent = err.message;
          }
        }
      });
      const gateIn = el('input', {
        type: 'text',
        value: r.gate || '',
        placeholder: 'state.armA == 1',
        onchange: e => {
          const val = e.target.value.trim();
          try {
            if (val && root.MotionExpr?.validate) root.MotionExpr.validate(val);
            errOut.textContent = '';
            this.cb.onUpdateRoute(r.id, { gate: val || null });
          } catch (err) {
            errOut.textContent = err.message;
          }
        }
      });

      const inMinIn = el('input', {
        type: 'number',
        step: '0.05',
        value: r.inMin ?? 0,
        onchange: e => this.cb.onUpdateRoute(r.id, { inMin: Number(e.target.value) })
      });
      const inMaxIn = el('input', {
        type: 'number',
        step: '0.05',
        value: r.inMax ?? 1,
        onchange: e => this.cb.onUpdateRoute(r.id, { inMax: Number(e.target.value) })
      });
      const atkIn = el('input', {
        type: 'number',
        min: '0',
        step: '2',
        value: r.attackMs ?? 12,
        onchange: e => this.cb.onUpdateRoute(r.id, { attackMs: Math.max(0, Number(e.target.value)) })
      });
      const relIn = el('input', {
        type: 'number',
        min: '0',
        step: '2',
        value: r.releaseMs ?? 20,
        onchange: e => this.cb.onUpdateRoute(r.id, { releaseMs: Math.max(0, Number(e.target.value)) })
      });

      const curves = [
        ['linear', tr('panel.curve.linear')],
        ['exp', tr('panel.curve.exp')],
        ['log', tr('panel.curve.log')],
        ['scurve', tr('panel.curve.scurve')],
        ['step', tr('panel.curve.step')]
      ];
      const curveBar = el('div', { className: 'chipBar' }, curves.map(([cId, cName]) =>
        el('button', {
          type: 'button',
          className: `chipBtn${(r.curve || 'linear') === cId ? ' active' : ''}`,
          textContent: cName,
          onclick: () => this.cb.onUpdateRoute(r.id, { curve: cId })
        })
      ));

      // Target config flat buttons
      const t = r.target || { type: 'midi_cc', channel: defCh, cc: 74, bits: 7 };
      const targetTypes = [
        ['midi_cc', 'MIDI CC'],
        ['midi_pb', 'PitchBend'],
        ['midi_at', 'Aftertouch'],
        ['osc', 'OSC'],
        ['param', 'Param']
      ];
      const tTypeBar = el('div', { className: 'chipBar' }, targetTypes.map(([tid, tname]) =>
        el('button', {
          type: 'button',
          className: `chipBtn${t.type === tid ? ' active' : ''}`,
          textContent: tname,
          onclick: () => {
            if (tid === 'midi_cc') this.cb.onUpdateRoute(r.id, { target: { type: 'midi_cc', channel: t.channel ?? defCh, cc: t.cc ?? 74, bits: t.bits ?? 7 } });
            else if (tid === 'midi_pb') this.cb.onUpdateRoute(r.id, { target: { type: 'midi_pb', channel: t.channel ?? defCh } });
            else if (tid === 'midi_at') this.cb.onUpdateRoute(r.id, { target: { type: 'midi_at', channel: t.channel ?? defCh } });
            else if (tid === 'osc') this.cb.onUpdateRoute(r.id, { target: { type: 'osc', address: t.address || '/motion/2/out' } });
            else this.cb.onUpdateRoute(r.id, { target: { type: 'param', paramPath: t.paramPath || 'world.gravity' } });
          }
        })
      ));

      const targetFields = el('div', { className: 'fieldGrid3' });
      if (t.type === 'midi_cc' || t.type === 'midi_pb' || t.type === 'midi_at') {
        targetFields.append(el('label', { className: 'fieldLabel' }, [tr('panel.routes.chLbl'), el('input', {
          type: 'number', min: '1', max: '16', value: t.channel ?? defCh,
          onchange: e => this.cb.onUpdateRoute(r.id, { target: { ...t, channel: clamp(Math.round(Number(e.target.value)), 1, 16) } })
        })]));
      }
      if (t.type === 'midi_cc') {
        targetFields.append(el('label', { className: 'fieldLabel' }, [tr('panel.routes.ccLbl'), el('input', {
          type: 'number', min: '0', max: (t.bits === 14 ? '31' : '119'), value: t.cc ?? 74,
          onchange: e => this.cb.onUpdateRoute(r.id, { target: { ...t, cc: clamp(Math.round(Number(e.target.value)), 0, t.bits === 14 ? 31 : 119) } })
        })]));
        targetFields.append(el('div', { className: 'fieldLabel' }, [tr('panel.routes.resLbl'), el('div', { className: 'chipBar' }, [
          el('button', { type: 'button', className: `chipBtn${(t.bits ?? 7) === 7 ? ' active' : ''}`, textContent: '7-bit', onclick: () => this.cb.onUpdateRoute(r.id, { target: { ...t, bits: 7 } }) }),
          el('button', { type: 'button', className: `chipBtn${t.bits === 14 ? ' active' : ''}`, textContent: '14-bit', onclick: () => this.cb.onUpdateRoute(r.id, { target: { ...t, cc: Math.min(31, t.cc ?? 1), bits: 14 } }) }),
          el('button', { type: 'button', className: `chipBtn${t.bits === 32 ? ' active' : ''}`, textContent: '32-bit UMP', onclick: () => this.cb.onUpdateRoute(r.id, { target: { ...t, bits: 32 } }) })
        ])]));
      } else if (t.type === 'osc') {
        targetFields.append(el('label', { className: 'fieldLabel' }, [tr('panel.routes.oscLbl'), el('input', {
          type: 'text', value: t.address || '/motion/2/out',
          onchange: e => this.cb.onUpdateRoute(r.id, { target: { ...t, address: e.target.value.trim() } })
        })]));
      } else if (t.type === 'param') {
        targetFields.append(el('label', { className: 'fieldLabel' }, [tr('panel.routes.paramLbl'), el('input', {
          type: 'text', value: t.paramPath || 'world.gravity',
          onchange: e => this.cb.onUpdateRoute(r.id, { target: { ...t, paramPath: e.target.value.trim() } })
        })]));
      }

      body.append(
        el('div', { className: 'fieldGrid' }, [
          el('label', { className: 'fieldLabel' }, [tr('panel.routes.nameLbl'), nameIn]),
          el('label', { className: 'fieldLabel' }, [tr('panel.routes.gateLbl'), gateIn])
        ]),
        el('label', { className: 'fieldLabel' }, [tr('panel.routes.srcLbl'), srcIn]),
        el('div', { className: 'fieldGrid' }, [
          el('label', { className: 'fieldLabel' }, [tr('panel.routes.inMin'), inMinIn]),
          el('label', { className: 'fieldLabel' }, [tr('panel.routes.inMax'), inMaxIn]),
          el('label', { className: 'fieldLabel' }, [tr('panel.routes.atk'), atkIn]),
          el('label', { className: 'fieldLabel' }, [tr('panel.routes.rel'), relIn])
        ]),
        el('div', { className: 'fieldLabel' }, [tr('panel.routes.curve'), curveBar]),
        el('div', { className: 'fieldLabel' }, [tr('panel.routes.targetType'), tTypeBar]),
        targetFields,
        errOut
      );
      return body;
    }

    _buildQuickAddRouteBox(state) {
      const box = el('div', { className: 'quickBox' });
      const d = this.newRouteDraft;
      const proj = state.project || { routes: [], defaultChannel: 1, physics: { objects: [] } };
      const objs = proj.physics?.objects || [];

      const quickSources = [
        ["1 - y('R.index')", 'R.index 1-Y'],
        ["1 - y('L.index')", 'L.index 1-Y'],
        ['L.pinch', 'L.pinch'],
        ['R.pinch', 'R.pinch'],
        ["sig('tuio.x')", 'tuio.x']
      ];
      if (objs[0]) {
        quickSources.push([`obj.${objs[0].id}.speed`, `${objs[0].id}.speed`]);
        quickSources.push([`obj.${objs[0].id}.x`, `${objs[0].id}.x`]);
      }

      const srcInput = el('input', {
        type: 'text',
        value: d.source,
        placeholder: "1 - y('R.index') / obj.ball1.speed",
        oninput: e => { d.source = e.target.value; }
      });

      const srcChips = el('div', { className: 'chipBar' }, quickSources.map(([expr, lbl]) =>
        el('button', {
          type: 'button',
          className: `chipBtn${d.source === expr ? ' active' : ''}`,
          textContent: lbl,
          onclick: () => {
            d.source = expr;
            srcInput.value = expr;
            this._renderRoutesTab(state);
          }
        })
      ));

      const targetOpts = [
        ['midi_cc', 'MIDI CC'],
        ['midi_pb', 'PitchBend'],
        ['midi_at', 'Aftertouch'],
        ['osc', 'OSC'],
        ['param', 'Param obj/world']
      ];
      const tChips = el('div', { className: 'chipBar' }, targetOpts.map(([tid, lbl]) =>
        el('button', {
          type: 'button',
          className: `chipBtn${d.targetType === tid ? ' active' : ''}`,
          textContent: lbl,
          onclick: () => {
            d.targetType = tid;
            this._renderRoutesTab(state);
          }
        })
      ));

      const detailInput = d.targetType === 'midi_cc'
        ? el('input', {
            type: 'number', min: '0', max: '119', value: d.cc, style: 'width: 72px',
            oninput: e => { d.cc = clamp(Math.round(Number(e.target.value)), 0, 119); }
          })
        : (d.targetType === 'osc'
          ? el('input', { type: 'text', value: d.address, oninput: e => { d.address = e.target.value; } })
          : (d.targetType === 'param'
            ? el('input', { type: 'text', value: d.paramPath, oninput: e => { d.paramPath = e.target.value; } })
            : null));

      const errOut = el('div', { className: 'errLine' });

      const addBtn = el('button', {
        type: 'button',
        className: 'miniBtn primaryAction',
        textContent: tr('panel.routes.addBtn'),
        onclick: () => {
          try {
            const src = srcInput.value.trim();
            if (root.MotionExpr?.validate) root.MotionExpr.validate(src);
            const ch = proj.defaultChannel ?? 1;
            let target;
            if (d.targetType === 'midi_cc') {
              target = { type: 'midi_cc', channel: ch, cc: Number(detailInput?.value ?? d.cc), bits: d.bits };
            } else if (d.targetType === 'midi_pb') {
              target = { type: 'midi_pb', channel: ch };
            } else if (d.targetType === 'midi_at') {
              target = { type: 'midi_at', channel: ch };
            } else if (d.targetType === 'osc') {
              target = { type: 'osc', address: (detailInput?.value || d.address || '/motion/2/out').trim() };
            } else {
              target = { type: 'param', paramPath: (detailInput?.value || d.paramPath || 'world.gravity').trim() };
            }
            const isSpeed = src.includes('.speed');
            this.cb.onAddRoute({
              name: src + ' → ' + formatTargetBadge(target, ch),
              enabled: true,
              source: src,
              gate: null,
              whenGatedOff: 'zero',
              inMin: 0,
              inMax: isSpeed ? 2.0 : 1,
              deadzone: 0,
              curve: 'linear',
              invert: false,
              outMin: 0,
              outMax: 1,
              attackMs: 12,
              releaseMs: 24,
              target
            });
            errOut.textContent = '';
          } catch (err) {
            errOut.textContent = err.message;
          }
        }
      });

      box.append(
        el('div', { className: 'quickBoxTitle', textContent: tr('panel.routes.quickTitle') }),
        srcChips,
        srcInput,
        tChips,
        el('div', { className: 'inlineRow' }, [
          detailInput,
          addBtn
        ].filter(Boolean)),
        errOut
      );
      return box;
    }

    // ==================== TAB 2: PATH B ZONES & LOGIC ====================
    _renderZonesLogicTab(state) {
      const rootEl = this.containers.zones_logic;
      if (!rootEl) return;
      this._zoneRefs.clear();
      this._ruleRefs.clear();
      this._seqRefs.clear();

      const proj = state.project || { zones: [], rules: [], sequences: [] };
      const zones = proj.zones || [];
      const rules = proj.rules || [];
      const seqs = proj.sequences || [];

      const zoneHead = el('div', { className: 'sectionHead' }, [
        el('span', { className: 'sectionTitle', textContent: tr('panel.zones.title', { n: zones.length }) }),
        el('div', { className: 'inlineRow' }, [
          el('button', { type: 'button', className: 'miniBtn', textContent: tr('panel.zones.addCircle'), onclick: () => this.cb.onAddZonePreset('circle') }),
          el('button', { type: 'button', className: 'miniBtn', textContent: tr('panel.zones.addRect'), onclick: () => this.cb.onAddZonePreset('rect') }),
          el('button', { type: 'button', className: 'miniBtn', textContent: tr('panel.zones.addStrip'), onclick: () => this.cb.onAddZonePreset('strip') }),
          el('button', { type: 'button', className: 'miniBtn', textContent: tr('panel.zones.addPoly'), onclick: () => this.cb.onAddZonePreset('polygon') })
        ])
      ]);

      const zoneList = el('div', { className: 'cardList' });
      if (zones.length === 0) {
        zoneList.append(el('div', { className: 'modCard', textContent: tr('panel.zones.empty') }));
      }

      for (const z of zones) {
        const expanded = this.expandedZones.has(z.id);
        const card = el('div', {
          className: `modCard${state.selectedZoneId === z.id ? ' selected' : ''}`,
          dataset: { zoneId: z.id }
        });
        const lamp = el('span', { className: 'lamp' });
        const hitBadge = el('span', { className: 'badge', textContent: tr('panel.phase.idle') });
        const uvFill = el('div', { className: 'meterFill mintFill' });
        const uvText = el('span', { className: 'meterReadout', textContent: '0%' });

        const btnExp = el('button', {
          type: 'button', className: 'miniBtn', textContent: expanded ? '▾' : '▸',
          onclick: () => {
            if (expanded) this.expandedZones.delete(z.id);
            else this.expandedZones.add(z.id);
            this._renderZonesLogicTab(state);
          }
        });
        const btnDel = el('button', {
          type: 'button', className: 'miniBtn dangerBtn', textContent: tr('panel.routes.del'),
          onclick: () => this.cb.onDeleteZone(z.id)
        });

        card.append(
          el('div', { className: 'cardHead' }, [
            el('div', { className: 'cardTitleWrap' }, [
              btnExp,
              lamp,
              el('span', { className: 'cardName', textContent: trItem(z) }),
              el('span', { className: 'badge amber', textContent: shapeLabel(z.shape) })
            ]),
            el('div', { className: 'inlineRow' }, [hitBadge, btnDel])
          ]),
          el('div', { className: 'meterRow' }, [
            el('div', { className: 'meterTrack' }, uvFill),
            uvText
          ])
        );

        if (expanded) {
          card.append(this._buildZoneEditor(z));
        }

        this._zoneRefs.set(z.id, { card, lamp, hitBadge, uvFill, uvText, shape: z.shape });
        zoneList.append(card);
      }

      // Rules & Sequences section
      const logicHead = el('div', { className: 'sectionHead', style: 'margin-top:4px' }, [
        el('span', { className: 'sectionTitle', textContent: tr('panel.logic.title', { n: rules.length + seqs.length }) }),
        el('button', {
          type: 'button',
          className: 'miniBtn',
          textContent: tr('panel.logic.addRule'),
          onclick: () => this.cb.onAddQuickRule()
        })
      ]);

      const logicList = el('div', { className: 'cardList' });
      for (const r of rules) {
        const card = el('div', { className: 'modCard' });
        const lamp = el('span', { className: 'lamp' });
        const phaseBadge = el('span', { className: 'badge', textContent: tr('panel.phase.idle') });
        const dwellFill = el('div', { className: 'meterFill mintFill' });
        const dwellText = el('span', { className: 'meterReadout', textContent: `${r.dwellMs || 0}ms` });

        const typeBar = el('div', { className: 'chipBar' }, ['gate', 'latch', 'combo'].map(tp =>
          el('button', {
            type: 'button',
            className: `chipBtn${r.type === tp ? ' active' : ''}`,
            textContent: tp.toUpperCase(),
            onclick: () => this.cb.onUpdateRule(r.id, { type: tp, stateKey: tp === 'combo' ? r.stateKey : (r.stateKey || r.id) })
          })
        ));

        const dwellIn = el('input', {
          type: 'number', min: '0', max: '5000', step: '10', value: r.dwellMs ?? 0, style: 'width: 68px',
          onchange: e => this.cb.onUpdateRule(r.id, { dwellMs: Math.max(0, Number(e.target.value)) })
        });

        const btnDel = el('button', {
          type: 'button', className: 'miniBtn dangerBtn', textContent: tr('panel.routes.del'),
          onclick: () => this.cb.onDeleteRule(r.id)
        });

        card.append(
          el('div', { className: 'cardHead' }, [
            el('div', { className: 'cardTitleWrap' }, [
              lamp,
              el('span', { className: 'cardName', textContent: trItem(r) }),
              r.stateKey ? el('span', { className: 'badge slate', textContent: `state.${r.stateKey}` }) : null
            ].filter(Boolean)),
            el('div', { className: 'inlineRow' }, [phaseBadge, btnDel])
          ]),
          el('div', { className: 'cardSub' }, [
            el('span', { className: 'monoMuted', textContent: typeof r.when === 'string' ? r.when : JSON.stringify(r.when) }),
            typeBar
          ]),
          el('div', { className: 'cardSub' }, [
            el('span', { textContent: tr('panel.logic.dwellMs') }),
            dwellIn
          ]),
          el('div', { className: 'meterRow' }, [
            el('div', { className: 'meterTrack' }, dwellFill),
            dwellText
          ])
        );

        this._ruleRefs.set(r.id, { card, lamp, phaseBadge, dwellFill, dwellText, dwellMs: r.dwellMs || 0 });
        logicList.append(card);
      }

      for (const s of seqs) {
        const card = el('div', { className: 'modCard' });
        const lamp = el('span', { className: 'lamp' });
        const stepBadge = el('span', { className: 'badge amber', textContent: tr('panel.logic.stepOf', { cur: 1, tot: s.steps?.length || 0 }) });
        const phaseBadge = el('span', { className: 'badge', textContent: tr('panel.phase.seek') });
        const progFill = el('div', { className: 'meterFill mintFill' });
        const progText = el('span', { className: 'meterReadout', textContent: '0%' });

        const stepRows = el('div', { className: 'cardBody' }, (s.steps || []).map((st, idx) =>
          el('div', { className: 'cardSub' }, [
            el('span', { textContent: `${idx + 1}. ${trItem(st)}` }),
            el('span', { className: 'monoMuted', textContent: `dwell ${st.dwellMs || 0}ms` })
          ])
        ));

        card.append(
          el('div', { className: 'cardHead' }, [
            el('div', { className: 'cardTitleWrap' }, [
              lamp,
              el('span', { className: 'cardName', textContent: trItem(s) }),
              s.require ? el('span', { className: 'badge slate', textContent: s.require }) : null
            ].filter(Boolean)),
            el('div', { className: 'inlineRow' }, [stepBadge, phaseBadge])
          ]),
          el('div', { className: 'meterRow' }, [
            el('div', { className: 'meterTrack' }, progFill),
            progText
          ]),
          stepRows
        );

        this._seqRefs.set(s.id, { card, lamp, stepBadge, phaseBadge, progFill, progText, steps: s.steps || [] });
        logicList.append(card);
      }

      rootEl.replaceChildren(zoneHead, zoneList, logicHead, logicList);
    }

    _buildZoneEditor(z) {
      const body = el('div', { className: 'cardBody' });
      const targetOpts = ['anyHand', 'anyTuio', 'L.pinch', 'R.pinch', 'L.index', 'R.index', 'anyObject'];
      const curTargets = Array.isArray(z.targets) ? z.targets : ['anyHand'];

      const tChips = el('div', { className: 'chipBar' }, targetOpts.map(tk => {
        const has = curTargets.includes(tk);
        return el('button', {
          type: 'button',
          className: `chipBtn${has ? ' active' : ''}`,
          textContent: tk,
          onclick: () => {
            const next = has ? curTargets.filter(t => t !== tk) : [...curTargets, tk];
            this.cb.onUpdateZone(z.id, { targets: next.length ? next : ['anyHand'] });
          }
        });
      }));

      const fields = el('div', { className: 'fieldGrid3' });
      fields.append(
        el('label', { className: 'fieldLabel' }, [tr('panel.zones.name'), el('input', { type: 'text', value: z.name || z.id, onchange: e => this.cb.onUpdateZone(z.id, { name: e.target.value }) })])
      );
      if (z.shape !== 'polygon') {
        fields.append(
          el('label', { className: 'fieldLabel' }, [tr('panel.zones.cx'), el('input', { type: 'number', step: '0.02', min: '0', max: '1', value: Number((z.x ?? 0.5).toFixed(3)), onchange: e => this.cb.onUpdateZone(z.id, { x: clamp(Number(e.target.value), 0, 1) }) })]),
          el('label', { className: 'fieldLabel' }, [tr('panel.zones.cy'), el('input', { type: 'number', step: '0.02', min: '0', max: '1', value: Number((z.y ?? 0.5).toFixed(3)), onchange: e => this.cb.onUpdateZone(z.id, { y: clamp(Number(e.target.value), 0, 1) }) })])
        );
      }
      if (z.shape === 'circle') {
        fields.append(el('label', { className: 'fieldLabel' }, [tr('panel.zones.r'), el('input', { type: 'number', step: '0.01', min: '0.02', max: '0.5', value: z.r ?? 0.12, onchange: e => this.cb.onUpdateZone(z.id, { r: clamp(Number(e.target.value), 0.02, 0.5) }) })]));
      } else if (z.shape === 'rect' || z.shape === 'strip') {
        fields.append(
          el('label', { className: 'fieldLabel' }, [tr('panel.zones.w'), el('input', { type: 'number', step: '0.02', min: '0.03', max: '1', value: z.w ?? 0.16, onchange: e => this.cb.onUpdateZone(z.id, { w: clamp(Number(e.target.value), 0.03, 1) }) })]),
          el('label', { className: 'fieldLabel' }, [tr('panel.zones.h'), el('input', { type: 'number', step: '0.02', min: '0.03', max: '1', value: z.h ?? 0.16, onchange: e => this.cb.onUpdateZone(z.id, { h: clamp(Number(e.target.value), 0.03, 1) }) })])
        );
      }
      fields.append(el('label', { className: 'fieldLabel' }, [tr('panel.zones.margin'), el('input', { type: 'number', step: '0.02', min: '0', max: '0.5', value: z.exitMargin ?? 0.1, onchange: e => this.cb.onUpdateZone(z.id, { exitMargin: clamp(Number(e.target.value), 0, 0.5) }) })]));

      body.append(
        el('div', { className: 'fieldLabel' }, [tr('panel.zones.targets'), tChips]),
        fields
      );

      if (z.shape === 'strip') {
        body.append(el('div', { className: 'fieldLabel' }, [tr('panel.zones.axis'), el('div', { className: 'chipBar' }, [
          el('button', { type: 'button', className: `chipBtn${(z.axis || 'vertical') === 'vertical' ? ' active' : ''}`, textContent: tr('panel.zones.axisV'), onclick: () => this.cb.onUpdateZone(z.id, { axis: 'vertical' }) }),
          el('button', { type: 'button', className: `chipBtn${z.axis === 'horizontal' ? ' active' : ''}`, textContent: tr('panel.zones.axisH'), onclick: () => this.cb.onUpdateZone(z.id, { axis: 'horizontal' }) })
        ])]));
      }
      return body;
    }

    // ==================== TAB 3: LAYER 2 PHYSICS ====================
    _renderPhysicsTab(state) {
      const rootEl = this.containers.physics;
      if (!rootEl) return;
      this._objRefs.clear();

      const proj = state.project || {};
      const world = proj.physics?.world || { gravity: 0.85, airDrag: 0.08, wallRestitution: 0.86 };
      const objects = proj.physics?.objects || [];
      if (!this.bindDraft.objId || !objects.some(o => o.id === this.bindDraft.objId)) {
        this.bindDraft.objId = objects[0]?.id || '';
      }

      // World Parameters Card
      const gravOut = el('span', { className: 'monoMuted', textContent: Number(world.gravity ?? 0.85).toFixed(2) });
      const dragOut = el('span', { className: 'monoMuted', textContent: Number(world.airDrag ?? 0.08).toFixed(2) });
      const restOut = el('span', { className: 'monoMuted', textContent: Number(world.wallRestitution ?? 0.86).toFixed(2) });
      this._worldGravityBadge = el('span', { className: 'badge amber', textContent: tr('panel.phy.gravityBadge', { g: Number(world.gravity ?? 0.85).toFixed(2) }) });

      const worldCard = el('div', { className: 'modCard' }, [
        el('div', { className: 'cardHead' }, [
          el('span', { className: 'sectionTitle', textContent: tr('panel.phy.worldTitle') }),
          el('div', { className: 'inlineRow' }, [
            this._worldGravityBadge,
            el('button', {
              type: 'button', className: 'miniBtn', textContent: tr('panel.phy.reset'),
              onclick: () => this.cb.onResetPhysics()
            })
          ])
        ]),
        el('div', { className: 'cardBody' }, [
          el('label', { className: 'rangeWrap' }, [
            el('span', { textContent: tr('panel.phy.gravity') }),
            el('input', {
              type: 'range', min: '-2', max: '4', step: '0.05', value: world.gravity ?? 0.85,
              oninput: e => {
                const v = Number(e.target.value);
                gravOut.textContent = v.toFixed(2);
                this.cb.onSetWorldParam('gravity', v);
              }
            }),
            gravOut
          ]),
          el('label', { className: 'rangeWrap' }, [
            el('span', { textContent: tr('panel.phy.drag') }),
            el('input', {
              type: 'range', min: '0', max: '0.5', step: '0.01', value: world.airDrag ?? 0.08,
              oninput: e => {
                const v = Number(e.target.value);
                dragOut.textContent = v.toFixed(2);
                this.cb.onSetWorldParam('airDrag', v);
              }
            }),
            dragOut
          ]),
          el('label', { className: 'rangeWrap' }, [
            el('span', { textContent: tr('panel.phy.rest') }),
            el('input', {
              type: 'range', min: '0', max: '1.2', step: '0.02', value: world.wallRestitution ?? 0.86,
              oninput: e => {
                const v = Number(e.target.value);
                restOut.textContent = v.toFixed(2);
                this.cb.onSetWorldParam('wallRestitution', v);
              }
            }),
            restOut
          ])
        ])
      ]);

      const objHead = el('div', { className: 'sectionHead' }, [
        el('span', { className: 'sectionTitle', textContent: tr('panel.phy.objTitle', { n: objects.length }) }),
        el('div', { className: 'inlineRow' }, [
          el('button', { type: 'button', className: 'miniBtn', textContent: tr('panel.phy.addBall'), onclick: () => this.cb.onAddObjectPreset('ball') }),
          el('button', { type: 'button', className: 'miniBtn', textContent: tr('panel.phy.addOrbit'), onclick: () => this.cb.onAddObjectPreset('orbit_ball') }),
          el('button', { type: 'button', className: 'miniBtn', textContent: tr('panel.phy.addPaddle'), onclick: () => this.cb.onAddObjectPreset('paddle') }),
          el('button', { type: 'button', className: 'miniBtn', textContent: tr('panel.phy.addBow'), onclick: () => this.cb.onAddObjectPreset('bow') })
        ])
      ]);

      const objList = el('div', { className: 'cardList' });
      if (objects.length === 0) {
        objList.append(el('div', { className: 'modCard', textContent: tr('panel.phy.empty') }));
      }

      for (const o of objects) {
        const expanded = this.expandedObjects.has(o.id);
        const card = el('div', { className: 'modCard', dataset: { objId: o.id } });
        const lamp = el('span', { className: 'lamp' });
        const stateTag = el('span', { className: 'badge', textContent: o.type });

        const cX = el('b', { textContent: '0.50' });
        const cY = el('b', { textContent: '0.50' });
        const cSpd = el('b', { textContent: '0.00' });
        const cExtra = el('b', { textContent: '0.00' });
        const cImp = el('b', { textContent: '0.00' });
        const cHits = el('b', { textContent: '0' });

        const btnExp = el('button', {
          type: 'button', className: 'miniBtn', textContent: expanded ? '▾' : '▸',
          onclick: () => {
            if (expanded) this.expandedObjects.delete(o.id);
            else this.expandedObjects.add(o.id);
            this._renderPhysicsTab(state);
          }
        });
        const btnDel = el('button', {
          type: 'button', className: 'miniBtn dangerBtn', textContent: tr('panel.routes.del'),
          onclick: () => this.cb.onDeleteObject(o.id)
        });

        card.append(
          el('div', { className: 'cardHead' }, [
            el('div', { className: 'cardTitleWrap' }, [
              btnExp,
              lamp,
              el('span', { className: 'cardName', textContent: trItem(o) }),
              el('span', { className: 'badge amber', textContent: o.interactMode === 'orbit_launch' ? tr('panel.phy.orbitBall') : objTypeLabel(o.type) })
            ]),
            el('div', { className: 'inlineRow' }, [stateTag, btnDel])
          ]),
          el('div', { className: 'telemetryGrid' }, [
            el('div', { className: 'telemetryCell' }, [el('span', { textContent: 'X' }), cX]),
            el('div', { className: 'telemetryCell' }, [el('span', { textContent: 'Y' }), cY]),
            el('div', { className: 'telemetryCell' }, [el('span', { textContent: 'V' }), cSpd]),
            el('div', { className: 'telemetryCell' }, [el('span', { textContent: o.type === 'string' ? 'T' : 'ω' }), cExtra]),
            el('div', { className: 'telemetryCell' }, [el('span', { textContent: 'IMP' }), cImp]),
            el('div', { className: 'telemetryCell' }, [el('span', { textContent: 'HITS' }), cHits])
          ])
        );

        if (expanded) {
          card.append(this._buildObjectEditor(o));
        }

        this._objRefs.set(o.id, { card, lamp, stateTag, cX, cY, cSpd, cExtra, cImp, cHits, type: o.type });
        objList.append(card);
      }

      // One-Click Bind Physics Telemetry to Output
      const bindBox = this._buildPhysicsBindBox(state, objects);

      rootEl.replaceChildren(worldCard, objHead, objList, bindBox);
    }

    _buildObjectEditor(o) {
      const body = el('div', { className: 'cardBody' });
      if (o.type === 'ball') {
        body.append(
          el('div', { className: 'fieldLabel' }, ['interactMode', el('div', { className: 'chipBar' }, [
            ['orbit_launch', 'orbit_launch'],
            ['grab_throw', 'grab_throw'],
            ['none', 'free']
          ].map(([m, lbl]) => el('button', {
            type: 'button',
            className: `chipBtn${(o.interactMode || 'none') === m ? ' active' : ''}`,
            textContent: lbl,
            onclick: () => this.cb.onUpdateObject(o.id, { interactMode: m })
          })))]),
          el('div', { className: 'fieldGrid3' }, [
            el('label', { className: 'fieldLabel' }, ['orbitRadius', el('input', { type: 'number', step: '0.01', min: '0.03', max: '0.3', value: o.orbitRadius ?? 0.085, onchange: e => this.cb.onUpdateObject(o.id, { orbitRadius: Number(e.target.value) }) })]),
            el('label', { className: 'fieldLabel' }, ['orbitAccel', el('input', { type: 'number', step: '0.5', min: '0', max: '30', value: o.orbitAccel ?? 6.5, onchange: e => this.cb.onUpdateObject(o.id, { orbitAccel: Number(e.target.value) }) })]),
            el('label', { className: 'fieldLabel' }, ['restitution', el('input', { type: 'number', step: '0.05', min: '0', max: '1.2', value: o.restitution ?? 0.9, onchange: e => this.cb.onUpdateObject(o.id, { restitution: Number(e.target.value) }) })])
          ])
        );
      } else if (o.type === 'paddle') {
        body.append(
          el('div', { className: 'fieldLabel' }, ['bindTarget', el('div', { className: 'chipBar' }, [
            ['L.palm', 'L.palm'],
            ['R.palm', 'R.palm']
          ].map(([bt, lbl]) => el('button', {
            type: 'button',
            className: `chipBtn${o.bindTarget === bt ? ' active' : ''}`,
            textContent: lbl,
            onclick: () => this.cb.onUpdateObject(o.id, { bindTarget: bt, angleFrom: bt === 'L.palm' ? 'L.palmAngle' : 'R.palmAngle' })
          })))]),
          el('div', { className: 'fieldGrid' }, [
            el('label', { className: 'fieldLabel' }, ['width', el('input', { type: 'number', step: '0.02', min: '0.06', max: '0.5', value: o.width ?? 0.16, onchange: e => this.cb.onUpdateObject(o.id, { width: Number(e.target.value) }) })]),
            el('label', { className: 'fieldLabel' }, ['velocityBoost', el('input', { type: 'number', step: '0.05', min: '0', max: '2', value: o.velocityBoost ?? 0.45, onchange: e => this.cb.onUpdateObject(o.id, { velocityBoost: Number(e.target.value) }) })])
          ])
        );
      } else if (o.type === 'string') {
        body.append(el('div', { className: 'fieldGrid' }, [
          el('label', { className: 'fieldLabel' }, ['launchSpeed', el('input', { type: 'number', step: '0.2', min: '0.5', max: '8', value: o.launchSpeed ?? 2.8, onchange: e => this.cb.onUpdateObject(o.id, { launchSpeed: Number(e.target.value) }) })]),
          el('label', { className: 'fieldLabel' }, ['maxPull', el('input', { type: 'number', step: '0.02', min: '0.06', max: '0.5', value: o.maxPull ?? 0.24, onchange: e => this.cb.onUpdateObject(o.id, { maxPull: Number(e.target.value) }) })])
        ]));
      }
      return body;
    }

    _buildPhysicsBindBox(state, objects) {
      const box = el('div', { className: 'quickBox' });
      box.append(el('div', { className: 'quickBoxTitle', textContent: tr('panel.phy.bindTitle') }));
      if (objects.length === 0) {
        box.append(el('span', { className: 'monoMuted', textContent: tr('panel.phy.bindNeedObj') }));
        return box;
      }

      const bd = this.bindDraft;
      const objChips = el('div', { className: 'chipBar' }, objects.map(o =>
        el('button', {
          type: 'button',
          className: `chipBtn${bd.objId === o.id ? ' active' : ''}`,
          textContent: trItem(o),
          onclick: () => { bd.objId = o.id; this._renderPhysicsTab(state); }
        })
      ));

      const props = [
        ['speed', 'speed'],
        ['x', 'X'],
        ['y', '1-Y'],
        ['tension', 'tension'],
        ['impact', 'impact'],
        ['omega', 'omega ω']
      ];
      const propChips = el('div', { className: 'chipBar' }, props.map(([pk, lbl]) =>
        el('button', {
          type: 'button',
          className: `chipBtn${bd.prop === pk ? ' active' : ''}`,
          textContent: lbl,
          onclick: () => { bd.prop = pk; this._renderPhysicsTab(state); }
        })
      ));

      const routes = state.project?.routes || [];
      const defCh = state.project?.defaultChannel ?? 1;
      const nextCC = findNextFreeCC(routes, defCh, 7);

      const targetChips = el('div', { className: 'chipBar' }, [
        ['midi_cc', `MIDI CC ${nextCC}`],
        ['osc', `OSC /motion/2/${bd.objId}/${bd.prop}`],
        ['midi_pb', 'PitchBend']
      ].map(([tk, lbl]) =>
        el('button', {
          type: 'button',
          className: `chipBtn${bd.targetType === tk ? ' active' : ''}`,
          textContent: lbl,
          onclick: () => { bd.targetType = tk; this._renderPhysicsTab(state); }
        })
      ));

      const statusLine = el('div', { className: 'okLine' });

      const bindBtn = el('button', {
        type: 'button',
        className: 'miniBtn primaryAction',
        textContent: tr('panel.phy.bindBtn'),
        onclick: () => {
          const freeCC = findNextFreeCC(state.project?.routes || [], defCh, 7);
          const src = bd.prop === 'y'
            ? `1 - obj.${bd.objId}.y`
            : `obj.${bd.objId}.${bd.prop}`;
          const inMin = bd.prop === 'omega' ? -15 : 0;
          const inMax = bd.prop === 'speed' ? 2.0 : (bd.prop === 'omega' ? 15 : 1);
          const target = bd.targetType === 'midi_cc'
            ? { type: 'midi_cc', channel: defCh, cc: freeCC, bits: 7 }
            : (bd.targetType === 'midi_pb'
              ? { type: 'midi_pb', channel: defCh }
              : { type: 'osc', address: `/motion/2/${bd.objId}/${bd.prop}` });

          this.cb.onAddRoute({
            name: `${bd.objId}.${bd.prop} → ${formatTargetBadge(target, defCh)}`,
            enabled: true,
            source: src,
            gate: null,
            whenGatedOff: 'hold',
            inMin,
            inMax,
            deadzone: 0,
            curve: 'linear',
            invert: false,
            outMin: 0,
            outMax: 1,
            attackMs: 12,
            releaseMs: 24,
            target
          });
          statusLine.textContent = tr('panel.phy.bindDone', { badge: formatTargetBadge(target, defCh) });
        }
      });

      box.append(objChips, propChips, targetChips, el('div', { className: 'inlineRow' }, [bindBtn, statusLine]));
      return box;
    }

    // ==================== TAB 4: MULTI-SOURCE IO MONITOR ====================
    _renderIOTab(state) {
      const rootEl = this.containers.io;
      if (!rootEl) return;

      const summary = state.ioSummary || { hasNative: false, hasWebMidi: false, midiInNames: [], midiOutNames: [] };

      // 1. Live I/O Status Grid
      const camMeta = el('div', { className: 'ioStatMeta', textContent: state.cameraStatus || tr('io.camStandby') });
      const midiInMeta = el('div', { className: 'ioStatMeta', textContent: state.lastMidiInText || tr('io.noInput') });
      const oscInMeta = el('div', { className: 'ioStatMeta', textContent: state.lastOscInText || tr('io.noInput') });
      const outMeta = el('div', { className: 'ioStatMeta', textContent: state.workspaceMode === 'edit' ? tr('panel.io.editPaused') : tr('status.ready') });

      const statusGrid = el('div', { className: 'ioGrid' }, [
        el('div', { className: 'ioStatCard' }, [
          el('div', { className: 'ioStatHead' }, [
            el('span', { textContent: tr('panel.io.cam') }),
            el('span', { className: `badge${state.cameraActive ? ' mint' : ''}`, textContent: state.cameraActive ? tr('panel.io.running') : tr('panel.io.off') })
          ]),
          camMeta
        ]),
        el('div', { className: 'ioStatCard' }, [
          el('div', { className: 'ioStatHead' }, [
            el('span', { textContent: 'MIDI In' }),
            el('span', {
              className: `badge${state.midiInEnabled ? ' mint' : ''}`,
              textContent: state.midiInEnabled ? (summary.hasNative ? 'CoreMIDI' : (summary.hasWebMidi ? 'WebMIDI' : tr('panel.io.on'))) : tr('panel.io.off')
            })
          ]),
          midiInMeta
        ]),
        el('div', { className: 'ioStatCard' }, [
          el('div', { className: 'ioStatHead' }, [
            el('span', { textContent: 'OSC In (:19197)' }),
            el('span', { className: `badge${state.oscInEnabled ? ' mint' : ''}`, textContent: state.oscInEnabled ? tr('panel.io.listening') : tr('panel.io.off') })
          ]),
          oscInMeta
        ]),
        el('div', { className: 'ioStatCard' }, [
          el('div', { className: 'ioStatHead' }, [
            el('span', { textContent: 'MIDI / OSC Out' }),
            el('span', { className: 'badge amber', textContent: `${state.midiOutEnabled ? 'MIDI✓' : 'MIDI×'} · ${state.oscOutEnabled ? 'OSC✓' : 'OSC×'}` })
          ]),
          outMeta
        ])
      ]);

      // 1b. Open Standards Control Card (OSCQuery, TUIO 2.0, MIDI 2.0 UMP)
      const oqPre = el('pre', { className: 'oqPre' });
      const tuioBadge = el('span', { className: 'badge', textContent: tr('panel.io.tuioStat', { count: 0, ptr: 0, tok: 0 }) });
      const refreshOqPreview = () => {
        const data = this.cb.onGetOscQueryTree ? this.cb.onGetOscQueryTree() : null;
        oqPre.textContent = data ? JSON.stringify(data, null, 2).slice(0, 2600) : '{}';
      };
      refreshOqPreview();

      const btnOq = el('button', {
        type: 'button',
        className: `miniBtn${state.oscQueryEnabled ? ' active' : ''}`,
        textContent: tr('panel.io.oqEnable'),
        onclick: () => this.cb.onToggleOscQuery?.(!state.oscQueryEnabled)
      });
      const btnMidi2 = el('button', {
        type: 'button',
        className: `miniBtn${state.midi2OutEnabled ? ' active' : ''}`,
        textContent: tr('panel.io.midi2Toggle'),
        onclick: () => this.cb.onToggleMidi2?.(!state.midi2OutEnabled)
      });
      const btnTuioInj = el('button', {
        type: 'button',
        className: 'miniBtn',
        textContent: tr('panel.io.tuioInject'),
        onclick: () => {
          this.cb.onInjectOsc({ address: '/tuio2/frm', args: [Math.floor(Date.now() % 100000), 1, (1920 << 16) | 1080, 'VirtualTUIO'] });
          this.cb.onInjectOsc({ address: '/tuio2/tok', args: [1, 100, 7, 0.30, 0.48, 0.4] });
          this.cb.onInjectOsc({ address: '/tuio2/ptr', args: [11, 1, 1, 0.68, 0.72, 0, 0, 0.025, 0.88] });
          this.cb.onInjectOsc({ address: '/tuio2/alv', args: [1, 11] });
          refreshOqPreview();
        }
      });
      const btnTuioClr = el('button', {
        type: 'button',
        className: 'miniBtn',
        textContent: tr('panel.io.tuioClear'),
        onclick: () => {
          this.cb.onInjectOsc({ address: '/tuio2/alv', args: [] });
          refreshOqPreview();
        }
      });
      const btnUmpInj = el('button', {
        type: 'button',
        className: 'miniBtn',
        textContent: tr('panel.io.midi2Inject'),
        onclick: () => {
          const w = root.MotionStandards?.MIDI2?.encodeCC32
            ? root.MotionStandards.MIDI2.encodeCC32(0, 1, 21, 0.7314)
            : [0x40B01500 >>> 0, 0xBB3DC000 >>> 0];
          this.cb.onInjectMidi2Ump?.(w);
          refreshOqPreview();
        }
      });

      const stdBox = el('div', { className: 'quickBox' }, [
        el('div', { className: 'cardHead' }, [
          el('span', { className: 'quickBoxTitle', textContent: tr('panel.io.stdTitle') }),
          tuioBadge
        ]),
        el('div', { className: 'inlineRow' }, [
          btnOq,
          btnMidi2,
          el('button', { type: 'button', className: 'miniBtn', textContent: tr('panel.io.oqRefresh'), onclick: refreshOqPreview }),
          el('button', {
            type: 'button',
            className: 'miniBtn',
            textContent: tr('panel.io.oqCopy'),
            onclick: () => {
              const data = this.cb.onGetOscQueryTree ? this.cb.onGetOscQueryTree() : {};
              navigator.clipboard?.writeText(JSON.stringify(data, null, 2)).catch(() => {});
            }
          })
        ]),
        el('div', { className: 'inlineRow' }, [btnTuioInj, btnTuioClr, btnUmpInj]),
        el('div', { className: 'monoMuted', textContent: `http://127.0.0.1:${state.oscQueryPort || 19200}/?HOST_INFO` }),
        oqPre
      ]);

      // 2. Virtual MIDI / OpenOSC Test Injector Console
      const v = this.virtualState;
      const btnPedalHold = el('button', {
        type: 'button',
        className: 'miniBtn',
        textContent: tr('panel.io.holdPedal'),
        onpointerdown: e => {
          btnPedalHold.setPointerCapture?.(e.pointerId);
          btnPedalHold.classList.add('active');
          this.cb.onInjectMidi({ status: 0xb0, data1: 64, data2: 127 });
        },
        onpointerup: () => {
          btnPedalHold.classList.remove('active');
          if (!v.pedalLatched) this.cb.onInjectMidi({ status: 0xb0, data1: 64, data2: 0 });
        },
        onpointercancel: () => {
          btnPedalHold.classList.remove('active');
          if (!v.pedalLatched) this.cb.onInjectMidi({ status: 0xb0, data1: 64, data2: 0 });
        }
      });

      const btnPedalToggle = el('button', {
        type: 'button',
        className: `miniBtn${v.pedalLatched ? ' active' : ''}`,
        textContent: v.pedalLatched ? tr('panel.io.pedalLocked') : tr('panel.io.lockPedal'),
        onclick: () => {
          v.pedalLatched = !v.pedalLatched;
          btnPedalToggle.classList.toggle('active', v.pedalLatched);
          btnPedalToggle.textContent = v.pedalLatched ? tr('panel.io.pedalLocked') : tr('panel.io.lockPedal');
          this.cb.onInjectMidi({ status: 0xb0, data1: 64, data2: v.pedalLatched ? 127 : 0 });
        }
      });

      const btnOscGate = el('button', {
        type: 'button',
        className: `miniBtn${v.gateOn ? ' active' : ''}`,
        textContent: v.gateOn ? 'OSC /gate/a = 1' : tr('panel.io.oscGateSend'),
        onclick: () => {
          v.gateOn = !v.gateOn;
          btnOscGate.classList.toggle('active', v.gateOn);
          btnOscGate.textContent = v.gateOn ? 'OSC /gate/a = 1' : tr('panel.io.oscGateSend');
          this.cb.onInjectOsc({ address: '/gate/a', args: [v.gateOn ? 1 : 0] });
        }
      });

      const xyDot = el('div', { className: 'xyDot', style: `left:${v.xyX * 100}%;top:${v.xyY * 100}%` });
      const xyXOut = el('span', { className: 'monoMuted', textContent: v.xyX.toFixed(2) });
      const xyYOut = el('span', { className: 'monoMuted', textContent: v.xyY.toFixed(2) });
      const xyXSlider = el('input', {
        type: 'range', min: '0.1', max: '0.9', step: '0.01', value: v.xyX,
        oninput: e => {
          v.xyX = Number(e.target.value);
          xyXOut.textContent = v.xyX.toFixed(2);
          xyDot.style.left = (v.xyX * 100) + '%';
          this.cb.onInjectOsc({ address: '/xy1', args: [v.xyX, v.xyY] });
        }
      });
      const xyYSlider = el('input', {
        type: 'range', min: '0.1', max: '0.9', step: '0.01', value: v.xyY,
        oninput: e => {
          v.xyY = Number(e.target.value);
          xyYOut.textContent = v.xyY.toFixed(2);
          xyDot.style.top = (v.xyY * 100) + '%';
          this.cb.onInjectOsc({ address: '/xy1', args: [v.xyX, v.xyY] });
        }
      });

      const xyPad = el('div', { className: 'xyPad' }, xyDot);
      let xyDragging = false;
      const pushXY = clientEvt => {
        const r = xyPad.getBoundingClientRect();
        v.xyX = clamp((clientEvt.clientX - r.left) / Math.max(1, r.width), 0.1, 0.9);
        v.xyY = clamp((clientEvt.clientY - r.top) / Math.max(1, r.height), 0.1, 0.9);
        xyXSlider.value = v.xyX;
        xyYSlider.value = v.xyY;
        xyXOut.textContent = v.xyX.toFixed(2);
        xyYOut.textContent = v.xyY.toFixed(2);
        xyDot.style.left = (v.xyX * 100) + '%';
        xyDot.style.top = (v.xyY * 100) + '%';
        this.cb.onInjectOsc({ address: '/xy1', args: [v.xyX, v.xyY] });
      };
      xyPad.addEventListener('pointerdown', e => {
        xyDragging = true;
        xyPad.setPointerCapture?.(e.pointerId);
        pushXY(e);
      });
      xyPad.addEventListener('pointermove', e => { if (xyDragging) pushXY(e); });
      xyPad.addEventListener('pointerup', () => { xyDragging = false; });
      xyPad.addEventListener('pointercancel', () => { xyDragging = false; });

      const gravOut = el('span', { className: 'monoMuted', textContent: v.gravity.toFixed(2) });
      const gravSlider = el('input', {
        type: 'range', min: '-2', max: '4', step: '0.05', value: v.gravity,
        oninput: e => {
          v.gravity = Number(e.target.value);
          gravOut.textContent = v.gravity.toFixed(2);
          this.cb.onInjectOsc({ address: '/world/gravity', args: [v.gravity] });
        }
      });

      const injectorBox = el('div', { className: 'quickBox' }, [
        el('div', { className: 'quickBoxTitle', textContent: tr('panel.io.injectorTitle') }),
        el('div', { className: 'inlineRow' }, [btnPedalHold, btnPedalToggle, btnOscGate]),
        xyPad,
        el('label', { className: 'rangeWrap' }, [el('span', { textContent: 'OSC /xy1.0' }), xyXSlider, xyXOut]),
        el('label', { className: 'rangeWrap' }, [el('span', { textContent: 'OSC /xy1.1' }), xyYSlider, xyYOut]),
        el('label', { className: 'rangeWrap' }, [el('span', { textContent: '/world/gravity' }), gravSlider, gravOut])
      ]);

      // 3. Scrolling Event Log
      const eventLog = el('div', { className: 'eventLog' });
      const logHead = el('div', { className: 'sectionHead' }, [
        el('span', { className: 'sectionTitle', textContent: tr('panel.io.logTitle') }),
        el('button', { type: 'button', className: 'miniBtn', textContent: tr('panel.io.logClear'), onclick: () => this.cb.onClearLogs() })
      ]);

      // 4. Import / Export JSON
      const jsonBar = el('div', { className: 'sectionHead', style: 'margin-top:2px' }, [
        el('span', { className: 'sectionTitle', textContent: tr('panel.io.jsonTitle') }),
        el('div', { className: 'inlineRow' }, [
          el('button', { type: 'button', className: 'miniBtn', textContent: tr('panel.io.importFile'), onclick: () => this.cb.onImportFile() }),
          el('button', { type: 'button', className: 'miniBtn', textContent: tr('panel.io.viewPaste'), onclick: () => this.cb.onOpenJsonModal() }),
          el('button', { type: 'button', className: 'miniBtn primaryAction', textContent: tr('panel.io.exportJson'), onclick: () => this.cb.onExportFile() })
        ])
      ]);

      this._ioRefs = { camMeta, midiInMeta, oscInMeta, outMeta, tuioBadge, eventLog };
      this._renderLogRows(state.logs || []);

      rootEl.replaceChildren(statusGrid, stdBox, injectorBox, logHead, eventLog, jsonBar);
    }

    _renderLogRows(logs) {
      const logEl = this._ioRefs.eventLog;
      if (!logEl) return;
      if (!logs || logs.length === 0) {
        logEl.replaceChildren(el('div', { className: 'monoMuted', textContent: tr('panel.io.logEmpty') }));
        return;
      }
      const rows = logs.slice(0, 40).map(item =>
        el('div', { className: `logRow ${item.dir}` }, [
          el('span', { textContent: item.time }),
          el('span', { className: 'logDir', textContent: item.tag }),
          el('span', { className: 'logMsg', textContent: item.text })
        ])
      );
      logEl.replaceChildren(...rows);
    }

    // ==================== 60FPS LIGHTWEIGHT LIVE TELEMETRY UPDATE ====================
    updateLive(state) {
      const snap = state.snapshot || { signals: {}, states: {} };
      const sigs = snap.signals || {};
      const routeVals = state.routeValues || {};

      // Tab 1 live meters
      for (const [rid, ref] of this._routeRefs.entries()) {
        const val = finite(routeVals[rid]) ? routeVals[rid] : 0;
        const pct = clamp(val, 0, 1) * 100;
        ref.meterFill.style.width = pct.toFixed(1) + '%';
        ref.readout.textContent = formatRouteValue(val, ref.target);

        let gateActive = ref.enabled;
        if (ref.enabled && ref.hasGate) {
          gateActive = val > 0.001;
        }
        ref.card.classList.toggle('active', ref.enabled && val > 0.02);
        ref.gateLamp.classList.toggle('on', gateActive);
      }

      // Tab 2 live zones, rules, sequences
      const zMap = state.zones || {};
      for (const [zid, ref] of this._zoneRefs.entries()) {
        const zs = zMap instanceof Map ? zMap.get(zid) : zMap[zid];
        const act = Boolean(zs?.active);
        ref.card.classList.toggle('active', act);
        ref.lamp.classList.toggle('on', act);
        ref.hitBadge.textContent = act && zs?.hitTargets?.length ? zs.hitTargets.join(', ') : tr('panel.phase.idle');
        ref.hitBadge.className = `badge${act ? ' mint' : ''}`;
        const uVal = act ? clamp(zs?.u ?? 0, 0, 1) : 0;
        ref.uvFill.style.width = (uVal * 100).toFixed(1) + '%';
        ref.uvText.textContent = act ? `${Math.round(uVal * 100)}%` : '0%';
      }

      for (const rs of (state.logic?.ruleStates || [])) {
        const ref = this._ruleRefs.get(rs.id);
        if (!ref) continue;
        ref.card.classList.toggle('active', Boolean(rs.active));
        ref.lamp.classList.toggle('on', Boolean(rs.active));
        ref.phaseBadge.textContent = phaseLabel(rs.phase);
        ref.phaseBadge.className = `badge${rs.active ? ' mint' : (rs.phase === 'dwell' ? ' amber' : '')}`;
        const frac = rs.active ? 1 : (ref.dwellMs > 0 ? clamp((rs.dwellElapsedMs || 0) / ref.dwellMs, 0, 1) : 0);
        ref.dwellFill.style.width = (frac * 100).toFixed(1) + '%';
        ref.dwellText.textContent = rs.active ? 'ON' : `${Math.round(rs.dwellElapsedMs || 0)}ms`;
      }

      for (const ss of (state.logic?.seqStates || [])) {
        const ref = this._seqRefs.get(ss.id);
        if (!ref) continue;
        const active = ss.phase === 'step' || ss.phase === 'fire' || ss.phase === 'dwell';
        ref.card.classList.toggle('active', ss.phase === 'fire');
        ref.lamp.classList.toggle('on', active);
        ref.stepBadge.textContent = tr('panel.logic.stepOf', { cur: (ss.stepIndex ?? 0) + 1, tot: ss.totalSteps ?? ref.steps.length });
        ref.phaseBadge.textContent = phaseLabel(ss.phase);
        const curStep = ref.steps[ss.stepIndex || 0];
        const dMs = curStep?.dwellMs || 0;
        const frac = ss.phase === 'fire' ? 1 : (dMs > 0 ? clamp((ss.dwellElapsedMs || 0) / dMs, 0, 1) : ((ss.stepIndex || 0) / Math.max(1, ss.totalSteps || 1)));
        ref.progFill.style.width = (frac * 100).toFixed(1) + '%';
        ref.progText.textContent = `${Math.round(frac * 100)}%`;
      }

      // Tab 3 live physics telemetry
      if (this._worldGravityBadge) {
        const eg = state.physics?.world?.effectiveGravity ?? state.physics?.world?.gravity ?? 0;
        this._worldGravityBadge.textContent = tr('panel.phy.gravityBadge', { g: Number(eg).toFixed(2) });
      }
      for (const obj of (state.physics?.objects || [])) {
        const ref = this._objRefs.get(obj.id);
        if (!ref) continue;
        const prefix = 'obj.' + obj.id + '.';
        const spd = finite(sigs[prefix + 'speed']) ? sigs[prefix + 'speed'] : 0;
        const imp = finite(sigs[prefix + 'impact']) ? sigs[prefix + 'impact'] : 0;
        ref.card.classList.toggle('active', Boolean(obj.held || imp > 0.08));
        ref.lamp.classList.toggle('on', Boolean(obj.active));
        ref.stateTag.textContent = obj.held ? tr('panel.phy.held', { who: obj.heldBy }) : (obj.active ? tr('panel.phy.running') : tr('panel.phase.idle'));
        ref.cX.textContent = (finite(obj.x) ? obj.x : 0).toFixed(2);
        ref.cY.textContent = (finite(obj.y) ? obj.y : 0).toFixed(2);
        ref.cSpd.textContent = spd.toFixed(2);
        ref.cExtra.textContent = ref.type === 'string'
          ? (obj.tension || 0).toFixed(2)
          : (obj.omega || 0).toFixed(1);
        ref.cImp.textContent = imp.toFixed(2);
        ref.cHits.textContent = String(obj.hits || 0);
      }

      // Tab 4 live IO metadata
      if (this._ioRefs.camMeta) {
        this._ioRefs.camMeta.textContent = state.cameraStatus || tr('io.camStandby');
        this._ioRefs.midiInMeta.textContent = state.lastMidiInText || tr('io.noInput');
        this._ioRefs.oscInMeta.textContent = state.lastOscInText || tr('io.noInput');
        this._ioRefs.outMeta.textContent = state.workspaceMode === 'edit'
          ? tr('panel.io.editPaused')
          : `MIDI ${state.midiOutCount || 0} · UMP ${state.midi2OutCount || 0} · OSC ${state.oscOutCount || 0}`;
        if (this._ioRefs.tuioBadge) {
          const tc = Math.trunc(sigs['tuio.count'] || 0);
          const tp = Math.trunc(sigs['tuio.ptr.count'] || 0);
          const tt = Math.trunc(sigs['tuio.tok.count'] || 0);
          this._ioRefs.tuioBadge.textContent = tr('panel.io.tuioStat', { count: tc, ptr: tp, tok: tt });
          this._ioRefs.tuioBadge.className = `badge${tc > 0 ? ' mint' : ''}`;
        }
      }
    }

    updateLogs(logs) {
      this._renderLogRows(logs);
    }
  }

  return {
    StudioPanels,
    findNextFreeCC
  };
});
