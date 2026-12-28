// Run from the repository root with Playwright installed. No external data requests.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const origin = 'http://localhost:4899';
const dates = ['2026-06-21', '2026-06-22', '2026-06-23'];
const times = dates.flatMap(date => Array.from({length:24}, (_, h) => date + 'T' + String(h).padStart(2,'0') + ':00'));
function forecast(params) {
  const days = dates.map(() => 28);
  const fill = n => times.map(() => n);
  const hourly = { time:times, weather_code:fill(1), temperature_2m:fill(27), dew_point_2m:fill(24),
    relative_humidity_2m:fill(75), wind_speed_10m:fill(18), wind_gusts_10m:fill(25),
    cloud_cover:fill(20), cloud_cover_low:fill(10), cloud_cover_mid:fill(10), cloud_cover_high:fill(12),
    precipitation:fill(0), visibility:fill(25000), rain:fill(0), wave_height:fill(.4), wave_period:fill(5) };
  const daily = {time:dates, weather_code:[1,1,1], temperature_2m_max:days, temperature_2m_min:days,
    cloud_cover_mean:days, precipitation_sum:[0,0,0], precipitation_probability_max:[0,0,0],
    wind_speed_10m_max:days, wind_gusts_10m_max:days, wave_height_max:[.5,.5,.5],
    sunrise:dates.map(d=>d+'T06:10'), sunset:dates.map(d=>d+'T19:16')};
  return {daily, hourly, utc_offset_seconds:28800, latitude:+params.get('latitude'), longitude:+params.get('longitude'),
    current:params.has('current') ? {time:'2026-06-21T08:00',interval:900,cloud_cover:65,precipitation:3,weather_code:95} : undefined};
}

(async()=>{
  const browser = await chromium.launch({executablePath:process.env.SEAWAVE_BROWSER, args:['--enable-gpu','--force-high-performance-gpu']});
  const errors = [];
  async function load(test) {
    const p = await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:3,isMobile:true,hasTouch:true,
      timezoneId:'America/Los_Angeles',userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'});
    await p.clock.setFixedTime(new Date('2026-06-21T00:02:00Z'));
    p.setDefaultTimeout(20000);
    p.on('pageerror', e=>{ errors.push(e.message); console.error(e.message); });
    let modules=0, current=0, fetchedAfterPanel=false;
    await p.route('**/*',async route=>{
      const url=new URL(route.request().url());
      const q=url.searchParams;
      if (url.hostname.endsWith('open-meteo.com')) {
        if (q.has('current')) { current++; assert.equal(q.get('start_date'),dates[0]); }
        return route.fulfill({json:forecast(q),headers:{'Access-Control-Allow-Origin':'*'}});
      }
      if(url.origin!==origin || url.pathname.startsWith('/api/')) return route.fulfill({json:{}});
      if(url.pathname.endsWith('.mjs')) {
        modules++;
        fetchedAfterPanel=await p.locator('.ec-hero').count()===1;
        if (test==='offline' && modules===1) return route.abort();
        if (test==='race') await new Promise(r=>setTimeout(r,900));
      }
      const file=path.resolve('.'+(url.pathname==='/'?'/index.html':url.pathname));
      assert.ok(file.startsWith(process.cwd()+path.sep));
      return route.fulfill({path:file, ...(file.endsWith('.mjs') ? {contentType:'text/javascript'}:{})});
    });
    await p.goto(origin+(test==='light'?'/?sea=0':test==='main'?'/?fps=1':'/'),{waitUntil:'domcontentloaded'});
    await p.waitForSelector('.ec-hero');
    assert.equal(current,1);
    return {p, count:()=>modules, delayed:()=>fetchedAfterPanel};
  }
  try {
    const {p, count, delayed}=await load('main');
    const ready=()=>p.waitForSelector('body.sea-active #sea-layer canvas',{timeout:45000});
    await ready();
    assert.ok(delayed());
    const expectWeather = kind => p.waitForFunction(k => document.querySelector('#sea-clock').dataset.weather === k, kind);
    await expectWeather('storm');
    assert.equal(count(),1);
    assert.equal(await p.evaluate(()=>RainFX.running),false);
    for(const [name,stamp] of [['dawn','06:20'],['golden','19:06'],['night','21:00'],['auto','08:02']]) {
      await p.click('[data-scene-time="'+name+'"]');
      await p.waitForFunction(t=>document.querySelector('#sea-clock').textContent.includes(t),stamp);
      await expectWeather(name==='auto' ? 'storm' : 'sunny');
      if (name==='dawn' || name==='golden') {
        await p.waitForFunction(rising=>{
          const sun=JSON.parse(document.querySelector('#sea-clock').dataset.sun);
          return sun && sun.every(v=>v>.04 && v<.96) && (rising ? sun[0]<.5 : sun[0]>.5);
        },name==='dawn');
      }
    }
    await p.click('[data-select-date="2026-06-22"]');
    await p.waitForFunction(()=>document.querySelector('#sea-clock').textContent.includes('06/22 14:00'));
    const hour=p.locator('.sky-view-pane:not([hidden]) .sky-hit[data-index="18"]');
    await hour.dispatchEvent('click');
    await p.waitForFunction(()=>document.querySelector('#sea-clock').textContent.includes('06/21 18:00'));
    await p.click('[data-scene-time="golden"]');
    await p.waitForTimeout(1300);
    if(process.env.SEA_SHOTS) await p.screenshot({path:path.join(process.env.SEA_SHOTS,'weather-panel.png'),scale:'css'});
    await p.click('#sea-open');
    await p.waitForSelector('#sea-back');
    await p.waitForTimeout(620);
    if(process.env.SEA_SHOTS) await p.screenshot({path:path.join(process.env.SEA_SHOTS,'weather-ocean.png'),scale:'css'});
    await p.click('#sea-back');
    assert.equal(await p.locator('#sea-layer canvas').count(),1);
    await p.click('#sea-power');
    assert.equal(await p.locator('#sea-layer canvas').count(),0);
    await p.close();
    console.log('PASS panel first, clock, date, hour, sunrise/sunset, viewing and opt-out');
    for(const test of ['light','offline','race']) {
      const check=await load(test);
      const tab=check.p;
      if(test==='race') {
        if (!check.count()) await tab.waitForRequest('**/*.mjs');
        await tab.evaluate(()=>window.__WeatherSelectDest('成都',30.657,104.065));
        await tab.waitForTimeout(1200);
        assert.ok(await tab.locator('#sea-tools').isHidden());
        assert.equal(check.count(),1);
      } else if(test==='offline') {
        await tab.waitForFunction(()=>document.querySelector('#sea-clock').textContent.includes('不可用'));
        assert.ok(await tab.locator('.ec-hero').isVisible());
        await tab.click('#sea-power');
        await tab.waitForSelector('body.sea-active #sea-layer canvas');
        assert.equal(check.count(),2);
        await tab.click('#sea-power');
      } else {
        await tab.waitForTimeout(300);
        assert.equal(check.count(),0);
      }
      assert.equal(await tab.locator('#sea-layer canvas').count(),0);
      assert.ok(await tab.locator('.ec-hero').isVisible());
      await tab.close();
      console.log('PASS',test);
    }
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1});
