// Only the eligible Hainan scene requests WebGL. All site controls stay in the host.
const SeaBackground = (() => {
  'use strict';
  const layer = document.getElementById('sea-layer');
  const tools = document.getElementById('sea-tools');
  const clock = document.getElementById('sea-clock');
  const open = document.getElementById('sea-open');
  const view = document.getElementById('sea-view');
  const back = document.getElementById('sea-back');
  const caption = document.getElementById('sea-caption');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const params = new URLSearchParams(location.search);
  const debug = params.get('fps') === '1';
  const showRain = params.get('rain') === '1';
  const wetGlass = params.get('glass') !== '0';
  const mobile = matchMedia('(pointer: coarse)').matches || /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
  let light = reduced.matches || navigator.connection?.saveData;
  let motionEnabled = !reduced.matches;
  try {
    if (localStorage.getItem('sea-light') === '1') light = true;
    if (localStorage.getItem('sea-tilt') === '0') motionEnabled = false;
  } catch { /* Optional preferences. */ }
  if (params.get('sea') === '0') light = true;
  if (params.get('sea') === '1') light = false;

  let host, selection, rain;
  let importRetry = 0, pendingView = false;
  const panels = '.site-header, .ambient-strip, .date-rail, .ec-hero, .sky-section, .metric-grid, .sunset-section, .cross-section, .forecast-section, .marine-section';
  // Read geometry on wet frames only. A single layout snapshot also covers sticky
  // scrolling, chart re-renders, address-bar resizing, orientation and zoom.
  function glassPanels() {
    const root = layer.getBoundingClientRect();
    const visiblePanels = [];
    for (const el of document.querySelectorAll(panels)) {
      const rect = el.getBoundingClientRect();
      if (rect.bottom <= root.top || rect.top >= root.bottom || rect.width <= 0 || rect.height <= 0) continue;
      const radius = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
      visiblePanels.push({id:el.id || el.classList[0], x:rect.left-root.left, y:rect.top-root.top,
        width:rect.width, height:rect.height, radius});
    }
    return {width:root.width, height:root.height, panels:visiblePanels};
  }

  // Explicit preview only. Never modify the API response, cache or forecast panel.
  function rainyPreview(bundle) {
    const f = bundle.forecast;
    const times = f.hourly?.time || [];
    const conditions = { precipitation: 8, weather_code: 65, cloud_cover: 84, cloud_cover_low: 65 };
    const hourly = { ...f.hourly };
    for (const [key,value] of Object.entries(conditions)) hourly[key] = times.map(()=>value);
    return { ...bundle, forecast:{...f, hourly, current:undefined}, deterministic:{} };
  }
  let visible = false, failed = false, starting = false;
  let generation = 0, deadline, settle;
  // All supported marine queries currently use Asia/Shanghai, including API date boundaries.
  const bjt = ms => new Date(ms + 28800000).toISOString();
  const today = (offset = 0) => bjt(Date.now() + offset * 86400000).slice(0, 10);
  function timeFor(state) {
    if (state.sceneHour) return Date.parse(state.sceneHour + '+08:00');
    const date = state.selectedDate || today();
    if (state.sceneTime === 'auto' && date === today()) return undefined;
    if (state.sceneTime === 'dawn' || state.sceneTime === 'golden') {
      const daily = state.bundle.forecast.daily;
      const key = state.sceneTime === 'dawn' ? 'sunrise' : 'sunset';
      const event = daily[key]?.[daily.time.indexOf(date)] ||
        Sunset.eventTimes(date, state.dest.lat, state.dest.lon)[key];
      if (event) return Date.parse(event + '+08:00') + (key === 'sunrise' ? 1 : -1) * 600000;
      return undefined;
    }
    return Date.parse(date + (state.sceneTime === 'night' ? 'T21:00+08:00' : 'T14:00+08:00'));
  }

  function setView(on) {
    if (on && !visible) return;
    host?.setImmersive(on);
    document.body.classList.toggle('sea-immersive', on);
    view.hidden = !on;
    (on ? back : open).focus({ preventScroll: true });
  }

  function refresh() {
    if (!selection || document.hidden) return;
    const time = bjt(selection.instantMs ?? Date.now());
    const stamp = time.slice(5, 10).replace('-', '/') + ' ' + time.slice(11, 16);
    const s = visible && debug ? host.status() : null;
    const mode = failed ? '海景不可用' : light ? '轻量' : !visible ? '准备海景' :
      showRain ? '模拟降雨' : selection.instantMs == null ? '此刻' : '预报';
    clock.textContent = mode + ' · ' + stamp;
    caption.textContent = (showRain ? '模拟降雨 · ' : '') + selection.dest.name + '　' + stamp;
    if (debug && s) {
      clock.dataset.drops = s.drops;
      clock.dataset.weather = s.weather;
      clock.dataset.sun = JSON.stringify(s.sun);
      const stats = ' · ' + s.level + ' ' + Math.round(s.fps) + ' FPS';
      caption.textContent += stats;
      clock.textContent += stats;
    }
    open.disabled = !visible && !light && !failed;
    open.title = failed ? '重新加载海景' : '全屏查看模拟海况';
  }

  function effects() {
    window.Atmosphere.setSuspended(visible);
    if (!visible && rain) RainFX.start(rain);
    else if (RainFX.running) RainFX.stop();
  }

  const header = document.querySelector('.site-header');
  function syncHeader() {
    header.classList.toggle('over-content', visible && window.scrollY > 6);
  }
  window.addEventListener('scroll', syncHeader, {passive:true});

  function setVisible(value) {
    visible = value;
    document.body.classList.toggle('sea-active', visible);
    syncHeader();
    if (!visible && !view.hidden) setView(false);
    if (visible && pendingView) {
      pendingView = false;
      setView(true);
    }
    if (visible) clearTimeout(deadline);
    else if (host && selection && !light && !failed) watch(generation);
    effects();
    refresh();
  }

  function release() {
    generation++;
    pendingView = false;
    clearTimeout(deadline);
    clearTimeout(settle);
    starting = false;
    host?.destroy();
    host = null;
    setVisible(false);
    layer.replaceChildren();
  }

  function fallback() {
    if (starting) importRetry++;
    failed = true;
    release();
  }

  function watch(id) {
    clearTimeout(deadline);
    deadline = setTimeout(() => {
      if (!visible && !document.hidden && generation === id) fallback();
    }, 15000);
  }

  // An old import can finish after a new search, a region change or a manual opt-out.
  async function start(id) {
    if (id !== generation) return;
    if (document.hidden) { starting = false; return; }
    try {
      // Browsers can cache a failed module fetch. Only retry with a fresh URL after failure.
      const url = '../vendor/seawave/4.8.1-glass.mjs';
      const {mountQinghai} = await import(importRetry ? url + '?retry=' + importRetry : url);
      if (id !== generation) return;
      starting = false;
      if (document.hidden) return;
      host = mountQinghai({
        selection, container: layer, motion: mobile && motionEnabled,
        glassPanels: wetGlass ? glassPanels : undefined,
        onVisible(value) { if (generation === id) setVisible(value); },
      });
      if (!host) { fallback(); return; }
      watch(id);
    } catch (error) {
      if (id !== generation) return;
      console.warn('海景暂不可用，已恢复轻量背景', error);
      fallback();
    }
  }

  function schedule() {
    refresh();
    if (!selection || light || failed || starting || document.hidden) return;
    if (host) {
      try { if (!host.update(selection)) fallback(); } catch { fallback(); }
      return;
    }
    starting = true;
    watch(generation);
    const id = generation;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (id !== generation) return;
      if (window.requestIdleCallback) requestIdleCallback(() => start(id), {timeout: 900});
      else setTimeout(() => start(id), 50);
    }));
  }

  function reset(dest) {
    selection = null;
    rain = null;
    failed = false;
    release();
    tools.hidden = !dest.marine || dest.id === 'custom';
    clock.textContent = '等待天气数据';
    open.disabled = true;
  }

  function sync(state, rainOptions) {
    const {dest, bundle} = state;
    rain = rainOptions;
    const eligible = dest.marine && bundle?.forecast?.daily?.time?.length &&
      (dest.id !== 'custom' || GlassSea.isNearSeaGrid(dest.lat, dest.lon, bundle.marine));
    if (!eligible) {
      tools.hidden = true;
      selection = null;
      if (host || starting) release();
      else effects();
      return;
    }
    tools.hidden = false;
    effects();
    const instantMs = timeFor(state);
    const source = showRain ? 'forecast' : state.sceneSource || state.skyView;
    if (selection?.original === bundle && selection.instantMs === instantMs && selection.source === source) return;
    selection = {dest, original:bundle, bundle:showRain ? rainyPreview(bundle) : bundle, instantMs, offsetSeconds:28800, source};
    failed = false;
    clearTimeout(settle);
    if (host) settle = setTimeout(schedule, 120);
    else schedule();
  }

  open.onclick = () => {
    if (!visible) {
      light = failed = false;
      pendingView = true;
      schedule();
      return;
    }
    // iOS requires a user gesture. A denied request must not block the ocean view.
    if (mobile && motionEnabled && host.status().motion === 'permission') void host.setMotion(true);
    host.recenter();
    setView(true);
  };
  back.onclick = () => setView(false);
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !view.hidden) setView(false);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearTimeout(deadline);
    else if (selection) {
      if (!visible && (host || starting)) watch(generation);
      schedule();
    }
  });
  window.addEventListener('pagehide', e => { if (!e.persisted) release(); });
  // Only debug mode needs frequent renderer telemetry.
  setInterval(() => {
    if (selection && !document.hidden && (debug || selection.instantMs == null)) refresh();
  }, debug ? 1000 : 10000);
  return { reset, sync, today };
})();
