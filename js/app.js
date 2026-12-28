// 主控制器：维护选择状态与图表交互，协调多源请求，将归一化结果交给渲染层，
// 并把渲染层输出的 weatherMood 应用到页面背景状态机。
(() => {
  'use strict';
  const REGION_STORAGE_KEY = 'regionMode';
  const state = { region: readRegion(), dest: null, days: DEFAULT_DAYS, bundle: null, selectedDate: null, skyView: 'ec', skyIndex: null, cloudPick: null, sunsetMode: 'sunset', sceneTime: 'auto', sceneHour: null, sceneSource: null, customDest: null, aiAnalyses: {}, aiStatus: 'idle', aiSeenDates: new Set() };
  state.dest = currentDestinations()[0];
  const destListEl = document.getElementById('dest-list');
  const daysGroupEl = document.getElementById('days-group');
  const sceneTimeGroupEl = document.getElementById('scene-time-group');
  const queryBtnEl = document.getElementById('query-btn');
  const regionToggleEl = document.getElementById('region-toggle');
  const regionToggleLabelEl = document.getElementById('region-toggle-label');
  const brandSubEl = document.getElementById('brand-sub');
  const destFieldLabelEl = document.getElementById('dest-field-label');
  const returnHainanBtnEl = document.getElementById('return-hainan-btn');
  const openFavsBtnEl = document.getElementById('open-favs-btn');
  const navJumpMarineEl = document.getElementById('nav-jump-marine');
  const regionPopoverEl = document.getElementById('region-popover');
  const regionPopoverMaskEl = document.getElementById('region-popover-mask');
  const regionPopoverCloseEl = document.getElementById('region-popover-close');
  const regionPopoverSubEl = document.getElementById('region-popover-sub');
  const regionPopoverGridEl = document.getElementById('region-popover-grid');
  const regionPopoverPresetsEl = document.getElementById('region-popover-presets');
  const regionPopoverFavsEl = document.getElementById('region-popover-favs');
  const regionPopoverSearchGoEl = document.getElementById('region-popover-search-go');
  const regionTabsEl = document.getElementById('region-tabs');
  const resultEl = document.getElementById('result');
  const loadingEl = document.getElementById('loading');
  const searchInputEl = document.getElementById('location-search');
  const searchResultsEl = document.getElementById('search-results');
  const coordToggleEl = document.getElementById('coord-toggle');
  const coordInputEl = document.getElementById('coord-input');
  const coordLatEl = document.getElementById('coord-lat');
  const coordLonEl = document.getElementById('coord-lon');
  const coordGcjEl = document.getElementById('coord-is-gcj');
  const coordConfirmEl = document.getElementById('coord-confirm');
  const mapPanelEl = document.getElementById('map-panel');
  const mapBtnEl = document.getElementById('map-btn');
  const mapCloseEl = document.getElementById('map-close');
  const mapContainerEl = document.getElementById('map-container');
  const mapSearchEl = document.getElementById('map-search');
  const mapSearchResultsEl = document.getElementById('map-search-results');
  const mapPickNameEl = document.getElementById('map-pick-name');
  const mapCoordsEl = document.getElementById('map-coords');
  const mapLocateEl = document.getElementById('map-locate');
  const mapConfirmEl = document.getElementById('map-confirm');
  const mapCancelEl = document.getElementById('map-cancel');
  let searchItems = [];
  let requestSeq = 0;
  let loadedDest = null;
  let queriedDest = null;
  let queriedDay = null;
  let abortController = null;
  let typingTimer = null;
  let activePopoverTab = state.region;
  const gliderMemory = new Map();
  let dialRaf = 0;

  function prefersReducedMotion() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  // 生成真实欠阻尼弹簧轨迹关键帧（前段线性顺滑滑动，到达目标带约 3.8% 轻柔弹性收束）
  function buildSpringKeyframes(fromX, toX, fromW, toW, steps = 28) {
    const zeta = 0.72;
    const omega = 10.5;
    const omegaD = omega * Math.sqrt(1 - zeta * zeta);
    const raw = (t) => 1 - Math.exp(-zeta * omega * t) * (Math.cos(omegaD * t) + (zeta / Math.sqrt(1 - zeta * zeta)) * Math.sin(omegaD * t));
    const endVal = raw(1);
    const frames = [];
    for (let i = 0; i <= steps; i += 1) {
      const t = i / steps;
      const p = i === 0 ? 0 : i === steps ? 1 : raw(t) / endVal;
      const x = fromX + (toX - fromX) * p;
      const w = Math.max(12, fromW + (toW - fromW) * p);
      frames.push({
        transform: `translate3d(${x.toFixed(2)}px, 0, 0)`,
        width: `${w.toFixed(2)}px`,
      });
    }
    return frames;
  }

  // 即使要替换整个结果区，也从上一帧实际位置接续。
  function readGlider(container, key) {
    const glider = container?.querySelector(':scope > .pill-glider.ready');
    if (glider && glider.offsetWidth) {
      const style = getComputedStyle(glider);
      return { x: new DOMMatrixReadOnly(style.transform).m41, w: parseFloat(style.width) };
    }
    return gliderMemory.get(key);
  }

  // 液态弹性滑动胶囊指示器
  function syncPillGlider(container, opts = {}) {
    if (!container) return;
    const key = opts.key || container.id || '';
    const active = container.querySelector('.active');
    let glider = container.querySelector(':scope > .pill-glider');
    if (!active) {
      if (glider) glider.classList.remove('ready');
      return;
    }
    if (!glider) {
      glider = document.createElement('span');
      glider.className = 'pill-glider';
      glider.setAttribute('aria-hidden', 'true');
      container.prepend(glider);
    }
    container.classList.add('has-glider');

    const prev = readGlider(container, key);

    const nextX = active.offsetLeft;
    const nextW = active.offsetWidth;
    if (!nextW) return;

    const shouldAnimate =
      opts.animate !== false &&
      !prefersReducedMotion() &&
      prev &&
      (Math.abs(prev.x - nextX) > 0.8 || Math.abs(prev.w - nextW) > 0.8);

    glider.classList.toggle('is-custom', active.classList.contains('custom'));
    glider.classList.add('ready');

    if (glider._anim) {
      glider._anim.cancel();
      glider._anim = null;
    }

    // 先写入终态内联样式，确保动画结束或无动画时精确停靠在目标位置
    glider.style.transform = `translate3d(${nextX}px, 0, 0)`;
    glider.style.width = `${nextW}px`;

    if (shouldAnimate && typeof glider.animate === 'function') {
      const dist = Math.abs(nextX - prev.x);
      // 距离越远略延长时长（360ms~460ms），保持接近恒定的顺滑滑行线速度
      const duration = Math.round(Math.min(460, Math.max(340, 310 + dist * 0.45)));
      const keyframes = buildSpringKeyframes(prev.x, nextX, prev.w, nextW, 28);
      glider._anim = glider.animate(keyframes, { duration, easing: 'linear' });
      glider._anim.onfinish = () => { glider._anim = null; };
    }

    if (key) gliderMemory.set(key, { x: nextX, w: nextW });
    // 窄屏可横向滚动的胶囊条：温和居中当前选中项（仅横向滚容器，不触碰页面纵向滚动）
    if (container.scrollWidth > container.clientWidth + 4) {
      const targetLeft = Math.max(0, nextX - (container.clientWidth - nextW) / 2);
      container.scrollTo({ left: targetLeft, behavior: shouldAnimate ? 'smooth' : 'auto' });
    }
  }

  // 60 刻度晴好环与数字轻弹性补间动画
  function animateDialSpring(fromProb, toProb, forcePulse) {
    if (dialRaf) { cancelAnimationFrame(dialRaf); dialRaf = 0; }
    if (!Number.isFinite(toProb)) return;
    const orb = resultEl.querySelector('.probability-orb');
    const arc = orb?.querySelector('.prob-arc');
    const numEl = orb?.querySelector('strong');
    if (!arc || !numEl || prefersReducedMotion()) return;

    let start = Number.isFinite(fromProb) ? fromProb : Math.max(0, toProb - 24);
    if (Math.abs(start - toProb) < 1) {
      if (!forcePulse) return;
      start = Math.max(0, toProb - 12);
    }
    const duration = 480;
    const t0 = performance.now();
    // 略带阻尼回弹的 easeOutBack（数值严格夹在 0..100 内）
    const easeOutBack = (t) => {
      const c1 = 1.15;
      const c3 = c1 + 1;
      return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
    };
    const step = (now) => {
      const p = Math.max(0, Math.min(1, (now - t0) / duration));
      const eased = easeOutBack(p);
      const val = Math.max(0, Math.min(100, start + (toProb - start) * eased));
      arc.setAttribute('stroke-dasharray', `${val.toFixed(1)} 100`);
      numEl.textContent = `${Math.round(val)}%`;
      if (p < 1) {
        dialRaf = requestAnimationFrame(step);
      } else {
        arc.setAttribute('stroke-dasharray', `${Math.round(toProb)} 100`);
        numEl.textContent = `${Math.round(toProb)}%`;
        dialRaf = 0;
      }
    };
    step(t0);
  }

  // ---- 区域模式：海南（默认）/ 四川，localStorage 记忆，顶栏液态玻璃浮层切换 ----
  function readRegion() {
    try {
      return localStorage.getItem(REGION_STORAGE_KEY) === 'sichuan' ? 'sichuan' : 'hainan';
    } catch (e) { return 'hainan'; } // 存储不可用：回落默认区域
  }
  function currentDestinations() { return REGIONS[state.region]; }

  // 同步顶栏与工具条的区域状态显示（海南主场 / 四川专题 / 任意探索地点）
  function updateRegionChrome() {
    const t = REGION_TEXTS[state.region];
    const shortRegion = t.shortLabel || t.label;
    const isCustom = state.dest && state.dest.id === 'custom';
    const isExplore = isCustom && state.dest.outOfRegion;
    document.body.dataset.region = state.region;
    if (brandSubEl) brandSubEl.textContent = isExplore ? '探索' : shortRegion;
    if (regionToggleLabelEl) {
      const compactName = isExplore ? String(state.dest.name || '').replace(/（.*?）/g, '').slice(0, 8) : '';
      regionToggleLabelEl.textContent = isExplore ? `探索 · ${compactName || '自选'}` : shortRegion;
    }
    if (regionToggleEl) {
      regionToggleEl.classList.toggle('is-explore', !!isExplore);
      regionToggleEl.setAttribute('aria-label', `当前：${isExplore ? state.dest.name : t.label}，点击切换地区或查看收藏`);
    }
    if (destFieldLabelEl) destFieldLabelEl.textContent = `${shortRegion}目的地`;
    if (returnHainanBtnEl) {
      const showReturn = state.region !== 'hainan' || isCustom;
      returnHainanBtnEl.classList.toggle('hidden', !showReturn);
    }
    if (navJumpMarineEl) {
      navJumpMarineEl.classList.toggle('hidden', !(state.dest && state.dest.marine));
    }
  }

  // 应用当前区域文案（标题、顶栏和页脚），供初始化与切换共用
  function applyRegionTexts() {
    const t = REGION_TEXTS[state.region];
    document.title = t.title;
    const meta = document.querySelector('meta[name="description"]');
    if (meta) meta.setAttribute('content', t.metaDescription);
    const xhsLink = document.querySelector('.xhs-link');
    if (xhsLink) {
      xhsLink.setAttribute('aria-label', t.xhsAria);
      xhsLink.setAttribute('title', t.xhsAria);
    }
    const footer = document.querySelector('.footer p');
    if (footer) footer.textContent = t.footer;
    updateRegionChrome();
    syncAtmosphere();
  }

  // 驱动动态光影地平线背景：随「地区（海湾/山峦）× 天气 × 时间」平滑变化
  function markSceneTime() {
    sceneTimeGroupEl?.querySelectorAll('[data-scene-time]').forEach((item) => {
      const active = !state.sceneHour && item.dataset.sceneTime === state.sceneTime;
      item.classList.toggle('active', active);
      item.setAttribute('aria-pressed', String(active));
    });
    syncPillGlider(sceneTimeGroupEl, { key: 'scene', animate: true });
  }

  function selectSceneHour(hit, source) {
    if (!hit?.dataset.time || loadedDest !== state.dest) return;
    const date = hit.dataset.time.slice(0, 10);
    const dates = state.bundle.forecast.daily.time;
    if (!dates.includes(date)) return;
    state.sceneHour = hit.dataset.time;
    state.sceneSource = source;
    state.sceneTime = 'auto';
    markSceneTime();
    if (date !== (state.selectedDate || dates[0])) {
      state.selectedDate = date;
      renderResult({ stable: true });
    } else {
      syncAtmosphere();
    }
  }

  function syncAtmosphere() {
    if (!window.Atmosphere || typeof window.Atmosphere.update !== 'function') return;
    const isCoastal = !!(state.dest && state.dest.marine);
    const mood = document.body.dataset.mood || 'sunny';
    const cloud = document.body.dataset.cloud || 'clear';
    let resolvedTime = state.sceneTime;
    if (state.sceneHour) {
      const hour = Number(state.sceneHour.slice(11, 13));
      resolvedTime = hour < 5 || hour >= 20 ? 'night' : hour < 8 ? 'dawn' : hour < 16 ? 'day' : 'golden';
    } else if (resolvedTime === 'auto') {
      const dates = state.bundle?.forecast?.daily?.time || [];
      const isFutureDay = state.selectedDate && dates.length && state.selectedDate !== dates[0];
      resolvedTime = isFutureDay ? 'day' : window.Atmosphere.detectBeijingTime();
    }
    window.Atmosphere.update({
      scene: isCoastal ? 'coastal' : 'mountain',
      time: resolvedTime,
      mood,
      cloud,
    });
    if (loadedDest !== state.dest || !state.bundle) return;
    const intensity = Number(resultEl.querySelector('[data-mood]')?.dataset.thunderIntensity);
    SeaBackground.sync(state, ['rain', 'storm', 'thunder'].includes(mood)
      ? { lightning: mood === 'thunder', intensity: Number.isFinite(intensity) ? intensity : 0.5 }
      : null);
  }

  function switchRegion(next, destId) {
    if (!REGIONS[next]) return;
    const regionChanged = next !== state.region;
    state.region = next;
    CURRENT_REGION = next;
    // 切换即显式进入该区域状态：阻止在途偏好回调覆盖目的地（竞态防护）
    savedPrefsApplied = true;
    try { localStorage.setItem(REGION_STORAGE_KEY, next); } catch (e) { /* 存储不可用：仅本次会话生效 */ }
    const targetDest = (destId && REGIONS[next].find((d) => d.id === destId)) || REGIONS[next][0];
    state.dest = targetDest;
    state.customDest = null;
    applyRegionTexts();
    renderDestButtons();
    if (regionChanged) {
      document.dispatchEvent(new CustomEvent('region-change', { detail: { region: next } }));
    }
    query();
  }

  // ---- 多地区与收藏液态玻璃切换浮层 ----
  function renderPopoverTab(tab, animate = true) {
    activePopoverTab = tab || state.region;
    if (regionTabsEl) {
      regionTabsEl.querySelectorAll('[data-region-tab]').forEach((btn) => {
        const active = btn.dataset.regionTab === activePopoverTab;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-selected', String(active));
      });
      syncPillGlider(regionTabsEl, { key: 'region-tab', animate });
    }
    const isFav = activePopoverTab === 'favorites';
    if (regionPopoverPresetsEl) regionPopoverPresetsEl.classList.toggle('hidden', isFav);
    if (regionPopoverFavsEl) regionPopoverFavsEl.classList.toggle('hidden', !isFav);
    if (regionPopoverSubEl) {
      if (isFav) {
        regionPopoverSubEl.textContent = '已保存的常用海湾、城市与自选坐标，点击立即切换';
      } else {
        const meta = REGION_TEXTS[activePopoverTab];
        regionPopoverSubEl.textContent = (meta && meta.subtitle) || '选择预设目的地快速查询';
      }
    }
    if (!isFav && regionPopoverGridEl) {
      const list = REGIONS[activePopoverTab] || [];
      regionPopoverGridEl.innerHTML = list.map((dest) => {
        const isCurrent = state.region === activePopoverTab && state.dest && state.dest.id === dest.id;
        return `<button type="button" class="region-preset-card ${isCurrent ? 'active' : ''}" data-popover-region="${activePopoverTab}" data-popover-dest="${dest.id}">
          <strong>${escapeHtml(dest.name)}</strong>
          <span class="region-preset-meta">${dest.marine ? '<span class="region-preset-pill">近海 · 玻璃海</span>' : '<span>内陆晴好</span>'}<span>AI 解读</span></span>
        </button>`;
      }).join('');
    }
  }
  function openRegionPopover(tab) {
    if (!regionPopoverEl) return;
    regionPopoverEl.classList.remove('hidden');
    if (regionPopoverMaskEl) regionPopoverMaskEl.classList.remove('hidden');
    if (regionToggleEl) regionToggleEl.setAttribute('aria-expanded', 'true');
    renderPopoverTab(tab || state.region, false);
  }
  function closeRegionPopover() {
    if (!regionPopoverEl) return;
    regionPopoverEl.classList.add('hidden');
    if (regionPopoverMaskEl) regionPopoverMaskEl.classList.add('hidden');
    if (regionToggleEl) regionToggleEl.setAttribute('aria-expanded', 'false');
  }
  window.__closeRegionPopover = closeRegionPopover;

  function toast(message) {
    let el = document.querySelector('.toast');
    if (!el) {
      el = document.createElement('div');
      el.className = 'toast';
      el.setAttribute('role', 'status');
      document.body.appendChild(el);
    }
    el.textContent = message;
    el.classList.add('visible');
    clearTimeout(el._timer);
    el._timer = setTimeout(() => el.classList.remove('visible'), 2600);
  }

  // ---- 登录门槛：未登录仅可查 3/7 天，点击 14 天时 toast 提示登录（不再禁用，保证点击可感知） ----
  function isLoggedIn() {
    return !!(window.Auth && window.Auth.isReady && window.Auth.isReady() && window.Auth.getUser());
  }
  function applyDayAccess() {
    const loggedIn = isLoggedIn();
    daysGroupEl.querySelectorAll('.days-btn').forEach((button) => {
      if (Number(button.dataset.days) >= 14) {
        button.title = loggedIn ? '' : '登录后可查看 14 天预报';
        button.setAttribute('aria-disabled', String(!loggedIn));
        button.querySelector('.days-lock')?.classList.toggle('hidden', loggedIn);
      }
    });
    // 异常状态防御：未登录时若选中 14 天则强制回退 7 天
    if (!loggedIn && state.days >= 14) {
      state.days = 7;
      daysGroupEl.querySelectorAll('.days-btn').forEach((item) => item.classList.toggle('active', Number(item.dataset.days) === 7));
    }
  }

  // ---- 登录偏好：默认区域 + 默认城市（auth 异步就绪后经 auth-change 触发）----
  // 优先级：偏好区域 > localStorage 记忆；偏好未设置时保持现状（未设置即默认海南省）
  let savedPrefsApplied = false;
  function applySavedPrefs() {
    if (savedPrefsApplied) return;
    if (!isLoggedIn()) return;
    savedPrefsApplied = true;
    const initialDest = state.dest;
    const userId = window.Auth.getUser().id;
    window.User.getPreferences().then(function (r) {
      if (state.dest !== initialDest || window.Auth.getUser()?.id !== userId) return;
      if (!r.ok || !r.preferences) return;
      let changed = false;
      const region = r.preferences.default_region;
      if ((region === 'hainan' || region === 'sichuan') && region !== state.region) {
        state.region = region;
        CURRENT_REGION = region;
        try { localStorage.setItem(REGION_STORAGE_KEY, region); } catch (e) { /* 存储不可用：仅本次生效 */ }
        state.dest = REGIONS[region][0];
        state.customDest = null;
        applyRegionTexts();
        changed = true;
      }
      const dest = currentDestinations().find((d) => d.id === r.preferences.default_city);
      if (dest && dest.id !== state.dest.id) {
        state.dest = dest;
        changed = true;
      }
      if (changed) {
        renderDestButtons();
        document.dispatchEvent(new CustomEvent('region-change', { detail: { region: state.region } }));
        query();
      }
    });
  }

  function escapeHtml(text) {
    return String(text).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }
  // 固定精简标签（不随选中状态伸缩宽度，避免点击时按钮横向跳位，保证滑块从 A 到 B 顺滑连续移动）
  const SHORT_DEST_LABELS = {
    sanya: '亚龙湾',
    lingshui: '清水湾',
    haitang: '蜈支洲岛',
    wanning: '神州半岛',
    houhai: '分界洲岛',
    chengdu: '成都',
    'jiang-an': '江安',
    wangjiang: '望江',
    leshan: '乐山',
    emeishan: '峨眉山',
    jiuzhaigou: '九寨沟',
    dujiangyan: '都江堰',
  };
  function stableDestLabel(dest) {
    if (dest.id && SHORT_DEST_LABELS[dest.id]) return SHORT_DEST_LABELS[dest.id];
    const raw = String(dest.name || '').replace(/\s*[(（].*?[)）]/g, '');
    const parts = raw.split('·');
    if (parts.length >= 2) return parts[parts.length - 1].slice(0, 5);
    return raw.slice(0, 5);
  }
  function renderDestButtons(animateGlider = true) {
    const list = currentDestinations();
    const listSig = `${state.region}|${state.customDest ? `${state.customDest.name}@${state.customDest.lat}` : ''}`;
    const sameList = destListEl.dataset.sig === listSig && destListEl.querySelector('.dest-btn');

    if (sameList) {
      // 同区域内切换：原地更新选中态，保留 DOM 与 .pill-glider 实例，让滑块平滑连续滑行
      destListEl.querySelectorAll('.dest-btn').forEach((btn) => {
        const active = btn.dataset.id === state.dest.id;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', String(active));
      });
    } else {
      const prevActive = destListEl.querySelector('.dest-btn.active');
      if (prevActive && prevActive.offsetWidth) {
        gliderMemory.set('dest', { x: prevActive.offsetLeft, w: prevActive.offsetWidth });
      }
      const customBtn = state.customDest
        ? `<button type="button" class="dest-btn custom ${state.dest.id === 'custom' ? 'active' : ''}" data-id="custom" aria-pressed="${state.dest.id === 'custom'}" title="${escapeHtml(state.customDest.name)}">
            <span>${escapeHtml(stableDestLabel(state.customDest))}</span><span class="dest-tag">自选</span>
          </button>` : '';
      destListEl.innerHTML = list.map((dest) => {
        const active = dest.id === state.dest.id;
        return `<button type="button" class="dest-btn ${active ? 'active' : ''}" data-id="${dest.id}" aria-pressed="${active}" title="${escapeHtml(dest.name)}">
          <span>${escapeHtml(stableDestLabel(dest))}</span>${dest.marine ? '<span class="dest-tag">近海</span>' : ''}
        </button>`;
      }).join('') + customBtn;
      destListEl.dataset.sig = listSig;
      destListEl.querySelectorAll('.dest-btn').forEach((button) => button.addEventListener('click', () => {
        const allBtns = Array.from(destListEl.querySelectorAll('.dest-btn'));
        const prevIdx = allBtns.findIndex((b) => b.classList.contains('active'));
        const nextIdx = allBtns.indexOf(button);
        const next = button.dataset.id === 'custom' ? { ...state.customDest } : currentDestinations().find((dest) => dest.id === button.dataset.id);
        if (!next) return;
        const changed = !state.dest || state.dest.id !== next.id || state.dest.name !== next.name;
        if (changed) state.dest = next;
        renderDestButtons(true);
        if (changed) {
          const dir = prevIdx !== -1 && nextIdx !== -1 && nextIdx !== prevIdx
            ? (nextIdx > prevIdx ? 'query-right' : 'query-left')
            : 'query';
          query(dir);
        }
      }));
    }
    syncPillGlider(destListEl, { key: 'dest', animate: animateGlider && sameList });
    updateRegionChrome();
    syncAtmosphere();
    // 目的地变化通知（地图背景光点高亮等订阅方）；所有目的地变更路径都经 renderDestButtons 汇聚
    document.dispatchEvent(new CustomEvent('dest-change'));
  }
  function closeSearchResults() {
    searchResultsEl.classList.add('hidden');
    searchResultsEl.innerHTML = '';
  }
  async function handleSearchInput() {
    const q = searchInputEl.value.trim();
    if (!q) { closeSearchResults(); return; }
    // 请求发出前先给出反馈（防抖 + 网络请求期间），避免界面看起来"没反应"
    searchResultsEl.innerHTML = '<li class="search-empty">搜索中…</li>';
    searchResultsEl.classList.remove('hidden');
    const results = await Location.searchPlaces(q); // 防抖集中在 Location 层
    if (searchInputEl.value.trim() !== q) return; // 过期响应不再覆盖新输入与结果
    searchItems = results;
    if (!searchItems.length) {
      searchResultsEl.innerHTML = '<li class="search-empty">未找到相关地点，换个关键词试试，或使用「坐标」手动输入</li>';
      searchResultsEl.classList.remove('hidden');
      return;
    }
    searchResultsEl.innerHTML = searchItems.map((item, index) => `
      <li role="option" class="search-item" data-index="${index}">
        <span class="search-item-name">${escapeHtml(item.name)}</span>
        ${item.region ? `<span class="search-item-region">${escapeHtml(item.region)}</span>` : ''}
        <span class="search-item-coord">${Location.coordLabel(item.lat, item.lon)}</span>
        ${item.inRegion === state.region ? '' : `<span class="search-item-tag">${REGION_TEXTS[state.region].regionTag}</span>`}
      </li>`).join('');
    searchResultsEl.classList.remove('hidden');
  }
  function selectSearchItem(index) {
    const item = searchItems[index];
    if (!item) return;
    if (item.inRegion !== state.region) toast(REGION_TEXTS[state.region].regionToast);
    state.customDest = { id: 'custom', name: item.name, lat: item.lat, lon: item.lon, marine: Location.regionOf(item.lat, item.lon) === 'hainan', outOfRegion: item.inRegion !== state.region };
    state.dest = state.customDest;
    searchInputEl.value = '';
    closeSearchResults();
    renderDestButtons();
    query();
  }
  // 收藏功能接入点：获取当前选中位置（预设目的地/自定义）
  window.__getCurrentDest = function () {
    return { name: state.dest.name, lat: state.dest.lat, lon: state.dest.lon, is_gcj: false };
  };
  // 收藏功能接入点：选中收藏项 → 设为当前目的地并立即查询（收藏为主动保存，区域外同样给出提示）
  window.__WeatherSelectDest = function (name, lat, lon) {
    state.customDest = { id: 'custom', name: name, lat: lat, lon: lon, marine: Location.regionOf(lat, lon) === 'hainan', outOfRegion: Location.regionOf(lat, lon) !== state.region };
    state.dest = state.customDest;
    renderDestButtons();
    query();
  };
  // 各模型数据时效表：模型名（状态灯：正常绿 / error 红）· 预报覆盖至（hourly 末项）· 模型可用时间（Metadata API 的 last_run_availability_time）
  // Unix 秒 → 北京时间（固定 +8 换算，不依赖浏览器时区）
  function fmtBJT(unixSec) {
    const d = new Date((Number(unixSec) + 8 * 3600) * 1000);
    const p = (n) => String(n).padStart(2, '0');
    return p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate()) + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes());
  }
  function renderModelTable() {
    const wrap = document.getElementById('model-table');
    if (!wrap) return;
    const det = state.bundle && state.bundle.deterministic;
    if (!det) {
      wrap.innerHTML = '<div class="model-row placeholder"><span>查询后显示各模型数据时效</span></div>';
      return;
    }
    const meta = state.bundle && state.bundle.modelMeta;
    let liveCount = 0;
    const rows = ['ECMWF IFS', 'NOAA GFS', 'JMA GSM', 'CMA GRAPES'].map(function (name) {
      const m = det[name];
      if (!m || m.error || !m.hourly || !m.hourly.time || !m.hourly.time.length) {
        return '<div class="model-row dead"><span class="model-name"><i class="status-dot" aria-hidden="true"></i>' + name + '</span><span class="model-upto">未返回</span><span class="model-ago">—</span></div>';
      }
      liveCount += 1;
      const last = String(m.hourly.time[m.hourly.time.length - 1]).slice(5, 16).replace('T', ' ');
      // "模型可用时间" = 模型数据在 API 可用的时间（last_run_availability_time，Unix 秒，北京时间）
      let availText = '—';
      const mMeta = meta && meta[name];
      const avail = mMeta && !mMeta.error ? Number(mMeta.last_run_availability_time) : NaN;
      if (Number.isFinite(avail) && avail > 0) availText = fmtBJT(avail);
      return '<div class="model-row live"><span class="model-name"><i class="status-dot" aria-hidden="true"></i>' + name + '</span><span class="model-upto">' + last + '</span><span class="model-ago">' + availText + '</span></div>';
    });
    // 移动端默认折叠为一行摘要，点击展开四行详情（桌面端由 CSS 直接展开详情、隐藏摘要）
    const open = wrap.classList.contains('open');
    const summaryState = liveCount === rows.length ? 'live' : liveCount > 0 ? 'partial' : 'dead';
    wrap.innerHTML =
      '<button type="button" class="model-summary ' + summaryState + '" aria-label="' + liveCount + '/' + rows.length + ' 模型可用" aria-expanded="' + open + '">' +
        '<span class="model-name"><i class="status-dot" aria-hidden="true"></i>' + liveCount + '/' + rows.length + ' <span class="model-label">模型可用</span></span>' +
        '<span class="model-toggle" aria-hidden="true"></span>' +
      '</button>' +
      '<div class="model-detail">' +
        '<div class="model-row model-head" aria-hidden="true"><span>模型</span><span>预报覆盖至</span><span>模型可用时间</span></div>' +
        rows.join('') +
      '</div>';
    wrap.classList.toggle('open', open);
  }
  // 首屏数据来源状态：未查询 / 预报覆盖至（取 hourly 最后时间戳）/ 暂不可用
  function updateDataStatus() {
    const el = document.getElementById('data-status');
    if (!el) return;
    const f = state.bundle && state.bundle.forecast;
    const ok = f && !f.error && f.hourly && f.hourly.time && f.hourly.time.length;
    el.classList.toggle('live', !!ok);
    el.classList.toggle('dead', !!(f && f.error));
    const textEl = el.querySelector('.status-text');
    if (!textEl) return;
    if (!ok) {
      textEl.textContent = f && f.error ? '预报暂不可用' : '等待查询';
    } else {
      const last = String(f.hourly.time[f.hourly.time.length - 1]).slice(0, 16).replace('T', ' ');
      textEl.textContent = '预报至 ' + last.slice(5).replace('-', '/') + ' · 北京时间';
    }
    renderModelTable();
  }
  function renderResult(options = {}) {
    const expanded = [...resultEl.querySelectorAll('details[open][id]')].map(el => el.id);
    const oldScroll = resultEl.querySelector('.sky-view-pane:not([hidden]) .sky-scroll');
    const fromProb = parseFloat(resultEl.querySelector('.probability-orb strong')?.textContent);
    const scrollLeft = oldScroll ? oldScroll.scrollLeft : 0;
    const oldRail = resultEl.querySelector('.date-rail-row');
    const railLeft = oldRail ? oldRail.scrollLeft : 0;
    if (typingTimer) { clearTimeout(typingTimer); typingTimer = null; }
    // AI 加载态切换为正文时只更新内容，不重播整张结果卡的淡入动画，避免短暂 opacity:0 闪烁。
    resultEl.classList.toggle('stable-update', options.stable === true);
    resultEl.classList.remove('is-switching');
    const transition = options.transition || (options.stable ? '' : 'query');
    resultEl.dataset.transition = '';
    resultEl.innerHTML = renderWeatherApp(state.bundle, state.dest, state.days, state.selectedDate, {
      // 准星由下方 updateSkyCursor 恢复，避免静态和动态准星叠加。
      skyView: state.skyView, aiAnalyses: state.aiAnalyses,
      aiStatus: state.aiStatus, aiSeenDates: state.aiSeenDates, sunsetMode: state.sunsetMode,
    });
    for (const id of expanded) {
      const detail = document.getElementById(id);
      if (detail && resultEl.contains(detail)) detail.open = true;
    }
    if (transition) {
      // 强制一次重排以保证连续切换（如 亚龙湾→陵水→万宁）时弹性动效完整重播
      void resultEl.offsetWidth;
      resultEl.dataset.transition = transition;
    }
    updateDataStatus();
    const mood = resultEl.querySelector('[data-mood]')?.dataset.mood || 'neutral';
    document.body.dataset.mood = mood;
    // 云量分档（clear/partly/cloudy）驱动背景晴蓝视觉
    const cloudBand = resultEl.querySelector('[data-cloud]')?.dataset.cloud;
    if (cloudBand) document.body.dataset.cloud = cloudBand;
    syncAtmosphere();
    const newScroll = resultEl.querySelector('.sky-view-pane:not([hidden]) .sky-scroll');
    if (newScroll) {
      newScroll.scrollLeft = scrollLeft;
      newScroll.addEventListener('scroll', () => positionSkyTooltip(newScroll), { passive: true });
    }
    const newRail = resultEl.querySelector('.date-rail-row');
    if (newRail) {
      // 恢复日期条横向滚动位置；选中日期时仅横向居中该 chip（只滚动 rail 容器，
      // 不调用 scrollIntoView，避免页面被纵向滚回顶部）
      newRail.scrollLeft = railLeft;
      if (state.selectedDate) {
        const chip = newRail.querySelector(`[data-select-date="${state.selectedDate}"]`);
        if (chip) {
          newRail.scrollLeft = Math.max(0, chip.offsetLeft - (newRail.clientWidth - chip.offsetWidth) / 2);
        }
      }
    }
    // 同步区块内分段胶囊滑块（EC/综合预报、晚霞/朝霞）
    syncPillGlider(resultEl.querySelector('.sky-heading .sky-switch'), { key: 'sky-switch', animate: transition === 'sky' });
    syncPillGlider(resultEl.querySelector('.sunset-switch'), { key: 'sunset-switch', animate: transition === 'sunset' });
    const nextProb = parseFloat(resultEl.querySelector('.probability-orb strong')?.textContent);
    animateDialSpring(fromProb, nextProb, transition === 'query' || transition === 'days');
    // 仅在用户选中小时后恢复浮层。切换日期时只定位图表。
    const activeChart = resultEl.querySelector('.sky-view-pane:not([hidden]) [data-sky-chart]');
    if (activeChart) {
      if (state.skyIndex != null) {
        const hit = activeChart.querySelector(`.sky-hit[data-index="${state.skyIndex}"]`);
        if (hit) updateSkyCursor(activeChart, hit);
      } else if (transition.startsWith('date-')) {
        const dates = state.bundle?.forecast?.daily?.time || [];
        const dayIdx = Math.max(0, dates.indexOf(state.selectedDate || dates[0]));
        const defaultHit = activeChart.querySelector(`.sky-hit[data-index="${dayIdx * 24 + 14}"]`);
        if (defaultHit && newScroll) {
          const x = Number(defaultHit.dataset.x);
          newScroll.scrollLeft = Math.max(0, x - newScroll.clientWidth / 2);
        }
      }
    }
    // 恢复云量曲线持久选中（仅当展开区日期匹配时）
    if (state.cloudPick) {
      const cloudChart = resultEl.querySelector(`.cloud-chart[data-date="${state.cloudPick.date}"]`);
      const cloudHit = cloudChart?.querySelector(`.cloud-hit[data-index="${state.cloudPick.index}"]`);
      if (cloudHit) updateCloudCursor(cloudChart, cloudHit);
    }
    startAiTyping();
  }

  // DeepSeek 气泡仅在某日期本次查询中首次展示时逐字出现；重渲染、切换图表不重复播放。
  function startAiTyping() {
    const bubble = resultEl.querySelector('[data-ai-typing="true"]');
    if (!bubble) return;
    const date = bubble.dataset.aiDate;
    if (date) state.aiSeenDates.add(date);
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      bubble.classList.remove('typing');
      return;
    }
    const nodes = Array.from(bubble.querySelectorAll('[data-ai-text]'));
    const texts = nodes.map((node) => node.textContent);
    nodes.forEach((node) => { node.textContent = ''; });
    let nodeIndex = 0;
    let charIndex = 0;
    const tick = () => {
      const node = nodes[nodeIndex];
      const chars = Array.from(texts[nodeIndex] || '');
      if (!node) { bubble.classList.remove('typing'); typingTimer = null; return; }
      if (charIndex < chars.length) {
        node.textContent += chars[charIndex++];
        typingTimer = setTimeout(tick, 12);
        return;
      }
      nodeIndex += 1;
      charIndex = 0;
      typingTimer = setTimeout(tick, 70);
    };
    tick();
  }
  // 悬停/触控提示：更新图表准星、三层发光节点与亮白数值浮窗，不触发整页重渲染
  function updateSkyCursor(chart, hit) {
    const crosshair = chart.querySelector('.sky-crosshair');
    const tooltip = chart.querySelector('.sky-tooltip');
    if (!crosshair || !tooltip) return;
    const x = Number(hit.dataset.x);
    const d = hit.dataset;
    chart.dataset.cursor = d.index;
    crosshair.style.transform = `translateX(${x}px)`;
    crosshair.classList.add('visible');
    [
      ['low', d.yLow],
      ['mid', d.yMid],
      ['high', d.yHigh],
    ].forEach(([cls, yVal]) => {
      const node = chart.querySelector(`.sky-live-node.${cls}`);
      if (!node) return;
      if (yVal !== '' && yVal != null) {
        node.setAttribute('cx', String(x));
        node.setAttribute('cy', String(yVal));
        node.classList.add('visible');
      } else {
        node.classList.remove('visible');
      }
    });
    const fmt = (value, unit) => (value === '' ? '—' : `${value}${unit}`);
    const shortTime = String(d.time || '').replace(/^(\d{4})-/, '').replace('T', ' ');
    const tempBadge = d.temp !== '' && d.temp != null ? `<em class="sky-tooltip-temp">${escapeHtml(d.temp)}°C</em>` : '';
    tooltip.innerHTML = `
      <strong><span>${escapeHtml(shortTime)}</span>${tempBadge}</strong>
      <div class="sky-tooltip-grid">
        <span>低云 <b>${fmt(d.low, '%')}</b></span>
        <span>中云 <b>${fmt(d.mid, '%')}</b></span>
        <span>高云 <b>${fmt(d.high, '%')}</b></span>
        <span>遮蔽 <b>${fmt(d.mask, '%')}</b></span>
        <span>降水 <b>${fmt(d.precip, 'mm')}</b></span>
        <span>风速 <b>${fmt(d.wind, 'km/h')}</b></span>
      </div>`;
    tooltip.dataset.x = x;
    positionSkyTooltip(chart.closest('.sky-scroll'));
  }
  function positionSkyTooltip(viewport) {
    const tooltip = viewport?.querySelector('.sky-tooltip[data-x]');
    if (!tooltip) return;
    const x = Number(tooltip.dataset.x);
    const visible = x >= viewport.scrollLeft && x < viewport.scrollLeft + viewport.clientWidth;
    tooltip.classList.toggle('visible', visible);
    if (!visible) return;
    const minLeft = viewport.scrollLeft + 6;
    const tooltipWidth = tooltip.offsetWidth || 236;
    const maxLeft = viewport.scrollLeft + viewport.clientWidth - tooltipWidth - 6;
    const left = Math.max(minLeft, Math.min(maxLeft, x + 14 <= maxLeft ? x + 14 : x - tooltipWidth - 14));
    tooltip.style.left = `${left}px`;
  }
  function hideSkyCursor(chart) {
    chart.querySelector('.sky-crosshair')?.classList.remove('visible');
    const tooltip = chart.querySelector('.sky-tooltip');
    if (tooltip) {
      tooltip.classList.remove('visible');
      delete tooltip.dataset.x;
    }
    chart.querySelectorAll('.sky-live-node').forEach((n) => n.classList.remove('visible'));
  }
  // 悬停/触控提示：云量曲线准星与数值卡（低云/中云/降雨量），不触发整页重渲染
  function updateCloudCursor(chart, hit) {
    const crosshair = chart.querySelector('.cloud-crosshair');
    const tooltip = chart.querySelector('.cloud-tooltip');
    if (!crosshair || !tooltip) return;
    const x = Number(hit.dataset.x);
    const d = hit.dataset;
    crosshair.style.transform = `translateX(${x}px)`;
    crosshair.classList.add('visible');
    const fmt = (value, unit) => (value === '' ? '—' : `${value}${unit}`);
    tooltip.innerHTML = `
      <strong>${escapeHtml(d.time)}</strong>
      <span>低云 <b>${fmt(d.low, '%')}</b></span>
      <span>中云 <b>${fmt(d.mid, '%')}</b></span>
      <span>降雨 <b>${fmt(d.precip, ' mm')}</b></span>`;
    const chartRect = chart.getBoundingClientRect();
    const tooltipWidth = tooltip.offsetWidth;
    const left = Math.min(Math.max(x, tooltipWidth / 2 + 6), chartRect.width - tooltipWidth / 2 - 6);
    tooltip.style.left = `${left}px`;
    tooltip.classList.add('visible');
  }
  function hideCloudCursor(chart) {
    chart.querySelector('.cloud-crosshair')?.classList.remove('visible');
    chart.querySelector('.cloud-tooltip')?.classList.remove('visible');
  }
  function openMapPanel() {
    if (!Location.isAMapReady()) {
      toast('高德地图未加载：请在 js/config.js 配置 AMAP_CONFIG.key 后刷新');
      return;
    }
    mapPanelEl.classList.add('open');
    mapPanelEl.setAttribute('aria-hidden', 'false');
    mapBtnEl.disabled = true;
    Location.initMap(mapContainerEl, {
      onUI: (pick) => {
        mapPickNameEl.textContent = pick && pick.name
          ? `${pick.name}${pick.region ? ' · ' + pick.region : ''}`
          : '点击地图放置选点标记，可拖动 Marker 微调';
        mapCoordsEl.textContent = pick ? `WGS84 ${Location.coordLabel(pick.lat_wgs, pick.lng_wgs)}（供天气查询）` : '—';
        mapConfirmEl.disabled = !pick;
      },
    });
    Location.bindMapSearch(mapSearchEl, mapSearchResultsEl);
  }
  function closeMapPanel() {
    mapPanelEl.classList.remove('open');
    mapPanelEl.setAttribute('aria-hidden', 'true');
    mapBtnEl.disabled = !Location.isAMapReady();
    Location.clearMapSearch(mapSearchEl, mapSearchResultsEl);
  }
  function confirmMapPick() {
    const pick = Location.getMapPick();
    if (!pick) { toast('请先在地图上放置选点标记'); return; }
    const name = pick.name ? `${pick.name}（地图选点）` : Location.formatCoordName(pick.lat_wgs, pick.lng_wgs);
    const outOfRegion = Location.regionOf(pick.lat_wgs, pick.lng_wgs) !== state.region;
    if (outOfRegion) toast(REGION_TEXTS[state.region].regionToast);
    state.customDest = { id: 'custom', name, lat: pick.lat_wgs, lon: pick.lng_wgs, marine: Location.regionOf(pick.lat_wgs, pick.lng_wgs) === 'hainan', outOfRegion, source: 'map' };
    state.dest = state.customDest;
    closeMapPanel();
    renderDestButtons();
    query();
  }
  async function locateCurrent() {
    const pos = await Location.getCurrentPosition();
    if (!pos.ok) { toast('定位失败或已拒绝，请检查浏览器定位权限'); return; }
    Location.focusMapPick(pos.lng_gcj, pos.lat_gcj, 12);
  }
  async function query(reason = 'query') {
    const transitionType = typeof reason === 'string' ? reason : 'query';
    // 登录门槛守卫：未登录时 14 天请求强制回退 7 天
    if (!isLoggedIn() && state.days >= 14) {
      applyDayAccess();
      syncPillGlider(daysGroupEl, { key: 'days', animate: false });
    }
    const start = SeaBackground.today();
    const end = SeaBackground.today(state.days - 1);
    queriedDay = start;
    if (queriedDest !== state.dest) {
      queriedDest = state.dest;
      loadedDest = null;
      state.selectedDate = state.sceneHour = state.sceneSource = null;
      state.sceneTime = 'auto';
      markSceneTime();
      SeaBackground.reset(state.dest);
      syncAtmosphere();
    }
    const seq = ++requestSeq;
    // 并发控制：取消上一次未完成的查询，仅最新一次结果可写入
    abortController?.abort();
    abortController = new AbortController();
    queryBtnEl.disabled = true;
    queryBtnEl.classList.add('is-spinning');
    if (resultEl.children.length) resultEl.classList.add('is-switching');
    loadingEl.textContent = `正在更新${state.dest.name}的天气`;
    loadingEl.classList.remove('hidden');
    resultEl.setAttribute('aria-busy', 'true');
    resultEl.inert = true;
    let bundle;
    try {
      // 随主请求一起取回沿太阳方向的云量。
      const sunBearings = typeof Sunset !== 'undefined' && Sunset.scanBearings ? Sunset.scanBearings(state.dest, [start, end]) : null;
      bundle = await API.fetchBundle(state.dest, start, end, abortController.signal, sunBearings);
    } catch {
      bundle = { forecast: { error: '天气数据请求失败，请稍后重试。' } };
    }
    if (seq !== requestSeq) return; // 过期响应丢弃
    state.bundle = bundle;
    loadedDest = state.dest;
    if (!bundle.forecast?.daily?.time?.includes(state.selectedDate || start) ||
        (state.sceneHour && !bundle.forecast?.daily?.time?.includes(state.sceneHour.slice(0, 10)))) {
      state.selectedDate = state.sceneHour = state.sceneSource = null;
      markSceneTime();
    }
    state.skyIndex = null;
    state.cloudPick = null;
    state.aiAnalyses = {};
    state.aiStatus = AIAnalysis.isPreset(state.dest) ? 'loading' : 'disabled';
    state.aiSeenDates = new Set();
    loadingEl.classList.add('hidden');
    queryBtnEl.disabled = false;
    queryBtnEl.classList.remove('is-spinning');
    resultEl.removeAttribute('aria-busy');
    resultEl.inert = false;
    renderResult({ transition: transitionType });
    // AI 仅补充预设点的解释文案；天气主结果先展示，接口异常不阻断页面。
    if (!bundle.forecast?.error && AIAnalysis.isPreset(state.dest) && !bundle.partialFallback &&
        !bundle.deterministic?.['ECMWF IFS']?.error && !bundle.ensembles?.['ECMWF IFS 集合']?.error) {
      loadAiAnalysis(seq, 0);
    }
  }

  async function loadAiAnalysis(seq, attempt) {
    const result = await AIAnalysis.fetchForPreset(state.dest, state.bundle.weatherVersion, abortController.signal).catch((error) => {
      if (error && error.name === 'AbortError') return null;
      return { status: 'unavailable', analyses: {} };
    });
    if (!result || seq !== requestSeq) return;
    state.aiStatus = result.status;
    if (result.status === 'ready') {
      state.aiAnalyses = result.analyses;
      renderResult({ stable: true });
      return;
    }
    // 同步/排队可有限复查；生成超时或短暂网络失败仅重试一次，避免异常配置持续消耗调用。
    const waiting = result.status === 'settling' || result.status === 'generating';
    const retryableFailure = result.status === 'retryable' || result.status === 'unavailable';
    if ((waiting && attempt < 2) || (retryableFailure && attempt < 1)) {
      const delay = Math.min(60000, Math.max(3000, Number(result.retryAfterSeconds || 8) * 1000));
      state.aiStatus = retryableFailure ? 'retrying' : result.status;
      setTimeout(() => {
        if (seq === requestSeq && !abortController.signal.aborted) loadAiAnalysis(seq, attempt + 1);
      }, delay);
    }
    renderResult({ stable: true });
  }
  // 首屏渲染完成：淡出并移除 boot splash（覆盖 JS 就绪前的空白期）。
  // 兜底链：init() 同步渲染后主动调用 → window load 事件 → index.html 内联脚本 10s 强制 .done
  function hideBootSplash() {
    const splash = document.getElementById('boot-splash');
    if (!splash || splash.classList.contains('done')) return;
    splash.classList.add('done');
    // 等 .35s opacity 过渡结束后移除节点，避免残留元素拦截后续交互
    setTimeout(function () {
      if (splash.parentNode) splash.parentNode.removeChild(splash);
    }, 400);
  }
  function init() {
    CURRENT_REGION = state.region;
    applyRegionTexts();
    renderDestButtons(false);
    applyDayAccess();
    // 首屏初始化所有分段胶囊滑块位置（无闪烁、无突跳）
    requestAnimationFrame(() => {
      syncPillGlider(destListEl, { key: 'dest', animate: false });
      syncPillGlider(daysGroupEl, { key: 'days', animate: false });
      syncPillGlider(sceneTimeGroupEl, { key: 'scene', animate: false });
    });
    window.addEventListener('resize', () => {
      positionSkyTooltip(resultEl.querySelector('.sky-view-pane:not([hidden]) .sky-scroll'));
      syncPillGlider(destListEl, { key: 'dest', animate: false });
      syncPillGlider(daysGroupEl, { key: 'days', animate: false });
      syncPillGlider(sceneTimeGroupEl, { key: 'scene', animate: false });
      syncPillGlider(resultEl.querySelector('.sky-heading .sky-switch'), { key: 'sky-switch', animate: false });
      syncPillGlider(resultEl.querySelector('.sunset-switch'), { key: 'sunset-switch', animate: false });
      if (regionPopoverEl && !regionPopoverEl.classList.contains('hidden')) {
        syncPillGlider(regionTabsEl, { key: 'region-tab', animate: false });
      }
    }, { passive: true });
    // 背景载入与面板尺寸变化也会改变分段按钮宽度。
    if (window.ResizeObserver) {
      const controlResize = new ResizeObserver((entries) => {
        for (const { target } of entries) {
          syncPillGlider(target, { key: target === daysGroupEl ? 'days' : 'scene', animate: false });
        }
      });
      if (sceneTimeGroupEl) controlResize.observe(sceneTimeGroupEl);
      controlResize.observe(daysGroupEl);
    }
    // 首屏内容（目的地/文案/状态）就绪即展示页面；天气数据查询由 #loading 提示
    hideBootSplash();
    applySavedPrefs();
    // 模型时效表折叠：桌面端与移动端统一点击摘要展开/收起，点外部自动收起
    document.addEventListener('click', function (e) {
      const summary = e.target.closest('.model-summary');
      if (summary) {
        const wrap = summary.closest('.model-table');
        if (!wrap) return;
        const open = wrap.classList.toggle('open');
        summary.setAttribute('aria-expanded', String(open));
        return;
      }
      if (!e.target.closest('.model-table')) {
        const openTable = document.querySelector('.model-table.open');
        if (openTable) {
          openTable.classList.remove('open');
          openTable.querySelector('.model-summary')?.setAttribute('aria-expanded', 'false');
        }
      }
    });
    // 登录状态变化（登录/退出）：刷新 14 天门槛；登录后应用默认区域与默认城市（auth.js 异步初始化完成后触发）
    document.addEventListener('auth-change', function (e) {
      const oldDays = state.days;
      applyDayAccess();
      syncPillGlider(daysGroupEl, { key: 'days', animate: false });
      if (oldDays !== state.days) query('days-left');
      if (e.detail && e.detail.user) applySavedPrefs();
    });
    // 设置面板保存默认城市后：立即切换目的地并重新查询
    document.addEventListener('pref-saved', (e) => {
      const city = e.detail && e.detail.default_city;
      if (!city) return;
      const dest = currentDestinations().find((d) => d.id === city);
      if (!dest) return;
      state.dest = dest;
      renderDestButtons(true);
      query('query');
    });
    daysGroupEl.querySelectorAll('.days-btn').forEach((button) => button.addEventListener('click', () => {
      // 登录门槛：未登录点击 14 天 → toast 提示，不切换
      if (Number(button.dataset.days) >= 14 && !isLoggedIn()) {
        toast('登录后可查看 14 天预报');
        return;
      }
      const prevDays = state.days;
      const nextDays = Number(button.dataset.days);
      const changed = nextDays !== prevDays;
      state.days = nextDays;
      daysGroupEl.querySelectorAll('.days-btn').forEach((item) => item.classList.toggle('active', item === button));
      syncPillGlider(daysGroupEl, { key: 'days', animate: true });
      if (changed) query(nextDays > prevDays ? 'days-right' : 'days-left');
    }));
    if (sceneTimeGroupEl) {
      sceneTimeGroupEl.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-scene-time]');
        if (!btn) return;
        state.sceneTime = btn.dataset.sceneTime || 'auto';
        state.sceneHour = state.sceneSource = null;
        markSceneTime();
        syncAtmosphere();
      });
    }
    queryBtnEl.addEventListener('click', () => query('query'));

    // 多地区与收藏切换浮层：顶栏胶囊 / 收藏夹按钮打开，点击遮罩、关闭或 Esc 关闭
    if (regionToggleEl) {
      regionToggleEl.addEventListener('click', () => {
        if (regionPopoverEl && !regionPopoverEl.classList.contains('hidden')) closeRegionPopover();
        else openRegionPopover(state.region);
      });
    }
    if (openFavsBtnEl) openFavsBtnEl.addEventListener('click', () => openRegionPopover('favorites'));
    if (regionPopoverCloseEl) regionPopoverCloseEl.addEventListener('click', closeRegionPopover);
    if (regionPopoverMaskEl) regionPopoverMaskEl.addEventListener('click', closeRegionPopover);
    if (regionTabsEl) {
      regionTabsEl.addEventListener('click', (e) => {
        const tabBtn = e.target.closest('[data-region-tab]');
        if (tabBtn) renderPopoverTab(tabBtn.dataset.regionTab);
      });
    }
    if (regionPopoverGridEl) {
      regionPopoverGridEl.addEventListener('click', (e) => {
        const card = e.target.closest('[data-popover-dest]');
        if (!card) return;
        const targetRegion = card.dataset.popoverRegion;
        const targetDest = card.dataset.popoverDest;
        closeRegionPopover();
        switchRegion(targetRegion, targetDest);
      });
    }
    if (regionPopoverSearchGoEl) {
      regionPopoverSearchGoEl.addEventListener('click', () => {
        closeRegionPopover();
        searchInputEl.focus();
        searchInputEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    }
    if (returnHainanBtnEl) {
      returnHainanBtnEl.addEventListener('click', () => switchRegion('hainan', 'sanya'));
    }
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && regionPopoverEl && !regionPopoverEl.classList.contains('hidden')) {
        closeRegionPopover();
      }
    });

    // 地点搜索：防抖由 Location.searchPlaces 内部管理（300ms），点击结果选中并立即查询
    searchInputEl.addEventListener('input', () => {
      if (!searchInputEl.value.trim()) { closeSearchResults(); return; }
      handleSearchInput();
    });
    searchInputEl.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') { searchInputEl.value = ''; closeSearchResults(); }
    });
    // 手动经纬度选点：展开/收起、校验与确认（支持高德 GCJ-02 坐标自动换算）
    coordToggleEl.addEventListener('click', () => {
      const show = coordInputEl.classList.toggle('hidden');
      coordToggleEl.setAttribute('aria-expanded', String(!show));
    });
    coordConfirmEl.addEventListener('click', () => {
      const lat = Number(coordLatEl.value);
      const lon = Number(coordLonEl.value);
      if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lon) || lon < -180 || lon > 180) {
        toast('请输入有效经纬度（纬度 -90~90，经度 -180~180）');
        return;
      }
      const [wgsLon, wgsLat] = coordGcjEl.checked ? Location.gcj02ToWgs84(lon, lat) : [lon, lat];
      const name = Location.formatCoordName(wgsLat, wgsLon);
      const outOfRegion = Location.regionOf(wgsLat, wgsLon) !== state.region;
      if (outOfRegion) toast(REGION_TEXTS[state.region].regionToast);
      state.customDest = { id: 'custom', name, lat: wgsLat, lon: wgsLon, marine: Location.regionOf(wgsLat, wgsLon) === 'hainan', outOfRegion };
      state.dest = state.customDest;
      searchInputEl.value = '';
      closeSearchResults();
      renderDestButtons();
      query();
    });
    // 地图选点：打开/关闭/确认/定位（高德 JS API，需配置 key）
    const enableMapBtn = () => { if (Location.isAMapReady()) mapBtnEl.disabled = false; };
    document.addEventListener('amap-ready', enableMapBtn);
    mapBtnEl.addEventListener('click', openMapPanel);
    mapCloseEl.addEventListener('click', closeMapPanel);
    mapCancelEl.addEventListener('click', closeMapPanel);
    mapConfirmEl.addEventListener('click', confirmMapPick);
    mapLocateEl.addEventListener('click', locateCurrent);
    mapPanelEl.addEventListener('click', (event) => { if (event.target === mapPanelEl) closeMapPanel(); });
    // 地图图层切换（标准 / 卫星）
    mapPanelEl.addEventListener('click', (event) => {
      const layerBtn = event.target.closest('[data-layer]');
      if (!layerBtn || !Location.isAMapReady()) return;
      Location.setMapLayer(layerBtn.dataset.layer);
      mapPanelEl.querySelectorAll('.map-layer-btn').forEach((btn) => {
        const active = btn === layerBtn;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', String(active));
      });
    });
    enableMapBtn();
    searchResultsEl.addEventListener('click', (event) => {
      const itemEl = event.target.closest('.search-item');
      if (itemEl) selectSearchItem(Number(itemEl.dataset.index));
    });
    document.addEventListener('pointerdown', (event) => {
      if (!event.target.closest('.location-search')) closeSearchResults();
    });

    // 点击委托：日期选择、天空剖面视图切换与朝霞/晚霞视图切换
    resultEl.addEventListener('click', (event) => {
      if (resultEl.inert) return;
      const viewBtn = event.target.closest('button[data-sky-view]');
      if (viewBtn) {
        const nextView = viewBtn.dataset.skyView;
        if (nextView === state.skyView) return;
        const switchEl = viewBtn.closest('.sky-switch');
        gliderMemory.set('sky-switch', readGlider(switchEl, 'sky-switch'));
        state.skyView = nextView;
        if (state.sceneHour) state.sceneSource = nextView;
        renderResult({ stable: true, transition: 'sky' });
        return;
      }
      const sunsetBtn = event.target.closest('[data-sunset-mode]');
      if (sunsetBtn) {
        const nextMode = sunsetBtn.dataset.sunsetMode === 'sunrise' ? 'sunrise' : 'sunset';
        if (nextMode === state.sunsetMode) return;
        const switchEl = sunsetBtn.closest('.sunset-switch');
        gliderMemory.set('sunset-switch', readGlider(switchEl, 'sunset-switch'));
        state.sunsetMode = nextMode;
        renderResult({ stable: true, transition: 'sunset' });
        return;
      }
      const target = event.target.closest('[data-select-date]');
      if (!target || !state.bundle) return;
      const dates = state.bundle?.forecast?.daily?.time || [];
      const prevDate = state.selectedDate || dates[0] || '';
      const nextDate = target.dataset.selectDate;
      if (nextDate === prevDate && !state.sceneHour) return;
      state.sceneHour = state.sceneSource = state.cloudPick = null;
      markSceneTime();
      const transition = nextDate > prevDate ? 'date-next' : 'date-prev';
      state.selectedDate = nextDate;
      state.skyIndex = null;
      renderResult({ transition });
    });

    // 悬停提示（鼠标移动不重渲染）：天空剖面与云量曲线共用委托
    resultEl.addEventListener('pointermove', (event) => {
      const hit = event.target.closest('.sky-hit');
      if (hit) { updateSkyCursor(hit.closest('[data-sky-chart]'), hit); return; }
      const cloudHit = event.target.closest('.cloud-hit');
      if (cloudHit) updateCloudCursor(cloudHit.closest('[data-cloud-chart]'), cloudHit);
    });
    // 离开图表隐藏提示（未点击选中时隐藏；点击选中后详情保留，直到切换日期/视图）
    resultEl.addEventListener('pointerout', (event) => {
      const chart = event.target.closest('[data-sky-chart]');
      if (chart && state.skyIndex == null && (!event.relatedTarget || !chart.contains(event.relatedTarget))) hideSkyCursor(chart);
      const cloudChart = event.target.closest('[data-cloud-chart]');
      if (cloudChart && state.cloudPick == null && (!event.relatedTarget || !cloudChart.contains(event.relatedTarget))) hideCloudCursor(cloudChart);
    });
    // 触控/点击选中时刻：持久化准星并直接显示详情（不整页重渲染，移动端点击即见）
    resultEl.addEventListener('click', (event) => {
      if (resultEl.inert) return;
      const hit = event.target.closest('.sky-hit');
      if (hit && state.bundle) {
        state.skyIndex = Number(hit.dataset.index);
        updateSkyCursor(hit.closest('[data-sky-chart]'), hit);
        selectSceneHour(hit, state.skyView);
        return;
      }
      const cloudHit = event.target.closest('.cloud-hit');
      if (cloudHit && state.bundle) {
        const cloudChart = cloudHit.closest('[data-cloud-chart]');
        state.cloudPick = { date: cloudChart.dataset.date, index: Number(cloudHit.dataset.index) };
        updateCloudCursor(cloudChart, cloudHit);
        selectSceneHour(cloudHit, 'forecast');
      }
    });
    // 键盘焦点：左右方向键在小时刻度间移动（天空剖面与云量曲线）
    resultEl.addEventListener('keydown', (event) => {
      if (resultEl.inert) return;
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      if (!state.bundle) return;
      const skyChart = event.target.closest('[data-sky-chart]');
      if (skyChart) {
        event.preventDefault();
        const hits = skyChart.querySelectorAll('.sky-hit');
        if (!hits.length) return;
        const cursor = skyChart.dataset.cursor;
        const current = Math.max(0, Array.from(hits).findIndex((hit) => hit.dataset.index === cursor));
        const next = event.key === 'ArrowRight' ? Math.min(hits.length - 1, current + 1) : Math.max(0, current - 1);
        const hit = hits[next];
        state.skyIndex = Number(hit.dataset.index);
        const scroll = skyChart.closest('.sky-scroll');
        scroll.scrollLeft = Math.max(0, Number(hit.dataset.x) - scroll.clientWidth / 2);
        updateSkyCursor(skyChart, hit);
        selectSceneHour(hit, state.skyView);
        return;
      }
      const cloudChart = event.target.closest('[data-cloud-chart]');
      if (cloudChart) {
        event.preventDefault();
        const hits = cloudChart.querySelectorAll('.cloud-hit');
        if (!hits.length) return;
        const current = state.cloudPick && state.cloudPick.date === cloudChart.dataset.date ? state.cloudPick.index : 0;
        const next = event.key === 'ArrowRight' ? Math.min(hits.length - 1, current + 1) : Math.max(0, current - 1);
        state.cloudPick = { date: cloudChart.dataset.date, index: next };
        selectSceneHour(hits[next], 'forecast');
        renderResult();
        const newChart = resultEl.querySelector(`.cloud-chart[data-date="${state.cloudPick.date}"]`);
        newChart?.focus();
        const newHits = newChart?.querySelectorAll('.cloud-hit') || [];
        if (newHits[next]) {
          const scroll = newChart.closest('.cloud-scroll');
          if (scroll) scroll.scrollLeft = Math.max(0, Number(newHits[next].dataset.x) - scroll.clientWidth / 2);
        }
      }
    });

    function checkDay() {
      if (!document.hidden && queriedDay !== SeaBackground.today()) query();
    }
    document.addEventListener('visibilitychange', checkDay);
    setInterval(checkDay, 60000);
    query();
  }
  document.addEventListener('DOMContentLoaded', init);
  // 兜底：即使 DOMContentLoaded 路径异常，页面资源全部加载后也淡出 splash
  window.addEventListener('load', hideBootSplash);
})();
