const { TOY_LIST, STRESS_PRESETS } = require('../../utils/toys');
const { getIcons } = require('../../utils/icons');
const { SquishMesh, BubbleField } = require('../../utils/squish-physics');
const { SquishGLRenderer, getToyScale } = require('../../utils/squish-gl');
const { AsmrAudio } = require('../../utils/asmr-audio');

const THEME_KEY = 'squish_theme_v1';
const DAILY_KEY = 'squish_daily_v1';

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

function getWindowInfoSafe() {
  try {
    if (typeof wx.getWindowInfo === 'function') return wx.getWindowInfo();
    return wx.getSystemInfoSync();
  } catch (_) {
    return { windowWidth: 390, windowHeight: 844, pixelRatio: 2, statusBarHeight: 24 };
  }
}

function getHeaderMetrics() {
  const win = getWindowInfoSafe();
  const statusBar = win.statusBarHeight || 24;
  let menuTop = statusBar + 4;
  let menuHeight = 32;
  let menuRight = 108;
  try {
    if (typeof wx.getMenuButtonBoundingClientRect === 'function') {
      const rect = wx.getMenuButtonBoundingClientRect();
      if (rect && rect.height > 0 && rect.left > 0) {
        menuTop = rect.top || menuTop;
        menuHeight = rect.height || menuHeight;
        menuRight = Math.max(14, Math.round((win.windowWidth || 390) - rect.left + 14));
      }
    }
  } catch (_) {}
  return {
    headerTopPx: menuTop,
    headerHeightPx: menuHeight,
    headerRightPx: menuRight,
  };
}

function getPlatform() {
  try {
    if (typeof wx.getDeviceInfo === 'function') return wx.getDeviceInfo().platform || '';
    return wx.getSystemInfoSync().platform || '';
  } catch (_) {
    return '';
  }
}

