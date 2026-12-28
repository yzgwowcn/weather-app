// 动态光影地平线背景引擎（零依赖 Canvas，随「地区 × 天气 × 时间」平滑过渡）
// - 地区（scene）：coastal（海南/沿海：真实感海平面波光 + 阳光/月光水面反射路径）
//                  mountain（四川/内陆：青岚层叠远山 + 山谷薄雾云海）
// - 时间（time） ：dawn（晨曦）/ day（晴昼，参考图主视觉）/ golden（日落黄金时刻）/ twilight（蓝调暮色）/ night（静谧星夜）
// - 天气（mood/cloud）：sunny/clear（澄澈卷云+强地平线光晕）、partly/cloudy（柔云层+柔光）、
//                       rain/storm/thunder（风暴灰蓝云幕+深海波涛）、windy（加速云流与海面碎光）
// 遵守 prefers-reduced-motion；切态时平滑插值色阶，低功耗帧率运行。
(() => {
  'use strict';

  const PALETTES = {
    dawn: {
      skyTop: [40, 78, 134],
      skyMid: [116, 152, 198],
      skyHor: [238, 194, 168],
      sunGlow: [255, 208, 160],
      sunAlpha: 0.72,
      seaTop: [38, 86, 118],
      seaMid: [24, 62, 92],
      seaBot: [14, 38, 62],
      mtnFar: [108, 128, 158],
      mtnMid: [58, 82, 112],
      mtnNear: [24, 42, 66],
      cloudCol: [255, 232, 214],
      stars: 0.14,
      luminance: 'light',
    },
    day: {
      // 参考图主视觉：澄澈地中海蔚蓝天空 + 右侧暖金淡桃地平线光晕 + 静谧深海青蓝波光
      skyTop: [24, 108, 180],
      skyMid: [76, 144, 202],
      skyHor: [198, 214, 224],
      sunGlow: [255, 226, 178],
      sunAlpha: 0.86,
      seaTop: [34, 98, 128],
      seaMid: [22, 74, 104],
      seaBot: [14, 48, 72],
      mtnFar: [112, 148, 178],
      mtnMid: [56, 98, 128],
      mtnNear: [22, 54, 78],
      cloudCol: [255, 250, 244],
      stars: 0,
      luminance: 'light',
    },
    golden: {
      skyTop: [26, 68, 124],
      skyMid: [88, 118, 164],
      skyHor: [246, 188, 136],
      sunGlow: [255, 196, 118],
      sunAlpha: 0.92,
      seaTop: [40, 82, 110],
      seaMid: [22, 58, 84],
      seaBot: [12, 34, 54],
      mtnFar: [118, 116, 142],
      mtnMid: [58, 74, 102],
      mtnNear: [22, 38, 58],
      cloudCol: [255, 222, 182],
      stars: 0.06,
      luminance: 'light',
    },
    twilight: {
      skyTop: [15, 36, 76],
      skyMid: [38, 66, 114],
      skyHor: [144, 122, 142],
      sunGlow: [232, 160, 126],
      sunAlpha: 0.48,
      seaTop: [20, 48, 76],
      seaMid: [13, 34, 58],
      seaBot: [8, 22, 40],
      mtnFar: [58, 76, 108],
      mtnMid: [30, 48, 74],
      mtnNear: [14, 26, 44],
      cloudCol: [212, 196, 214],
      stars: 0.42,
      luminance: 'dark',
    },
    night: {
      skyTop: [8, 20, 44],
      skyMid: [17, 40, 74],
      skyHor: [42, 76, 112],
      sunGlow: [174, 212, 252],
      sunAlpha: 0.36,
      seaTop: [13, 36, 60],
      seaMid: [9, 26, 46],
      seaBot: [6, 16, 30],
      mtnFar: [34, 56, 82],
      mtnMid: [18, 34, 54],
      mtnNear: [9, 19, 34],
      cloudCol: [148, 178, 212],
      stars: 0.85,
      luminance: 'dark',
    },
  };

  // 按天气状态调制色彩与通透度（阴雨/雷暴压低暖光并加厚云幕）
  function targetPalette(timeKey, mood, cloud) {
    const base = PALETTES[timeKey] || PALETTES.day;
    const clone = {
      skyTop: [...base.skyTop],
      skyMid: [...base.skyMid],
      skyHor: [...base.skyHor],
      sunGlow: [...base.sunGlow],
      sunAlpha: base.sunAlpha,
      seaTop: [...base.seaTop],
      seaMid: [...base.seaMid],
      seaBot: [...base.seaBot],
      mtnFar: [...base.mtnFar],
      mtnMid: [...base.mtnMid],
      mtnNear: [...base.mtnNear],
      cloudCol: [...base.cloudCol],
      stars: base.stars,
      cloudDensity: cloud === 'clear' ? 0.28 : cloud === 'partly' ? 0.56 : 0.82,
      windSpeed: mood === 'windy' || mood === 'storm' || mood === 'thunder' ? 1.85 : 1.0,
      luminance: base.luminance,
    };

    const desat = (rgb, amount, tint = [72, 92, 116]) => rgb.map((v, i) => Math.round(v + (tint[i] - v) * amount));

    if (mood === 'cloudy') {
      clone.skyTop = desat(clone.skyTop, 0.35, [58, 86, 118]);
      clone.skyMid = desat(clone.skyMid, 0.35, [96, 118, 142]);
      clone.sunAlpha *= 0.55;
      clone.cloudDensity = Math.max(clone.cloudDensity, 0.78);
      clone.stars *= 0.25;
    } else if (mood === 'rain' || mood === 'storm' || mood === 'thunder') {
      const heavy = mood === 'thunder' ? 0.62 : 0.5;
      clone.skyTop = desat(clone.skyTop, heavy, [28, 44, 66]);
      clone.skyMid = desat(clone.skyMid, heavy, [48, 66, 88]);
      clone.skyHor = desat(clone.skyHor, heavy, [86, 102, 120]);
      clone.seaTop = desat(clone.seaTop, 0.45, [24, 46, 64]);
      clone.seaMid = desat(clone.seaMid, 0.45, [16, 34, 50]);
      clone.sunAlpha *= 0.24;
      clone.cloudDensity = 0.94;
      clone.stars = 0;
      clone.luminance = 'dark';
    } else if (cloud === 'clear') {
      clone.sunAlpha = Math.min(1, clone.sunAlpha * 1.08);
    }
    return clone;
  }

  function lerp(a, b, t) { return a + (b - a) * t; }
  function lerpRgb(a, b, t) { return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]; }
  function rgba(rgb, a = 1) { return `rgba(${Math.round(rgb[0])},${Math.round(rgb[1])},${Math.round(rgb[2])},${a})`; }

  // 固定伪随机（保证星点、云层与山脊轮廓跨帧稳定不闪烁）
  function hash(n) {
    const x = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
    return x - Math.floor(x);
  }

  // 预生成星点与云带种子
  const STARS = Array.from({ length: 72 }, (_, i) => ({
    x: hash(i * 3.1),
    y: hash(i * 7.3) * 0.42,
    r: 0.6 + hash(i * 11.7) * 1.15,
    phase: hash(i * 19.3) * Math.PI * 2,
  }));

  const CIRRUS = Array.from({ length: 14 }, (_, i) => ({
    x: hash(i * 5.7) * 1.2 - 0.1,
    y: 0.08 + hash(i * 9.1) * 0.37,
    len: 0.16 + hash(i * 13.3) * 0.26,
    thick: 6 + hash(i * 17.9) * 16,
    tilt: -0.09 - hash(i * 23.1) * 0.08,
    alpha: 0.07 + hash(i * 29.7) * 0.11,
    speed: 0.002 + hash(i * 31.3) * 0.003,
  }));

  const PUFFS = Array.from({ length: 11 }, (_, i) => ({
    x: hash(i * 4.3) * 1.2 - 0.1,
    y: 0.12 + hash(i * 8.7) * 0.3,
    rx: 0.11 + hash(i * 14.9) * 0.15,
    ry: 0.025 + hash(i * 21.1) * 0.032,
    alpha: 0.08 + hash(i * 27.3) * 0.12,
    speed: 0.0016 + hash(i * 37.1) * 0.0022,
  }));

  let canvas = null;
  let ctx = null;
  let width = 0;
  let height = 0;
  let dpr = 1;
  let rafId = 0;
  let lastFrame = 0;
  let elapsed = 0;
  let reducedMotion = false;
  let suspended = false;

  let state = { scene: 'coastal', time: 'day', mood: 'sunny', cloud: 'clear' };
  let cur = targetPalette('day', 'sunny', 'clear');
  let dst = targetPalette('day', 'sunny', 'clear');
  let sceneBlend = 0; // 0 = coastal, 1 = mountain
  let sceneTarget = 0;

  // 北京时间当前时段判断
  function detectBeijingTime() {
    const now = new Date();
    const bjtHour = (now.getUTCHours() + 8) % 24;
    if (bjtHour >= 5 && bjtHour < 8) return 'dawn';
    if (bjtHour >= 8 && bjtHour < 16) return 'day';
    if (bjtHour >= 16 && bjtHour < 19) return 'golden';
    if (bjtHour >= 19 && bjtHour < 21) return 'twilight';
    return 'night';
  }

  function resize() {
    if (!canvas) return;
    dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.max(1, Math.floor(width * dpr));
    canvas.height = Math.max(1, Math.floor(height * dpr));
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw(0);
  }

  function stepPalette(dt) {
    const k = reducedMotion ? 1 : Math.min(1, dt * 3.2);
    cur.skyTop = lerpRgb(cur.skyTop, dst.skyTop, k);
    cur.skyMid = lerpRgb(cur.skyMid, dst.skyMid, k);
    cur.skyHor = lerpRgb(cur.skyHor, dst.skyHor, k);
    cur.sunGlow = lerpRgb(cur.sunGlow, dst.sunGlow, k);
    cur.seaTop = lerpRgb(cur.seaTop, dst.seaTop, k);
    cur.seaMid = lerpRgb(cur.seaMid, dst.seaMid, k);
    cur.seaBot = lerpRgb(cur.seaBot, dst.seaBot, k);
    cur.mtnFar = lerpRgb(cur.mtnFar, dst.mtnFar, k);
    cur.mtnMid = lerpRgb(cur.mtnMid, dst.mtnMid, k);
    cur.mtnNear = lerpRgb(cur.mtnNear, dst.mtnNear, k);
    cur.cloudCol = lerpRgb(cur.cloudCol, dst.cloudCol, k);
    cur.sunAlpha = lerp(cur.sunAlpha, dst.sunAlpha, k);
    cur.stars = lerp(cur.stars, dst.stars, k);
    cur.cloudDensity = lerp(cur.cloudDensity, dst.cloudDensity, k);
    cur.windSpeed = lerp(cur.windSpeed, dst.windSpeed, k);
    sceneBlend = lerp(sceneBlend, sceneTarget, k);
  }

  function drawSky(horizonY, t) {
    // 1) 主天空垂直渐变
    const skyGrad = ctx.createLinearGradient(0, 0, width * 0.25, horizonY);
    skyGrad.addColorStop(0, rgba(cur.skyTop, 1));
    skyGrad.addColorStop(0.56, rgba(cur.skyMid, 1));
    skyGrad.addColorStop(1, rgba(cur.skyHor, 1));
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, width, horizonY + 2);

    // 2) 右侧地平线暖金/月光主光晕（与参考图右侧太阳柔光一致）
    const sunX = width * 0.92;
    const sunY = horizonY - height * 0.03;
    const sunR = Math.max(width * 0.58, height * 0.55);
    const glow = ctx.createRadialGradient(sunX, sunY, 4, sunX, sunY, sunR);
    glow.addColorStop(0, rgba(cur.sunGlow, cur.sunAlpha));
    glow.addColorStop(0.28, rgba(cur.sunGlow, cur.sunAlpha * 0.52));
    glow.addColorStop(0.62, rgba(cur.sunGlow, cur.sunAlpha * 0.14));
    glow.addColorStop(1, rgba(cur.sunGlow, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, horizonY + 2);

    // 3) 左侧高空轻微蓝光平衡
    const cool = ctx.createRadialGradient(width * 0.12, height * 0.06, 0, width * 0.12, height * 0.06, width * 0.52);
    cool.addColorStop(0, rgba(cur.skyTop, 0.34));
    cool.addColorStop(1, rgba(cur.skyTop, 0));
    ctx.fillStyle = cool;
    ctx.fillRect(0, 0, width, horizonY);

    // 4) 夜空/蓝调星点
    if (cur.stars > 0.02) {
      STARS.forEach((s) => {
        const tw = 0.55 + 0.45 * Math.sin(t * 1.1 + s.phase);
        ctx.fillStyle = `rgba(236, 245, 255, ${(cur.stars * tw * 0.78).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(s.x * width, s.y * height, s.r, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    // 5) 纤细斜向卷云丝（参考图晴空柔和云丝质感）
    const drift = t * cur.windSpeed;
    CIRRUS.forEach((c) => {
      const cx = ((c.x + drift * c.speed) % 1.32) - 0.16;
      const x0 = cx * width;
      const y0 = c.y * height;
      const w = c.len * width;
      ctx.save();
      ctx.translate(x0, y0);
      ctx.rotate(c.tilt);
      const cg = ctx.createLinearGradient(-w / 2, 0, w / 2, 0);
      const a = c.alpha * (0.55 + cur.cloudDensity * 0.65);
      cg.addColorStop(0, rgba(cur.cloudCol, 0));
      cg.addColorStop(0.35, rgba(cur.cloudCol, a));
      cg.addColorStop(0.68, rgba(cur.cloudCol, a * 0.75));
      cg.addColorStop(1, rgba(cur.cloudCol, 0));
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.ellipse(0, 0, w / 2, c.thick, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });

    // 6) 多云/阴雨柔雾云团
    if (cur.cloudDensity > 0.35) {
      const cloudVis = Math.min(1, (cur.cloudDensity - 0.28) * 1.35);
      PUFFS.forEach((p) => {
        const px = (((p.x + drift * p.speed) % 1.34) - 0.17) * width;
        const py = p.y * height;
        const rx = p.rx * width;
        const ry = p.ry * height;
        const pg = ctx.createRadialGradient(px, py - ry * 0.2, ry * 0.1, px, py, rx);
        pg.addColorStop(0, rgba(cur.cloudCol, p.alpha * cloudVis));
        pg.addColorStop(0.6, rgba(cur.cloudCol, p.alpha * cloudVis * 0.42));
        pg.addColorStop(1, rgba(cur.cloudCol, 0));
        ctx.fillStyle = pg;
        ctx.save();
        ctx.translate(px, py);
        ctx.scale(1, ry / rx);
        ctx.beginPath();
        ctx.arc(0, 0, rx, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      });
    }
  }

  function drawOcean(horizonY, t, alpha) {
    if (alpha <= 0.01) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    const seaH = height - horizonY;

    // 1) 海面基底渐变
    const seaGrad = ctx.createLinearGradient(0, horizonY, 0, height);
    seaGrad.addColorStop(0, rgba(cur.seaTop, 1));
    seaGrad.addColorStop(0.38, rgba(cur.seaMid, 1));
    seaGrad.addColorStop(1, rgba(cur.seaBot, 1));
    ctx.fillStyle = seaGrad;
    ctx.fillRect(0, horizonY, width, seaH);

    // 2) 右侧阳光/月光在海面的大面积柔和倒影
    const refX = width * 0.88;
    const refGrad = ctx.createRadialGradient(refX, horizonY + seaH * 0.06, 6, refX, horizonY + seaH * 0.25, width * 0.62);
    refGrad.addColorStop(0, rgba(cur.sunGlow, cur.sunAlpha * 0.56));
    refGrad.addColorStop(0.35, rgba(cur.sunGlow, cur.sunAlpha * 0.2));
    refGrad.addColorStop(1, rgba(cur.sunGlow, 0));
    ctx.fillStyle = refGrad;
    ctx.fillRect(0, horizonY, width, seaH);

    // 3) 透视海浪纹理（远密近疏，模拟真实海面微澜与碎光）
    const rows = width < 640 ? 34 : 52;
    const waveSpeed = t * (0.65 * cur.windSpeed);
    for (let i = 0; i < rows; i += 1) {
      const f = i / rows;
      const depth = f * f; // 二次透视：越靠近地平线越致密
      const y = horizonY + 2 + depth * (seaH - 2);
      const bandH = 0.8 + depth * 3.8;
      const segs = 9 + Math.floor((1 - f) * 10);

      for (let s = 0; s < segs; s += 1) {
        const seed = i * 31.7 + s * 13.3;
        const bx = ((hash(seed) + waveSpeed * (0.008 + depth * 0.014) * (s % 2 ? 1 : -0.7)) % 1.16) - 0.08;
        const x = bx * width;
        const len = (0.045 + hash(seed + 4.1) * 0.095) * width * (0.45 + depth * 1.15);
        const distSun = Math.abs((x + len * 0.5) / width - 0.86);
        const sunHit = Math.max(0, 1 - distSun * 2.1);

        // 暗波谷
        ctx.fillStyle = `rgba(4, 18, 34, ${(0.07 + depth * 0.12).toFixed(3)})`;
        ctx.fillRect(x, y + bandH * 0.45, len, bandH * 0.6);

        // 亮波峰与碎金反光
        const highlightAlpha = 0.045 + depth * 0.075 + sunHit * cur.sunAlpha * (0.24 - f * 0.08);
        const col = sunHit > 0.35 ? cur.sunGlow : cur.cloudCol;
        ctx.fillStyle = rgba(col, Math.min(0.45, highlightAlpha));
        ctx.fillRect(x + len * 0.08, y, len * 0.84, Math.max(0.8, bandH * 0.52));
      }
    }

    // 4) 地平线柔和空气透视雾带
    const haze = ctx.createLinearGradient(0, horizonY - 22, 0, horizonY + 34);
    haze.addColorStop(0, rgba(cur.skyHor, 0));
    haze.addColorStop(0.48, rgba(cur.skyHor, 0.36));
    haze.addColorStop(0.56, rgba(cur.sunGlow, cur.sunAlpha * 0.22));
    haze.addColorStop(1, rgba(cur.seaTop, 0));
    ctx.fillStyle = haze;
    ctx.fillRect(0, horizonY - 22, width, 56);
    ctx.restore();
  }

  function ridgeY(xNorm, base, amp, seed) {
    return base
      - Math.sin(xNorm * Math.PI * 2.1 + seed) * amp * 0.52
      - Math.sin(xNorm * Math.PI * 5.3 + seed * 1.9) * amp * 0.28
      - Math.sin(xNorm * Math.PI * 11.7 + seed * 3.1) * amp * 0.12
      - Math.cos(xNorm * Math.PI * 1.3 + seed * 0.7) * amp * 0.25;
  }

  function drawMountains(horizonY, t, alpha) {
    if (alpha <= 0.01) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    const lowH = height - horizonY;

    // 底层山谷暮色底
    const baseGrad = ctx.createLinearGradient(0, horizonY, 0, height);
    baseGrad.addColorStop(0, rgba(cur.mtnFar, 0.9));
    baseGrad.addColorStop(0.5, rgba(cur.mtnMid, 1));
    baseGrad.addColorStop(1, rgba(cur.mtnNear, 1));
    ctx.fillStyle = baseGrad;
    ctx.fillRect(0, horizonY, width, lowH);

    const layers = [
      { base: horizonY + lowH * 0.05, amp: height * 0.09, seed: 1.2, col: cur.mtnFar, mist: 0.36, rim: true },
      { base: horizonY + lowH * 0.22, amp: height * 0.085, seed: 3.7, col: cur.mtnMid, mist: 0.28, rim: true },
      { base: horizonY + lowH * 0.44, amp: height * 0.075, seed: 6.4, col: cur.mtnNear, mist: 0.16, rim: false },
    ];

    layers.forEach((layer, idx) => {
      ctx.beginPath();
      ctx.moveTo(0, height);
      const step = Math.max(12, Math.floor(width / 80));
      for (let x = 0; x <= width + step; x += step) {
        const y = ridgeY(x / width, layer.base, layer.amp, layer.seed);
        ctx.lineTo(x, y);
      }
      ctx.lineTo(width, height);
      ctx.closePath();

      const g = ctx.createLinearGradient(0, layer.base - layer.amp, 0, height);
      g.addColorStop(0, rgba(layer.col, 0.96));
      g.addColorStop(1, rgba(cur.mtnNear, 1));
      ctx.fillStyle = g;
      ctx.fill();

      // 山脊微弱受光缘
      if (layer.rim && cur.sunAlpha > 0.25) {
        ctx.beginPath();
        for (let x = 0; x <= width + step; x += step) {
          const y = ridgeY(x / width, layer.base, layer.amp, layer.seed);
          if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = rgba(cur.sunGlow, cur.sunAlpha * (idx === 0 ? 0.32 : 0.18));
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }

      // 层间轻薄云海雾气
      const mistY = layer.base + lowH * 0.06;
      const driftX = Math.sin(t * 0.15 + idx * 2) * width * 0.04;
      const mg = ctx.createLinearGradient(driftX, mistY - 26, driftX, mistY + 38);
      mg.addColorStop(0, rgba(cur.skyHor, 0));
      mg.addColorStop(0.5, rgba(cur.skyHor, layer.mist));
      mg.addColorStop(1, rgba(cur.skyHor, 0));
      ctx.fillStyle = mg;
      ctx.fillRect(0, mistY - 26, width, 64);
    });

    ctx.restore();
  }

  function draw(dt) {
    if (!ctx || !width || !height) return;
    stepPalette(dt);
    const horizonY = Math.round(height * (width < 640 ? 0.48 : 0.51));
    ctx.clearRect(0, 0, width, height);
    drawSky(horizonY, elapsed);
    drawOcean(horizonY, elapsed, 1 - sceneBlend);
    drawMountains(horizonY, elapsed, sceneBlend);
  }

  function tick(now) {
    rafId = requestAnimationFrame(tick);
    // 约 24fps 轻缓更新，丝滑且对桌面/移动端 GPU 极度友好
    if (now - lastFrame < 40) return;
    const dt = Math.min(0.1, (now - lastFrame) / 1000);
    lastFrame = now;
    elapsed += dt;
    draw(dt);
  }

  function applyState(next = {}) {
    const resolvedTime = !next.time || next.time === 'auto' ? detectBeijingTime() : next.time;
    state = {
      scene: next.scene === 'mountain' ? 'mountain' : 'coastal',
      time: PALETTES[resolvedTime] ? resolvedTime : 'day',
      mood: next.mood || state.mood || 'sunny',
      cloud: next.cloud || state.cloud || 'clear',
    };
    dst = targetPalette(state.time, state.mood, state.cloud);
    sceneTarget = state.scene === 'mountain' ? 1 : 0;
    document.body.dataset.time = state.time;
    document.body.dataset.scene = state.scene;
    document.body.dataset.luminance = dst.luminance;
    if (reducedMotion) draw(1);
  }

  function init() {
    canvas = document.getElementById('atmosphere-layer');
    if (!canvas) return;
    ctx = canvas.getContext('2d');
    if (!ctx) return;
    reducedMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    applyState({ scene: 'coastal', time: 'auto', mood: 'sunny', cloud: 'clear' });
    cur = targetPalette(state.time, state.mood, state.cloud);
    sceneBlend = sceneTarget;
    resize();
    window.addEventListener('resize', resize, { passive: true });
    schedule();
    document.addEventListener('visibilitychange', schedule);
  }

  function schedule() {
    if (!ctx || document.hidden || reducedMotion || suspended) {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
    } else if (!rafId) {
      lastFrame = performance.now();
      rafId = requestAnimationFrame(tick);
    }
  }

  window.Atmosphere = {
    setSuspended(value) {
      if (suspended === value) return;
      suspended = value;
      if (!suspended) draw(1);
      schedule();
    },
    update: applyState,
    detectBeijingTime,
    getState: () => ({ ...state }),
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
