(function () {
  "use strict";

  const STORAGE_KEY = "shenke_lottery3d_v2";

  const DEPT_COLORS = {
    质控研发中心: "#005dad",
    生物检测部: "#33b3ad",
    标准品研发部: "#3c86e2",
    生产制造中心: "#09aed4",
    质量保证部: "#0ea5e9",
    市场技术支持: "#14b8a6",
  };

  function buildDefaultRoster() {
    const surnames = [
      "林", "陈", "张", "李", "王", "刘", "黄", "周", "吴", "徐",
      "孙", "胡", "朱", "高", "何", "郭", "马", "罗", "梁", "宋",
      "郑", "谢", "韩", "唐", "冯", "于", "董", "萧", "程", "曹",
    ];
    const givenNames = [
      "深", "晓", "屿", "然", "安", "宁", "知行", "明远", "子墨", "清晏",
      "星河", "一鸣", "若琳", "思齐", "嘉树", "书瑶", "景川", "牧野", "亦辰", "微澜",
      "可欣", "宇轩", "语桐", "浩然", "致远", "锦程", "舒怀", "南风", "沐阳", "千帆",
    ];
    const depts = Object.keys(DEPT_COLORS);
    const list = [];
    for (let i = 0; i < 120; i++) {
      const s = surnames[i % surnames.length];
      const g = givenNames[(i * 7 + Math.floor(i / surnames.length)) % givenNames.length];
      const num = String(i + 1).padStart(3, "0");
      list.push({
        id: `NO.${num}`,
        name: `${s}${g}`,
        dept: depts[i % depts.length],
      });
    }
    return list;
  }

  const DEFAULT_PRIZES = [
    { id: "p3", name: "三等奖", gift: "降噪耳机 / 客制化机械键盘", total: 10, batch: 5 },
    { id: "p2", name: "二等奖", gift: "平板电脑 / 戴森吹风机", total: 6, batch: 3 },
    { id: "p1", name: "一等奖", gift: "旗舰手机 / 万元旅游基金", total: 2, batch: 2 },
    { id: "p0", name: "特等奖", gift: "MacBook Pro / 现金大奖 ¥20,000", total: 1, batch: 1 },
  ];

  function createInitialState() {
    return {
      theme: "shenke-biotech",
      eventTitle: "2026 年度盛典 · 幸运抽奖",
      eventSubtitle: "新申力量 · 科创未来 · 专注制药质控",
      formation: "sphere",
      soundEnabled: true,
      bgmEnabled: true,
      bgmStyle: "epic",
      bgmVolume: 0.65,
      sfxVolume: 0.85,
      noRepeat: true,
      roster: buildDefaultRoster(),
      prizes: DEFAULT_PRIZES.map((p) => ({ ...p })),
      selectedPrizeId: "p3",
      winners: [],
    };
  }

  function loadState() {
    const base = createInitialState();
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return base;
      const parsed = JSON.parse(raw);
      const merged = {
        ...base,
        ...parsed,
        roster: Array.isArray(parsed.roster) && parsed.roster.length ? parsed.roster : base.roster,
        prizes: Array.isArray(parsed.prizes) && parsed.prizes.length ? parsed.prizes : base.prizes,
        winners: Array.isArray(parsed.winners) ? parsed.winners : [],
      };
      if (merged.bgmStyle === "cyber") merged.bgmStyle = "grand";
      return merged;
    } catch (_) {
      return base;
    }
  }

  let state = loadState();
  let drawPhase = "IDLE"; // IDLE | SPINNING | STOPPING | REVEALED
  let currentRoundWinners = [];

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_) {
      // 忽略无痕模式或配额异常
    }
  }

  function getDeptColor(dept) {
    if (DEPT_COLORS[dept]) return DEPT_COLORS[dept];
    let hash = 0;
    for (let i = 0; i < dept.length; i++) {
      hash = dept.charCodeAt(i) + ((hash << 5) - hash);
    }
    const hue = Math.abs(hash) % 360;
    return `hsl(${hue}, 70%, 52%)`;
  }

  function getSelectedPrize() {
    return state.prizes.find((p) => p.id === state.selectedPrizeId) || state.prizes[0];
  }

  function getConfirmedWinnersForPrize(prizeId) {
    return state.winners.filter((w) => w.prizeId === prizeId && w.status === "confirmed");
  }

  function getRemainingSlots(prize) {
    const won = getConfirmedWinnersForPrize(prize.id).length;
    return Math.max(0, prize.total - won);
  }

  function getExcludedEmployeeIds() {
    const excluded = new Set();
    for (const w of state.winners) {
      if (w.status === "absent" || state.noRepeat) {
        excluded.add(w.employeeId);
      }
    }
    return excluded;
  }

  function getEligiblePool() {
    const excluded = getExcludedEmployeeIds();
    return state.roster.filter((emp) => !excluded.has(emp.id));
  }

  function secureRandomInt(max) {
    if (max <= 1) return 0;
    if (window.crypto && window.crypto.getRandomValues) {
      const buf = new Uint32Array(1);
      const limit = Math.floor(0xffffffff / max) * max;
      let val = 0;
      do {
        window.crypto.getRandomValues(buf);
        val = buf[0];
      } while (val >= limit);
      return val % max;
    }
    return Math.floor(Math.random() * max);
  }

  function pickRandomWinners(pool, count) {
    const copy = pool.slice();
    const limit = Math.min(count, copy.length);
    for (let i = 0; i < limit; i++) {
      const j = i + secureRandomInt(copy.length - i);
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy.slice(0, limit);
  }

  /* ======================== 音频桥接（对接 window.GalaAudio） ======================== */
  const AudioBridge = {
    get engine() {
      return window.GalaAudio || null;
    },
    syncConfig() {
      if (!this.engine) return;
      this.engine.configure({
        masterEnabled: state.soundEnabled,
        bgmEnabled: state.bgmEnabled,
        bgmStyle: state.bgmStyle,
        bgmVolume: state.bgmVolume,
        sfxVolume: state.sfxVolume,
      });
    },
    unlock() {
      if (!this.engine) return;
      this.syncConfig();
      this.engine.unlockAndPlayIfWanted();
    },
    startSpin() {
      if (!this.engine) return;
      this.syncConfig();
      this.engine.startSpinLoop();
    },
    setSpinIntensity(v) {
      if (this.engine) this.engine.setSpinIntensity(v);
    },
    stopSpinAndImpact() {
      if (!this.engine) return;
      this.engine.stopSpinLoop(true);
      this.engine.playStopImpact();
    },
    playReveal(isGrand) {
      if (!this.engine) return;
      this.engine.playRevealCelebration(isGrand);
    },
    stopReveal() {
      if (this.engine && this.engine.stopRevealCelebration) {
        this.engine.stopRevealCelebration();
      }
    },
    playMorph() {
      if (this.engine) this.engine.playFormationMorph();
    },
    playUi() {
      if (this.engine) this.engine.playUiSwitch();
    },
    playAbsent() {
      if (this.engine) this.engine.playAbsentTone();
    },
  };

  /* ======================== 响应式减弱动效监测 ======================== */
  const motionMq = window.matchMedia("(prefers-reduced-motion: reduce)");
  let reducedMotion = motionMq.matches;
  motionMq.addEventListener("change", (e) => {
    reducedMotion = e.matches;
  });

  /* ======================== 3D 星空与轨道光环背景 ======================== */
  const Backdrop = {
    canvas: document.getElementById("backdrop-canvas"),
    ctx: null,
    w: 0,
    h: 0,
    stars: [],
    init() {
      this.ctx = this.canvas.getContext("2d");
      this.resize();
      window.addEventListener("resize", () => this.resize());
      this.stars = Array.from({ length: 220 }, () => ({
        x: (Math.random() - 0.5) * 2000,
        y: (Math.random() - 0.5) * 1400,
        z: Math.random() * 1400 + 100,
        r: Math.random() * 1.8 + 0.5,
      }));
    },
    resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.w = window.innerWidth;
      this.h = window.innerHeight;
      this.canvas.width = Math.floor(this.w * dpr);
      this.canvas.height = Math.floor(this.h * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    },
    render(dt, rotY, speedFactor) {
      const ctx = this.ctx;
      ctx.clearRect(0, 0, this.w, this.h);
      const cx = this.w / 2;
      const cy = this.h * 0.48;
      const style = getComputedStyle(document.documentElement);
      const starRgb = style.getPropertyValue("--star-color").trim() || "245, 215, 130";
      const ringColor = style.getPropertyValue("--ring-color").trim() || "rgba(245, 208, 97, 0.2)";

      const travel = reducedMotion ? 0 : (18 + speedFactor * 260) * dt;
      const projectedNodes = [];
      for (let i = 0; i < this.stars.length; i++) {
        const s = this.stars[i];
        s.z -= travel;
        if (s.z < 40) s.z = 1450;
        const p = 520 / s.z;
        const sx = cx + s.x * p;
        const sy = cy + s.y * p;
        if (sx < -20 || sx > this.w + 20 || sy < -20 || sy > this.h + 20) continue;
        const alpha = Math.min(0.88, (1 - s.z / 1500) * 0.9);
        if (i < 55 && speedFactor < 0.25) {
          projectedNodes.push({ sx, sy, alpha });
        }
        ctx.fillStyle = `rgba(${starRgb}, ${alpha.toFixed(3)})`;
        if (speedFactor > 0.35 && !reducedMotion) {
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.lineTo(sx + (sx - cx) * 0.045 * speedFactor, sy + (sy - cy) * 0.045 * speedFactor);
          ctx.strokeStyle = `rgba(${starRgb}, ${(alpha * 0.65).toFixed(3)})`;
          ctx.lineWidth = s.r;
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.arc(sx, sy, s.r * (0.7 + p * 0.4), 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 生物分子微连线（仅前 55 个前景节点，轻量级点缀）
      if (projectedNodes.length > 1) {
        const maxDistSq = 135 * 135;
        ctx.lineWidth = 0.8;
        for (let a = 0; a < projectedNodes.length; a++) {
          for (let b = a + 1; b < projectedNodes.length; b++) {
            const dx = projectedNodes[a].sx - projectedNodes[b].sx;
            const dy = projectedNodes[a].sy - projectedNodes[b].sy;
            const d2 = dx * dx + dy * dy;
            if (d2 < maxDistSq) {
              const lineAlpha = (1 - d2 / maxDistSq) * 0.16;
              ctx.strokeStyle = `rgba(${starRgb}, ${lineAlpha.toFixed(3)})`;
              ctx.beginPath();
              ctx.moveTo(projectedNodes[a].sx, projectedNodes[a].sy);
              ctx.lineTo(projectedNodes[b].sx, projectedNodes[b].sy);
              ctx.stroke();
            }
          }
        }
      }

      // 全息轨道光环
      ctx.save();
      ctx.translate(cx, cy);
      ctx.strokeStyle = ringColor;
      ctx.lineWidth = 1.2;
      const baseR = Math.min(this.w, this.h) * 0.38;
      for (let k = 0; k < 2; k++) {
        ctx.save();
        ctx.rotate((k === 0 ? 0.28 : -0.34) + rotY * (k === 0 ? 0.08 : -0.06));
        ctx.scale(1, 0.34);
        ctx.beginPath();
        ctx.arc(0, 0, baseR * (1 + k * 0.14), 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
      ctx.restore();
    },
  };

  /* ======================== 庆典烟花粒子 ======================== */
  const Fireworks = {
    canvas: document.getElementById("fx-canvas"),
    ctx: null,
    particles: [],
    w: 0,
    h: 0,
    init() {
      this.ctx = this.canvas.getContext("2d");
      this.resize();
      window.addEventListener("resize", () => this.resize());
    },
    resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.w = window.innerWidth;
      this.h = window.innerHeight;
      this.canvas.width = Math.floor(this.w * dpr);
      this.canvas.height = Math.floor(this.h * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    },
    burst() {
      if (reducedMotion) return;
      const palette = ["#f5d061", "#fb7185", "#22d3ee", "#a855f7", "#34d399", "#ffffff"];
      const origins = [
        [this.w * 0.28, this.h * 0.32],
        [this.w * 0.72, this.h * 0.32],
        [this.w * 0.5, this.h * 0.22],
      ];
      origins.forEach(([ox, oy]) => {
        for (let i = 0; i < 42; i++) {
          const angle = (Math.PI * 2 * i) / 42 + (Math.random() - 0.5) * 0.2;
          const spd = 160 + Math.random() * 260;
          this.particles.push({
            x: ox,
            y: oy,
            vx: Math.cos(angle) * spd,
            vy: Math.sin(angle) * spd - 40,
            life: 1,
            decay: 0.65 + Math.random() * 0.45,
            size: 2.5 + Math.random() * 3,
            color: palette[i % palette.length],
          });
        }
      });
    },
    update(dt) {
      if (!this.particles.length) {
        this.ctx.clearRect(0, 0, this.w, this.h);
        return;
      }
      const ctx = this.ctx;
      ctx.clearRect(0, 0, this.w, this.h);
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.vy += 320 * dt;
        p.vx *= 0.985;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.life -= p.decay * dt;
        if (p.life <= 0) {
          this.particles.splice(i, 1);
          continue;
        }
        ctx.globalAlpha = Math.max(0, p.life);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    },
  };

  /* ======================== 3D 名片舞台引擎 ======================== */
  const Stage3D = {
    container: document.getElementById("stage-3d"),
    viewport: document.getElementById("stage-viewport"),
    items: [],
    rotY: 0,
    rotX: 0.14,
    velY: 0.22,
    velX: 0,
    dragging: false,
    lastX: 0,
    lastY: 0,
    tickAccum: 0,
    highlightIdx: -1,

    init() {
      this.rebuildCards();
      this.bindDrag();
      window.addEventListener("resize", () => this.setFormation(state.formation));
    },

    rebuildCards() {
      const maxVisible = window.innerWidth < 768 ? 72 : 120;
      const displayRoster = state.roster.slice(0, maxVisible);
      const excluded = getExcludedEmployeeIds();
      this.container.innerHTML = "";
      this.items = [];
      const total = displayRoster.length;
      const frag = document.createDocumentFragment();

      displayRoster.forEach((emp, i) => {
        const el = document.createElement("div");
        el.className = "lottery-card" + (excluded.has(emp.id) ? " is-winner-done" : "");
        const initial = emp.name.slice(0, 1);
        const bg = getDeptColor(emp.dept);
        el.innerHTML =
          `<div class="card-top">` +
          `<span class="card-avatar" style="background:${bg}">${escapeHtml(initial)}</span>` +
          `<span class="card-emp-id">${escapeHtml(emp.id)}</span>` +
          `</div>` +
          `<div class="card-name">${escapeHtml(emp.name)}</div>` +
          `<div class="card-dept">${escapeHtml(emp.dept)}</div>`;
        frag.appendChild(el);

        const pos = this.computeTarget(state.formation, i, total);
        this.items.push({
          el,
          emp,
          x: pos.x,
          y: pos.y,
          z: pos.z,
          tx: pos.x,
          ty: pos.y,
          tz: pos.z,
        });
      });

      this.container.appendChild(frag);
    },

    refreshWinnerDimming() {
      const excluded = getExcludedEmployeeIds();
      for (const item of this.items) {
        item.el.classList.toggle("is-winner-done", excluded.has(item.emp.id));
      }
    },

    computeTarget(formation, i, total) {
      const isMobile = window.innerWidth < 768;
      const r = isMobile
        ? Math.max(125, Math.min(205, Math.min(window.innerWidth * 0.38, window.innerHeight * 0.22)))
        : Math.max(220, Math.min(340, Math.min(window.innerWidth, window.innerHeight) * 0.34));
      if (formation === "helix") {
        const theta = i * 0.42 + (i % 2) * Math.PI;
        const y = (i / Math.max(1, total - 1) - 0.5) * r * (isMobile ? 1.3 : 1.45);
        const hr = r * 1.15;
        return { x: Math.sin(theta) * hr, y, z: Math.cos(theta) * hr };
      }
      if (formation === "grid") {
        const cols = isMobile ? 4 : 6;
        const rows = isMobile ? 4 : 4;
        const perLayer = cols * rows;
        const layer = Math.floor(i / perLayer);
        const rem = i % perLayer;
        const col = rem % cols;
        const row = Math.floor(rem / cols);
        const layers = Math.ceil(total / perLayer);
        const stepX = isMobile ? 86 : 145;
        const stepY = isMobile ? 64 : 102;
        const stepZ = isMobile ? 120 : 165;
        return {
          x: (col - (cols - 1) / 2) * stepX,
          y: (row - (rows - 1) / 2) * stepY,
          z: (layer - (layers - 1) / 2) * stepZ,
        };
      }
      // 默认 sphere：斐波那契球面均匀分布
      const phi = Math.acos(1 - (2 * (i + 0.5)) / Math.max(1, total));
      const theta = Math.PI * (1 + Math.sqrt(5)) * i;
      return {
        x: r * Math.sin(phi) * Math.cos(theta),
        y: r * Math.cos(phi),
        z: r * Math.sin(phi) * Math.sin(theta),
      };
    },

    setFormation(formation) {
      const total = this.items.length;
      this.items.forEach((item, i) => {
        const t = this.computeTarget(formation, i, total);
        item.tx = t.x;
        item.ty = t.y;
        item.tz = t.z;
      });
    },

    bindDrag() {
      this.viewport.addEventListener("pointerdown", (e) => {
        if (drawPhase !== "IDLE") return;
        this.dragging = true;
        this.lastX = e.clientX;
        this.lastY = e.clientY;
        this.viewport.setPointerCapture(e.pointerId);
      });
      this.viewport.addEventListener("pointermove", (e) => {
        if (!this.dragging) return;
        const dx = e.clientX - this.lastX;
        const dy = e.clientY - this.lastY;
        this.lastX = e.clientX;
        this.lastY = e.clientY;
        this.rotY += dx * 0.0055;
        this.rotX = Math.max(-0.7, Math.min(0.7, this.rotX + dy * 0.004));
        this.velY = dx * 0.04;
      });
      const endDrag = () => {
        this.dragging = false;
      };
      this.viewport.addEventListener("pointerup", endDrag);
      this.viewport.addEventListener("pointercancel", endDrag);
    },

    update(dt) {
      let speedFactor = 0;
      if (drawPhase === "SPINNING") {
        this.velY += (4.8 - this.velY) * Math.min(1, dt * 3.5);
        speedFactor = Math.min(1, this.velY / 4.5);
        this.tickAccum += dt * (4 + speedFactor * 14);
        if (this.tickAccum >= 1) {
          this.tickAccum = 0;
          if (this.highlightIdx >= 0 && this.items[this.highlightIdx]) {
            this.items[this.highlightIdx].el.classList.remove("is-picked");
          }
          this.highlightIdx = Math.floor(Math.random() * this.items.length);
          if (this.items[this.highlightIdx]) {
            this.items[this.highlightIdx].el.classList.add("is-picked");
          }
          AudioBridge.setSpinIntensity(speedFactor);
        }
      } else if (drawPhase === "STOPPING") {
        this.velY *= Math.pow(0.06, dt);
        speedFactor = Math.min(1, this.velY / 4.5);
      } else {
        if (this.highlightIdx >= 0 && this.items[this.highlightIdx]) {
          this.items[this.highlightIdx].el.classList.remove("is-picked");
          this.highlightIdx = -1;
        }
        const idleTarget = reducedMotion ? 0 : 0.22;
        if (!this.dragging) {
          this.velY += (idleTarget - this.velY) * Math.min(1, dt * 2.5);
        }
      }

      if (!this.dragging && !(reducedMotion && drawPhase === "IDLE")) {
        this.rotY += this.velY * dt;
      }

      const cosY = Math.cos(this.rotY);
      const sinY = Math.sin(this.rotY);
      const cosX = Math.cos(this.rotX);
      const sinX = Math.sin(this.rotX);
      const fov = 920;
      const lerpAmt = Math.min(1, dt * 7);

      for (let i = 0; i < this.items.length; i++) {
        const it = this.items[i];
        it.x += (it.tx - it.x) * lerpAmt;
        it.y += (it.ty - it.y) * lerpAmt;
        it.z += (it.tz - it.z) * lerpAmt;

        // 绕 Y 轴再绕 X 轴旋转
        const x1 = it.x * cosY - it.z * sinY;
        const z1 = it.z * cosY + it.x * sinY;
        const y2 = it.y * cosX - z1 * sinX;
        const z2 = z1 * cosX + it.y * sinX;

        const scale = fov / Math.max(220, fov - z2);
        const sx = x1 * scale;
        const sy = y2 * scale;
        const depthNorm = Math.max(0, Math.min(1, (z2 + 380) / 760));
        const opacity = 0.22 + depthNorm * 0.78;

        it.el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`;
        it.el.style.opacity = opacity.toFixed(3);
        it.el.style.zIndex = String(Math.round(depthNorm * 100));
      }

      return speedFactor;
    },
  };

  /* ======================== 工具函数与 UI 交互 ======================== */
  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function showToast(msg) {
    const container = document.getElementById("toast-container");
    const el = document.createElement("div");
    el.className = "toast";
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(() => el.remove(), 2600);
  }

  function syncThemeAndTitles() {
    document.documentElement.setAttribute("data-theme", state.theme);
    document.getElementById("event-title").textContent = state.eventTitle;
    document.getElementById("event-subtitle").textContent = state.eventSubtitle;
    document.getElementById("input-event-title").value = state.eventTitle;
    document.getElementById("input-event-subtitle").value = state.eventSubtitle;
    document.getElementById("toggle-no-repeat").checked = state.noRepeat;

    document.querySelectorAll(".theme-card").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.themePick === state.theme);
    });
    document.querySelectorAll(".formation-tab").forEach((tab) => {
      const active = tab.dataset.formation === state.formation;
      tab.classList.toggle("active", active);
      tab.setAttribute("aria-selected", active ? "true" : "false");
    });

    document.getElementById("icon-sound-on").classList.toggle("hidden", !state.soundEnabled);
    document.getElementById("icon-sound-off").classList.toggle("hidden", state.soundEnabled);

    const bgmActive = state.soundEnabled && state.bgmEnabled;
    const bgmBtn = document.getElementById("btn-toggle-bgm");
    if (bgmBtn) {
      bgmBtn.classList.toggle("is-playing", bgmActive);
      const styleMeta = AudioBridge.engine ? AudioBridge.engine.getStyleMeta(state.bgmStyle) : { short: "史诗交响" };
      document.getElementById("bgm-pill-label").textContent = bgmActive ? styleMeta.short : "音乐暂停";
    }
    document.querySelectorAll(".bgm-style-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.bgmStyle === state.bgmStyle);
    });
    const bgmSlider = document.getElementById("slider-bgm-vol");
    const sfxSlider = document.getElementById("slider-sfx-vol");
    if (bgmSlider) {
      bgmSlider.value = String(Math.round(state.bgmVolume * 100));
      document.getElementById("val-bgm-vol").textContent = `${bgmSlider.value}%`;
    }
    if (sfxSlider) {
      sfxSlider.value = String(Math.round(state.sfxVolume * 100));
      document.getElementById("val-sfx-vol").textContent = `${sfxSlider.value}%`;
    }
    if (AudioBridge.engine) {
      const names = AudioBridge.engine.getCustomTrackNames();
      ["bgm", "spin", "reveal"].forEach((slot) => {
        const el = document.getElementById(`audio-name-${slot}`);
        if (el) el.textContent = names[slot] || "内置交响";
      });
    }
  }

  function syncHudAndDock() {
    const pool = getEligiblePool();
    document.getElementById("pool-count").textContent = `${pool.length} / ${state.roster.length}`;
    const confirmedTotal = state.winners.filter((w) => w.status === "confirmed").length;
    document.getElementById("winners-badge-count").textContent = String(confirmedTotal);

    const select = document.getElementById("prize-select");
    select.innerHTML = "";
    state.prizes.forEach((p) => {
      const opt = document.createElement("option");
      const rem = getRemainingSlots(p);
      opt.value = p.id;
      opt.textContent = `${p.name}（余 ${rem}/${p.total}）`;
      select.appendChild(opt);
    });
    select.value = getSelectedPrize().id;

    const prize = getSelectedPrize();
    const rem = getRemainingSlots(prize);
    document.getElementById("prize-progress").textContent = `余 ${rem} / ${prize.total}`;
    document.getElementById("prize-desc").textContent = prize.gift;
    document.getElementById("batch-count-display").textContent = `${prize.batch} 名`;

    const cta = document.getElementById("btn-draw-main");
    const ctaText = document.getElementById("draw-cta-text");
    const ctaHint = document.getElementById("draw-cta-hint");
    cta.dataset.state = drawPhase;

    if (drawPhase === "SPINNING") {
      cta.disabled = false;
      ctaText.textContent = "停止并开奖";
      ctaHint.textContent = "再次按 Space 锁定幸运儿";
    } else if (drawPhase === "STOPPING") {
      cta.disabled = true;
      ctaText.textContent = "正在开奖...";
      ctaHint.textContent = "结果即将揭晓";
    } else {
      const canDraw = rem > 0 && pool.length > 0;
      cta.disabled = !canDraw;
      if (rem === 0) {
        ctaText.textContent = "本轮已抽完";
        ctaHint.textContent = "请切换下一奖项或临时加奖";
      } else if (pool.length === 0) {
        ctaText.textContent = "候选池为空";
        ctaHint.textContent = "请导入名单或关闭去重";
      } else {
        ctaText.textContent = "开始抽奖";
        ctaHint.textContent = "Space 空格键控场";
      }
    }
  }

  function renderWinnersDrawer() {
    const container = document.getElementById("winners-list-container");
    if (!state.winners.length) {
      container.innerHTML = `<div class="empty-state">尚未开奖，点击舞台下方「开始抽奖」即可体验</div>`;
      return;
    }

    const grouped = new Map();
    state.winners.forEach((w) => {
      if (!grouped.has(w.prizeName)) grouped.set(w.prizeName, []);
      grouped.get(w.prizeName).push(w);
    });

    let html = "";
    grouped.forEach((list, prizeName) => {
      const validCount = list.filter((x) => x.status === "confirmed").length;
      html += `<div class="winner-group-title"><span>${escapeHtml(prizeName)}</span><span>${validCount} 名有效</span></div>`;
      list.forEach((w) => {
        const badge = w.status === "absent" ? `<span style="color:#fca5a5">已缺席作废</span>` : `<span style="color:#34d399">已确认</span>`;
        html +=
          `<div class="winner-list-row">` +
          `<div><strong>${escapeHtml(w.name)}</strong> <span style="color:var(--text-muted)">${escapeHtml(w.employeeId)} · ${escapeHtml(w.dept)}</span></div>` +
          badge +
          `</div>`;
      });
    });
    container.innerHTML = html;
  }

  function renderRosterPreview() {
    document.getElementById("roster-summary-text").textContent = `共 ${state.roster.length} 人`;
    const list = document.getElementById("roster-preview-list");
    const slice = state.roster.slice(0, 60);
    list.innerHTML = slice
      .map(
        (emp) =>
          `<div class="roster-row"><span><strong>${escapeHtml(emp.name)}</strong> · ${escapeHtml(emp.id)}</span><span style="color:var(--text-muted)">${escapeHtml(emp.dept)}</span></div>`
      )
      .join("");
  }

  function renderRevealOverlay(prize, batch) {
    document.getElementById("reveal-prize-title").textContent = `${prize.name} · ${prize.gift}`;
    document.getElementById("reveal-prize-subtitle").textContent = `本轮抽取 ${batch.length} 名幸运伙伴`;

    const grid = document.getElementById("reveal-cards-grid");
    grid.classList.toggle("is-single", batch.length === 1);
    grid.innerHTML = batch
      .map((w) => {
        const bg = getDeptColor(w.dept);
        const absent = w.status === "absent";
        return (
          `<div class="winner-card ${absent ? "is-absent" : ""}" data-win-id="${escapeHtml(w.id)}">` +
          `<div class="winner-avatar" style="background:${bg}">${escapeHtml(w.name.slice(0, 1))}</div>` +
          `<div class="winner-name">${escapeHtml(w.name)}</div>` +
          `<div class="winner-meta">${escapeHtml(w.employeeId)} · ${escapeHtml(w.dept)}</div>` +
          `<button type="button" class="btn-absent" data-absent-id="${escapeHtml(w.id)}" ${absent ? "disabled" : ""}>` +
          `${absent ? "已作废（名额已释放）" : "缺席作废并补抽"}` +
          `</button>` +
          `</div>`
        );
      })
      .join("");

    document.getElementById("reveal-overlay").classList.remove("hidden");
  }

  /* ======================== 抽奖状态机 ======================== */
  function startDraw() {
    if (drawPhase !== "IDLE") return;
    const prize = getSelectedPrize();
    const rem = getRemainingSlots(prize);
    const pool = getEligiblePool();
    if (rem <= 0) {
      showToast("当前奖项名额已抽完，请切换其他奖项");
      return;
    }
    if (pool.length === 0) {
      showToast("候选池已空，请先导入名单或关闭多轮去重");
      return;
    }
    AudioBridge.startSpin();
    drawPhase = "SPINNING";
    syncHudAndDock();
  }

  function stopAndReveal() {
    if (drawPhase !== "SPINNING") return;
    drawPhase = "STOPPING";
    AudioBridge.stopSpinAndImpact();
    syncHudAndDock();

    const waitMs = reducedMotion ? 80 : 720;
    setTimeout(() => {
      const prize = getSelectedPrize();
      const rem = getRemainingSlots(prize);
      const pool = getEligiblePool();
      const count = Math.min(prize.batch, rem, pool.length);
      const picked = pickRandomWinners(pool, count);
      const now = Date.now();
      currentRoundWinners = picked.map((emp, idx) => ({
        id: `w_${now}_${idx}`,
        prizeId: prize.id,
        prizeName: prize.name,
        employeeId: emp.id,
        name: emp.name,
        dept: emp.dept,
        status: "confirmed",
        timestamp: now,
      }));
      state.winners.push(...currentRoundWinners);
      saveState();

      drawPhase = "REVEALED";
      Stage3D.refreshWinnerDimming();
      syncHudAndDock();
      renderWinnersDrawer();
      renderRevealOverlay(prize, currentRoundWinners);
      const isGrand = /特等|一等|终极|锦鲤/.test(prize.name) || prize.total <= 2;
      AudioBridge.playReveal(isGrand);
      Fireworks.burst();
      setTimeout(() => Fireworks.burst(), 650);
    }, waitMs);
  }

  function closeRevealOverlay() {
    if (drawPhase !== "REVEALED") return;
    document.getElementById("reveal-overlay").classList.add("hidden");
    AudioBridge.stopReveal();
    drawPhase = "IDLE";
    syncHudAndDock();
  }

  function markWinnerAbsent(winId) {
    const target = state.winners.find((w) => w.id === winId);
    if (!target || target.status === "absent") return;
    target.status = "absent";
    saveState();
    Stage3D.refreshWinnerDimming();
    syncHudAndDock();
    renderWinnersDrawer();
    renderRevealOverlay(getSelectedPrize(), currentRoundWinners);
    AudioBridge.playAbsent();
    showToast(`${target.name} 已作废，已自动释放 1 个名额用于补抽`);
  }

  /* ======================== 名单解析与导出 ======================== */
  function parseRosterText(rawText) {
    const lines = rawText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const parsed = [];
    const seenIds = new Set();

    lines.forEach((line, idx) => {
      if (idx === 0 && /(姓名|工号|name)/i.test(line)) return;
      const cols = line
        .split(/[\t,，]+/)
        .map((c) => c.trim())
        .filter(Boolean);
      if (!cols.length) return;
      let id = "";
      let name = "";
      let dept = "特邀嘉宾";
      if (cols.length >= 3) {
        [id, name, dept] = cols;
      } else if (cols.length === 2) {
        if (/^\d+$|^NO\./i.test(cols[0])) {
          [id, name] = cols;
        } else {
          [name, dept] = cols;
        }
      } else {
        name = cols[0];
      }
      if (!name) return;
      if (!id || seenIds.has(id)) {
        id = `NO.${String(parsed.length + 1).padStart(3, "0")}`;
      }
      seenIds.add(id);
      parsed.push({ id, name, dept });
    });
    return parsed;
  }

  function applyImportedRoster(newRoster) {
    if (!newRoster.length) {
      showToast("未识别到有效人员数据，请检查格式");
      return;
    }
    state.roster = newRoster;
    state.winners = [];
    saveState();
    Stage3D.rebuildCards();
    syncHudAndDock();
    renderWinnersDrawer();
    renderRosterPreview();
    showToast(`成功导入 ${newRoster.length} 人名单，已重置中奖记录`);
  }

  function downloadCsv(filename, content) {
    const blob = new Blob(["\uFEFF" + content], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  /* ======================== 抽屉控制与事件绑定 ======================== */
  function openDrawer(id) {
    closeAllDrawers();
    document.getElementById("drawer-scrim").classList.remove("hidden");
    document.getElementById(id).classList.remove("hidden");
  }

  function closeAllDrawers() {
    document.getElementById("drawer-scrim").classList.add("hidden");
    document.querySelectorAll(".drawer").forEach((d) => d.classList.add("hidden"));
  }

  function bindEvents() {
    document.getElementById("btn-draw-main").addEventListener("click", () => {
      if (drawPhase === "IDLE") startDraw();
      else if (drawPhase === "SPINNING") stopAndReveal();
    });

    document.getElementById("btn-reveal-continue").addEventListener("click", closeRevealOverlay);

    document.getElementById("reveal-cards-grid").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-absent-id]");
      if (btn) markWinnerAbsent(btn.dataset.absentId);
    });

    document.getElementById("prize-select").addEventListener("change", (e) => {
      state.selectedPrizeId = e.target.value;
      saveState();
      syncHudAndDock();
    });

    document.getElementById("btn-batch-minus").addEventListener("click", () => {
      const p = getSelectedPrize();
      p.batch = Math.max(1, p.batch - 1);
      saveState();
      syncHudAndDock();
    });

    document.getElementById("btn-batch-plus").addEventListener("click", () => {
      const p = getSelectedPrize();
      p.batch = Math.min(Math.max(1, p.total), p.batch + 1);
      saveState();
      syncHudAndDock();
    });

    document.querySelectorAll(".formation-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        state.formation = tab.dataset.formation;
        saveState();
        Stage3D.setFormation(state.formation);
        AudioBridge.playMorph();
        syncThemeAndTitles();
      });
    });

    document.getElementById("btn-toggle-bgm").addEventListener("click", () => {
      if (!state.soundEnabled) state.soundEnabled = true;
      state.bgmEnabled = !state.bgmEnabled;
      saveState();
      AudioBridge.syncConfig();
      if (AudioBridge.engine) {
        if (state.bgmEnabled) AudioBridge.engine.startBgm();
        else AudioBridge.engine.stopBgm();
      }
      syncThemeAndTitles();
      showToast(state.bgmEnabled ? "背景音乐已开启" : "背景音乐已暂停");
    });

    document.getElementById("btn-toggle-sound").addEventListener("click", () => {
      state.soundEnabled = !state.soundEnabled;
      saveState();
      AudioBridge.syncConfig();
      if (AudioBridge.engine) {
        if (state.soundEnabled && state.bgmEnabled) AudioBridge.engine.startBgm();
        else if (!state.soundEnabled) AudioBridge.engine.stopBgm();
      }
      syncThemeAndTitles();
      showToast(state.soundEnabled ? "总音量已开启" : "已全部静音");
    });

    document.querySelectorAll(".bgm-style-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.bgmStyle = btn.dataset.bgmStyle;
        if (!state.soundEnabled) state.soundEnabled = true;
        state.bgmEnabled = true;
        saveState();
        AudioBridge.syncConfig();
        if (AudioBridge.engine) AudioBridge.engine.startBgm();
        AudioBridge.playUi();
        syncThemeAndTitles();
      });
    });

    document.getElementById("slider-bgm-vol").addEventListener("input", (e) => {
      state.bgmVolume = Number(e.target.value) / 100;
      saveState();
      AudioBridge.syncConfig();
      document.getElementById("val-bgm-vol").textContent = `${e.target.value}%`;
    });

    document.getElementById("slider-sfx-vol").addEventListener("input", (e) => {
      state.sfxVolume = Number(e.target.value) / 100;
      saveState();
      AudioBridge.syncConfig();
      document.getElementById("val-sfx-vol").textContent = `${e.target.value}%`;
    });

    document.getElementById("btn-preview-spin").addEventListener("click", () => {
      if (AudioBridge.engine) AudioBridge.engine.previewSpin();
    });

    document.getElementById("btn-preview-reveal").addEventListener("click", () => {
      AudioBridge.playReveal(true);
      Fireworks.burst();
    });

    document.querySelectorAll("[data-audio-slot]").forEach((input) => {
      input.addEventListener("change", async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file || !AudioBridge.engine) return;
        await AudioBridge.engine.setCustomTrack(input.dataset.audioSlot, file);
        syncThemeAndTitles();
        showToast(`已载入本地音频：${file.name}`);
        e.target.value = "";
      });
    });

    document.getElementById("btn-clear-custom-audio").addEventListener("click", async () => {
      if (!AudioBridge.engine) return;
      await AudioBridge.engine.clearAllCustomTracks();
      syncThemeAndTitles();
      showToast("已恢复全部默认内置音效");
    });

    // 首次点击或按键自动激活微信/浏览器音频上下文并播放暖场 BGM
    const unlockOnce = () => {
      AudioBridge.unlock();
      window.removeEventListener("pointerdown", unlockOnce);
      window.removeEventListener("keydown", unlockOnce);
    };
    window.addEventListener("pointerdown", unlockOnce, { passive: true });
    window.addEventListener("keydown", unlockOnce);

    const toggleClean = () => {
      document.body.classList.toggle("clean-mode");
    };
    document.getElementById("btn-clean-mode").addEventListener("click", toggleClean);
    document.getElementById("btn-exit-clean").addEventListener("click", toggleClean);

    document.getElementById("btn-open-winners").addEventListener("click", () => {
      renderWinnersDrawer();
      openDrawer("drawer-winners");
    });
    document.getElementById("btn-open-roster").addEventListener("click", () => {
      renderRosterPreview();
      openDrawer("drawer-roster");
    });
    document.getElementById("btn-open-settings").addEventListener("click", () => {
      openDrawer("drawer-settings");
    });

    document.getElementById("drawer-scrim").addEventListener("click", closeAllDrawers);
    document.querySelectorAll("[data-close-drawer]").forEach((btn) => {
      btn.addEventListener("click", closeAllDrawers);
    });

    document.querySelectorAll(".theme-card").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.theme = btn.dataset.themePick;
        saveState();
        syncThemeAndTitles();
      });
    });

    document.getElementById("input-event-title").addEventListener("input", (e) => {
      state.eventTitle = e.target.value || "2026 年度盛典 · 幸运抽奖";
      saveState();
      document.getElementById("event-title").textContent = state.eventTitle;
    });

    document.getElementById("input-event-subtitle").addEventListener("input", (e) => {
      state.eventSubtitle = e.target.value;
      saveState();
      document.getElementById("event-subtitle").textContent = state.eventSubtitle;
    });

    document.getElementById("toggle-no-repeat").addEventListener("change", (e) => {
      state.noRepeat = e.target.checked;
      saveState();
      Stage3D.refreshWinnerDimming();
      syncHudAndDock();
    });

    document.getElementById("btn-add-bonus").addEventListener("click", () => {
      const name = document.getElementById("bonus-name").value.trim() || "现场加码奖";
      const gift = document.getElementById("bonus-gift").value.trim() || "神秘惊喜好礼";
      const total = Math.max(1, parseInt(document.getElementById("bonus-total").value, 10) || 1);
      const batch = Math.min(total, Math.max(1, parseInt(document.getElementById("bonus-batch").value, 10) || 1));
      const newPrize = { id: `bonus_${Date.now()}`, name, gift, total, batch };
      state.prizes.push(newPrize);
      state.selectedPrizeId = newPrize.id;
      saveState();
      syncHudAndDock();
      closeAllDrawers();
      showToast(`已添加「${name}」并切换至该轮次`);
    });

    document.getElementById("btn-export-winners").addEventListener("click", () => {
      if (!state.winners.length) {
        showToast("暂无中奖记录可导出");
        return;
      }
      const rows = ["奖项,工号,姓名,部门,状态,中奖时间"];
      state.winners.forEach((w) => {
        const st = w.status === "absent" ? "缺席作废" : "已确认";
        const dt = new Date(w.timestamp).toLocaleString("zh-CN");
        rows.push(`${w.prizeName},${w.employeeId},${w.name},${w.dept},${st},${dt}`);
      });
      downloadCsv("年会中奖名单.csv", rows.join("\n"));
      showToast("中奖名单 CSV 已下载");
    });

    document.getElementById("btn-reset-records").addEventListener("click", () => {
      state.winners = [];
      saveState();
      Stage3D.refreshWinnerDimming();
      syncHudAndDock();
      renderWinnersDrawer();
      showToast("已清空全部彩排中奖记录");
    });

    document.getElementById("btn-download-template").addEventListener("click", () => {
      const tpl = "工号,姓名,部门\nNO.001,林深,研发中心\nNO.002,苏晓,产品设计\nNO.003,周屿,市场增长\n";
      downloadCsv("年会抽奖名单模板.csv", tpl);
    });

    document.getElementById("roster-file-input").addEventListener("change", (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        applyImportedRoster(parseRosterText(String(reader.result || "")));
        e.target.value = "";
      };
      reader.readAsText(file, "UTF-8");
    });

    document.getElementById("btn-import-paste").addEventListener("click", () => {
      const text = document.getElementById("roster-paste-input").value;
      applyImportedRoster(parseRosterText(text));
    });

    document.getElementById("btn-restore-demo-roster").addEventListener("click", () => {
      applyImportedRoster(buildDefaultRoster());
    });

    document.addEventListener("keydown", (e) => {
      const tag = document.activeElement && document.activeElement.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      if (e.code === "Space") {
        e.preventDefault();
        if (drawPhase === "IDLE") startDraw();
        else if (drawPhase === "SPINNING") stopAndReveal();
        else if (drawPhase === "REVEALED") closeRevealOverlay();
      } else if (e.key === "1" || e.key === "2" || e.key === "3") {
        const map = { 1: "sphere", 2: "helix", 3: "grid" };
        state.formation = map[e.key];
        saveState();
        Stage3D.setFormation(state.formation);
        syncThemeAndTitles();
      } else if (e.key === "h" || e.key === "H") {
        toggleClean();
      } else if (e.key === "m" || e.key === "M") {
        document.getElementById("btn-toggle-sound").click();
      } else if (e.key === "Escape") {
        closeAllDrawers();
        if (drawPhase === "REVEALED") closeRevealOverlay();
        if (document.body.classList.contains("clean-mode")) {
          document.body.classList.remove("clean-mode");
        }
      }
    });
  }

  /* ======================== 主动画循环 ======================== */
  let lastTime = performance.now();
  function loop(now) {
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;

    const speedFactor = Stage3D.update(dt);
    Backdrop.render(dt, Stage3D.rotY, speedFactor);
    Fireworks.update(dt);

    requestAnimationFrame(loop);
  }

  async function bootstrap() {
    Backdrop.init();
    Fireworks.init();
    Stage3D.init();
    if (AudioBridge.engine) {
      await AudioBridge.engine.initCustomTracks();
      AudioBridge.syncConfig();
    }
    syncThemeAndTitles();
    syncHudAndDock();
    bindEvents();
    requestAnimationFrame(loop);
  }

  bootstrap();
})();