function formatTimer(sec) {
  const s = Math.max(0, Math.ceil(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m < 10 ? '0' : ''}${m}:${r < 10 ? '0' : ''}${r}`;
}

Page({
  data: {
    toys: TOY_LIST,
    presets: STRESS_PRESETS,
    selectedToy: 'paw',
    currentToyName: '草莓肉垫',
    currentToySubtitle: '慢回弹硅胶',
    stageTip: '单指按压或来回揉捏 · 感受慢回弹手感',
    dark: false,
    soundOn: false,
    ready: false,
    todayCount: 0,
    stressTag: '',
    stressHits: 0,
    stressTarget: 50,
    stressProgressPct: 0,
    stressDone: false,
    helperMode: false,
    tagModalOpen: false,
    draftTag: '',
    breathingActive: false,
    breathPhaseText: '吸气 4s',
    breathRemainText: '03:00',
    headerTopPx: 28,
    headerHeightPx: 32,
    headerRightPx: 108,
    icons: getIcons(false),
  },

  onLoad(options) {
    let dark = false;
    try {
      const saved = wx.getStorageSync(THEME_KEY);
      if (saved === 'dark' || saved === 'light') {
        dark = saved === 'dark';
      } else {
        const info = typeof wx.getAppBaseInfo === 'function' ? wx.getAppBaseInfo() : wx.getSystemInfoSync();
        dark = info && info.theme === 'dark';
      }
    } catch (_) {}

    let todayCount = 0;
    try {
      const stat = wx.getStorageSync(DAILY_KEY);
      if (stat && stat.date === todayKey()) todayCount = Number(stat.count) || 0;
    } catch (_) {}

    this._isTouchPlatform = ['ios', 'android'].includes(getPlatform());
    const header = getHeaderMetrics();

    // Parse friend-shared "帮我捏碎" parameters
    let selectedToy = 'paw';
    let stressTag = '';
    let stressTarget = 50;
    let helperMode = false;
    if (options && options.toy && TOY_LIST.some((t) => t.id === options.toy)) {
      selectedToy = options.toy;
    }
    if (options && options.tag) {
      try {
        stressTag = decodeURIComponent(options.tag).slice(0, 14);
        helperMode = true;
        stressTarget = Number(options.target) || 50;
      } catch (_) {}
    }

    const toy = TOY_LIST.find((t) => t.id === selectedToy) || TOY_LIST[0];
    this.setData({
      dark,
      todayCount,
      selectedToy,
      currentToyName: toy.name,
      currentToySubtitle: toy.subtitle,
      stageTip: this._tipForToy(toy),
      stressTag,
      stressTarget,
      helperMode,
      icons: getIcons(dark),
      ...header,
    });
    this._applyNavTheme(dark);
  },

  onReady() {
    this._initEngine();
  },

  onShow() {
    this._hidden = false;
    if (this._audio) this._audio.setHidden(false);
    this._lastMs = 0;
    if (this._canvas && !this._rafId) {
      this._scheduleFrame();
    }
  },

  onHide() {
    this._hidden = true;
    this._endPointer();
    if (this._audio) this._audio.setHidden(true);
    this._cancelFrame();
    this._saveDailyCount();
  },

  onUnload() {
    this._destroyed = true;
    this._cancelFrame();
    this._saveDailyCount();
    if (this._audio) {
      this._audio.destroy();
      this._audio = null;
    }
    if (this._gl) {
      this._gl.destroy();
      this._gl = null;
    }
  },

  onShareAppMessage() {
    const toy = this._currentToy();
    const tag = this.data.stressTag || '坏情绪退散';
    const title = this.data.stressTag
      ? `我被「${tag}」缠上了，快来帮我捏它 ${this.data.stressTarget} 下消消气！`
      : `这个「${toy.name}」捏起来超真实，摸鱼解压神器一起来捏！`;
    const query = `?toy=${encodeURIComponent(toy.id)}&tag=${encodeURIComponent(tag)}&target=${this.data.stressTarget}`;
    return {
      title,
      path: `/pages/index/index${query}`,
    };
  },

  onShareTimeline() {
    return {
      title: `轻捏放松铺 - ${this.data.currentToyName}解压工具`,
    };
  },

  _tipForToy(toy) {
    if (toy.mode === 'bubble') return '滑动连续捏爆 30 颗泡泡 · 捏空自动刷新';
    if (toy.id === 'pudding') return '按住拖动摇晃 · 松手感受 Q 弹果冻颤动';
    if (toy.id === 'bag') return '滑动搓揉流动星空史莱姆 · 磨砂袋装手感';
    return '单指按压或来回揉捏 · 感受慢回弹手感';
  },

  _currentToy() {
    return TOY_LIST.find((t) => t.id === this.data.selectedToy) || TOY_LIST[0];
  },

  _applyNavTheme(dark) {
    const bg = dark ? '#101722' : '#fbf5ec';
    const front = dark ? '#ffffff' : '#000000';
    try {
      wx.setNavigationBarColor({ frontColor: front, backgroundColor: bg });
    } catch (_) {}
  },

  _saveDailyCount() {
    try {
      wx.setStorageSync(DAILY_KEY, { date: todayKey(), count: this.data.todayCount });
    } catch (_) {}
  },

  _initEngine() {
    wx.createSelectorQuery()
      .in(this)
      .select('#scene')
      .fields({ node: true, size: true, rect: true })
      .exec((res) => {
        const info = res && res[0];
        if (!info || !info.node) return;
        this._canvas = info.node;
        try {
          this._gl = new SquishGLRenderer(this._canvas);
        } catch (err) {
          console.error('Squish WebGL init failed:', err);
          return;
        }
        this._stageRect = {
          left: info.left || 0,
          top: info.top || 0,
          width: info.width || 360,
          height: info.height || 360,
        };
        this._mesh = new SquishMesh();
        this._bubbleField = new BubbleField();
        this._audio = new AsmrAudio();
        this._pointer = { down: false, x: 0, y: 0, force: 0.9, moveX: 0, moveY: 0 };
        this._lastPointer = null;
        this._time = 0;
        this._breathElapsed = 0;
        this._breathRemain = 180;
        this._lastHapticMs = 0;

        this._resizeCanvas(this._stageRect);
        this.setData({ ready: true });
        this._renderStep(0.016);
        this._scheduleFrame();

        // Warm audio WAV files quietly after first paint
        setTimeout(() => {
          if (!this._destroyed && this._audio) this._audio.prepare();
        }, 250);
      });
  },

  _resizeCanvas(rect) {
    if (!rect || rect.width < 1 || rect.height < 1 || !this._canvas) return;
    const win = getWindowInfoSafe();
    const dpr = Math.min(win.pixelRatio || 2, 2.2, 1600 / Math.max(rect.width, rect.height));
    this._stageRect = rect;
    this._canvas.width = Math.max(1, Math.round(rect.width * dpr));
    this._canvas.height = Math.max(1, Math.round(rect.height * dpr));
  },

  _toToyCoords(touch) {
    const r = this._stageRect;
    if (!r || r.width < 1 || r.height < 1) return { x: 0, y: 0 };
    const lx = typeof touch.x === 'number' ? touch.x : (touch.clientX || 0) - r.left;
    const ly = typeof touch.y === 'number' ? touch.y : (touch.clientY || 0) - r.top;
    const ndcX = (lx / r.width) * 2 - 1;
    const ndcY = 1 - (ly / r.height) * 2;
    const scale = getToyScale(r.width, r.height);
    return {
      x: ndcX / scale.x,
      y: ndcY / scale.y,
    };
  },

  onTouchStart(e) {
    if (!this.data.ready) return;
    const t = e.touches && e.touches[0];
    if (!t) return;
    const pt = this._toToyCoords(t);
    this._pointer.down = true;
    this._pointer.x = pt.x;
    this._pointer.y = pt.y;
    this._pointer.moveX = 0;
    this._pointer.moveY = 0;
    this._pointer.force = typeof t.force === 'number' && t.force > 0.05 ? Math.min(1.3, 0.7 + t.force * 0.6) : 0.92;
    this._lastPointer = { x: pt.x, y: pt.y };
    this._pendingMove = null;
    if (this._currentToy().mode !== 'bubble') {
      this._haptic('light');
    }
  },

  onTouchMove(e) {
    if (!this.data.ready || !this._pointer.down) return;
    const t = e.touches && e.touches[0];
    if (!t) return;
    this._pendingMove = {
      x: t.x,
      y: t.y,
      clientX: t.clientX,
      clientY: t.clientY,
      force: t.force,
    };
  },

  onTouchEnd(e) {
    const touches = e.touches || [];
    if (touches.length === 0) {
      this._endPointer();
    }
  },

  onTouchCancel() {
    this._endPointer();
  },

  _endPointer() {
    if (this._pointer) {
      this._pointer.down = false;
      this._pointer.moveX = 0;
      this._pointer.moveY = 0;
    }
    this._lastPointer = null;
    this._pendingMove = null;
  },

  _haptic(type = 'light', cooldown = 0) {
    if (!this._isTouchPlatform) return;
    const now = Date.now();
    if (cooldown > 0 && now - this._lastHapticMs < cooldown) return;
    this._lastHapticMs = now;
    try {
      wx.vibrateShort({ type });
    } catch (_) {}
  },

  _bumpSquishCount(delta) {
    if (delta <= 0) return;
    const nextToday = this.data.todayCount + delta;
    const patch = { todayCount: nextToday };

    if (this.data.stressTag && !this.data.stressDone) {
      const nextHits = Math.min(this.data.stressTarget, this.data.stressHits + delta);
      const pct = Math.round((nextHits / this.data.stressTarget) * 100);
      const done = nextHits >= this.data.stressTarget;
      patch.stressHits = nextHits;
      patch.stressProgressPct = pct;
      patch.stressDone = done;
      if (done) {
        this._haptic('medium', 0);
        if (this._audio) this._audio.playChime();
        wx.showToast({ title: '烦恼已彻底捏碎！', icon: 'none', duration: 1800 });
      }
    }
    this.setData(patch);
  },

  onSelectToy(e) {
    const id = e.currentTarget.dataset.id;
    if (!id || id === this.data.selectedToy) return;
    const toy = TOY_LIST.find((t) => t.id === id);
    if (!toy) return;
    this._haptic('light', 0);
    if (this._mesh) this._mesh.reset();
    if (this._bubbleField && toy.mode === 'bubble') this._bubbleField.reset();
    this.setData({
      selectedToy: toy.id,
      currentToyName: toy.name,
      currentToySubtitle: toy.subtitle,
      stageTip: this._tipForToy(toy),
    });
  },

  onToggleTheme() {
    const dark = !this.data.dark;
    this.setData({ dark, icons: getIcons(dark) });
    this._applyNavTheme(dark);
    try {
      wx.setStorageSync(THEME_KEY, dark ? 'dark' : 'light');
    } catch (_) {}
  },

  onToggleSound() {
    if (!this._audio) return;
    const soundOn = this._audio.toggle();
    this.setData({ soundOn });
    wx.showToast({ title: soundOn ? '已开启 ASMR 音效' : '已静音', icon: 'none', duration: 1000 });
  },

  onOpenTagModal() {
    this.setData({
      tagModalOpen: true,
      draftTag: this.data.stressTag || '',
    });
  },

  onCloseTagModal() {
    this.setData({ tagModalOpen: false });
  },

  onStopProp() {},

  onPickPresetTag(e) {
    const tag = e.currentTarget.dataset.tag || '';
    this.setData({ draftTag: tag });
  },

  onTagInput(e) {
    this.setData({ draftTag: (e.detail && e.detail.value) || '' });
  },

  onConfirmTag() {
    const clean = (this.data.draftTag || '').trim().slice(0, 12);
    if (!clean) {
      this.setData({ tagModalOpen: false });
      return;
    }
    this._haptic('light', 0);
    this.setData({
      stressTag: clean,
      stressHits: 0,
      stressTarget: 50,
      stressProgressPct: 0,
      stressDone: false,
      helperMode: false,
      tagModalOpen: false,
    });
  },

  onClearStressTag() {
    this.setData({
      stressTag: '',
      stressHits: 0,
      stressProgressPct: 0,
      stressDone: false,
      helperMode: false,
    });
  },

  onToggleBreathing() {
    const next = !this.data.breathingActive;
    this._breathElapsed = 0;
    this._breathRemain = 180;
    if (this._audio) this._audio.setBreathing(next);
    this.setData({
      breathingActive: next,
      breathPhaseText: '吸气 4s · 轻按',
      breathRemainText: formatTimer(180),
    });
  },

  _stepBreathing(dt) {
    if (!this.data.breathingActive) return 0;
    this._breathElapsed += dt;
    this._breathRemain -= dt;
    if (this._breathRemain <= 0) {
      if (this._audio) {
        this._audio.playChime();
        this._audio.setBreathing(false);
      }
      this.setData({ breathingActive: false });
      wx.showToast({ title: '3 分钟呼吸引导已完成', icon: 'none', duration: 1800 });
      return 0;
    }
    // 12s cycle: 0..4 inhale, 4..6 hold, 6..12 exhale
    const cycle = this._breathElapsed % 12;
    let phaseText = '吸气 4s · 轻按';
    let amount = 0;
    if (cycle < 4) {
      const f = cycle / 4;
      amount = f * f * (3 - 2 * f);
      phaseText = `吸气 ${Math.ceil(4 - cycle)}s · 轻按`;
    } else if (cycle < 6) {
      amount = 1;
      phaseText = `屏息 ${Math.ceil(6 - cycle)}s · 保持`;
    } else {
      const f = 1 - (cycle - 6) / 6;
      amount = f * f * (3 - 2 * f);
      phaseText = `呼气 ${Math.ceil(12 - cycle)}s · 放松`;
    }
    const timerStr = formatTimer(this._breathRemain);
    if (phaseText !== this.data.breathPhaseText || timerStr !== this.data.breathRemainText) {
      this.setData({ breathPhaseText: phaseText, breathRemainText: timerStr });
    }
    return amount;
  },

  _cancelFrame() {
    if (!this._rafId) return;
    if (this._rafType === 'raf' && this._canvas && typeof this._canvas.cancelAnimationFrame === 'function') {
      this._canvas.cancelAnimationFrame(this._rafId);
    } else if (this._rafType === 'timer') {
      clearTimeout(this._rafId);
    }
    this._rafId = null;
  },

  _scheduleFrame() {
    if (this._destroyed || this._hidden || !this._canvas) return;
    if (typeof this._canvas.requestAnimationFrame === 'function') {
      this._rafType = 'raf';
      this._rafId = this._canvas.requestAnimationFrame((ms) => {
        this._rafId = null;
        this._onFrame(ms);
      });
    } else {
      this._rafType = 'timer';
      this._rafId = setTimeout(() => {
        this._rafId = null;
        this._onFrame(Date.now());
      }, 16);
    }
  },

  _onFrame(ms) {
    if (this._destroyed || this._hidden) return;
    this._scheduleFrame();
    if (!this.data.ready) return;

    if (this._pendingMove && this._pointer.down) {
      const pt = this._toToyCoords(this._pendingMove);
      if (this._lastPointer) {
        this._pointer.moveX = pt.x - this._lastPointer.x;
        this._pointer.moveY = pt.y - this._lastPointer.y;
      }
      this._pointer.x = pt.x;
      this._pointer.y = pt.y;
      if (typeof this._pendingMove.force === 'number' && this._pendingMove.force > 0.05) {
        this._pointer.force = Math.min(1.3, 0.7 + this._pendingMove.force * 0.6);
      }
      this._lastPointer = { x: pt.x, y: pt.y };
      this._pendingMove = null;
    } else if (this._pointer.down) {
      this._pointer.moveX *= 0.6;
      this._pointer.moveY *= 0.6;
    }

    const now = typeof ms === 'number' && ms > 0 ? ms : Date.now();
    const dt = this._lastMs ? Math.min(0.05, Math.max(0.001, (now - this._lastMs) / 1000)) : 1 / 60;
    this._lastMs = now;
    this._renderStep(dt);
  },

  _renderStep(dt) {
    this._time += dt;
    const toy = this._currentToy();
    const breathAmount = this._stepBreathing(dt);

    if (toy.mode === 'bubble') {
      const res = this._bubbleField.step(dt, this._pointer);
      if (res.poppedNow > 0) {
        this._haptic('medium', 25);
        if (this._audio) this._audio.playPop();
        this._bumpSquishCount(res.poppedNow);
      }
      if (res.autoReset) {
        this._haptic('light', 0);
        if (this._audio) this._audio.playChime();
      }
      if (this._audio) this._audio.updateSquish(0);
    } else {
      const res = this._mesh.step(dt, toy, this._pointer, breathAmount * 0.55);
      if (res.squishedEvent) {
        this._bumpSquishCount(1);
        this._haptic('light', 120);
      } else if (this._pointer.down && this._mesh.motionEnergy > 0.22) {
        this._haptic('light', 250);
      }
      if (this._audio) {
        const audioEnergy = this._mesh.squeezeEnergy * 0.3 + this._mesh.motionEnergy * 0.7;
        this._audio.updateSquish(audioEnergy);
      }
    }

    if (this._gl) {
      this._gl.renderFrame({
        width: this._stageRect.width,
        height: this._stageRect.height,
        dark: this.data.dark,
        toy,
        mesh: this._mesh,
        bubbleField: this._bubbleField,
        pointer: this._pointer,
        time: this._time,
        breathAmount,
      });
    }
  },
});
