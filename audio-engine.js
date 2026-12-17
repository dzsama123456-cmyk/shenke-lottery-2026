(function () {
  "use strict";

  const DB_NAME = "shenke_lottery_audio_db";
  const DB_STORE = "tracks";

  const BGM_STYLES = {
    epic: {
      name: "史诗荣耀",
      short: "史诗燃场",
      bpm: 116,
      chords: [
        [146.83, 220.0, 293.66, 349.23, 440.0], // Dm
        [116.54, 174.61, 233.08, 293.66, 349.23], // Bb
        [174.61, 261.63, 349.23, 440.0, 523.25], // F
        [130.81, 196.0, 261.63, 329.63, 392.0], // C
      ],
      arpOffsets: [0, 2, 4, 2, 1, 3, 4, 2],
    },
    cyber: {
      name: "科创电音",
      short: "科创电音",
      bpm: 124,
      chords: [
        [110.0, 220.0, 261.63, 329.63, 392.0], // Am7
        [87.31, 174.61, 220.0, 261.63, 329.63], // Fmaj7
        [130.81, 261.63, 329.63, 392.0, 493.88], // Cmaj7
        [98.0, 196.0, 246.94, 293.66, 392.0], // G
      ],
      arpOffsets: [0, 1, 2, 4, 2, 3, 1, 4],
    },
    festive: {
      name: "喜庆国风",
      short: "喜庆国风",
      bpm: 132,
      // 宫调五声音阶欢腾旋律 C-D-E-G-A-C
      melody: [
        523.25, 659.25, 783.99, 659.25, 880.0, 783.99, 659.25, 587.33,
        523.25, 587.33, 659.25, 783.99, 1046.5, 880.0, 783.99, 659.25,
      ],
      bassRoots: [130.81, 130.81, 196.0, 196.0, 174.61, 174.61, 196.0, 196.0],
    },
  };

  function createNoiseBuffer(ctx, durationSec) {
    const len = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        data[i] = Math.random() * 2 - 1;
      }
    }
    return buf;
  }

  function createHallImpulse(ctx, seconds = 1.65) {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const decay = Math.pow(1 - i / len, 2.6);
        const white = (Math.random() * 2 - 1) * decay;
        lp = lp * 0.68 + white * 0.32;
        data[i] = lp * 0.55;
      }
    }
    return buf;
  }

  /* ======================== IndexedDB 自定义 MP3 存储 ======================== */
  const TrackStore = {
    dbPromise: null,
    open() {
      if (this.dbPromise) return this.dbPromise;
      this.dbPromise = new Promise((resolve, reject) => {
        if (!window.indexedDB) return reject(new Error("No IndexedDB"));
        const req = window.indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(DB_STORE)) {
            db.createObjectStore(DB_STORE, { keyPath: "slot" });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      return this.dbPromise;
    },
    async put(slot, file) {
      const db = await this.open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, "readwrite");
        tx.objectStore(DB_STORE).put({ slot, name: file.name, blob: file });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    },
    async del(slot) {
      const db = await this.open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, "readwrite");
        tx.objectStore(DB_STORE).delete(slot);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    },
    async getAll() {
      const db = await this.open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, "readonly");
        const req = tx.objectStore(DB_STORE).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
    },
  };

  /* ======================== 主音频引擎 ======================== */
  const GalaAudio = {
    ctx: null,
    masterGain: null,
    compressor: null,
    reverb: null,
    reverbSend: null,
    bgmBus: null,
    bgmDuck: null,
    sfxBus: null,
    noiseBuf: null,

    config: {
      masterEnabled: true,
      bgmEnabled: true,
      bgmStyle: "epic",
      bgmVolume: 0.65,
      sfxVolume: 0.85,
    },

    bgmPlaying: false,
    bgmTimer: null,
    nextStepTime: 0,
    stepIdx: 0,

    spinTimer: null,
    spinIntensity: 0.2,
    spinTickStep: 0,
    duckRestoreTimer: null,

    customElements: { bgm: null, spin: null, reveal: null },
    customNames: { bgm: "", spin: "", reveal: "" },
    customUrls: { bgm: "", spin: "", reveal: "" },

    async initCustomTracks() {
      try {
        const rows = await TrackStore.getAll();
        rows.forEach((row) => {
          if (row && row.blob && (row.slot === "bgm" || row.slot === "spin" || row.slot === "reveal")) {
            this._mountCustomBlob(row.slot, row.name, row.blob);
          }
        });
      } catch (_) {
        // 无痕模式或不支持 IndexedDB 时静默跳过
      }
    },

    _mountCustomBlob(slot, name, blob) {
      if (this.customUrls[slot]) URL.revokeObjectURL(this.customUrls[slot]);
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audio.loop = slot === "bgm" || slot === "spin";
      audio.preload = "auto";
      this.customUrls[slot] = url;
      this.customElements[slot] = audio;
      this.customNames[slot] = name;
      this._syncCustomVolumes();
    },

    async setCustomTrack(slot, file) {
      if (!file) return;
      this._mountCustomBlob(slot, file.name, file);
      try {
        await TrackStore.put(slot, file);
      } catch (_) {}
      if (slot === "bgm" && this.bgmPlaying) {
        this.stopBgm();
        this.startBgm();
      }
    },

    async clearCustomTrack(slot) {
      if (this.customElements[slot]) {
        this.customElements[slot].pause();
        this.customElements[slot] = null;
      }
      if (this.customUrls[slot]) {
        URL.revokeObjectURL(this.customUrls[slot]);
        this.customUrls[slot] = "";
      }
      this.customNames[slot] = "";
      try {
        await TrackStore.del(slot);
      } catch (_) {}
      if (slot === "bgm" && this.bgmPlaying) {
        this.stopBgm();
        this.startBgm();
      }
    },

    async clearAllCustomTracks() {
      await Promise.all([
        this.clearCustomTrack("bgm"),
        this.clearCustomTrack("spin"),
        this.clearCustomTrack("reveal"),
      ]);
    },

    getCustomTrackNames() {
      return { ...this.customNames };
    },

    getStyleMeta(styleKey) {
      return BGM_STYLES[styleKey] || BGM_STYLES.epic;
    },

    ensureContext() {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return null;
      if (!this.ctx) {
        this.ctx = new Ctx();
        this.compressor = this.ctx.createDynamicsCompressor();
        this.compressor.threshold.value = -14;
        this.compressor.knee.value = 18;
        this.compressor.ratio.value = 6;
        this.compressor.attack.value = 0.004;
        this.compressor.release.value = 0.22;

        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.config.masterEnabled ? 0.92 : 0;

        this.reverb = this.ctx.createConvolver();
        this.reverb.buffer = createHallImpulse(this.ctx, 1.65);

        this.reverbSend = this.ctx.createGain();
        this.reverbSend.gain.value = 0.34;

        this.bgmDuck = this.ctx.createGain();
        this.bgmDuck.gain.value = 1;

        this.bgmBus = this.ctx.createGain();
        this.bgmBus.gain.value = this.config.bgmEnabled ? this.config.bgmVolume : 0;

        this.sfxBus = this.ctx.createGain();
        this.sfxBus.gain.value = this.config.sfxVolume;

        this.noiseBuf = createNoiseBuffer(this.ctx, 2.2);

        this.bgmBus.connect(this.bgmDuck);
        this.bgmDuck.connect(this.compressor);
        this.sfxBus.connect(this.compressor);
        this.reverbSend.connect(this.reverb);
        this.reverb.connect(this.compressor);
        this.compressor.connect(this.masterGain);
        this.masterGain.connect(this.ctx.destination);
      }
      if (this.ctx.state === "suspended") {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    },

    configure(partial) {
      const prevStyle = this.config.bgmStyle;
      Object.assign(this.config, partial);
      if (this.ctx) {
        const now = this.ctx.currentTime;
        this.masterGain.gain.setTargetAtTime(this.config.masterEnabled ? 0.92 : 0, now, 0.03);
        this.bgmBus.gain.setTargetAtTime(this.config.bgmEnabled ? this.config.bgmVolume : 0, now, 0.04);
        this.sfxBus.gain.setTargetAtTime(this.config.sfxVolume, now, 0.03);
      }
      this._syncCustomVolumes();
      if (prevStyle !== this.config.bgmStyle && this.bgmPlaying && !this.customElements.bgm) {
        this.stopBgm();
        this.startBgm();
      }
    },

    _syncCustomVolumes() {
      const master = this.config.masterEnabled ? 1 : 0;
      const duck = this.bgmDuck ? this.bgmDuck.gain.value : 1;
      if (this.customElements.bgm) {
        this.customElements.bgm.volume = Math.max(0, Math.min(1, master * (this.config.bgmEnabled ? this.config.bgmVolume : 0) * duck));
      }
      if (this.customElements.spin) {
        this.customElements.spin.volume = Math.max(0, Math.min(1, master * this.config.sfxVolume));
      }
      if (this.customElements.reveal) {
        this.customElements.reveal.volume = Math.max(0, Math.min(1, master * this.config.sfxVolume));
      }
    },

    setDuck(target, timeConstant = 0.08) {
      if (this.ctx && this.bgmDuck) {
        this.bgmDuck.gain.setTargetAtTime(target, this.ctx.currentTime, timeConstant);
      }
      if (this.customElements.bgm) {
        const master = this.config.masterEnabled && this.config.bgmEnabled ? this.config.bgmVolume : 0;
        this.customElements.bgm.volume = Math.max(0, Math.min(1, master * target));
      }
    },

    unlockAndPlayIfWanted() {
      this.ensureContext();
      if (this.config.masterEnabled && this.config.bgmEnabled && !this.bgmPlaying) {
        this.startBgm();
      }
    },

    /* ======================== 暖场 BGM 调度 ======================== */
    startBgm() {
      if (!this.config.masterEnabled || !this.config.bgmEnabled) return;
      this.ensureContext();
      if (this.bgmPlaying) return;
      this.bgmPlaying = true;

      if (this.customElements.bgm) {
        this._syncCustomVolumes();
        this.customElements.bgm.play().catch(() => {});
        return;
      }

      this.stepIdx = 0;
      this.nextStepTime = this.ctx.currentTime + 0.06;
      this.bgmTimer = setInterval(() => this._scheduleBgmSteps(), 60);
    },

    stopBgm() {
      this.bgmPlaying = false;
      if (this.bgmTimer) {
        clearInterval(this.bgmTimer);
        this.bgmTimer = null;
      }
      if (this.customElements.bgm) {
        this.customElements.bgm.pause();
      }
    },

    _scheduleBgmSteps() {
      if (!this.ctx || !this.bgmPlaying) return;
      const styleKey = this.config.bgmStyle;
      const style = BGM_STYLES[styleKey] || BGM_STYLES.epic;
      const eighthSec = 60 / style.bpm / 2;

      while (this.nextStepTime < this.ctx.currentTime + 0.18) {
        this._playBgmStep(styleKey, style, this.stepIdx, this.nextStepTime, eighthSec);
        this.nextStepTime += eighthSec;
        this.stepIdx = (this.stepIdx + 1) % 32;
      }
    },

    _playBgmStep(styleKey, style, step, t, dur) {
      const bar = Math.floor(step / 8) % 4;
      const beatInBar = step % 8;

      if (styleKey === "epic") {
        const chord = style.chords[bar];
        if (beatInBar === 0) {
          this._playPadChord(chord, t, dur * 7.8, 0.09);
          this._playTaiko(t, 0.34);
        }
        if (beatInBar === 3 || beatInBar === 6) {
          this._playTaiko(t, 0.2);
        }
        const arpFreq = chord[style.arpOffsets[beatInBar] % chord.length];
        this._playPluck(arpFreq, t, dur * 0.9, 0.075, "sawtooth", 1900);
        if (beatInBar % 2 === 0) {
          this._playKick(t, 0.24, 95, 42);
        }
      } else if (styleKey === "cyber") {
        const chord = style.chords[bar];
        if (beatInBar === 0) {
          this._playPadChord(chord.slice(0, 4), t, dur * 7.5, 0.065);
        }
        if (beatInBar % 2 === 0) {
          this._playKick(t, 0.32, 125, 44);
        } else {
          this._playHiHat(t, 0.05);
        }
        const arpFreq = chord[style.arpOffsets[beatInBar] % chord.length] * (beatInBar >= 6 ? 2 : 1);
        this._playPluck(arpFreq, t, dur * 0.72, 0.085, "triangle", 3200);
      } else {
        // 喜庆国风 · 五声音阶欢腾
        const bass = style.bassRoots[Math.floor(step / 4) % style.bassRoots.length];
        if (beatInBar % 2 === 0) {
          this._playKick(t, 0.26, 110, 48);
          this._playPluck(bass, t, dur * 1.4, 0.11, "triangle", 900);
        } else {
          this._playWoodblock(t, 0.08);
        }
        const melFreq = style.melody[step % style.melody.length];
        this._playPluck(melFreq, t, dur * 1.25, 0.1, "sine", 4200);
        if (beatInBar === 0) {
          this._playPluck(melFreq * 2, t, dur * 2.2, 0.045, "triangle", 5200);
        }
      }
    },

    _playPadChord(freqs, t, dur, vol) {
      const ctx = this.ctx;
      freqs.forEach((f, idx) => {
        const osc = ctx.createOscillator();
        const filter = ctx.createBiquadFilter();
        const gain = ctx.createGain();
        osc.type = idx === 0 ? "triangle" : "sawtooth";
        osc.frequency.setValueAtTime(f, t);
        filter.type = "lowpass";
        filter.frequency.setValueAtTime(1150, t);
        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(vol / freqs.length, t + 0.09);
        gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
        osc.connect(filter);
        filter.connect(gain);
        gain.connect(this.bgmBus);
        gain.connect(this.reverbSend);
        osc.start(t);
        osc.stop(t + dur + 0.04);
      });
    },

    _playPluck(freq, t, dur, vol, type, cutoff) {
      const ctx = this.ctx;
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t);
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(cutoff, t);
      filter.frequency.exponentialRampToValueAtTime(Math.max(320, cutoff * 0.25), t + dur);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(vol, t + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.bgmBus);
      gain.connect(this.reverbSend);
      osc.start(t);
      osc.stop(t + dur + 0.03);
    },

    _playKick(t, vol, startHz, endHz) {
      const ctx = this.ctx;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(startHz, t);
      osc.frequency.exponentialRampToValueAtTime(endHz, t + 0.14);
      gain.gain.setValueAtTime(vol, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
      osc.connect(gain);
      gain.connect(this.bgmBus);
      osc.start(t);
      osc.stop(t + 0.24);
    },

    _playTaiko(t, vol) {
      this._playKick(t, vol, 128, 38);
      if (!this.noiseBuf) return;
      const ctx = this.ctx;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.setValueAtTime(280, t);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(vol * 0.45, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      src.connect(bp);
      bp.connect(gain);
      gain.connect(this.bgmBus);
      gain.connect(this.reverbSend);
      src.start(t);
      src.stop(t + 0.18);
    },

    _playHiHat(t, vol) {
      if (!this.noiseBuf) return;
      const ctx = this.ctx;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.setValueAtTime(7200, t);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(vol, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.045);
      src.connect(hp);
      hp.connect(gain);
      gain.connect(this.bgmBus);
      src.start(t);
      src.stop(t + 0.05);
    },

    _playWoodblock(t, vol) {
      const ctx = this.ctx;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(1180, t);
      osc.frequency.exponentialRampToValueAtTime(720, t + 0.035);
      gain.gain.setValueAtTime(vol, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.055);
      osc.connect(gain);
      gain.connect(this.bgmBus);
      osc.start(t);
      osc.stop(t + 0.06);
    },

    /* ======================== 抽奖滚动与电影级开奖音效 ======================== */
    startSpinLoop() {
      if (!this.config.masterEnabled) return;
      this.ensureContext();
      this.setDuck(0.18, 0.12);
      if (this.duckRestoreTimer) {
        clearTimeout(this.duckRestoreTimer);
        this.duckRestoreTimer = null;
      }

      if (this.customElements.spin) {
        this._syncCustomVolumes();
        this.customElements.spin.currentTime = 0;
        this.customElements.spin.play().catch(() => {});
        return;
      }

      this.stopSpinLoop(true);
      this.spinIntensity = 0.25;
      this.spinTickStep = 0;
      const tick = () => {
        if (!this.spinTimer) return;
        this._playSpinDrumAndShimmer(this.spinIntensity, this.spinTickStep++);
        const delayMs = Math.round(135 - this.spinIntensity * 72);
        this.spinTimer = setTimeout(tick, Math.max(55, delayMs));
      };
      this.spinTimer = setTimeout(tick, 20);
    },

    setSpinIntensity(intensity) {
      this.spinIntensity = Math.max(0, Math.min(1, intensity));
    },

    stopSpinLoop(keepDuck = false) {
      if (this.spinTimer) {
        clearTimeout(this.spinTimer);
        this.spinTimer = null;
      }
      if (this.customElements.spin) {
        this.customElements.spin.pause();
      }
      if (!keepDuck) {
        this.setDuck(1, 0.45);
      }
    },

    _playSpinDrumAndShimmer(intensity, step) {
      const ctx = this.ctx;
      if (!ctx || !this.config.masterEnabled) return;
      const t = ctx.currentTime;

      // 高频数字脉冲
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(520 + intensity * 460 + (step % 4) * 35, t);
      gain.gain.setValueAtTime(0.055 + intensity * 0.045, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
      osc.connect(gain);
      gain.connect(this.sfxBus);
      osc.start(t);
      osc.stop(t + 0.055);

      // 军鼓滚奏张力
      if (this.noiseBuf) {
        const src = ctx.createBufferSource();
        src.buffer = this.noiseBuf;
        const bp = ctx.createBiquadFilter();
        bp.type = "bandpass";
        bp.frequency.setValueAtTime(1400 + intensity * 900, t);
        const ng = ctx.createGain();
        ng.gain.setValueAtTime(0.04 + intensity * 0.07, t);
        ng.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
        src.connect(bp);
        bp.connect(ng);
        ng.connect(this.sfxBus);
        ng.connect(this.reverbSend);
        src.start(t);
        src.stop(t + 0.065);
      }

      // 每 4 拍补一个心跳低音
      if (step % 4 === 0) {
        const sub = ctx.createOscillator();
        const sg = ctx.createGain();
        sub.type = "sine";
        sub.frequency.setValueAtTime(105, t);
        sub.frequency.exponentialRampToValueAtTime(42, t + 0.12);
        sg.gain.setValueAtTime(0.18 + intensity * 0.12, t);
        sg.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
        sub.connect(sg);
        sg.connect(this.sfxBus);
        sub.start(t);
        sub.stop(t + 0.15);
      }
    },

    playStopImpact() {
      if (!this.config.masterEnabled) return;
      const ctx = this.ensureContext();
      if (!ctx) return;
      const t = ctx.currentTime;

      // 电影级低频冲击重音
      const sub = ctx.createOscillator();
      const sg = ctx.createGain();
      sub.type = "sine";
      sub.frequency.setValueAtTime(135, t);
      sub.frequency.exponentialRampToValueAtTime(32, t + 0.45);
      sg.gain.setValueAtTime(0.45, t);
      sg.gain.exponentialRampToValueAtTime(0.001, t + 0.55);
      sub.connect(sg);
      sg.connect(this.sfxBus);
      sub.start(t);
      sub.stop(t + 0.58);

      // 金属高频清脆锁定音
      const chime = ctx.createOscillator();
      const cg = ctx.createGain();
      chime.type = "triangle";
      chime.frequency.setValueAtTime(1046.5, t);
      cg.gain.setValueAtTime(0.16, t);
      cg.gain.exponentialRampToValueAtTime(0.001, t + 0.38);
      chime.connect(cg);
      cg.connect(this.sfxBus);
      cg.connect(this.reverbSend);
      chime.start(t);
      chime.stop(t + 0.4);
    },

    playRevealCelebration(isGrandPrize = false) {
      if (!this.config.masterEnabled) return;
      const ctx = this.ensureContext();
      if (!ctx) return;

      this.setDuck(0.1, 0.08);
      if (this.duckRestoreTimer) clearTimeout(this.duckRestoreTimer);
      this.duckRestoreTimer = setTimeout(() => {
        this.setDuck(1, 0.85);
      }, 3600);

      if (this.customElements.reveal) {
        this._syncCustomVolumes();
        this.customElements.reveal.currentTime = 0;
        this.customElements.reveal.play().catch(() => {});
        this._playFireworksAndApplause(ctx, ctx.currentTime);
        return;
      }

      const t = ctx.currentTime;
      const notes = isGrandPrize
        ? [523.25, 659.25, 783.99, 1046.5, 1174.66, 1318.51, 1567.98]
        : [523.25, 659.25, 783.99, 1046.5, 1318.51];

      // 荣耀铜管 + 亮铃号角
      notes.forEach((freq, idx) => {
        const start = t + idx * 0.085;
        const hold = idx === notes.length - 1 ? 1.45 : 0.65;
        ["sawtooth", "triangle"].forEach((wave, wIdx) => {
          const osc = ctx.createOscillator();
          const filter = ctx.createBiquadFilter();
          const gain = ctx.createGain();
          osc.type = wave;
          osc.frequency.setValueAtTime(freq * (wIdx === 0 ? 1 : 0.5), start);
          filter.type = "lowpass";
          filter.frequency.setValueAtTime(3400, start);
          gain.gain.setValueAtTime(0.001, start);
          gain.gain.linearRampToValueAtTime(wIdx === 0 ? 0.14 : 0.1, start + 0.025);
          gain.gain.exponentialRampToValueAtTime(0.001, start + hold);
          osc.connect(filter);
          filter.connect(gain);
          gain.connect(this.sfxBus);
          gain.connect(this.reverbSend);
          osc.start(start);
          osc.stop(start + hold + 0.04);
        });
      });

      this._playFireworksAndApplause(ctx, t);
    },

    _playFireworksAndApplause(ctx, t) {
      if (!this.noiseBuf) return;

      // 3 发错落礼炮爆裂声
      [0.08, 0.42, 0.78].forEach((offset) => {
        const ft = t + offset;
        const pop = ctx.createOscillator();
        const pg = ctx.createGain();
        pop.type = "sine";
        pop.frequency.setValueAtTime(170, ft);
        pop.frequency.exponentialRampToValueAtTime(38, ft + 0.22);
        pg.gain.setValueAtTime(0.28, ft);
        pg.gain.exponentialRampToValueAtTime(0.001, ft + 0.24);
        pop.connect(pg);
        pg.connect(this.sfxBus);
        pop.start(ft);
        pop.stop(ft + 0.25);

        const crackle = ctx.createBufferSource();
        crackle.buffer = this.noiseBuf;
        const hp = ctx.createBiquadFilter();
        hp.type = "highpass";
        hp.frequency.setValueAtTime(2400, ft);
        const cg = ctx.createGain();
        cg.gain.setValueAtTime(0.16, ft);
        cg.gain.exponentialRampToValueAtTime(0.001, ft + 0.55);
        crackle.connect(hp);
        hp.connect(cg);
        cg.connect(this.sfxBus);
        cg.connect(this.reverbSend);
        crackle.start(ft);
        crackle.stop(ft + 0.58);
      });

      // 全场热烈掌声与欢呼声浪
      const crowd = ctx.createBufferSource();
      crowd.buffer = this.noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.setValueAtTime(1150, t + 0.25);
      bp.Q.value = 0.7;
      const cg = ctx.createGain();
      cg.gain.setValueAtTime(0.001, t + 0.22);
      cg.gain.linearRampToValueAtTime(0.18, t + 0.65);
      cg.gain.exponentialRampToValueAtTime(0.001, t + 2.45);
      crowd.connect(bp);
      bp.connect(cg);
      cg.connect(this.sfxBus);
      cg.connect(this.reverbSend);
      crowd.start(t + 0.22);
      crowd.stop(t + 2.5);
    },

    playFormationMorph() {
      if (!this.config.masterEnabled) return;
      const ctx = this.ensureContext();
      if (!ctx) return;
      const t = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(340, t);
      osc.frequency.exponentialRampToValueAtTime(760, t + 0.16);
      gain.gain.setValueAtTime(0.08, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
      osc.connect(gain);
      gain.connect(this.sfxBus);
      gain.connect(this.reverbSend);
      osc.start(t);
      osc.stop(t + 0.2);
    },

    playUiSwitch() {
      if (!this.config.masterEnabled) return;
      const ctx = this.ensureContext();
      if (!ctx) return;
      const t = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(720, t);
      gain.gain.setValueAtTime(0.055, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
      osc.connect(gain);
      gain.connect(this.sfxBus);
      osc.start(t);
      osc.stop(t + 0.065);
    },

    playAbsentTone() {
      if (!this.config.masterEnabled) return;
      const ctx = this.ensureContext();
      if (!ctx) return;
      const t = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(420, t);
      osc.frequency.exponentialRampToValueAtTime(240, t + 0.2);
      gain.gain.setValueAtTime(0.11, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
      osc.connect(gain);
      gain.connect(this.sfxBus);
      osc.start(t);
      osc.stop(t + 0.24);
    },

    previewSpin() {
      this.ensureContext();
      this.startSpinLoop();
      this.setSpinIntensity(0.85);
      setTimeout(() => {
        this.stopSpinLoop(true);
        this.playStopImpact();
        setTimeout(() => this.setDuck(1, 0.5), 400);
      }, 1500);
    },
  };

  window.GalaAudio = GalaAudio;
})();
