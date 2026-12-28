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

// Check the two visible label pairs after the background has changed the layout.
async function checkPills(page) {
  const groups = await page.evaluate(() => [
    ['#sea-clock', '#sea-open'],
    ['.verdict-badge', '.confidence-pill'],
    ['.model-summary', '.location-search-row', '.xhs-link', '.hamburger-btn'],
    ['.days-group', '.fav-add', '.fav-drawer-btn', '.query-btn'],
  ].map(group => group.map(selector => {
    const el = document.querySelector(selector);
    const rect = el.getBoundingClientRect();
    return { height:rect.height, top:rect.top, radius:getComputedStyle(el).borderRadius };
  })));
  for (const [i, group] of groups.entries()) {
    for (const item of group) {
      assert.ok(Math.abs(item.height-group[0].height)<1);
      assert.ok(Math.abs(item.top-group[0].top)<1);
      if (i<2) assert.equal(item.radius,group[0].radius);
    }
  }
}

// Read the actual RGBA8 bead pass once per geometry change, never in application code.
async function checkMask(page) {
  const result=await page.evaluate(()=>new Promise(resolve=>{
    const gl=document.querySelector('#sea-layer canvas').getContext('webgl2');
    const draw=gl.drawElementsInstanced;
    const timeout=setTimeout(()=>{gl.drawElementsInstanced=draw;resolve(null);},6000);
    gl.drawElementsInstanced=function(...args){
      draw.apply(this,args);
      const program=gl.getParameter(gl.CURRENT_PROGRAM);
      if (!program || gl.getAttribLocation(program,'bounds')<0 || gl.getAttribLocation(program,'shape')<0) return;
      gl.drawElementsInstanced=draw;
      clearTimeout(timeout);
      const [, ,w,h]=gl.getParameter(gl.VIEWPORT);
      const pixels=new Uint8Array(4*w*h);
      gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      const root=document.querySelector('#sea-layer').getBoundingClientRect();
      const boxes=Array.from(document.querySelectorAll('.site-header,.ambient-strip,#result > section,#result > nav'),el=>{
        const b=el.getBoundingClientRect();
        return {x:b.x+b.width/2,y:b.y+b.height/2,a:b.width/2,b:b.height/2,
          r:Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius)||0,b.width/2,b.height/2)};
      });
      let wet=0,leaks=0;
      for(let i=0;i<w*h;i++){
        if(!pixels[i*4+3])continue;
        wet++;
        const x=root.left+(i%w+.5)*root.width/w,y=root.bottom-(Math.floor(i/w)+.5)*root.height/h;
        if(!boxes.some(b=>Math.hypot(Math.max(0,Math.abs(x-b.x)-b.a+b.r),
          Math.max(0,Math.abs(y-b.y)-b.b+b.r))<=b.r))leaks++;
      }
      resolve({wet,leaks,dpr:devicePixelRatio,w,h});
    };
  }));
  assert.ok(result && result.wet>0);
  assert.equal(result.leaks,0);
  console.log('PASS panel bounds',result);
}

