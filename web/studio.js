// Motion Sequence 2.0 — Main Studio Controller & Automation API
// UMD dual-compatible (WKWebView file://, Browser, Node.js). Zero ES modules.
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MotionStudio = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  const finite = Number.isFinite;
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const mix = (a, b, u) => a + (b - a) * u;
  const tr = (k, vars) => (root.MotionI18n?.t ? root.MotionI18n.t(k, vars) : k);

  // Generate 21-point hand skeleton matching MotionSignalBus & MotionSimV2 conventions
  function buildVirtualHand(points, handsMeta, side, spec, aspect) {
    const s = side === 'L' ? 1 : -1;
    const palmAngle = finite(spec.palmAngle) ? spec.palmAngle : -Math.PI / 2;
    const pinchAmt = clamp(finite(spec.pinchAmt) ? spec.pinchAmt : 0, 0, 1);
    const palmLen = 0.14;
    const fx = Math.cos(palmAngle), fy = Math.sin(palmAngle);
    const tx = -fy * s, ty = fx * s;
    const pinchGap = mix(0.10, 0.015, pinchAmt);
    const dirAngle = Math.atan2(fy, fx) + 0.18 * s;
    const gdx = Math.cos(dirAngle + Math.PI / 2 * s);
    const gdy = Math.sin(dirAngle + Math.PI / 2 * s);
    const pinchOffFwd = 0.088;
    const pinchOffSide = 0.028;

    const ax = spec.x * aspect, ay = spec.y;
    const palmMx = ax - (fx * pinchOffFwd + tx * pinchOffSide);
    const palmMy = ay - (fy * pinchOffFwd + ty * pinchOffSide);

    const put = (name, mx, my) => {
      points[side + '.' + name] = [clamp(mx / aspect, 0.005, 0.995), clamp(my, 0.005, 0.995), 0.99];
    };

    const wristMx = palmMx - fx * (palmLen * 0.5);
    const wristMy = palmMy - fy * (palmLen * 0.5);
    const midMcpMx = palmMx + fx * (palmLen * 0.5);
    const midMcpMy = palmMy + fy * (palmLen * 0.5);

    put('wrist', wristMx, wristMy);
    put('middleMCP', midMcpMx, midMcpMy);

    const pinchMx = palmMx + fx * pinchOffFwd + tx * pinchOffSide;
    const pinchMy = palmMy + fy * pinchOffFwd + ty * pinchOffSide;
    const thumbMx = pinchMx + 0.5 * pinchGap * gdx;
    const thumbMy = pinchMy + 0.5 * pinchGap * gdy;
    const indexMx = pinchMx - 0.5 * pinchGap * gdx;
    const indexMy = pinchMy - 0.5 * pinchGap * gdy;

    put('thumb', thumbMx, thumbMy);
    put('index', indexMx, indexMy);

    const thumbCmcMx = wristMx + fx * 0.032 + tx * 0.035;
    const thumbCmcMy = wristMy + fy * 0.032 + ty * 0.035;
    put('thumbCMC', thumbCmcMx, thumbCmcMy);
    put('thumbMP', mix(thumbCmcMx, thumbMx, 0.45), mix(thumbCmcMy, thumbMy, 0.45));
    put('thumbIP', mix(thumbCmcMx, thumbMx, 0.75), mix(thumbCmcMy, thumbMy, 0.75));

    const idxMcpMx = midMcpMx + tx * 0.028 - fx * 0.005;
    const idxMcpMy = midMcpMy + ty * 0.028 - fy * 0.005;
    put('indexMCP', idxMcpMx, idxMcpMy);
    put('indexPIP', mix(idxMcpMx, indexMx, 0.45), mix(idxMcpMy, indexMy, 0.45));
    put('indexDIP', mix(idxMcpMx, indexMx, 0.75), mix(idxMcpMy, indexMy, 0.75));

    const openExtend = mix(1.0, 0.85, pinchAmt * 0.4);
    const fingers = [
      ['middle', 0, 0, 0.115 * openExtend],
      ['ring', -0.026, -0.006, 0.105 * openExtend],
      ['little', -0.050, -0.016, 0.085 * openExtend]
    ];
    for (const [fname, offSide, offFwd, len] of fingers) {
      const mcpMx = midMcpMx + tx * offSide + fx * offFwd;
      const mcpMy = midMcpMy + ty * offSide + fy * offFwd;
      const tipMx = mcpMx + fx * len + tx * (offSide * 0.15);
      const tipMy = mcpMy + fy * len + ty * (offSide * 0.15);
      if (fname !== 'middle') put(fname + 'MCP', mcpMx, mcpMy);
      put(fname + 'PIP', mix(mcpMx, tipMx, 0.42), mix(mcpMy, tipMy, 0.42));
      put(fname + 'DIP', mix(mcpMx, tipMx, 0.74), mix(mcpMy, tipMy, 0.74));
      put(fname, tipMx, tipMy);
    }

    handsMeta[side] = { handedness: side === 'L' ? 'Left' : 'Right', trackId: side === 'L' ? 1 : 2 };
  }

  function createVirtualHandFrame(mouseHands, tMs, aspect = 16 / 9) {
    const points = {};
    const handsMeta = {};
    for (const side of ['L', 'R']) {
      const h = mouseHands[side];
      if (h && h.present) {
        buildVirtualHand(points, handsMeta, side, h, aspect);
      }
    }
    return { v: 2, t: tMs, aspect, points, handsMeta };
  }

  function nextUniqueId(list, prefix) {
    const existing = new Set((list || []).map(item => item.id));
    let n = (list?.length || 0) + 1;
    while (existing.has(prefix + n)) n++;
    return prefix + n;
  }

  class StudioController {
    constructor() {
      this.Presets = root.MotionPresetsV2;
      this.Runtime = root.MotionRuntime;
      this.Sim = root.MotionSimV2;
      this.IO = root.MotionIOAdapters;
      this.RendererMod = root.MotionStageRenderer;
      this.PanelsMod = root.MotionPanels;

      if (!this.Presets || !this.Runtime || !this.Sim || !this.IO || !this.RendererMod || !this.PanelsMod) {
        throw new Error('Studio 2.0 缺少核心引擎或介面模組');
      }

      this.project = null;
      this.runtime = null;
      this.sim = new this.Sim('bimanual-gate-combo', 16 / 9);

      this.inputMode = 'sim';          // 'sim' | 'camera' | 'mouse'
      this.workspaceMode = 'perform';  // 'perform' | 'edit'
      this.simPlaying = true;
      this.activeTab = 'routes';
      this.selectedZoneId = null;
      this.hoveredZoneId = null;

      this.mouseHand = 'R';
      this.mouseHands = {
        L: { x: 0.25, y: 0.55, pinchAmt: 0, present: false, palmAngle: -Math.PI / 2 },
        R: { x: 0.72, y: 0.50, pinchAmt: 0, present: true, palmAngle: -Math.PI / 2 }
      };
      this._mouseDown = false;
      this._dragZone = null;

      this._clockMs = 0;
      this._lastRafTs = null;
      this._fpsAccum = 0;
      this._fpsFrames = 0;
      this._fpsDisplay = '-- FPS';

      this._lastStepRes = null;
      this._lastMidiOut = [];
      this._lastOscOut = [];
      this._audioCueTotal = 0;
      this._hasPendingInjectedFrame = false;
      this._hasEventSummary = false;
      this._lastEventSummary = tr('stage.noEvent');
      this._statusMessage = tr('status.ready');
      this._statusKind = 'normal';
      this._frozenByPanic = false;

      this._rafId = 0;
      this._dom = {};
      this.transport = new this.IO.TransportBridge({
        onCameraFrame: frame => this._onCameraFrame(frame),
        onMidiIn: msg => this.injectMidi(msg),
        onOscIn: msg => this.injectOsc(msg),
        onStatusChange: () => this._syncHeaderControls(),
        onError: err => this._setStatus(err, 'warn'),
        onCameraError: err => {
          this._setStatus(err, 'warn');
          if (this.inputMode === 'camera') this.setMode('sim');
        },
        onFileMessage: data => this._onNativeFileMessage(data),
        onLog: logs => this.panels?.updateLogs(logs)
      });

      this.renderer = null;
      this.panels = null;
    }

    initDOM() {
      const $ = s => document.querySelector(s);
      const $$ = s => Array.from(document.querySelectorAll(s));
      this._dom = {
        presetBtns: $$('#presetBar [data-preset]'),
        btnPerform: $('#btnPerform'),
        btnEdit: $('#btnEdit'),
        btnSound: $('#btnSound'),
        btnMidiOut: $('#btnMidiOut'),
        btnOscOut: $('#btnOscOut'),
        btnPanic: $('#btnPanic'),
        inputBtns: $$('#inputBar [data-input]'),
        presetDesc: $('#presetDesc'),
        statusBadge: $('#statusBadge'),
        stageLiveLamp: $('#stageLiveLamp'),
        stageSourceText: $('#stageSourceText'),
        mouseHandGroup: $('#mouseHandGroup'),
        mouseHandBtns: $$('#mouseHandGroup [data-mouse-hand]'),
        btnCamPreview: $('#btnCamPreview'),
        btnSimPlay: $('#btnSimPlay'),
        btnResetPhysics: $('#btnResetPhysics'),
        stageFps: $('#stageFps'),
        stageCanvas: $('#stageCanvas'),
        gateLamps: $('#gateLamps'),
        lastEventChip: $('#lastEventChip'),
        tabBtns: $$('#tabBar [data-tab]'),
        hoverHelp: $('#hoverHelp'),
        ioCounters: $('#ioCounters'),
        langSelect: $('#langSelect'),
        fileImportInput: $('#fileImportInput'),
        jsonModal: $('#jsonModal'),
        jsonModalTitle: $('#jsonModalTitle'),
        jsonModalText: $('#jsonModalText'),
        jsonModalError: $('#jsonModalError'),
        btnCloseJsonModal: $('#btnCloseJsonModal'),
        btnCopyJson: $('#btnCopyJson'),
        btnApplyJson: $('#btnApplyJson')
      };

      this.renderer = new this.RendererMod.StageRenderer(this._dom.stageCanvas);
      this.panels = new this.PanelsMod.StudioPanels(
        {
          routes: $('#panelRoutes'),
          zones_logic: $('#panelZonesLogic'),
          physics: $('#panelPhysics'),
          io: $('#panelIO')
        },
        {
          onSetDefaultChannel: ch => this._setDefaultChannel(ch),
          onUpdateRoute: (id, patch) => this._updateRoute(id, patch),
          onDeleteRoute: id => this._deleteRoute(id),
          onAddRoute: route => this._addRoute(route),
          onTestRoute: r => this._testRouteLearn(r),
          onAddZonePreset: shape => this._addZonePreset(shape),
          onUpdateZone: (id, patch) => this._updateZone(id, patch),
          onDeleteZone: id => this._deleteZone(id),
          onAddQuickRule: () => this._addQuickRule(),
          onUpdateRule: (id, patch) => this._updateRule(id, patch),
          onDeleteRule: id => this._deleteRule(id),
          onSetWorldParam: (k, v) => this._setWorldParam(k, v),
          onResetPhysics: () => this._resetPhysics(),
          onAddObjectPreset: kind => this._addObjectPreset(kind),
          onUpdateObject: (id, patch) => this._updateObject(id, patch),
          onDeleteObject: id => this._deleteObject(id),
          onInjectMidi: msg => this.injectMidi(msg),
          onInjectOsc: msg => this.injectOsc(msg),
          onInjectMidi2Ump: words => this.injectMidi2Ump(words),
          onToggleOscQuery: en => this.setOscQueryEnabled(en),
          onToggleMidi2: en => this.setMidi2Enabled(en),
          onGetOscQueryTree: () => this.getOscQuerySnapshot(),
          onClearLogs: () => this.transport.clearLogs(),
          onImportFile: () => this.transport.requestImportFile(this._dom.fileImportInput),
          onExportFile: () => this._exportToFile(),
          onOpenJsonModal: () => this._openJsonModal()
        }
      );

      this._bindEvents();
      const initLang = root.MotionI18n?.getLang ? root.MotionI18n.getLang() : 'zh-TW';
      if (this._dom.langSelect) this._dom.langSelect.value = initLang;
      if (root.MotionI18n?.setLang) root.MotionI18n.setLang(initLang);
      root.MotionI18n?.applyDom?.(document);

      let initialPreset = 'bimanual-gate-combo';
      try {
        const qp = new URLSearchParams(root.location?.search || '').get('preset');
        if (qp && this.Presets.get(qp)) initialPreset = qp;
      } catch (_) {}
      this.selectPreset(initialPreset);
      this._startLoop();
    }

    getLang() {
      return root.MotionI18n?.getLang ? root.MotionI18n.getLang() : 'zh-TW';
    }

    setLang(code) {
      if (!root.MotionI18n?.setLang) return this.getLang();
      const next = root.MotionI18n.setLang(code);
      if (this._dom.langSelect) this._dom.langSelect.value = next;
      root.MotionI18n.applyDom(document);
      if (this.transport) {
        if (!this.transport.cameraActive) this.transport.cameraStatus = tr('io.camStandby');
        if (this.transport.midiInCount === 0) this.transport.lastMidiInText = tr('io.noInput');
        if (this.transport.oscInCount === 0) this.transport.lastOscInText = tr('io.noInput');
      }
      if (this._dom.presetDesc && this.project) {
        const descKey = `preset.${this.project.id}.desc`;
        const localized = tr(descKey);
        this._dom.presetDesc.textContent = localized !== descKey ? localized : (this.project.description || this.project.name || '');
      }
      if (this._dom.hoverHelp) {
        this._dom.hoverHelp.textContent = tr('status.hoverDefault');
      }
      if (!this._hasEventSummary) {
        this._lastEventSummary = tr('stage.noEvent');
      }
      if (this.transport?.oscQueryEnabled && this.transport.hasNative && this.runtime?.getOscQueryTree) {
        const hi = this.runtime.getOscQueryHostInfo({ oscInPort: this.transport.oscInPort });
        const tree = this.runtime.getOscQueryTree({
          oscInPort: this.transport.oscInPort,
          routeValues: this._lastStepRes?.routeValues,
          localizeName: s => (root.MotionI18n?.itemName ? root.MotionI18n.itemName(s) : s)
        });
        this.transport.pushOscQueryTree(tree, hi);
      }
      this._setStatus(tr('status.ready'));
      this._syncHeaderControls();
      this._refreshPanels();
      this.stepOnce(0);
      return next;
    }

    setOscQueryEnabled(en) {
      const next = Boolean(en);
      const tree = this.runtime?.getOscQueryTree ? this.runtime.getOscQueryTree({
        oscInPort: this.transport.oscInPort,
        routeValues: this._lastStepRes?.routeValues,
        localizeName: s => (root.MotionI18n?.itemName ? root.MotionI18n.itemName(s) : s)
      }) : null;
      const hi = this.runtime?.getOscQueryHostInfo ? this.runtime.getOscQueryHostInfo({ oscInPort: this.transport.oscInPort }) : null;
      this.transport.setOscQuery(next, this.transport.oscQueryPort, tree, hi);
      if (next) {
        this._setStatus(
          this.transport.hasNative ? tr('status.oscQueryOn', { port: this.transport.oscQueryPort }) : tr('status.oscQueryPreview'),
          this.transport.hasNative ? 'live' : 'normal'
        );
      } else {
        this._setStatus(tr('status.oscQueryOff'), 'normal');
      }
      this._refreshPanels();
      return next;
    }

    setMidi2Enabled(en) {
      const next = Boolean(en);
      this.transport.setMidi2Out(next);
      this._setStatus(next ? tr('status.midi2On') : tr('status.midi2Off'), next ? 'live' : 'normal');
      this._refreshPanels();
      return next;
    }

    getOscQuerySnapshot() {
      if (!this.runtime?.getOscQueryTree) return null;
      return {
        hostInfo: this.runtime.getOscQueryHostInfo({ oscInPort: this.transport.oscInPort }),
        tree: this.runtime.getOscQueryTree({
          oscInPort: this.transport.oscInPort,
          routeValues: this._lastStepRes?.routeValues,
          localizeName: s => (root.MotionI18n?.itemName ? root.MotionI18n.itemName(s) : s)
        })
      };
    }

    injectMidi2Ump(words) {
      if (!this.runtime?.ingestMidi2Ump) return null;
      return this.runtime.ingestMidi2Ump(words, this._clockMs);
    }

    _bindEvents() {
      const d = this._dom;

      // Preset flat toggle buttons
      for (const btn of d.presetBtns) {
        btn.addEventListener('click', () => this.selectPreset(btn.dataset.preset));
      }

      // Workspace mode buttons
      d.btnPerform.addEventListener('click', () => this.setWorkspaceMode('perform'));
      d.btnEdit.addEventListener('click', () => this.setWorkspaceMode('edit'));

      // Output toggles & Panic
      d.btnSound.addEventListener('click', async () => {
        if (this.transport.audio.enabled) {
          this.transport.audio.stop();
          this._setStatus(tr('status.soundOff'));
        } else {
          const ok = await this.transport.audio.enable();
          this._setStatus(ok ? tr('status.soundOn') : tr('status.soundFail'), ok ? 'live' : 'warn');
        }
        this._syncHeaderControls();
      });

      d.btnMidiOut.addEventListener('click', async () => {
        if (this.workspaceMode === 'edit') {
          this._setStatus(tr('status.midiEditWarn'), 'warn');
          return;
        }
        const next = !this.transport.midiOutEnabled;
        if (next) this._frozenByPanic = false;
        await this.transport.setMidiOut(next);
        this._setStatus(next ? tr('status.midiOn') : tr('status.midiOff'), next ? 'live' : 'normal');
        this._refreshPanels();
      });

      d.btnOscOut.addEventListener('click', () => {
        if (this.workspaceMode === 'edit') {
          this._setStatus(tr('status.oscEditWarn'), 'warn');
          return;
        }
        const next = !this.transport.oscOutEnabled;
        if (next) this._frozenByPanic = false;
        this.transport.setOscOut(next);
        this._setStatus(next ? tr('status.oscOn') : tr('status.oscOff'), next ? 'live' : 'normal');
        this._refreshPanels();
      });

      d.btnPanic.addEventListener('click', () => this.panic());

      if (d.langSelect) {
        d.langSelect.addEventListener('change', e => this.setLang(e.target.value));
      }

      // Input source flat toggle buttons
      for (const btn of d.inputBtns) {
        btn.addEventListener('click', async () => {
          const mode = btn.dataset.input;
          if (mode === 'midi') {
            const next = !this.transport.midiInEnabled;
            await this.transport.setMidiIn(next);
            this._setStatus(next ? tr('status.midiInOn') : tr('status.midiInOff'), next ? 'live' : 'normal');
            this._syncHeaderControls();
            this._refreshPanels();
            return;
          }
          if (mode === 'osc') {
            const next = !this.transport.oscInEnabled;
            this.transport.setOscIn(next);
            this._setStatus(next ? tr('status.oscInOn') : tr('status.oscInOff'), next ? 'live' : 'normal');
            this._syncHeaderControls();
            this._refreshPanels();
            return;
          }
          this.setMode(mode);
        });
      }

      // Stage toolbar buttons
      for (const btn of d.mouseHandBtns) {
        btn.addEventListener('click', () => {
          this.mouseHand = btn.dataset.mouseHand;
          this.mouseHands[this.mouseHand].present = true;
          this._syncHeaderControls();
        });
      }

      d.btnCamPreview.addEventListener('click', () => {
        const show = this.transport.setShowCamera(!this.transport.showCamera);
        d.btnCamPreview.textContent = show ? tr('stage.camOn') : tr('stage.camOff');
        d.btnCamPreview.classList.toggle('active', show);
        d.btnCamPreview.setAttribute('aria-pressed', String(show));
      });

      d.btnSimPlay.addEventListener('click', () => this.toggleSim());
      d.btnResetPhysics.addEventListener('click', () => this._resetPhysics());

      // Right inspector 4 tabs
      for (const btn of d.tabBtns) {
        btn.addEventListener('click', () => {
          this.activeTab = btn.dataset.tab;
          for (const b of d.tabBtns) {
            const active = b.dataset.tab === this.activeTab;
            b.classList.toggle('active', active);
            b.setAttribute('aria-selected', String(active));
          }
          this.panels.setTab(this.activeTab);
          this._refreshPanels();
        });
      }

      // Stage canvas interactions (drag zones + virtual mouse hand pinch)
      this._bindCanvasPointerEvents(d.stageCanvas);

      // Hover help
      document.addEventListener('pointerover', e => {
        const tipped = e.target?.closest?.('[data-tip]');
        if (tipped && d.hoverHelp) {
          d.hoverHelp.textContent = tipped.dataset.tip;
        }
      });
      document.addEventListener('pointerout', e => {
        if (!e.relatedTarget || !e.relatedTarget.closest?.('[data-tip]')) {
          if (d.hoverHelp) d.hoverHelp.textContent = tr('status.hoverDefault');
        }
      });

      // Keyboard Esc Panic & Space Sim toggle
      root.addEventListener('keydown', e => {
        if (e.code === 'Escape') {
          if (d.jsonModal?.open) {
            d.jsonModal.close();
          } else {
            this.panic();
          }
        }
      });

      // File Import & Modal
      d.fileImportInput.addEventListener('change', e => {
        const file = e.target.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          try {
            const parsed = JSON.parse(String(reader.result));
            this.importProject(parsed);
            this._setStatus(tr('status.importedFile', { name: file.name }), 'live');
          } catch (err) {
            this._setStatus(tr('status.importFail', { msg: err.message }), 'warn');
          }
        };
        reader.readAsText(file, 'utf-8');
      });

      d.btnCloseJsonModal.addEventListener('click', () => d.jsonModal.close());
      d.btnCopyJson.addEventListener('click', async () => {
        try {
          await navigator.clipboard?.writeText(d.jsonModalText.value);
          d.jsonModalError.textContent = tr('status.copied');
        } catch (_) {
          d.jsonModalError.textContent = tr('status.copyManual');
        }
      });
      d.btnApplyJson.addEventListener('click', () => {
        try {
          const parsed = JSON.parse(d.jsonModalText.value);
          this.importProject(parsed);
          d.jsonModalError.textContent = '';
          d.jsonModal.close();
          this._setStatus(tr('status.jsonApplied'), 'live');
        } catch (err) {
          d.jsonModalError.textContent = '⚠ ' + err.message;
        }
      });
    }

    _bindCanvasPointerEvents(canvas) {
      if (!canvas) return;

      const updateMouseHandPos = (nx, ny, e) => {
        if (e.shiftKey && e.type === 'pointerdown') {
          this.mouseHand = this.mouseHand === 'R' ? 'L' : 'R';
          this._syncHeaderControls();
        }
        const hand = this.mouseHands[this.mouseHand];
        hand.present = true;
        hand.x = nx;
        hand.y = ny;
        hand.pinchAmt = this._mouseDown ? 1.0 : 0.0;
        this._hasPendingInjectedFrame = false;
      };

      canvas.addEventListener('pointerdown', e => {
        const pt = this.renderer.canvasToNorm(e.clientX, e.clientY);
        const dyn = this.runtime?.zones?._dynamicCenters;
        const handleOnly = this.inputMode === 'mouse' && this.workspaceMode !== 'edit';
        const hit = this.renderer.hitTestZone(pt.x, pt.y, this.project?.zones, dyn, pt.aspect, handleOnly);

        if (hit) {
          this._dragZone = { id: hit.zone.id, dx: hit.dx, dy: hit.dy, lastX: pt.x, lastY: pt.y };
          this.selectedZoneId = hit.zone.id;
          canvas.setPointerCapture?.(e.pointerId);
          canvas.style.cursor = 'grabbing';
          this._refreshPanels();
          return;
        }

        if (this.inputMode === 'mouse' || e.shiftKey) {
          this._frozenByPanic = false;
          this._mouseDown = true;
          if (this.inputMode !== 'mouse' && e.shiftKey) {
            // Allow Shift+drag auxiliary hand simulation without leaving current input mode
          }
          updateMouseHandPos(pt.x, pt.y, e);
          canvas.setPointerCapture?.(e.pointerId);
        }
      });

      canvas.addEventListener('pointermove', e => {
        const pt = this.renderer.canvasToNorm(e.clientX, e.clientY);

        if (this._dragZone) {
          const z = (this.project?.zones || []).find(item => item.id === this._dragZone.id);
          if (z) {
            if (z.shape === 'polygon' && Array.isArray(z.points)) {
              const stepDx = pt.x - this._dragZone.lastX;
              const stepDy = pt.y - this._dragZone.lastY;
              this._dragZone.lastX = pt.x;
              this._dragZone.lastY = pt.y;
              z.points = z.points.map(([px, py]) => [clamp(px + stepDx, 0.01, 0.99), clamp(py + stepDy, 0.01, 0.99)]);
            } else {
              z.x = clamp(pt.x - this._dragZone.dx, 0.02, 0.98);
              z.y = clamp(pt.y - this._dragZone.dy, 0.02, 0.98);
            }
            this._syncZoneGeometryLive(z);
          }
          return;
        }

        const dyn = this.runtime?.zones?._dynamicCenters;
        const handleOnly = this.inputMode === 'mouse' && this.workspaceMode !== 'edit';
        const hit = this.renderer.hitTestZone(pt.x, pt.y, this.project?.zones, dyn, pt.aspect, handleOnly);
        this.hoveredZoneId = hit ? hit.zone.id : null;
        canvas.style.cursor = hit ? 'grab' : (this.inputMode === 'mouse' ? 'crosshair' : 'default');

        if (this.inputMode === 'mouse') {
          updateMouseHandPos(pt.x, pt.y, e);
        }
      });

      const endDrag = () => {
        if (this._dragZone) {
          this._dragZone = null;
          canvas.style.cursor = 'default';
          if (this.activeTab === 'zones_logic') this._refreshPanels();
        }
        if (this._mouseDown) {
          this._mouseDown = false;
          this.mouseHands[this.mouseHand].pinchAmt = 0;
        }
      };

      canvas.addEventListener('pointerup', endDrag);
      canvas.addEventListener('pointercancel', endDrag);
      canvas.addEventListener('lostpointercapture', endDrag);
    }

    _syncZoneGeometryLive(z) {
      const compiled = this.runtime?.zones?._zoneMap?.get(z.id);
      if (!compiled) return;
      if (z.shape === 'polygon' && Array.isArray(z.points)) {
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, sx = 0, sy = 0;
        for (const [x, y] of z.points) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
          sx += x;
          sy += y;
        }
        compiled.poly = {
          pts: z.points.map(p => [p[0], p[1]]),
          minX, maxX, minY, maxY,
          bboxW: Math.max(1e-6, maxX - minX),
          bboxH: Math.max(1e-6, maxY - minY),
          centroidX: sx / z.points.length,
          centroidY: sy / z.points.length
        };
        compiled.x = compiled.poly.centroidX;
        compiled.y = compiled.poly.centroidY;
      } else {
        compiled.x = z.x;
        compiled.y = z.y;
      }
    }

    // ==================== CORE RUNTIME & PROJECT MANAGEMENT ====================
    selectPreset(id) {
      this._frozenByPanic = false;
      const preset = this.Presets.get(id) || this.Presets.list()[0];
      if (!preset) return null;
      this._flushOutputsIfNeeded();

      this.project = structuredClone(preset);
      this.selectedZoneId = this.project.zones?.[0]?.id || null;
      this.sim.setPreset(this.project.id);
      this._clockMs = 0;
      this._lastMidiOut = [];
      this._lastOscOut = [];
      this._hasEventSummary = false;
      this._lastEventSummary = tr('stage.noEvent');
      this.renderer?.resetEffects();

      this._rebuildRuntime(false);

      // Update preset button states & subtitle
      if (this._dom.presetBtns) {
        for (const btn of this._dom.presetBtns) {
          btn.classList.toggle('active', btn.dataset.preset === this.project.id);
        }
      }
      if (this._dom.presetDesc) {
        const descKey = `preset.${this.project.id}.desc`;
        const locDesc = tr(descKey);
        this._dom.presetDesc.textContent = locDesc !== descKey ? locDesc : (this.project.description || this.project.name || '');
      }

      const pLblKey = `preset.${this.project.id}.label`;
      const pName = tr(pLblKey) !== pLblKey ? tr(pLblKey) : (this.project.name || this.project.id);
      this._setStatus(tr('status.loaded', { name: pName }), 'live');
      this._syncHeaderControls();
      this._refreshPanels();
      this.stepOnce(0);
      return structuredClone(this.project);
    }

    _rebuildRuntime(preserveExternalBus = true) {
      let savedExternal = null;
      if (preserveExternalBus && this.runtime?.bus) {
        const sigs = this.runtime.bus._signals || {};
        const camKeys = this.runtime.bus._cameraSignalKeys || new Set();
        savedExternal = {};
        for (const [k, v] of Object.entries(sigs)) {
          if (!camKeys.has(k) && !k.startsWith('zone.') && !k.startsWith('obj.') && !k.startsWith('state.')) {
            savedExternal[k] = v;
          }
        }
      }

      this.runtime = new this.Runtime(this.project);
      if (savedExternal) {
        for (const [k, v] of Object.entries(savedExternal)) {
          try {
            this.runtime.setSignal(k, v, 1);
          } catch (_) {}
        }
      }
      this._clockMs = Math.max(this._clockMs, 0);
    }

    _commitStructuralChange(candidateProject, statusOkMsg = tr('status.updated')) {
      this.Runtime.validateProject(candidateProject);
      this.project = structuredClone(candidateProject);
      this._rebuildRuntime(true);
      this._refreshPanels();
      this.stepOnce(0);
      if (statusOkMsg) this._setStatus(statusOkMsg, 'live');
      return true;
    }

    _flushOutputsIfNeeded() {
      if (!this.runtime) return null;
      const flushed = this.runtime.flushAll();
      if (this.workspaceMode !== 'edit') {
        this.transport.sendMidi(flushed.midi || []);
        this.transport.sendMidi2(flushed.midi2 || []);
        this.transport.sendOsc(flushed.osc || []);
      }
      this.transport.audio.panic();
      return flushed;
    }

    setMode(mode) {
      this._frozenByPanic = false;
      const m = mode === 'demo' ? 'sim' : (mode === 'hands' ? 'camera' : String(mode || 'sim'));

      if (m === 'midi') {
        this.transport.setMidiIn(true);
        this.simPlaying = false;
        this.transport.stopCamera();
        this._setStatus(tr('status.midiInOn'), 'live');
        this._syncHeaderControls();
        this._refreshPanels();
        return;
      }
      if (m === 'osc') {
        this.transport.setOscIn(true);
        this.simPlaying = false;
        this.transport.stopCamera();
        this._setStatus(tr('status.oscInOn'), 'live');
        this._syncHeaderControls();
        this._refreshPanels();
        return;
      }

      this.inputMode = m;
      if (m === 'camera') {
        this.simPlaying = false;
        this.transport.startCamera();
        this._setStatus(tr('status.modeCam'), 'live');
      } else if (m === 'mouse') {
        this.transport.stopCamera();
        this.simPlaying = false;
        this.mouseHands[this.mouseHand].present = true;
        this._setStatus(tr('status.modeMouse'), 'live');
      } else {
        this.inputMode = 'sim';
        this.transport.stopCamera();
        this.simPlaying = true;
        this._setStatus(tr('status.modeSim'), 'live');
      }

      this._syncHeaderControls();
      this._refreshPanels();
    }

    setWorkspaceMode(w) {
      const target = (w === 'edit' || w === '編輯') ? 'edit' : 'perform';
      if (target === this.workspaceMode) return;

      if (target === 'edit') {
        const flushed = this.runtime ? this.runtime.flushAll() : null;
        if (flushed) {
          this.transport.sendMidi(flushed.midi || []);
          this.transport.sendMidi2(flushed.midi2 || []);
          this.transport.sendOsc(flushed.osc || []);
        }
        this.transport.audio.panic();
        this.workspaceMode = 'edit';
        this._setStatus(tr('status.enteredEdit'), 'warn');
      } else {
        this.workspaceMode = 'perform';
        this._setStatus(tr('status.enteredPerform'), 'live');
      }

      this._syncHeaderControls();
      this._refreshPanels();
      this.stepOnce(0);
    }

    toggleSim(on) {
      const next = on === undefined ? !this.simPlaying : Boolean(on);
      if (next) this._frozenByPanic = false;
      this.simPlaying = next;
      if (next && this.inputMode !== 'sim') {
        this.inputMode = 'sim';
        this.transport.stopCamera();
      }
      this._syncHeaderControls();
      this._setStatus(next ? tr('status.simResumed') : tr('status.simPaused'));
      return this.simPlaying;
    }

    // ==================== STEPPING & INPUT INJECTION ====================
    _onCameraFrame(frame) {
      if (!this.runtime || !frame) return;
      this.injectCameraFrame(frame);
    }

    injectCameraFrame(frame, fromUser = true) {
      if (!this.runtime || !frame || typeof frame !== 'object') return null;
      const cloned = structuredClone(frame);
      if (!finite(cloned.t) || cloned.t <= this.runtime.bus._lastCameraT) {
        this._clockMs = Math.max(this._clockMs + 0.5, this.runtime.bus._lastCameraT + 0.5);
        cloned.t = this._clockMs;
      } else if (cloned.t > this._clockMs) {
        this._clockMs = cloned.t;
      }
      if (fromUser) this._hasPendingInjectedFrame = true;
      return this.runtime.ingestCamera(cloned);
    }

    injectMidi(msg) {
      if (!this.runtime || !msg) return null;
      const copy = { ...msg };
      if (!finite(copy.t)) copy.t = this._clockMs;
      return this.runtime.ingestMidi(copy);
    }

    injectOsc(msg) {
      if (!this.runtime || !msg) return null;
      const copy = { ...msg };
      if (!finite(copy.t)) copy.t = this._clockMs;
      return this.runtime.ingestOsc(copy);
    }

    stepOnce(dtMs = 16.6667) {
      if (!this.runtime) return null;
      const stepDt = finite(dtMs) && dtMs >= 0 ? Math.min(100, dtMs) : 16.6667;
      this._clockMs += stepDt;

      // Feed active source frame
      if (this.inputMode === 'sim' && this.simPlaying && stepDt > 0) {
        const simData = this.sim.step(stepDt, this._clockMs);
        if (simData?.frame) {
          this.injectCameraFrame(simData.frame, false);
        }
        if (Array.isArray(simData?.midi)) {
          for (const m of simData.midi) this.runtime.ingestMidi(m);
        }
        if (Array.isArray(simData?.osc)) {
          for (const o of simData.osc) this.runtime.ingestOsc(o);
        }
      } else if (this.inputMode === 'mouse' && !this._hasPendingInjectedFrame) {
        const vFrame = createVirtualHandFrame(this.mouseHands, this._clockMs + 0.01, this.renderer?.aspect || 16 / 9);
        this.injectCameraFrame(vFrame, false);
      }
      this._hasPendingInjectedFrame = false;

      const suppressed = this.workspaceMode === 'edit';
      const res = this.runtime.step(this._clockMs, { suppressed });
      this._lastStepRes = res;

      // Dispatch outputs ONLY when NOT suppressed
      if (!suppressed) {
        if (res.midi?.length) {
          this._lastMidiOut = res.midi.slice();
          this.transport.sendMidi(res.midi);
        }
        if (res.midi2?.length) {
          this.transport.sendMidi2(res.midi2);
        }
        if (res.osc?.length) {
          this._lastOscOut = res.osc.slice();
          this.transport.sendOsc(res.osc);
        }
        if (res.audioCues?.length) {
          this._audioCueTotal += res.audioCues.length;
          for (const cue of res.audioCues) {
            this.transport.audio.playCue(cue);
            this.transport.pushLog('cue', 'AUDIO', String(cue.cue || cue.voice || 'cue'));
          }
        }
        this._dispatchPhysicsFallbackAudio(res);
        this.transport.audio.modulate(res.routeValues, res.snapshot);
      }

      if (this.transport.oscQueryEnabled && this.transport.hasNative && this.runtime?.getOscQueryTree) {
        const hi = this.runtime.getOscQueryHostInfo({ oscInPort: this.transport.oscInPort });
        const tree = this.runtime.getOscQueryTree({
          oscInPort: this.transport.oscInPort,
          routeValues: res.routeValues,
          localizeName: s => (root.MotionI18n?.itemName ? root.MotionI18n.itemName(s) : s)
        });
        this.transport.pushOscQueryTree(tree, hi);
      }

      this._updateStageOverlay(res);
      this._renderStage(res);
      this.panels?.updateLive({
        ...this._buildUIStateSnapshot(),
        snapshot: res.snapshot,
        zones: res.zones,
        logic: res.logic,
        physics: res.physics,
        routeValues: res.routeValues
      });

      return res;
    }

    _dispatchPhysicsFallbackAudio(res) {
      if (!this.transport.audio.enabled) return;
      const physEvents = res.physics?.events || [];
      if (physEvents.length === 0) return;
      const hasExplicitAudio = (res.audioCues?.length || 0) > 0;

      for (const ev of physEvents) {
        if (!ev) continue;
        if (ev.type === 'pluck') {
          this.transport.audio.playCue({ cue: 'pluck', velocity: Math.round((ev.impact || 0.7) * 120) });
        } else if (ev.type === 'arrow_launch') {
          this.transport.audio.playCue({ cue: 'bow_release', velocity: Math.round((ev.tension || 0.75) * 120) });
        } else if (ev.type === 'arrow_hit') {
          this.transport.audio.playCue({ cue: 'arrow_hit', note: 62, velocity: Math.round((ev.impact || 0.8) * 115) });
        } else if (!hasExplicitAudio && ev.type === 'paddle_hit') {
          const evId = String(ev.id || '');
          const isLeft = /paddle_?l\b|left|^l\b/i.test(evId)
            ? true
            : (/paddle_?r\b|right|^r\b/i.test(evId) ? false : (ev.x ?? 0.5) < 0.5);
          this.transport.audio.playCue({ cue: isLeft ? 'pong_L' : 'pong_R', velocity: Math.round((ev.impact || 0.7) * 115) });
        } else if (!hasExplicitAudio && ev.type === 'wall_hit') {
          this.transport.audio.playCue({ cue: 'wall', velocity: Math.round((ev.impact || 0.55) * 100) });
        }
      }
    }

    _renderStage(res) {
      if (!this.renderer || !res) return;
      const backdrop = this.transport.getCameraBackdrop(res.snapshot?.t);
      this.renderer.render({
        dtMs: res.dtMs || 16.67,
        project: this.project,
        snapshot: res.snapshot,
        zones: res.zones,
        dynamicCenters: this.runtime?.zones?._dynamicCenters,
        logic: res.logic,
        physics: res.physics,
        workspaceMode: this.workspaceMode,
        inputMode: this.inputMode,
        simPlaying: this.simPlaying,
        mouseHand: this.mouseHand,
        selectedZoneId: this.selectedZoneId,
        hoveredZoneId: this.hoveredZoneId,
        backdrop,
        showCamera: this.transport.showCamera
      });
    }

    _updateStageOverlay(res) {
      const d = this._dom;
      if (!d.gateLamps) return;

      // Update Gate lamps row
      const states = res.logic?.states || {};
      const entries = Object.entries(states);
      if (entries.length === 0) {
        d.gateLamps.replaceChildren();
      } else {
        const chips = entries.map(([k, v]) => {
          const span = document.createElement('span');
          span.className = `gateChip${v ? ' on' : ''}`;
          span.textContent = `${k} ${v ? 'ON' : 'OFF'}`;
          return span;
        });
        d.gateLamps.replaceChildren(...chips);
      }

      // Latest discrete trigger summary
      const actions = res.logic?.actions || [];
      for (const act of actions) {
        if (act.type === 'midi_note') {
          this._hasEventSummary = true;
          this._lastEventSummary = tr('event.note', {
            note: act.note,
            chord: act.chord?.length ? tr('event.chord') : '',
            src: act.sourceId || ''
          });
        } else if (act.type === 'osc_msg') {
          this._hasEventSummary = true;
          this._lastEventSummary = tr('event.osc', { address: act.address });
        }
      }
      if (actions.length === 0 && (res.physics?.events?.length || 0) > 0) {
        const ev = res.physics.events[0];
        const keyMap = {
          paddle_hit: 'event.paddle_hit',
          wall_hit: 'event.wall_hit',
          ball_hit: 'event.ball_hit',
          orbit_launch: 'event.orbit_launch',
          arrow_launch: 'event.arrow_launch',
          arrow_hit: 'event.arrow_hit',
          pluck: 'event.pluck'
        };
        if (keyMap[ev.type]) {
          this._hasEventSummary = true;
          this._lastEventSummary = `✦ ${tr(keyMap[ev.type])} (${ev.id})`;
        }
      }
      d.lastEventChip.textContent = this._lastEventSummary;

      // IO counters
      if (d.ioCounters) {
        d.ioCounters.textContent = tr('status.counters', {
          midi: this.transport.midiOutCount,
          ump: this.transport.midi2OutCount,
          osc: this.transport.oscOutCount
        });
      }
    }

    _startLoop() {
      if (typeof requestAnimationFrame !== 'function') return;
      const tick = ts => {
        if (this._lastRafTs === null) {
          this._lastRafTs = ts;
        }
        const dt = clamp(ts - this._lastRafTs, 0, 50);
        this._lastRafTs = ts;

        // FPS counter
        this._fpsAccum += dt;
        this._fpsFrames++;
        if (this._fpsAccum >= 500) {
          const fps = Math.round((this._fpsFrames * 1000) / this._fpsAccum);
          this._fpsDisplay = `${fps} FPS`;
          if (this._dom.stageFps) this._dom.stageFps.textContent = this._fpsDisplay;
          this._fpsAccum = 0;
          this._fpsFrames = 0;
        }

        // Only advance automatically on RAF when not frozen by emergency panic
        if (!this._frozenByPanic) {
          this.stepOnce(dt);
        }
        this._rafId = requestAnimationFrame(tick);
      };
      this._rafId = requestAnimationFrame(tick);
    }

    // ==================== MUTATION HANDLERS (ZONES, RULES, OBJECTS, ROUTES) ====================
    _setDefaultChannel(ch) {
      const next = structuredClone(this.project);
      next.defaultChannel = clamp(Math.round(ch), 1, 16);
      try {
        this._commitStructuralChange(next, tr('status.routeCh', { ch: next.defaultChannel }));
      } catch (err) {
        this._setStatus(err.message, 'warn');
      }
    }

    _updateRoute(id, patch) {
      const next = structuredClone(this.project);
      const r = (next.routes || []).find(item => item.id === id);
      if (!r) return;
      Object.assign(r, patch);
      this.project = next;
      try {
        this.Runtime.validateProject(next);
        this.runtime.patchbay.setRoutes(next.routes, next.defaultChannel ?? 1);
        this._setStatus(tr('status.routeUpd'), 'live');
      } catch (err) {
        this._setStatus(err.message, 'warn');
      }
      this._refreshPanels();
    }

    _deleteRoute(id) {
      const next = structuredClone(this.project);
      next.routes = (next.routes || []).filter(r => r.id !== id);
      this._commitStructuralChange(next, tr('status.routeDel'));
    }

    _addRoute(routeDef) {
      const next = structuredClone(this.project);
      if (!Array.isArray(next.routes)) next.routes = [];
      const id = routeDef.id || nextUniqueId(next.routes, 'route_');
      next.routes.push({ ...structuredClone(routeDef), id });
      this._commitStructuralChange(next, tr('status.routeAdd', { name: routeDef.name || id }));
    }

    _testRouteLearn(r) {
      if (this.workspaceMode === 'edit') {
        this._setStatus(tr('status.learnEditWarn'), 'warn');
        return;
      }
      if (!this.transport.midiOutEnabled) {
        this._setStatus(tr('status.learnNeedMidi'), 'warn');
        return;
      }
      const t = r.target;
      if (!t || !t.type?.startsWith('midi_')) return;
      const ch = clamp(t.channel ?? this.project.defaultChannel ?? 1, 1, 16);
      const msgs = [];
      if (t.type === 'midi_cc') {
        const st = 0xb0 + ch - 1;
        msgs.push([st, t.cc, 64]);
        if (t.bits === 14) msgs.push([st, t.cc + 32, 0]);
      } else if (t.type === 'midi_pb') {
        msgs.push([0xe0 + ch - 1, 0, 96]);
      } else if (t.type === 'midi_at') {
        msgs.push([0xd0 + ch - 1, 64]);
      }
      this.transport.sendMidi(msgs);
      this._setStatus(tr('status.learnSent', { name: r.name || r.id }), 'live');
    }

    addZone(zInput) {
      const next = structuredClone(this.project);
      if (!Array.isArray(next.zones)) next.zones = [];
      const offset = (next.zones.length % 4) * 0.04;
      const z = structuredClone(zInput || {});
      z.id = z.id || nextUniqueId(next.zones, 'zone_');
      z.shape = z.shape || 'circle';
      z.name = z.name || z.id;
      z.targets = Array.isArray(z.targets) && z.targets.length > 0 ? z.targets : ['anyHand'];
      z.exitMargin = finite(z.exitMargin) ? z.exitMargin : 0.1;
      z.color = z.color || '#c9a870';

      if (z.shape === 'circle') {
        z.x = finite(z.x) ? z.x : 0.45 + offset;
        z.y = finite(z.y) ? z.y : 0.45 + offset;
        z.r = finite(z.r) ? z.r : 0.11;
      } else if (z.shape === 'ellipse') {
        z.x = finite(z.x) ? z.x : 0.5 + offset;
        z.y = finite(z.y) ? z.y : 0.5 + offset;
        z.rx = finite(z.rx) ? z.rx : 0.13;
        z.ry = finite(z.ry) ? z.ry : 0.09;
      } else if (z.shape === 'rect') {
        z.x = finite(z.x) ? z.x : 0.5 + offset;
        z.y = finite(z.y) ? z.y : 0.5 + offset;
        z.w = finite(z.w) ? z.w : 0.16;
        z.h = finite(z.h) ? z.h : 0.14;
      } else if (z.shape === 'strip') {
        z.x = finite(z.x) ? z.x : 0.78 - offset;
        z.y = finite(z.y) ? z.y : 0.5;
        z.w = finite(z.w) ? z.w : 0.09;
        z.h = finite(z.h) ? z.h : 0.44;
        z.axis = z.axis || 'vertical';
      } else if (z.shape === 'polygon') {
        if (!Array.isArray(z.points) || z.points.length < 3) {
          const cx = 0.5 + offset, cy = 0.5 + offset;
          z.points = [
            [cx, cy - 0.12],
            [cx + 0.11, cy - 0.03],
            [cx + 0.07, cy + 0.11],
            [cx - 0.07, cy + 0.11],
            [cx - 0.11, cy - 0.03]
          ];
        }
      }

      next.zones.push(z);
      this.selectedZoneId = z.id;
      this._commitStructuralChange(next, tr('status.zoneAdd', { name: z.name }));
      return structuredClone(z);
    }

    _addZonePreset(shape) {
      const names = {
        circle: tr('panel.shape.circle'),
        rect: tr('panel.shape.rect'),
        strip: tr('panel.shape.strip'),
        polygon: tr('panel.shape.polygon')
      };
      const id = nextUniqueId(this.project?.zones, `zone_${shape}_`);
      return this.addZone({ id, name: `${names[shape] || shape} ${id.split('_').pop()}`, shape });
    }

    _updateZone(id, patch) {
      const next = structuredClone(this.project);
      const z = (next.zones || []).find(item => item.id === id);
      if (!z) return;
      Object.assign(z, patch);
      try {
        this._commitStructuralChange(next, tr('status.zoneUpd'));
      } catch (err) {
        this._setStatus(err.message, 'warn');
      }
    }

    _deleteZone(id) {
      const next = structuredClone(this.project);
      next.zones = (next.zones || []).filter(z => z.id !== id);
      if (this.selectedZoneId === id) this.selectedZoneId = next.zones[0]?.id || null;
      this._commitStructuralChange(next, tr('status.zoneDel'));
    }

    _addQuickRule() {
      const next = structuredClone(this.project);
      if (!Array.isArray(next.rules)) next.rules = [];
      const z = (next.zones || []).find(item => item.id === this.selectedZoneId) || next.zones?.[0];
      const id = nextUniqueId(next.rules, 'rule_');
      const whenExpr = z ? `zone.${z.id}.active == 1` : 'L.pinching == 1';
      next.rules.push({
        id,
        name: z ? `${z.name || z.id} Gate` : 'Pinch Gate',
        type: 'gate',
        stateKey: id,
        when: whenExpr,
        dwellMs: 50,
        dropGraceMs: 40,
        releaseMs: 40,
        cooldownMs: 0,
        onEnter: [{ type: 'audio_cue', cue: 'gate_on' }],
        onExit: [{ type: 'audio_cue', cue: 'gate_off' }]
      });
      this._commitStructuralChange(next, tr('status.ruleAdd', { id }));
    }

    _updateRule(id, patch) {
      const next = structuredClone(this.project);
      const r = (next.rules || []).find(item => item.id === id);
      if (!r) return;
      Object.assign(r, patch);
      try {
        this._commitStructuralChange(next, tr('status.ruleUpd'));
      } catch (err) {
        this._setStatus(err.message, 'warn');
      }
    }

    _deleteRule(id) {
      const next = structuredClone(this.project);
      next.rules = (next.rules || []).filter(r => r.id !== id);
      this._commitStructuralChange(next, tr('status.ruleDel'));
    }

    _setWorldParam(key, val) {
      if (!this.project.physics) this.project.physics = { world: {}, objects: [] };
      if (!this.project.physics.world) this.project.physics.world = {};
      this.project.physics.world[key] = val;
      this.runtime?.physics?.setParam('world.' + key, val);
    }

    _resetPhysics() {
      this._frozenByPanic = false;
      this.runtime?.physics?.reset();
      this.renderer?.resetEffects();
      this.stepOnce(0);
      this._setStatus(tr('status.phyReset'));
    }

    addObject(objInput) {
      const next = structuredClone(this.project);
      if (!next.physics) next.physics = { world: { gravity: 0.85, airDrag: 0.08, wallRestitution: 0.86, bounds: { x0: 0.02, y0: 0.04, x1: 0.98, y1: 0.96 } }, objects: [] };
      if (!Array.isArray(next.physics.objects)) next.physics.objects = [];

      const o = structuredClone(objInput || {});
      o.type = o.type || 'ball';
      o.id = o.id || nextUniqueId(next.physics.objects, o.type + '_');
      o.name = o.name || o.id;

      if (o.type === 'ball') {
        o.x = finite(o.x) ? o.x : 0.45;
        o.y = finite(o.y) ? o.y : 0.38;
        o.z = finite(o.z) ? o.z : 0.5;
        o.vx = finite(o.vx) ? o.vx : 0.15;
        o.vy = finite(o.vy) ? o.vy : 0;
        o.vz = finite(o.vz) ? o.vz : 0;
        o.radius = finite(o.radius) ? o.radius : 0.036;
        o.mass = finite(o.mass) ? o.mass : 1;
        o.restitution = finite(o.restitution) ? o.restitution : 0.9;
        o.gravityScale = finite(o.gravityScale) ? o.gravityScale : 0.6;
        o.interactMode = o.interactMode || 'grab_throw';
        o.bindHand = o.bindHand || 'any';
        o.orbitRadius = finite(o.orbitRadius) ? o.orbitRadius : 0.085;
        o.orbitAccel = finite(o.orbitAccel) ? o.orbitAccel : 7.0;
        o.maxOmega = finite(o.maxOmega) ? o.maxOmega : 15;
        o.grabDist = finite(o.grabDist) ? o.grabDist : 0.16;
        o.color = o.color || '#d4b47c';
      } else if (o.type === 'paddle') {
        o.x = finite(o.x) ? o.x : 0.5;
        o.y = finite(o.y) ? o.y : 0.65;
        o.width = finite(o.width) ? o.width : 0.20;
        o.height = finite(o.height) ? o.height : 0.03;
        o.angle = finite(o.angle) ? o.angle : 0;
        o.bindTarget = o.bindTarget || 'R.palm';
        o.angleFrom = o.angleFrom || (o.bindTarget === 'L.palm' ? 'L.palmAngle' : 'R.palmAngle');
        o.restitution = finite(o.restitution) ? o.restitution : 1.05;
        o.velocityBoost = finite(o.velocityBoost) ? o.velocityBoost : 0.45;
        o.color = o.color || '#c9a870';
      } else if (o.type === 'string') {
        o.ax = finite(o.ax) ? o.ax : 0.26;
        o.ay = finite(o.ay) ? o.ay : 0.30;
        o.bx = finite(o.bx) ? o.bx : 0.26;
        o.by = finite(o.by) ? o.by : 0.70;
        o.bindHand = o.bindHand || 'any';
        o.grabDist = finite(o.grabDist) ? o.grabDist : 0.18;
        o.maxPull = finite(o.maxPull) ? o.maxPull : 0.22;
        o.launchSpeed = finite(o.launchSpeed) ? o.launchSpeed : 2.6;
        o.color = o.color || '#d4b47c';
        if (!o.spawnArrowId) {
          const arrowId = nextUniqueId(next.physics.objects, 'arrow_');
          o.spawnArrowId = arrowId;
          next.physics.objects.push({
            id: arrowId,
            type: 'arrow',
            name: tr('panel.phy.arrow') + ' ' + arrowId.split('_').pop(),
            x: (o.ax + o.bx) * 0.5,
            y: (o.ay + o.by) * 0.5,
            vx: 0,
            vy: 0,
            angle: 0,
            length: 0.068,
            gravityScale: 0.35,
            active: false,
            stickOnHit: true,
            ttlMs: 4500,
            color: '#ece7de'
          });
        }
      }

      next.physics.objects.push(o);
      this._commitStructuralChange(next, tr('status.objAdd', { name: o.name }));
      return structuredClone(o);
    }

    _addObjectPreset(kind) {
      if (kind === 'orbit_ball') {
        return this.addObject({ type: 'ball', name: tr('panel.phy.orbitBall'), interactMode: 'orbit_launch', x: 0.35, y: 0.46, vx: 0, vy: 0 });
      }
      if (kind === 'ball') {
        return this.addObject({ type: 'ball', name: tr('panel.phy.ball'), interactMode: 'grab_throw', x: 0.5, y: 0.35 });
      }
      if (kind === 'paddle') {
        const hasL = (this.project?.physics?.objects || []).some(o => o.type === 'paddle' && o.bindTarget === 'L.palm');
        const bt = hasL ? 'R.palm' : 'L.palm';
        return this.addObject({ type: 'paddle', name: `${tr('panel.phy.paddle')} ${bt[0]}`, bindTarget: bt, angle: -Math.PI / 2 });
      }
      if (kind === 'bow') {
        return this.addObject({ type: 'string', name: tr('panel.phy.string') });
      }
      return null;
    }

    _updateObject(id, patch) {
      const next = structuredClone(this.project);
      const o = (next.physics?.objects || []).find(item => item.id === id);
      if (!o) return;
      Object.assign(o, patch);
      this._commitStructuralChange(next, tr('status.objUpd'));
    }

    _deleteObject(id) {
      const next = structuredClone(this.project);
      if (!next.physics?.objects) return;
      next.physics.objects = next.physics.objects.filter(o => o.id !== id);
      this._commitStructuralChange(next, tr('status.objDel'));
    }

    // ==================== IMPORT / EXPORT / PANIC ====================
    importProject(jsonObjOrStr) {
      let obj = jsonObjOrStr;
      if (typeof obj === 'string') {
        obj = JSON.parse(obj);
      }
      if (!obj || typeof obj !== 'object') {
        throw new Error('Invalid project JSON');
      }
      let v2 = obj;
      if (obj.v === 1) {
        v2 = this.Runtime.importV1Recipe(obj);
      }
      this.Runtime.validateProject(v2);

      this._frozenByPanic = false;
      this._flushOutputsIfNeeded();
      this.project = structuredClone(v2);
      this.selectedZoneId = this.project.zones?.[0]?.id || null;
      this.sim.setPreset(this.project.id);
      this._clockMs = 0;
      this.renderer?.resetEffects();
      this._rebuildRuntime(false);
      this._syncHeaderControls();
      this._refreshPanels();
      this.stepOnce(0);
      this._setStatus(tr('status.importedOk', { name: this.project.name || this.project.id }), 'live');
      return structuredClone(this.project);
    }

    exportProject() {
      return structuredClone(this.project);
    }

    _exportToFile() {
      const jsonText = JSON.stringify(this.exportProject(), null, 2);
      const fname = (this.project?.id || 'motion-v2') + '.json';
      this.transport.exportJsonFile(jsonText, fname);
      this._setStatus(tr('status.exportedOk', { name: fname }), 'live');
    }

    _openJsonModal() {
      const d = this._dom;
      if (!d.jsonModal) return;
      d.jsonModalText.value = JSON.stringify(this.exportProject(), null, 2);
      d.jsonModalError.textContent = '';
      d.jsonModal.showModal();
    }

    _onNativeFileMessage(data) {
      if (data.fileError) {
        this._setStatus(data.fileError, 'warn');
      } else if (data.exported) {
        this._setStatus(tr('status.savedPath', { path: data.exported }), 'live');
      } else if (data.imported) {
        try {
          this.importProject(data.imported);
        } catch (err) {
          this._setStatus(tr('status.importFail', { msg: err.message }), 'warn');
        }
      }
    }

    panic() {
      this._frozenByPanic = true;
      this.simPlaying = false;
      this._mouseDown = false;
      this.mouseHands.L.pinchAmt = 0;
      this.mouseHands.R.pinchAmt = 0;
      if (this.inputMode === 'camera') {
        this.inputMode = 'sim';
      }
      const flushed = this.runtime ? this.runtime.flushAll() : null;
      this.transport.panic(flushed);
      this._hasEventSummary = false;
      this._lastEventSummary = tr('stage.noEvent');
      if (this.runtime) {
        this.runtime.reset();
        const frozenRes = {
          t: this._clockMs,
          dtMs: 0,
          snapshot: this.runtime.getSnapshot(),
          zones: {},
          logic: { states: {}, actions: [], ruleStates: [], seqStates: [] },
          physics: { world: this.runtime.physics?.world || {}, objects: (this.runtime.physics?.objects || []).map(o => ({ ...o })), events: [] },
          patchbay: flushed || { routeValues: {} },
          midi: [],
          osc: [],
          audioCues: [],
          routeValues: flushed?.routeValues || {},
          suppressed: true
        };
        this._lastStepRes = frozenRes;
        this._updateStageOverlay(frozenRes);
        this._renderStage(frozenRes);
        this.panels?.updateLive({
          ...this._buildUIStateSnapshot(),
          snapshot: frozenRes.snapshot,
          zones: frozenRes.zones,
          logic: frozenRes.logic,
          physics: frozenRes.physics,
          routeValues: frozenRes.routeValues
        });
      }
      this._lastMidiOut = [];
      this._lastOscOut = [];
      this._syncHeaderControls();
      this._refreshPanels();
      this._setStatus(tr('status.panic'), 'warn');
    }

    // ==================== UI SYNC HELPERS ====================
    _setStatus(msg, kind = 'normal') {
      this._statusMessage = msg || tr('status.ready');
      this._statusKind = kind;
      const badge = this._dom.statusBadge;
      if (badge) {
        badge.textContent = this._statusMessage;
        badge.className = `statusPill${kind === 'live' ? ' live' : (kind === 'warn' ? ' warn' : '')}`;
      }
    }

    _syncHeaderControls() {
      const d = this._dom;
      if (!d.btnPerform) return;

      const isEdit = this.workspaceMode === 'edit';
      d.btnPerform.classList.toggle('active', !isEdit);
      d.btnEdit.classList.toggle('active', isEdit);

      d.btnSound.classList.toggle('active', this.transport.audio.enabled);
      d.btnSound.setAttribute('aria-pressed', String(this.transport.audio.enabled));
      d.btnSound.textContent = this.transport.audio.enabled ? tr('out.soundOn') : tr('out.sound');

      d.btnMidiOut.classList.toggle('active', !isEdit && this.transport.midiOutEnabled);
      d.btnMidiOut.classList.toggle('suppressed', isEdit && this.transport.midiOutEnabled);
      d.btnMidiOut.setAttribute('aria-pressed', String(this.transport.midiOutEnabled));
      d.btnMidiOut.textContent = this.transport.midiOutEnabled
        ? (isEdit ? tr('out.midiPaused') : tr('out.midiOn'))
        : tr('out.midi');

      d.btnOscOut.classList.toggle('active', !isEdit && this.transport.oscOutEnabled);
      d.btnOscOut.classList.toggle('suppressed', isEdit && this.transport.oscOutEnabled);
      d.btnOscOut.setAttribute('aria-pressed', String(this.transport.oscOutEnabled));
      d.btnOscOut.textContent = this.transport.oscOutEnabled
        ? (isEdit ? tr('out.oscPaused') : tr('out.oscOn'))
        : tr('out.osc');

      for (const btn of d.inputBtns) {
        const key = btn.dataset.input;
        if (key === 'midi') {
          btn.classList.toggle('active', this.transport.midiInEnabled);
          btn.setAttribute('aria-pressed', String(this.transport.midiInEnabled));
        } else if (key === 'osc') {
          btn.classList.toggle('active', this.transport.oscInEnabled);
          btn.setAttribute('aria-pressed', String(this.transport.oscInEnabled));
        } else {
          btn.classList.toggle('active', this.inputMode === key);
        }
      }

      // Stage toolbar controls
      d.mouseHandGroup.hidden = this.inputMode !== 'mouse';
      for (const hb of d.mouseHandBtns) {
        hb.classList.toggle('active', hb.dataset.mouseHand === this.mouseHand);
      }

      d.btnCamPreview.hidden = this.inputMode !== 'camera';
      d.btnCamPreview.textContent = this.transport.showCamera ? tr('stage.camOn') : tr('stage.camOff');
      d.btnSimPlay.hidden = this.inputMode !== 'sim';
      d.btnSimPlay.classList.toggle('active', this.simPlaying);
      d.btnSimPlay.textContent = this.simPlaying ? tr('stage.simPause') : tr('stage.simPlay');

      const sourceMap = {
        sim: this.simPlaying ? tr('stage.sourceSimRun') : tr('stage.sourceSimPause'),
        camera: tr('stage.sourceCam', { status: this.transport.cameraStatus }),
        mouse: tr('stage.sourceMouse', { hand: this.mouseHand })
      };
      d.stageSourceText.textContent = sourceMap[this.inputMode] || tr('stage.sourceIdle');
      d.stageLiveLamp.className = `lamp${isEdit ? ' amber' : ((this.simPlaying || this.inputMode !== 'sim') ? ' on' : '')}`;
    }

    _buildUIStateSnapshot() {
      return {
        presetId: this.project?.id || '',
        lang: this.getLang(),
        inputMode: this.inputMode,
        workspaceMode: this.workspaceMode,
        suppressed: this.workspaceMode === 'edit',
        simPlaying: this.simPlaying,
        cameraActive: this.transport.cameraActive,
        cameraStatus: this.transport.cameraStatus,
        midiOutEnabled: this.transport.midiOutEnabled,
        midi2OutEnabled: this.transport.midi2OutEnabled,
        oscOutEnabled: this.transport.oscOutEnabled,
        midiInEnabled: this.transport.midiInEnabled,
        oscInEnabled: this.transport.oscInEnabled,
        oscQueryEnabled: this.transport.oscQueryEnabled,
        oscQueryPort: this.transport.oscQueryPort,
        soundEnabled: this.transport.audio.enabled,
        midiOutCount: this.transport.midiOutCount,
        midi2OutCount: this.transport.midi2OutCount,
        oscOutCount: this.transport.oscOutCount,
        lastMidiInText: this.transport.lastMidiInText,
        lastOscInText: this.transport.lastOscInText,
        ioSummary: this.transport.getDeviceSummary(),
        logs: this.transport.logs,
        selectedZoneId: this.selectedZoneId,
        project: this.project
      };
    }

    _refreshPanels() {
      this.panels?.renderAll({
        ...this._buildUIStateSnapshot(),
        snapshot: this._lastStepRes?.snapshot,
        zones: this._lastStepRes?.zones,
        logic: this._lastStepRes?.logic,
        physics: this._lastStepRes?.physics,
        routeValues: this._lastStepRes?.routeValues
      });
    }

    getState() {
      const snap = this._lastStepRes?.snapshot || this.runtime?.getSnapshot() || {};
      const zonesObj = {};
      if (this._lastStepRes?.zones) {
        for (const [k, v] of Object.entries(this._lastStepRes.zones)) zonesObj[k] = v;
      }
      return {
        presetId: this.project?.id || null,
        inputMode: this.inputMode,
        workspaceMode: this.workspaceMode,
        suppressed: this.workspaceMode === 'edit',
        simPlaying: this.simPlaying,
        cameraActive: this.transport.cameraActive,
        midiOutEnabled: this.transport.midiOutEnabled,
        oscOutEnabled: this.transport.oscOutEnabled,
        midiInEnabled: this.transport.midiInEnabled,
        oscInEnabled: this.transport.oscInEnabled,
        soundEnabled: this.transport.audio.enabled,
        activeTab: this.activeTab,
        clockMs: this._clockMs,
        project: structuredClone(this.project),
        snapshot: structuredClone(snap),
        zones: zonesObj,
        logic: structuredClone(this._lastStepRes?.logic || { states: {}, actions: [], ruleStates: [], seqStates: [] }),
        physics: structuredClone({
          world: this.runtime?.physics?.world || {},
          objects: (this.runtime?.physics?.objects || []).map(o => ({ ...o }))
        }),
        routeValues: { ...(this._lastStepRes?.routeValues || {}) },
        lastMidi: this._lastMidiOut.slice(),
        lastOsc: this._lastOscOut.slice(),
        midiOutCount: this.transport.midiOutCount,
        oscOutCount: this.transport.oscOutCount,
        audioCuesCount: this._audioCueTotal
      };
    }
  }

  // Auto-initialize in browser DOM environment and expose window.MotionStudioAPI
  let instance = null;
  if (typeof document !== 'undefined') {
    const boot = () => {
      if (instance) return;
      instance = new StudioController();
      instance.initDOM();

      root.MotionStudioAPI = {
        getState: () => instance.getState(),
        setLang: code => instance.setLang(code),
        getLang: () => instance.getLang(),
        selectPreset: id => instance.selectPreset(id),
        setMode: mode => instance.setMode(mode),
        setWorkspaceMode: w => instance.setWorkspaceMode(w),
        toggleSim: on => instance.toggleSim(on),
        stepOnce: dtMs => instance.stepOnce(dtMs),
        injectMidi: msg => instance.injectMidi(msg),
        injectMidi2Ump: words => instance.injectMidi2Ump(words),
        injectOsc: msg => instance.injectOsc(msg),
        injectCameraFrame: frame => instance.injectCameraFrame(frame),
        setOscQueryEnabled: en => instance.setOscQueryEnabled(en),
        setMidi2Enabled: en => instance.setMidi2Enabled(en),
        getOscQuerySnapshot: () => instance.getOscQuerySnapshot(),
        addZone: z => instance.addZone(z),
        addObject: o => instance.addObject(o),
        importProject: jsonObj => instance.importProject(jsonObj),
        exportProject: () => instance.exportProject(),
        panic: () => instance.panic()
      };
      root.__motionStudio = root.MotionStudioAPI;
    };

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', boot);
    } else {
      boot();
    }
  }

  return {
    StudioController,
    createVirtualHandFrame
  };
});
