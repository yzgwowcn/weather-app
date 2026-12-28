// Only the eligible Hainan scene requests WebGL. All site controls stay in the host.
const SeaBackground = (() => {
  'use strict';
  const layer = document.getElementById('sea-layer');
  const tools = document.getElementById('sea-tools');
  const clock = document.getElementById('sea-clock');
  const power = document.getElementById('sea-power');
  const motion = document.getElementById('sea-motion');
  const center = document.getElementById('sea-center');
  const open = document.getElementById('sea-open');
  const view = document.getElementById('sea-view');
  const back = document.getElementById('sea-back');
  const caption = document.getElementById('sea-caption');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const params = new URLSearchParams(location.search);
  const debug = params.get('fps') === '1';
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
  let importRetry = 0;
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
    const s = visible ? host.status() : null;
    const mode = failed ? '海景不可用' : light ? '轻量' : !visible ? '准备海景' :
      selection.instantMs == null ? '此刻' : '预报';
    clock.textContent = mode + ' · ' + stamp;
    caption.textContent = selection.dest.name + '　' + stamp;
    if (debug && s) {
      clock.dataset.weather = s.weather;
      clock.dataset.sun = JSON.stringify(s.sun);
      const stats = ' · ' + s.level + ' ' + Math.round(s.fps) + ' FPS';
      caption.textContent += stats;
      clock.textContent += stats;
    }
    power.textContent = failed ? '重试海景' : light ? '动态海景' : '轻量背景';
    open.disabled = !visible;
    motion.hidden = !mobile || !s;
    center.hidden = motion.hidden || s.motion !== 'tracking';
    if (!motion.hidden) {
      motion.textContent = ({permission:'允许体感',off:'开启体感',denied:'体感被拒',
        unavailable:'重试体感',waiting:'等待体感',tracking:'关闭体感'})[s.motion];
      motion.title = s.motion === 'denied' ? '请在浏览器设置中允许设备方向访问' : '';
    }
  }

  function effects() {
    window.Atmosphere.setSuspended(visible);
    if (!visible && rain) RainFX.start(rain);
    else if (RainFX.running) RainFX.stop();
  }

  function setVisible(value) {
    visible = value;
    document.body.classList.toggle('sea-active', visible);
    if (!visible && !view.hidden) setView(false);
    if (visible) clearTimeout(deadline);
    else if (host && selection && !light && !failed) watch(generation);
    effects();
    refresh();
  }

  function release() {
    generation++;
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
      const url = '../vendor/seawave/4.8.0-preview.mjs';
      const {mountQinghai} = await import(importRetry ? url + '?retry=' + importRetry : url);
      if (id !== generation) return;
      starting = false;
      if (document.hidden) return;
      host = mountQinghai({
        selection, container: layer, motion: mobile && motionEnabled,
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
    open.disabled = power.disabled = true;
    motion.hidden = center.hidden = true;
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
    power.disabled = false;
    effects();
    const instantMs = timeFor(state);
    const source = state.sceneSource || state.skyView;
    if (selection?.bundle === bundle && selection.instantMs === instantMs && selection.source === source) return;
    selection = {dest, bundle, instantMs, offsetSeconds:28800, source};
    failed = false;
    clearTimeout(settle);
    if (host) settle = setTimeout(schedule, 120);
    else schedule();
  }

  power.onclick = () => {
    light = failed ? false : !light;
    failed = false;
    try { localStorage.setItem('sea-light', light ? '1' : '0'); } catch {}
    if (light) release();
    else schedule();
  };
  motion.onclick = async () => {
    if (!host) return;
    const current = host;
    motionEnabled = !['waiting','tracking'].includes(current.status().motion);
    await current.setMotion(motionEnabled);
    if (current !== host) return;
    try { localStorage.setItem('sea-tilt', motionEnabled ? '1' : '0'); } catch {}
    refresh();
  };
  center.onclick = () => host?.recenter();
  open.onclick = () => setView(true);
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
  // Update the local clock and device permission state without touching the weather DOM.
  setInterval(() => {
    if (selection && !document.hidden && (debug || mobile || selection.instantMs == null)) refresh();
  }, debug ? 1000 : 2000);
  return { reset, sync, today };
})();