(async()=>{
  const browser = await chromium.launch({executablePath:process.env.SEAWAVE_BROWSER, args:['--enable-gpu','--force-high-performance-gpu']});
  const errors = [];
  async function load(test) {
    const desktop=test==='desktop';
    const p = await browser.newPage(desktop ? {viewport:{width:1366,height:820},deviceScaleFactor:1} : {viewport:{width:390,height:844},deviceScaleFactor:3,isMobile:true,hasTouch:true,
      timezoneId:'America/Los_Angeles',userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'});
    p.on('console',m=>{if(m.type()==='error' && /WebGL|shader|GL_INVALID/i.test(m.text())){
      errors.push(m.text().slice(0,500)); console.error(errors.at(-1));
    }});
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
    await p.goto(origin+(test==='light'?'/?sea=0':desktop?'/?fps=1&rain=1':test==='main'?'/?fps=1':'/'),{waitUntil:'domcontentloaded'});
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
    await checkPills(p);
    assert.deepEqual(await p.locator('#sea-tools button').allTextContents(),['海况模拟']);
    const drops = wet=>p.waitForFunction(on=>{
      const n=Number(document.querySelector('#sea-clock').dataset.drops);
      return on ? n>=10 && n<=240 : n===0;
    },wet);
    const shot = async name=>{
      if(process.env.SEA_SHOTS) await p.screenshot({path:path.join(process.env.SEA_SHOTS,'glass-'+name+'.png'),scale:'css'});
    };
    await drops(true);
    await p.waitForTimeout(1500);
    await shot('wet');
    await checkMask(p);
    await p.evaluate(()=>window.scrollTo({top:440,behavior:'instant'}));
    await p.waitForTimeout(600);
    await shot('scroll');
    await checkMask(p);
    assert.ok(await p.locator('.site-header.over-content').isVisible());
    await p.setViewportSize({width:844,height:390});
    await p.waitForTimeout(1100);
    await shot('landscape');
    const cdp=await p.context().newCDPSession(p);
    await cdp.send('Emulation.setDeviceMetricsOverride',{mobile:true,width:844,height:390,deviceScaleFactor:2});
    await p.waitForTimeout(500);
    await checkMask(p);
    await cdp.send('Emulation.setDeviceMetricsOverride',{mobile:true,width:390,height:844,deviceScaleFactor:3});
    await p.setViewportSize({width:390,height:844});
    await p.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));
    await p.click('#sea-open');
    await drops(false);
    await p.click('#sea-back');
    await drops(true);
    assert.equal(count(),1);
    assert.equal(await p.evaluate(()=>RainFX.running),false);
    for(const [name,stamp] of [['dawn','06:20'],['golden','19:06'],['night','21:00'],['auto','08:02']]) {
      await p.click('[data-scene-time="'+name+'"]');
      await p.waitForFunction(t=>document.querySelector('#sea-clock').textContent.includes(t),stamp);
      await expectWeather(name==='auto' ? 'storm' : 'sunny');
      if (name==='dawn') await drops(false);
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
    await p.evaluate(()=>window.__WeatherSelectDest('成都',30.657,104.065));
    assert.equal(await p.locator('#sea-layer canvas').count(),0);
    await p.close();
    console.log('PASS panel first, clock, date, hour, sunrise/sunset, viewing and opt-out');
    const desktop = (await load('desktop')).p;
    await desktop.waitForSelector('body.sea-active #sea-layer canvas');
    await checkMask(desktop);
    await checkPills(desktop);
    assert.deepEqual(await desktop.locator('#sea-tools button').allTextContents(),['海况模拟']);
    await desktop.waitForFunction(()=>Number(document.querySelector('#sea-clock').dataset.drops)>10);
    await desktop.waitForTimeout(1700);
    if(process.env.SEA_SHOTS) await desktop.screenshot({path:path.join(process.env.SEA_SHOTS,'glass-desktop.png')});
    assert.equal(await desktop.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    const lost=await desktop.evaluate(()=>{
      const gl=document.querySelector('#sea-layer canvas').getContext('webgl2');
      window.lose=gl.getExtension('WEBGL_lose_context');
      window.lose?.loseContext();
      return !!window.lose;
    });
    if(lost) {
      await desktop.waitForSelector('body:not(.sea-active) .ec-hero');
      await desktop.waitForTimeout(500);
      await desktop.evaluate(()=>window.lose.restoreContext());
      await desktop.waitForSelector('body.sea-active #sea-layer canvas');
      assert.equal(await desktop.locator('#sea-layer canvas').count(),1);
      console.log('PASS context lost and restored');
    }
    await desktop.close();
    console.log('PASS desktop rain preview');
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
        await tab.click('#sea-open');
        await tab.waitForSelector('body.sea-active #sea-layer canvas');
        assert.equal(check.count(),2);
        await tab.click('#sea-back');
        await tab.evaluate(()=>window.__WeatherSelectDest('成都',30.657,104.065));
        await tab.waitForSelector('.ec-hero');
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
