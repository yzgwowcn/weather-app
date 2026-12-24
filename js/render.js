// 渲染层：消费 Metrics 输出的结构化日级结果（ec / crossModel / cloudSeries / weatherMood），
// 输出静态 HTML 与原生 SVG 图表。不持有请求细节，交互由 app.js 事件委托驱动。
// 天气图标统一使用 meteocons Lottie 动画（assets/lottie/*.json，由 js/icons.js 播放）；
// 雷雨徽章（14px 小图标）保持静态 SVG。
const WEATHER_META = {
  0: ['晴', 'clear-day'], 1: ['晴间多云', 'partly-cloudy-day'], 2: ['多云', 'cloudy'], 3: ['阴', 'overcast'],
  45: ['雾', 'fog'], 48: ['雾', 'fog'], 51: ['毛毛雨', 'drizzle'], 53: ['毛毛雨', 'drizzle'], 55: ['毛毛雨', 'drizzle'],
  61: ['小雨', 'rain'], 63: ['中雨', 'rain'], 65: ['大雨', 'rain'], 80: ['阵雨', 'rain'], 81: ['强阵雨', 'rain'], 82: ['暴雨', 'rain'],
  95: ['雷阵雨', 'thunderstorms'], 96: ['雷阵雨', 'thunderstorms'], 99: ['强雷阵雨', 'thunderstorms'],
};
function weatherIcon(code) { return `assets/lottie/${weatherMeta(code)[1]}.json`; }

// ---- 天气图标三段式：早（08–10）/ 中（11–13）/ 晚（14–17），每段取主导天气码 ----
const DAY_PERIODS = [
  { label: '早', hours: [8, 9, 10] },
  { label: '中', hours: [11, 12, 13] },
  { label: '晚', hours: [14, 15, 16, 17] },
];
// 取 forecast.hourly 中某日的三段小时天气码（与 metrics 日间口径一致）
function hourlyCodesFor(forecast, date) {
  const buckets = [[], [], []];
  if (!forecast?.hourly?.time) return buckets;
  forecast.hourly.time.forEach((time, index) => {
    if (time.slice(0, 10) !== date) return;
    const hour = Number(time.slice(11, 13));
    const code = Number(forecast.hourly.weather_code?.[index]);
    if (!Number.isFinite(code)) return;
    DAY_PERIODS.forEach((period, pi) => {
      if (period.hours.includes(hour)) buckets[pi].push(code);
    });
  });
  return buckets;
}
// 取某日早/中/晚三段代表气温（供 Hero 横排天气图标显示，参考图风格）；缺失时按日高低温平滑估算
function hourlyPeriodTemps(forecast, date, fallbackLow, fallbackHigh) {
  const buckets = [[], [], []];
  if (forecast?.hourly?.time && forecast.hourly.temperature_2m) {
    forecast.hourly.time.forEach((time, index) => {
      if (String(time).slice(0, 10) !== date) return;
      const hour = Number(String(time).slice(11, 13));
      const temp = Number(forecast.hourly.temperature_2m[index]);
      if (!Number.isFinite(temp)) return;
      DAY_PERIODS.forEach((period, pi) => {
        if (period.hours.includes(hour)) buckets[pi].push(temp);
      });
    });
  }
  const hasRange = Number.isFinite(fallbackLow) && Number.isFinite(fallbackHigh);
  const ratios = [0.48, 0.96, 0.68];
  return buckets.map((arr, idx) => {
    if (arr.length) return Math.round(arr.reduce((sum, v) => sum + v, 0) / arr.length);
    if (hasRange) return Math.round(fallbackLow + (fallbackHigh - fallbackLow) * ratios[idx]);
    return null;
  });
}
// 按时间字符串建立小时气温查找表，供天空剖面 hover tooltip 展示实时气温
function hourlyTempMap(forecast) {
  const map = {};
  if (!forecast?.hourly?.time || !forecast.hourly.temperature_2m) return map;
  forecast.hourly.time.forEach((time, index) => {
    const t = Number(forecast.hourly.temperature_2m[index]);
    if (Number.isFinite(t)) map[String(time).slice(0, 16)] = Math.round(t);
  });
  return map;
}
function dominantCode(codes) {
  if (!codes.length) return null;
  const count = {};
  codes.forEach((c) => { count[c] = (count[c] || 0) + 1; });
  return Number(Object.entries(count).sort((a, b) => b[1] - a[1])[0][0]);
}
function iconForCode(code, suitable) {
  const seg = ICON_SEGMENTS.find((s) => s.test(code));
  if (!seg) return 'clear-day';
  // 适合出行：优先晴天 / 晴间多云 / 晴间多云伴零星阵雨
  if (suitable) {
    if (seg.name === 'overcast') return 'partly-cloudy-day';
    if (seg.name === 'drizzle') return 'partly-cloudy-day-drizzle';
  }
  return seg.icon;
}
function lottieMarkup(buckets, cls, suitable, fallbackCode, periodTemps = null) {
  const slots = DAY_PERIODS.map((period, pi) => {
    const codes = buckets[pi] || [];
    const code = codes.length ? dominantCode(codes) : fallbackCode;
    const name = code == null ? 'clear-day' : iconForCode(code, suitable);
    if (Array.isArray(periodTemps)) {
      const tempVal = periodTemps[pi];
      const tempHtml = tempVal == null ? '' : `<b class="icon-temp">${tempVal}°C</b>`;
      return `<span class="icon-slot has-temp"><span class="weather-lottie ${cls}" data-lottie="${name}" aria-hidden="true"></span><span class="icon-meta"><span class="icon-period">${period.label}</span>${tempHtml}</span></span>`;
    }
    return `<span class="icon-slot"><span class="icon-period">${period.label}</span><span class="weather-lottie ${cls}" data-lottie="${name}" aria-hidden="true"></span></span>`;
  }).join('');
  return `<span class="icon-group ${cls}${Array.isArray(periodTemps) ? ' with-temps' : ''}">${slots}</span>`;
}
// 7 天底栏微缩天气 SVG 图标（轻量零依赖，参考图底栏风格）
function microWeatherSvg(code, suitable) {
  const icon = iconForCode(code, suitable);
  if (icon === 'clear-day') {
    return '<svg class="chip-wx-ico sun" width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="4.5" fill="#ffd97a"/><g stroke="#ffd97a" stroke-width="2" stroke-linecap="round"><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M18.7 5.3l-1.6 1.6M6.9 17.1l-1.6 1.6"/></g></svg>';
  }
  if (icon === 'partly-cloudy-day' || icon === 'partly-cloudy-day-drizzle') {
    return '<svg class="chip-wx-ico partly" width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="15.5" cy="8.5" r="3.5" fill="#ffd97a"/><path d="M7.5 18h8.8a3.2 3.2 0 0 0 .3-6.4 4.5 4.5 0 0 0-8.6-1 3.6 3.6 0 0 0-.5 7.4Z" fill="#eef6ff" fill-opacity="0.92"/></svg>';
  }
  if (icon === 'rain' || icon === 'drizzle' || icon === 'thunderstorms') {
    return '<svg class="chip-wx-ico rain" width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6.8 14.8h10a3.1 3.1 0 0 0 .4-6.2 4.6 4.6 0 0 0-8.9-1.1 3.5 3.5 0 0 0-1.5 7.3Z" fill="#d8e9ff" fill-opacity="0.9"/><path d="M9 17.4l-.8 2.4M13 17.4l-.8 2.4M16.5 17.4l-.8 2.4" stroke="#85d2ff" stroke-width="1.7" stroke-linecap="round"/></svg>';
  }
  return '<svg class="chip-wx-ico cloud" width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6.5 17.5h10.5a3.5 3.5 0 0 0 .4-7 4.8 4.8 0 0 0-9.3-1.2 3.8 3.8 0 0 0-1.6 8.2Z" fill="#e6f0fb" fill-opacity="0.88"/></svg>';
}
const METRIC_ICONS = {
  cloud: '<svg class="metric-ico" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.5 19H7a4.5 4.5 0 0 1-.5-9A5.5 5.5 0 0 1 17.2 8.6 4 4 0 0 1 17.5 19Z"/></svg>',
  rain: '<svg class="metric-ico" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2.8c-3.8 5.2-6 8.4-6 11.4a6 6 0 1 0 12 0c0-3-2.2-6.2-6-11.4Z"/></svg>',
  wind: '<svg class="metric-ico" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8h11a2.5 2.5 0 1 0-2.5-2.5"/><path d="M3 12h15a2.5 2.5 0 1 1-2.5 2.5"/><path d="M3 16h8a2 2 0 1 1-2 2"/></svg>',
  high: '<svg class="metric-ico" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="15.5" cy="8.5" r="3"/><path d="M15.5 3v1.2M21 8.5h-1.2M19.4 4.6l-.8.8"/><path d="M6.5 19h10a3.5 3.5 0 0 0 .3-7 4.8 4.8 0 0 0-9.1-1A3.7 3.7 0 0 0 6.5 19Z"/></svg>',
};
const ICON_SEGMENTS = [
  { test: (c) => c === 0, name: 'clear', icon: 'clear-day' },
  { test: (c) => c === 1 || c === 2, name: 'partly', icon: 'partly-cloudy-day' },
  { test: (c) => c === 3, name: 'overcast', icon: 'overcast' },
  { test: (c) => c === 45 || c === 48, name: 'fog', icon: 'fog' },
  { test: (c) => c >= 51 && c <= 55, name: 'drizzle', icon: 'drizzle' },
  { test: (c) => c >= 61 && c <= 82, name: 'rain', icon: 'rain' },
  { test: (c) => c >= 95, name: 'thunder', icon: 'thunderstorms' },
];

const SKY_LAYERS = [
  { key: 'low', cls: 'low', label: '低云' },
  { key: 'mid', cls: 'mid', label: '中云' },
  { key: 'high', cls: 'high', label: '高云' },
];

function weatherMeta(code) { return WEATHER_META[code] || ['天气变化', 'clear-day']; }
function weekdayCN(date) { return ['日', '一', '二', '三', '四', '五', '六'][new Date(`${date}T00:00:00Z`).getUTCDay()]; }
function dateLabel(date) { return `${date.slice(5, 7)}.${date.slice(8, 10)} · 周${weekdayCN(date)}`; }
function horizonText(index) { return index <= 2 ? '近期判断' : index <= 6 ? '留意变化' : '趋势参考'; }
function probabilityWord(value) {
  if (value == null) return '晴好率待补充';
  if (value >= 75) return '晴好把握大';
  if (value >= 50) return '有晴好窗口';
  if (value >= 25) return '晴好不稳定';
  return '晴好机会低';
}
function cloudWord(cloud) {
  if (cloud == null) return '—';
  if (cloud < 25) return '开阔少云';
  if (cloud < 45) return '云量适中';
  if (cloud < 70) return '云量偏多';
  return '厚云覆盖';
}
// 雷雨时段格式：[[13,15]] → "13:00–15:00"；[[8,8]] → "08:00"
function formatWindows(windows) {
  const pad = (hour) => String(hour).padStart(2, '0');
  return windows.map(([start, end]) => (start === end ? `${pad(start)}:00` : `${pad(start)}:00–${pad(end)}:00`)).join('、');
}
function dailyData(forecast, index) {
  const daily = forecast.daily;
  return {
    date: daily.time[index], code: daily.weather_code[index], cloud: daily.cloud_cover_mean[index], rain: daily.precipitation_sum[index],
    rainProbability: daily.precipitation_probability_max[index], wind: daily.wind_speed_10m_max[index], gust: daily.wind_gusts_10m_max[index],
    low: daily.temperature_2m_min[index], high: daily.temperature_2m_max[index],
  };
}
function metricTile(label, value, note, tone = '', iconKey = '') {
  const ico = iconKey && METRIC_ICONS[iconKey] ? METRIC_ICONS[iconKey] : '';
  return `<div class="metric-tile ${tone}"><span class="metric-label">${ico}<span>${label}</span></span><strong>${value}</strong><small>${note}</small></div>`;
}

// ---- SVG 天空剖面 ---------------------------------------------------------

// Catmull-Rom 转三次贝塞尔的光滑曲线路径
function smoothPath(points) {
  if (!points.length) return '';
  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

// 平滑曲线闭合面积路径（用于低云/中云柔和光效面积渐变）
function smoothAreaPath(points, baseY) {
  if (points.length < 2) return '';
  const line = smoothPath(points);
  const last = points[points.length - 1];
  const first = points[0];
  return `${line} L ${last.x.toFixed(1)} ${baseY.toFixed(1)} L ${first.x.toFixed(1)} ${baseY.toFixed(1)} Z`;
}

// 解析 ISO 时刻 "2026-08-08T06:14" → { frac: 6.233, label: "06:14" }
function parseSunHour(iso) {
  if (!iso || typeof iso !== 'string') return null;
  const m = iso.match(/T(\d{2}):(\d{2})/);
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return null;
  return { frac: hh + mm / 60, label: `${m[1]}:${m[2]}` };
}

// 图表几何：小时精度时间轴，横轴为预报期内全部小时；12px/小时，舒展平滑波形，横向滚动查看全期。
function skyGeometry(dates) {
  const H = 166;
  const PAD = { top: 20, right: 18, bottom: 26, left: 40 };
  const STEP = 12;
  const totalHours = dates.length * 24;
  const plotW = totalHours * STEP;
  const W = plotW + PAD.left + PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const x = (i) => PAD.left + i * STEP;
  const y = (v) => PAD.top + (100 - v) / 100 * plotH;
  return { H, PAD, STEP, totalHours, plotW, W, plotH, x, y };
}

function renderSkyChart(series, dates, skyIndex, viewKey = 'ec', sunTimes = null, tempMap = null) {
  const g = skyGeometry(dates);
  const { H, PAD, W, plotH, x, y } = g;
  const baseY = PAD.top + plotH;
  const parts = [];

  // 渐变定义（按视图 key 隔离 ID，避免隐藏面板冲突）
  parts.push(`<defs>
    <linearGradient id="sky-area-low-${viewKey}" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#78d4ff" stop-opacity="0.34"/>
      <stop offset="100%" stop-color="#78d4ff" stop-opacity="0.01"/>
    </linearGradient>
    <linearGradient id="sky-area-mid-${viewKey}" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#74e8c4" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="#74e8c4" stop-opacity="0.01"/>
    </linearGradient>
    <linearGradient id="sky-sun-band-${viewKey}" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#ffd080" stop-opacity="0.32"/>
      <stop offset="100%" stop-color="#ffd080" stop-opacity="0.02"/>
    </linearGradient>
    <linearGradient id="sky-sunset-band-${viewKey}" x1="1" y1="0" x2="0" y2="0">
      <stop offset="0%" stop-color="#ffbf70" stop-opacity="0.34"/>
      <stop offset="100%" stop-color="#ffbf70" stop-opacity="0.02"/>
    </linearGradient>
  </defs>`);

  // 网格与 y 轴刻度
  [0, 25, 50, 75, 100].forEach((tick) => {
    parts.push(`<line class="sky-grid" x1="${PAD.left}" y1="${y(tick)}" x2="${W - PAD.right}" y2="${y(tick)}" />`);
    parts.push(`<text class="sky-axis" x="${PAD.left - 7}" y="${y(tick) + 3.5}">${tick}%</text>`);
  });

  // 白天时段浅色带（08:00–18:00）、日出/日落金色光带、日界线与小时/日期刻度
  dates.forEach((date, di) => {
    parts.push(`<rect class="sky-dayband" x="${x(di * 24 + 8)}" y="${PAD.top}" width="${10 * g.STEP}" height="${plotH}" />`);
    if (di > 0) parts.push(`<line class="sky-dateline" x1="${x(di * 24)}" y1="${PAD.top}" x2="${x(di * 24)}" y2="${baseY}" />`);
    // 日内时间辅刻度（12:00 / 18:00，避让 00:00 日期标签与日出金色标识带）
    [12, 18].forEach((hr) => {
      const hx = x(di * 24 + hr);
      parts.push(`<line class="sky-hourgrid" x1="${hx}" y1="${PAD.top}" x2="${hx}" y2="${baseY}" />`);
      parts.push(`<text class="sky-hourlabel" x="${hx}" y="${H - 8}" text-anchor="middle">${String(hr).padStart(2, '0')}:00</text>`);
    });
    // 日出 / 日落金色标识带（参考图高级时间轴核心视觉）
    const sr = parseSunHour(sunTimes?.sunrise?.[di]);
    if (sr) {
      const sx = x(di * 24 + sr.frac);
      parts.push(`<rect class="sky-sunband" x="${sx.toFixed(1)}" y="${PAD.top}" width="24" height="${plotH}" fill="url(#sky-sun-band-${viewKey})" />`);
      parts.push(`<line class="sky-sunline" x1="${sx.toFixed(1)}" y1="${PAD.top}" x2="${sx.toFixed(1)}" y2="${baseY}" />`);
      parts.push(`<text class="sky-sunlabel" x="${(sx + 5).toFixed(1)}" y="${PAD.top + 13}">日出 ${sr.label}</text>`);
    }
    const ss = parseSunHour(sunTimes?.sunset?.[di]);
    if (ss) {
      const sx = x(di * 24 + ss.frac);
      parts.push(`<rect class="sky-sunband" x="${(sx - 24).toFixed(1)}" y="${PAD.top}" width="24" height="${plotH}" fill="url(#sky-sunset-band-${viewKey})" />`);
      parts.push(`<line class="sky-sunline" x1="${sx.toFixed(1)}" y1="${PAD.top}" x2="${sx.toFixed(1)}" y2="${baseY}" />`);
      parts.push(`<text class="sky-sunlabel" x="${(sx + 5).toFixed(1)}" y="${PAD.top + 13}">日落 ${ss.label}</text>`);
    }
    parts.push(`<text class="sky-datelabel" x="${x(di * 24) + 2}" y="${H - 8}">${date.slice(5).replace('-', '.')} 周${weekdayCN(date)}</text>`);
  });

  // 三层云平滑曲线 + 低云/中云面积渐变（高云虚线）
  const dots = [];
  SKY_LAYERS.forEach((layer) => {
    const segments = [[]];
    dates.forEach((date, di) => {
      const day = series.days[date];
      if (!day) return;
      day.points.forEach((p, hi) => {
        const v = p[layer.key];
        if (v == null) { segments.push([]); return; }
        segments[segments.length - 1].push({ x: x(di * 24 + hi), y: y(v) });
      });
    });
    segments.forEach((segment) => {
      if (segment.length > 1) {
        if (layer.key === 'low' || layer.key === 'mid') {
          parts.push(`<path class="sky-area ${layer.cls}" d="${smoothAreaPath(segment, baseY)}" fill="url(#sky-area-${layer.key}-${viewKey})" />`);
        }
        parts.push(`<path class="sky-line ${layer.cls}" d="${smoothPath(segment)}" />`);
      }
      if (segment.length === 1) dots.push(`<circle class="sky-dot ${layer.cls}" cx="${segment[0].x.toFixed(1)}" cy="${segment[0].y.toFixed(1)}" r="2.5" />`);
    });
  });
  parts.push(dots.join(''));

  // 选中时刻准星（跨渲染保留）
  if (skyIndex != null) {
    const di = Math.floor(skyIndex / 24);
    const hi = skyIndex % 24;
    const day = series.days[dates[di]];
    if (day && day.points[hi]) {
      const px = x(skyIndex);
      parts.push(`<line class="sky-crosshair-line" x1="${px}" y1="${PAD.top}" x2="${px}" y2="${baseY}" />`);
      SKY_LAYERS.forEach((layer) => {
        const v = day.points[hi][layer.key];
        if (v != null) parts.push(`<circle class="sky-dot ${layer.cls}" cx="${px}" cy="${y(v)}" r="4.2" />`);
      });
    }
  }

  // 悬停/交互动态发光节点组（由 app.js 实时移动，无需整页重绘）
  parts.push(`<g class="sky-live-nodes" aria-hidden="true">
    <circle class="sky-live-node high" r="4.2" cx="-20" cy="-20" />
    <circle class="sky-live-node mid" r="4.5" cx="-20" cy="-20" />
    <circle class="sky-live-node low" r="4.8" cx="-20" cy="-20" />
  </g>`);

  // 不可见命中区：每个小时一条透明竖条，事件委托读取 dataset
  dates.forEach((date, di) => {
    const day = series.days[date];
    if (!day) return;
    day.points.forEach((p, hi) => {
      const i = di * 24 + hi;
      const tKey = `${date}T${String(p.hour).padStart(2, '0')}:00`;
      const tempVal = tempMap && tempMap[tKey] != null ? tempMap[tKey] : '';
      parts.push(`<line class="sky-hit" data-index="${i}" data-x="${x(i)}" data-time="${escapeText(p.time)}" data-hour="${p.hour}"
        data-temp="${tempVal}"
        data-low="${p.low ?? ''}" data-mid="${p.mid ?? ''}" data-high="${p.high ?? ''}"
        data-y-low="${p.low == null ? '' : y(p.low).toFixed(1)}"
        data-y-mid="${p.mid == null ? '' : y(p.mid).toFixed(1)}"
        data-y-high="${p.high == null ? '' : y(p.high).toFixed(1)}"
        data-mask="${p.mask == null ? '' : p.mask.toFixed(1)}"
        data-precip="${p.precipitation == null ? '' : p.precipitation.toFixed(1)}"
        data-wind="${p.wind ?? ''}" x1="${x(i)}" y1="${PAD.top}" x2="${x(i)}" y2="${baseY}" />`);
    });
  });

  return `<svg class="sky-svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="三层云量小时剖面图">${parts.join('')}</svg>`;
}

function renderSkySection(cloudSeries, dates, skyView, skyIndex, sunTimes = null, tempMap = null) {
  const views = [
    { key: 'ec', label: 'EC', title: 'ECMWF IFS 确定性', series: cloudSeries.ec },
    { key: 'forecast', label: '综合预报', title: 'Open-Meteo 综合预报', series: cloudSeries.forecast },
  ];
  const panes = views.map((view) => `
    <div class="sky-view-pane" data-sky-view="${view.key}"${view.key !== skyView ? ' hidden' : ''}>
      <div class="sky-scroll">
        <div class="sky-chart" data-sky-chart tabindex="0" role="application" aria-label="${view.title}三层云量图，左右方向键移动准星">
          ${renderSkyChart(view.series, dates, view.key === skyView ? skyIndex : null, view.key, sunTimes, tempMap)}
          <div class="sky-crosshair" aria-hidden="true"></div>
          <div class="sky-tooltip" role="status"></div>
        </div>
      </div>
      <p class="sky-source">${view.title} · 每小时一个数据点，横向滚动或悬停查看逐小时云量与日出日落节点</p>
    </div>`).join('');
  const buttons = views.map((view) => `
    <button type="button" class="sky-view-btn ${view.key === skyView ? 'active' : ''}" data-sky-view="${view.key}" aria-pressed="${view.key === skyView}">${view.label}</button>`).join('');
  return `
  <section id="sec-sky" class="sky-section" aria-label="EC 天空剖面">
    <div class="section-heading sky-heading">
      <div class="sky-heading-left">
        <div><p class="section-kicker">HOURLY SKY PROFILE</p><h2>天空剖面 · 逐小时分层云量与日照轴</h2></div>
      </div>
      <div class="sky-heading-right">
        <div class="sky-legends" aria-hidden="true"><span class="legend low">低云</span><span class="legend mid">中云</span><span class="legend high">高云</span></div>
        <div class="sky-switch" role="group" aria-label="云图数据源切换">${buttons}</div>
      </div>
    </div>
    <p class="sky-note">${regionTexts().skyNote}</p>
    ${panes}
  </section>`;
}

// ---- 首屏各区块 -----------------------------------------------------------

// 出行建议徽章样式与补充语义映射（避免与主标题重复同一词）
const ADVICE_META = {
  recommended: { cls: 'good', tag: '日间晴好窗口' },
  suitable: { cls: 'good', tag: '具备出行条件' },
  caution: { cls: 'caution', tag: '建议备选时段' },
  watch: { cls: 'watch', tag: '临近再确认' },
  avoid: { cls: 'bad', tag: '建议调整行程' },
  none: { cls: 'none', tag: '待补充' },
};

function renderEcHero(day, assessment, destination, aiAnalysis, aiAnimate, aiStatus) {
  const main = assessment.ec.main;
  const finalSuitable = assessment.finalSuitable === true;
  const ensembleOverturn = finalSuitable && main && !main.suitable;
  const [condition] = weatherMeta(day.code);
  const advice = assessment.advice || { level: 'none', text: '数据待补充', note: '' };
  const adviceMeta = ADVICE_META[advice.level] || ADVICE_META.none;
  const verdict = { text: advice.text, cls: adviceMeta.cls, tag: adviceMeta.tag };
  const basis = main
    ? `遮蔽云量 ${Math.round(main.maskMean)}% · 累计降水 ${main.precipitationSum.toFixed(1)} mm · 平均风速 ${Math.round(main.windMean)} km/h`
    : 'EC 主运行暂未返回，页面依据综合预报示意。';
  const skySummary = main
    ? `${cloudWord(main.maskMean)}${main.highMean != null && main.highMean >= 60 && main.maskMean < 45 ? '（高云偏多，阳光略柔）' : ''}`
    : `${condition}，${cloudWord(day.cloud)}`;
  const overturnNote = ensembleOverturn
    ? `EC 集合晴好率 ${Metrics.formatPercent(assessment.probability)}，主运行与集合方向相反，以集合晴好率为准。`
    : '';
  const thunder = main && main.thunderWindows.length
    ? `<p class="thunder-window"><img class="thunder-icon" src="assets/icons/lightning-bolt.svg" alt="" aria-hidden="true">${formatWindows(main.thunderWindows)} 有雷阵雨，注意避雨</p>` : '';
  const gust = main && main.gustWindows && main.gustWindows.length
    ? `<p class="gust-window">⚠ ${formatWindows(main.gustWindows)} 有短时大阵风（峰值 ${Math.round(main.gustMax)} km/h），注意防风</p>` : '';
  const consistency = assessment.ec.memberConsistency;
  const ai = aiAnalysis ? {
    summary: escapeText(aiAnalysis.summary),
    reason: escapeText(aiAnalysis.reason),
    uncertainty: escapeText(aiAnalysis.uncertainty),
    advice: escapeText(aiAnalysis.advice),
    glassSea: aiAnalysis.glassSea ? escapeText(aiAnalysis.glassSea) : '',
  } : null;
  const pendingAi = ['loading', 'settling', 'generating', 'retrying'].includes(aiStatus);
  const unavailableAi = ['unavailable', 'version_mismatch', 'retryable'].includes(aiStatus);
  const loadingCopy = aiStatus === 'settling'
    ? '最新一轮气象数据正在同步，稍后开始分析'
    : aiStatus === 'generating'
      ? '正在等待同一预报版本的共享分析'
      : aiStatus === 'retrying'
        ? '刚才响应较慢，正在进行一次安全重试'
        : '正在结合 EC 集合、分层云与近海浪场分析';
  const briefFallback = `<div class="ai-analysis ai-rule-brief" aria-label="EC 气象简报">
        <span class="ai-avatar" aria-hidden="true">EC</span>
        <div class="ai-bubble">
          <span class="ai-analysis-label">✦ EC 气象简报</span>
          <p class="ai-summary">${verdict.text} · ${skySummary}。</p>
          <p class="ai-reason">${basis}。</p>
          ${advice.note ? `<p class="ai-advice">${advice.note}</p>` : ''}
        </div>
      </div>`;
  const narrative = ai
    ? `<div class="ai-analysis ${aiAnimate ? 'typing' : ''}" aria-label="DeepSeek 智能分析" ${aiAnimate ? `data-ai-typing="true" data-ai-date="${day.date}"` : ''}>
        <span class="ai-avatar" aria-hidden="true">DS</span>
        <div class="ai-bubble">
          <span class="ai-analysis-label">✦ DEEPSEEK 天气分析</span>
          <p class="ai-summary" data-ai-text>${ai.summary}</p>
          <p class="ai-reason" data-ai-text>${ai.reason}</p>
          ${ai.glassSea ? `<p class="ai-glass-sea" data-ai-text>${ai.glassSea}</p>` : ''}
          <p class="ai-advice" data-ai-text>${ai.advice}</p>
        </div>
      </div>`
    : pendingAi
      ? `<div class="ai-analysis ai-loading" role="status" aria-live="polite" aria-label="DeepSeek 正在分析">
          <span class="ai-avatar" aria-hidden="true">DS</span>
          <div class="ai-bubble">
            <span class="ai-analysis-label">✦ DEEPSEEK 天气分析</span>
            <p class="ai-loading-copy">${loadingCopy}<span class="ai-loading-dots" aria-hidden="true"><i></i><i></i><i></i></span></p>
          </div>
        </div>`
      : unavailableAi
        ? `<div class="ai-analysis ai-unavailable" role="status" aria-live="polite" aria-label="DeepSeek 分析暂未完成">
            <span class="ai-avatar" aria-hidden="true">DS</span>
            <div class="ai-bubble">
              <span class="ai-analysis-label">✦ DEEPSEEK 天气分析</span>
              <p class="ai-summary">${verdict.text} · ${skySummary}。</p>
              <p class="ai-unavailable-copy">${aiStatus === 'version_mismatch' ? '气象数据刚刚更新，请再次点击“更新判断”获取对应版本分析。' : '本次 AI 分析暂未完成，当前出行结论仍由气象规则正常提供。'}</p>
            </div>
          </div>`
        : briefFallback;
  return `
  <section id="sec-verdict" class="ec-hero" data-mood="${assessment.weatherMood.mood}" data-cloud="${day.cloud < 30 ? 'clear' : day.cloud < 60 ? 'partly' : 'cloudy'}" data-thunder-intensity="${Metrics.thunderIntensity(day, main)}">
    <div class="ec-verdict">
      <p class="section-kicker"><span>ECMWF 主运行 · 08:00–18:00</span><span class="hero-date-tag">${dateLabel(day.date)}</span></p>
      <h2 class="hero-place">${destination.name}</h2>
      <div class="verdict-row">
        <span class="verdict-badge ${verdict.cls}"><i class="verdict-spark" aria-hidden="true">✦</i><strong>${verdict.text}</strong><em class="verdict-subtag">· ${verdict.tag}</em></span>
      </div>
      <div class="hero-periods">${lottieMarkup(day.iconCodes ?? [[], [], []], 'weather-symbol', finalSuitable, day.code, day.periodTemps)}</div>
      ${overturnNote ? `<p class="overturn-note">${overturnNote}</p>` : ''}
      ${thunder}
      ${gust}
      <p class="sea-sky-tip">${regionTexts().seaTip}</p>
    </div>
    <div class="ec-probability">
      <div class="probability-orb ${assessment.probability == null ? 'unavailable' : ''}">
        <svg class="prob-ring" viewBox="0 0 120 120" aria-hidden="true">
          <defs>
            <linearGradient id="prob-grad" x1="12%" y1="8%" x2="88%" y2="92%">
              <stop offset="0%" stop-color="#7cd6ff"/>
              <stop offset="40%" stop-color="#6ee5d4"/>
              <stop offset="76%" stop-color="#ffe19a"/>
              <stop offset="100%" stop-color="#f7b66b"/>
            </linearGradient>
          </defs>
          <circle class="prob-track" cx="60" cy="60" r="52"></circle>
          <circle class="prob-ticks" cx="60" cy="60" r="44"></circle>
          <circle class="prob-arc" cx="60" cy="60" r="52" stroke="url(#prob-grad)" pathLength="100" stroke-dasharray="${Math.round(assessment.probability || 0)} 100" transform="rotate(-90 60 60)"></circle>
        </svg>
        <strong>${Metrics.formatPercent(assessment.probability)}</strong>
        <span>EC 集合晴好率</span>
        <small>${assessment.ec.ensemble ? `${assessment.ec.ensemble.suitable}/${assessment.ec.ensemble.total} 成员满足` : '成员数据暂缺'}</small>
      </div>
      <span class="confidence-pill ${consistency.level}">${consistency.text}</span>
    </div>
    <div class="hero-brief">
      ${narrative}
      <p class="consistency-desc ${ai ? 'ai-uncertainty' : ''}">${ai ? ai.uncertainty : consistency.description}</p>
    </div>
  </section>`;
}

function renderEcMetrics(assessment) {
  const main = assessment.ec.main;
  if (!main) {
    return `<section class="metric-grid" aria-label="判断依据"><div class="metric-tile"><span>遮蔽云量</span><strong>—</strong><small>EC 主运行暂缺</small></div></section>`;
  }
  return `<section class="metric-grid" aria-label="EC 主结论判断依据">
    ${metricTile('遮蔽云量', `${Math.round(main.maskMean)}%`, '低云与中云共同决定，数值越低天色越通透', 'cloud', 'cloud')}
    ${metricTile('累计降水', `${main.precipitationSum.toFixed(1)} mm`, '日间累计，1 mm 以内为宜', '', 'rain')}
    ${metricTile('平均风速', `${Math.round(main.windMean)} km/h`, '日间平均，30 km/h 以内为宜', '', 'wind')}
    ${metricTile('高云参考', main.highMean == null ? '—' : `${Math.round(main.highMean)}%`, '薄云与霞光参考，不参与扣分', 'high-cloud', 'high')}
  </section>`;
}

function renderCrossModel(assessment) {
  const { support, oppose, missing, direction, note } = assessment.crossModel;
  const models = assessment.deterministic;
  const rows = ['NOAA GFS', 'JMA GSM', 'CMA GRAPES'].map((name) => {
    const model = models.find((item) => item.name === name);
    if (!model) {
      const failed = assessment.missingSources.includes(name);
      return `<li><span>${name}</span><b class="caution">${failed ? '请求失败' : '数据不足'}</b><small>未参与验证</small></li>`;
    }
    const agree = direction != null && model.suitable === direction;
    return `<li><span>${name}</span><b class="${agree ? 'support' : 'caution'}">${agree ? '支持 EC' : '与 EC 分歧'}</b><small>遮蔽 ${Math.round(model.maskMean)}% · 雨 ${model.precipitationSum.toFixed(1)} mm · 风 ${Math.round(model.windMean)} km/h</small></li>`;
  }).join('');
  return `
  <section id="sec-cross" class="cross-section" aria-label="外部模型验证">
    <div class="section-heading"><p class="section-kicker">CROSS-CHECK</p><h2>外部模型验证</h2></div>
    <p class="cross-note">GFS、JMA、CMA 对 EC 主方向的交叉验证。这是模型分歧提示，不是历史准确率证明。</p>
    <div class="cross-stats">
      <div class="cross-stat support"><span>支持</span><b>${support}</b><small>与 EC 方向一致</small></div>
      <div class="cross-stat oppose"><span>反对</span><b>${oppose}</b><small>与 EC 方向相反</small></div>
      <div class="cross-stat missing"><span>缺失</span><b>${missing.length}</b><small>未返回或暂缺</small></div>
    </div>
    <ul class="cross-list">${rows}</ul>
    ${note ? `<p class="cross-warn">${note}</p>` : ''}
  </section>`;
}

// 统一 7 天液态玻璃条 + 底部连续日照晴好光谱条（参考图底部视觉）
function spectrumGradient(days) {
  if (!days.length) return 'linear-gradient(90deg, #5da4e6, #f4c87a)';
  const stops = days.map((day, idx) => {
    const p = day.assessment.probability;
    const col = p == null ? '#6e94be' : p >= 80 ? '#f6cb78' : p >= 60 ? '#72dfc4' : p >= 35 ? '#6db8ef' : '#6b80b6';
    const pct = days.length === 1 ? 50 : Math.round((idx / (days.length - 1)) * 100);
    return `${col} ${pct}%`;
  });
  return `linear-gradient(90deg, ${stops.join(', ')})`;
}
function renderDayRail(days, selectedDate) {
  const chips = days.map((day, index) => {
    const active = day.date === selectedDate;
    const suitable = day.assessment.finalSuitable === true;
    const high = Number.isFinite(day.high) ? `${Math.round(day.high)}°` : '—';
    const low = Number.isFinite(day.low) ? `${Math.round(day.low)}°` : '—';
    return `<button type="button" class="date-chip ${active ? 'active' : ''}" data-select-date="${day.date}" aria-pressed="${active}" style="--chip-i:${index}">
      <span class="chip-left">
        <span class="chip-day">${index === 0 ? '今天' : `周${weekdayCN(day.date)}`} <em>${day.date.slice(5).replace('-', '.')}</em></span>
        <span class="chip-wx">${microWeatherSvg(day.code, suitable)}<small>${Metrics.formatPercent(day.assessment.probability)}</small></span>
      </span>
      <span class="chip-temps"><strong>${high}</strong><em>${low}</em></span>
    </button>`;
  }).join('');
  return `<nav class="date-rail" aria-label="选择查看日期">
    <div class="date-rail-row">${chips}</div>
    <div class="date-rail-spectrum" aria-hidden="true">
      <div class="spectrum-bar" style="background:${spectrumGradient(days)}"></div>
      <span class="spectrum-caption">逐日晴好率与日照通透连续光谱</span>
    </div>
  </nav>`;
}

// ---- 逐日卡片：当天逐小时云量曲线 -----------------------------------------

// 取综合预报 hourly 中某日全天各小时的云量与降雨（当前 API 粒度为 1 小时间隔，24 点/天）
function cloudCurve(forecast, date) {
  const h = forecast?.hourly;
  if (!h?.time) return [];
  const points = [];
  h.time.forEach((time, index) => {
    if (String(time).slice(0, 10) !== date) return;
    const num = (arr) => { const v = arr?.[index]; return v == null ? null : Number(v); };
    points.push({
      hour: Number(String(time).slice(11, 13)),
      time: String(time),
      low: num(h.cloud_cover_low),
      mid: num(h.cloud_cover_mid),
      precipitation: num(h.precipitation),
    });
  });
  return points;
}

// 当天逐小时曲线：低云/中云（左轴 %）+ 降雨柱状（高度按当天最大值归一化），固定像素宽横向滚动
function renderCloudCurve(points) {
  if (!points.length) return '<p class="cloud-curve-empty">当天逐小时云量数据暂缺。</p>';
  const STEP = 30; const H = 180;
  const PAD = { top: 14, right: 12, bottom: 26, left: 36 };
  const W = PAD.left + points.length * STEP + PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const xc = (hour) => PAD.left + (hour + 0.5) * STEP;
  const y = (v) => PAD.top + (100 - v) / 100 * plotH;
  const maxPrecip = Math.max(0, ...points.map((p) => p.precipitation ?? 0));
  const parts = [];
  [0, 25, 50, 75, 100].forEach((tick) => {
    parts.push(`<line class="cloud-grid" x1="${PAD.left}" y1="${y(tick)}" x2="${W - PAD.right}" y2="${y(tick)}" />`);
    parts.push(`<text class="cloud-axis" x="${PAD.left - 6}" y="${y(tick) + 3.5}">${tick}</text>`);
  });
  // 白天时段（08–18）浅色带
  parts.push(`<rect class="cloud-dayband" x="${PAD.left + 8 * STEP}" y="${PAD.top}" width="${10 * STEP}" height="${plotH}" />`);
  // x 轴小时刻度（每 3 小时）
  [0, 3, 6, 9, 12, 15, 18, 21].forEach((hour) => {
    parts.push(`<text class="cloud-axis" x="${xc(hour)}" y="${H - 7}" text-anchor="middle">${String(hour).padStart(2, '0')}</text>`);
  });
  // 降雨柱状（归一化到当天最大降雨，精确数值在 tooltip 中展示）
  if (maxPrecip > 0) {
    points.forEach((p) => {
      if (p.precipitation == null || p.precipitation <= 0) return;
      const barW = 11;
      const barH = Math.max(2, p.precipitation / maxPrecip * plotH);
      parts.push(`<rect class="cloud-bar" x="${(xc(p.hour) - barW / 2).toFixed(1)}" y="${(PAD.top + plotH - barH).toFixed(1)}" width="${barW}" height="${barH.toFixed(1)}" />`);
    });
  }
  // 低云/中云曲线（高云与总云量不参与逐日判断，不展示）
  [['low', 'low'], ['mid', 'mid']].forEach(([key, cls]) => {
    const seg = points.filter((p) => p[key] != null).map((p) => ({ x: xc(p.hour), y: y(p[key]) }));
    if (seg.length > 1) parts.push(`<path class="cloud-line ${cls}" d="${smoothPath(seg)}" />`);
  });
  // 不可见命中区：每小时一条透明竖条，事件委托读取 dataset（与天空剖面一致）
  points.forEach((p, i) => {
    parts.push(`<line class="cloud-hit" data-index="${i}" data-x="${xc(p.hour)}" data-time="${escapeText(p.time)}" data-hour="${p.hour}"
      data-low="${p.low ?? ''}" data-mid="${p.mid ?? ''}" data-precip="${p.precipitation == null ? '' : p.precipitation.toFixed(1)}"
      x1="${xc(p.hour)}" y1="${PAD.top}" x2="${xc(p.hour)}" y2="${PAD.top + plotH}" />`);
  });
  return `<svg class="cloud-svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="当天逐小时低云、中云与降雨量曲线（1 小时间隔，共 ${points.length} 点）">${parts.join('')}</svg>`;
}

function renderGlassSeaDetail(glassSea) {
  if (!glassSea) return '';
  const labels = { excellent: '较佳候选', possible: '可以关注', none: '暂无明显窗口', unavailable: '海况数据待补充' };
  if (!glassSea.windows?.length) {
    const note = glassSea.level === 'unavailable'
      ? 'Marine 模式当前没有覆盖到该日，不能据此判断。'
      : '当天风、浪、低中云或降水条件没有同时达到候选阈值，不影响一般海边出行判断。';
    return `<div class="glass-sea-detail ${glassSea.level}"><div class="glass-sea-head"><span>玻璃海候选</span><strong>${labels[glassSea.level]}</strong></div><p>${note}</p></div>`;
  }
  const windows = glassSea.windows.map((window) => `
    <div class="glass-sea-window ${window.level}">
      <strong>${GlassSea.hourLabel(window)}</strong><span>${labels[window.level]}</span>
      <small>有效浪高≤${window.maxWaveM.toFixed(1)} m · 风浪≤${window.maxWindWaveM.toFixed(1)} m · 涌浪≤${window.maxSwellM.toFixed(1)} m · 风≤${window.maxWindKmh} km/h</small>
    </div>`).join('');
  return `<div class="glass-sea-detail ${glassSea.level}"><div class="glass-sea-head"><span>玻璃海候选</span><strong>${labels[glassSea.level]}</strong></div><div class="glass-sea-windows">${windows}</div><p>高云不单独否决候选；近海网格无法判断现场水质、岸边浪花与瞬时涌浪，请结合临近海况和景区实况。</p></div>`;
}

function renderForecastCards(days, selectedDate, cloudCurves = {}) {
  return `<section id="sec-outlook" class="forecast-section"><div class="section-heading"><p class="section-kicker">OUTLOOK</p><h2>逐日判断</h2></div>
    <div class="forecast-list">${days.map((day, index) => {
      const [condition] = weatherMeta(day.code);
      const active = day.date === selectedDate;
      const consistency = day.assessment.ec.memberConsistency;
      return `<article class="forecast-card ${active ? 'selected' : ''}">
        <button type="button" class="forecast-summary" data-select-date="${day.date}" aria-label="查看 ${dateLabel(day.date)} 的判断">
          <div class="forecast-date"><span>${index === 0 ? '今天' : dateLabel(day.date)}</span><small>${horizonText(index)}</small></div>
          ${lottieMarkup(day.iconCodes ?? [[], [], []], 'forecast-symbol', day.assessment.finalSuitable === true, day.code)}
          <div class="forecast-condition"><strong>${probabilityWord(day.assessment.probability)}</strong><span>${condition} · ${Math.round(day.low)}°–${Math.round(day.high)}°</span></div>
          <div class="forecast-probability"><b>${Metrics.formatPercent(day.assessment.probability)}</b><small>${consistency.text}</small></div>
        </button>
        ${active ? `<div class="forecast-detail">${renderGlassSeaDetail(day.glassSea)}${cloudCurves[day.date] ? `<div class="cloud-curve-wrap"><div class="cloud-curve-head"><span>当天逐小时低云 · 中云 · 降雨量</span><small>1 小时间隔 · ${cloudCurves[day.date].length} 点 · 综合预报</small></div><div class="cloud-scroll"><div class="cloud-chart" data-cloud-chart data-date="${day.date}" tabindex="0" role="application" aria-label="当天逐小时低云、中云与降雨量图，左右方向键移动准星">${renderCloudCurve(cloudCurves[day.date])}<div class="cloud-crosshair" aria-hidden="true"></div><div class="cloud-tooltip" role="status"></div></div></div><p class="cloud-note">低云与中云按百分比（左轴），降雨量为柱状（高度按当天最大值归一化），悬停或点击查看精确数值；横向滚动查看全部时段。</p><div class="cloud-curve-legend"><span class="legend-low">低云</span><span class="legend-mid">中云</span><span class="legend-precip">降雨量</span></div></div>` : '<p class="cloud-curve-empty">当天逐小时云量数据暂缺。</p>'}</div>` : ''}
      </article>`;
    }).join('')}</div></section>`;
}

function renderMarineCards(marine, destination) {
  if (!marine || marine.error || !marine.daily?.time?.length) return '';
  const cards = marine.daily.time.map((date, index) => {
    const wave = marine.daily.wave_height_max[index];
    if (wave == null) return '';
    const state = wave < 0.5 ? '平静' : wave < 1.25 ? '轻浪' : wave < 2.5 ? '中浪' : '大浪';
    return `<div class="marine-item"><span>${dateLabel(date)}</span><strong>${state}</strong><b>${wave.toFixed(1)} m</b></div>`;
  }).join('');
  return cards ? `<section id="sec-marine" class="marine-section"><div class="section-heading"><p class="section-kicker">NEARSHORE</p><h2>近海海况</h2></div><div class="marine-list">${cards}</div><p class="section-note">海况是海洋网格模式指导，乘船、潜水与浮潜请以当天码头和景区通知为准。</p></section>` : '';
}

// ---- 朝晚霞机会（3 天） ---------------------------------------------------
// 规则结论全部来自 js/sunset.js（无 AI）。渲染层只负责排版、配色与转义。
function sunsetHex(value, fallback) {
  return /^#[0-9a-f]{6}$/i.test(String(value)) ? String(value) : fallback;
}
// 由云面主色推出一组渐变色阶（高光 / 主色 / 暗部），供 CSS 做柔光渐变与动态反光
function sunsetColorVars(value, fallback) {
  const base = sunsetHex(value, fallback);
  const rgb = [1, 3, 5].map((index) => parseInt(base.slice(index, index + 2), 16));
  const mix = (target, ratio) => rgb.map((channel, index) => Math.round(channel + (target[index] - channel) * ratio));
  const hex = (channels) => `#${channels.map((channel) => Math.max(0, Math.min(255, channel)).toString(16).padStart(2, '0')).join('')}`;
  return `--sun:${base};--sun-hi:${hex(mix([255, 255, 255], 0.46))};--sun-lo:${hex(mix([14, 8, 16], 0.5))};`;
}
function sunsetMetaOf(day, mode) {
  if (!day) return null;
  return mode === 'sunrise' ? day.sunrise : day.sunset;
}
function renderSunsetCard(day, index, mode, currentDate) {
  const event = sunsetMetaOf(day, mode);
  const other = sunsetMetaOf(day, mode === 'sunrise' ? 'sunset' : 'sunrise');
  const active = day.date === currentDate;
  const otherWord = mode === 'sunrise' ? '晚霞' : '朝霞';
  const otherLine = other && other.available ? `<span class="sunset-alt">${otherWord} ${other.score}</span>` : '';
  const dayWord = index === 0 ? '今天' : dateLabel(day.date);
  if (!event || !event.available) {
    return `<div class="sunset-card unavailable" aria-disabled="true">
      <span class="sunset-day">${dayWord}</span>
      <span class="sunset-verdict"><strong>数据待补充</strong><span>${escapeText((event && event.note) || '缺少该日的日出/日落时刻')}</span></span>
    </div>`;
  }
  return `<button type="button" class="sunset-card ${event.level}${active ? ' active' : ''}" data-select-date="${day.date}" aria-pressed="${active}" aria-label="查看 ${dateLabel(day.date)} 的 ${event.modeLabel}判断：${event.label} ${event.score} 分" style="${sunsetColorVars(event.color.hex, '#5b6373')}">
    <span class="sunset-day">${dayWord}</span>
    <span class="sunset-score"><b>${event.score}</b><small>分</small></span>
    <span class="sunset-verdict"><strong>${escapeText(event.label)}</strong><span>${escapeText(event.window.startLabel)}–${escapeText(event.window.endLabel)}</span>${otherLine}</span>
    <span class="sunset-swatch" aria-hidden="true"></span>
  </button>`;
}
function renderSunsetDetail(day, mode) {
  const event = sunsetMetaOf(day, mode);
  if (!event || !event.available) return '';
  const clearSky = event.cloudBaseKm == null;
  const elevationText = event.boundaryElevationDeg == null
    ? '—'
    : event.boundaryElevationDeg < 0 ? '地平线下' : `${event.boundaryElevationDeg.toFixed(1)}°`;
  const tile = (label, value, note, tone = '') =>
    `<div class="sunset-metric ${tone}"><span>${label}</span><strong>${value}</strong><small>${note}</small></div>`;
  return `<div class="sunset-detail">
    <div class="sunset-metrics">
      ${tile('云底高度', clearSky ? '—' : `${event.cloudBaseKm} km`, escapeText(event.cloudBaseSource))}
      ${tile('云幕距离', event.boundaryCapped ? `${event.boundaryKm} km+` : `${event.boundaryKm} km`, event.boundaryScanned ? '沿太阳方向逐点扫描' : '按总云量折算')}
      ${tile('可照距离', clearSky ? '—' : `${event.glowReachKm} km`, '低角度阳光能照到该云底的最远距离')}
      ${tile('大气通透度', `${Math.round(event.clarity * 100)}%`, `气溶胶 ${event.aod.toFixed(2)}${event.aodSource === 'CAMS' ? '（实测）' : ''}`)}
      ${tile('云幕高度角', event.boundaryCapped ? '—' : elevationText, event.boundaryCapped ? '扫描范围内无成片云' : (event.hasLocal ? '本地头顶在可照区内' : '本地头顶未被照亮'))}
      ${tile(`${event.modeLabel}时段`, `${event.window.startLabel}–${event.window.endLabel}`, `${event.mode === 'sunrise' ? '日出' : '日落'} ${event.timeLabel} · 约${event.window.durationMin}分钟`, 'sunset-time')}
    </div>
    <div class="sunset-aside">
      <div class="sunset-color">
        <span class="sunset-chip" style="${sunsetColorVars(event.color.hex, '#5b6373')}" aria-hidden="true"><i></i></span>
        <div><strong>${escapeText(event.color.name)}</strong><small>云面反射色 · ${escapeText(event.color.tone)}</small></div>
      </div>
      ${event.rain.penalty > 0 ? `<p class="sunset-rain">${escapeText(event.rain.label)} · 雨幕扣 ${event.rain.penalty} 分</p>` : ''}
    </div>
    <ul class="sunset-notes">${event.notes.map((note) => `<li>${escapeText(note)}</li>`).join('')}</ul>
  </div>`;
}
function renderSunsetSection(sunset, currentDate, mode) {
  if (typeof Sunset === 'undefined' || !sunset || !sunset.days) return '';
  const dates = Object.keys(sunset.days);
  if (!dates.length) return '';
  const activeMode = mode === 'sunrise' ? 'sunrise' : 'sunset';
  const activeWord = activeMode === 'sunrise' ? '朝霞' : '晚霞';
  const fallbackDate = dates[0];
  const currentDay = sunset.days[currentDate] || sunset.days[fallbackDate];
  const buttons = [
    { key: 'sunset', label: '晚霞' },
    { key: 'sunrise', label: '朝霞' },
  ].map((item) => `<button type="button" class="sunset-mode-btn${item.key === activeMode ? ' active' : ''}" data-sunset-mode="${item.key}" aria-pressed="${item.key === activeMode}">${item.label}</button>`).join('');
  return `
  <section id="sec-sunset" class="sunset-section" aria-label="朝晚霞机会">
    <div class="section-heading sunset-heading">
      <div><p class="section-kicker">SUNSET · SUNRISE</p><h2>${activeWord}机会</h2></div>
      <div class="sky-switch sunset-switch" role="group" aria-label="朝霞 / 晚霞切换">${buttons}</div>
    </div>
    <p class="sunset-note">最近 ${dates.length} 天，逐日给出染色时段与云面颜色。</p>
    <div class="sunset-days" role="group" aria-label="逐日${activeWord}机会">${dates.map((date, index) => renderSunsetCard(sunset.days[date], index, activeMode, currentDay.date)).join('')}</div>
    ${renderSunsetDetail(currentDay, activeMode)}
  </section>`;
}

// ---- 主入口：EC 主结论 → EC 晴好率与成员一致性 → 天空剖面 → 外部模型验证 → 逐日判断与海况 ----
// 目的地名称可能来自外部地理编码服务，统一转义后再进入模板（防 XSS）
function escapeText(text) {
  return String(text).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}
// 当前区域文案：config.js 未加载（Node 冒烟测试等无 config 环境）时回落海南默认，保证输出稳定
function regionTexts() {
  if (typeof REGION_TEXTS !== 'undefined' && CURRENT_REGION && REGION_TEXTS[CURRENT_REGION]) return REGION_TEXTS[CURRENT_REGION];
  return {
    skyNote: '海边天色重点看低云与中云，点击或悬停图表查看逐小时详情；高云仅供参考，不影响出行判断。浅色带为 08:00–18:00 白天时段。',
    seaTip: '海边天色重点看低云与中云，高云仅供参考。',
    regionNotice: '当前查看海南以外的探索地点，海况模块已按位置自动适配，出行请以当地气象台通知为准。',
  };
}
function renderWeatherApp(bundle, destination, requestedDays, selectedDate, ui = {}) {
  destination = { ...destination, name: escapeText(destination.name) };
  const forecast = bundle?.forecast;
  if (!forecast || forecast.error || !forecast.daily?.time?.length) return `<div class="error-card"><strong>暂时无法生成旅行判断</strong><p>${forecast?.error || '未返回综合预报数据，请稍后重试。'}</p></div>`;
  const dates = forecast.daily.time;
  const assessments = Metrics.buildAssessment(bundle.ensembles, bundle.deterministic, dates);
  const cloudSeries = Metrics.buildCloudSeries(bundle.deterministic['ECMWF IFS'], forecast, dates);
  const marineNearby = destination.marine && GlassSea.isNearSeaGrid(destination.lat, destination.lon, bundle.marine);
  const glassSeaDays = marineNearby ? Metrics.buildGlassSeaForecast(bundle.deterministic['ECMWF IFS'], bundle.marine, dates) : {};
  const days = dates.map((date, index) => {
    const base = dailyData(forecast, index);
    return {
      ...base,
      assessment: assessments[date],
      iconCodes: hourlyCodesFor(forecast, date),
      periodTemps: hourlyPeriodTemps(forecast, date, base.low, base.high),
      glassSea: glassSeaDays[date],
    };
  });
  const sunTimes = { sunrise: forecast.daily.sunrise || [], sunset: forecast.daily.sunset || [] };
  const tempMap = hourlyTempMap(forecast);
  const cloudCurves = Object.fromEntries(dates.map((date) => [date, cloudCurve(forecast, date)]));
  const currentDate = days.some((day) => day.date === selectedDate) ? selectedDate : days[0].date;
  const selected = days.find((day) => day.date === currentDate);
  const skyView = ui.skyView === 'forecast' ? 'forecast' : 'ec';
  const skyIndex = ui.skyIndex;
  const farNotice = requestedDays > 7 ? '<p class="notice">第 8 天及以后仅适合作趋势参考，临近出行请再次更新。</p>' : '';
  const regionNotice = destination.outOfRegion ? `<p class="notice">${regionTexts().regionNotice}</p>` : '';
  const aiAnalysis = ui.aiAnalyses && ui.aiAnalyses[currentDate];
  const aiAnimate = !!aiAnalysis && !(ui.aiSeenDates && ui.aiSeenDates.has(currentDate));
  // 朝晚霞机会：与全站同一套选点/选日逻辑，数据只取最近 3 天（js/sunset.js 内限定的 DAY_LIMIT）
  const sunset = typeof Sunset !== 'undefined' ? Sunset.build(bundle, destination, dates) : null;
  const sunsetSection = renderSunsetSection(sunset, currentDate, ui.sunsetMode);
  return `${regionNotice}${farNotice}${renderDayRail(days, currentDate)}${renderEcHero(selected, selected.assessment, destination, aiAnalysis, aiAnimate, ui.aiStatus)}${renderEcMetrics(selected.assessment)}${renderSkySection(cloudSeries, dates, skyView, skyIndex, sunTimes, tempMap)}${sunsetSection}${renderCrossModel(selected.assessment)}${renderForecastCards(days, currentDate, cloudCurves)}${renderMarineCards(marineNearby ? bundle.marine : null, destination)}`;
}
