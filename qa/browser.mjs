// Run inside ego-browser nodejs. Pass the absolute OS path printed by --browser.
// open() first exposes the actual page snapshot and task id. Run exercise() only
// after confirming the app login page and the fixture TLS certificate are usable.
import { readFile, writeFile, rename } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export async function open(manifestPath) {
  const {origin} = JSON.parse(await readFile(manifestPath, 'utf8'));
  const task = await taskSpace('TVPlayhub v1.1 isolated E2E');
  const page = task.page('p1');
  console.log({space: task.spaceId, origin});
  await page.goto(origin);
  console.log(await page.snapshot());
}

export async function exercise(manifestPath, spaceId) {
  const {origin, username, password, expectedTitle} = JSON.parse(await readFile(manifestPath, 'utf8'));
  const task = await taskSpace(spaceId);
  const page = task.page('p1');
  if (new URL(await page.url()).origin !== origin) throw Error('Unexpected page origin');
  await page.waitForSelector('input[autocomplete=username]');
  await page.fill('input[autocomplete=username]', username);
  await page.fill('input[autocomplete=current-password]', password);
  await page.click('button[type=submit]', {label:'使用验收账号登录'});
  await page.waitForSelector('input[placeholder="输入影片名称"]');
  await page.fill('input[placeholder="输入影片名称"]', 'QA星河');
  await page.press('input[placeholder="输入影片名称"]', 'Enter');
  const result = `.video-card:has-text("${expectedTitle}")`;
  await page.waitForSelector(result);
  await page.click(`text="${expectedTitle}"`, {label:'打开星河影片详情'});
  return await playAndResume(manifestPath, spaceId);
}

export async function playAndResume(manifestPath, spaceId) {
  const {origin, username, password, expectedTitle} = JSON.parse(await readFile(manifestPath, 'utf8'));
  const task = await taskSpace(spaceId);
  const page = task.page('p1');
  await page.waitForSelector('text="第2集"');
  await page.click('text="第2集"', {label:'选择本地片源第二集'});
  return observePlayer(manifestPath, spaceId);
}

export async function observePlayer(manifestPath, spaceId) {
  const {origin, username, password, expectedTitle} = JSON.parse(await readFile(manifestPath, 'utf8'));
  const page = (await taskSpace(spaceId)).page('p1');
  await page.waitForSelector('video');
  await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2, undefined, {timeout:30000});
  if (await page.evaluate(() => document.querySelector('video').paused)) {
    await page.click('.plyr__control--overlaid', {label:'播放第二集视频'});
  }
  await page.waitForFunction(() => document.querySelector('video').currentTime > 0.5);
  const before = await page.evaluate(() => document.querySelector('video').currentTime);
  // Seek the actual HTMLMediaElement, then require decoded video, time advance,
  // the second episode's HLS segment requests, and a persisted history update.
  // Reveal player controls and require a real media seek event during the drag.
  const middle = await page.evaluate(() => {const r=document.querySelector('video').getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2};});
  await page.mouse.move(middle.x,middle.y);
  await page.evaluate(()=>document.querySelector('video').pause());
  await page.hover('input[data-plyr=seek]', {label:'显示播放器时间轴'});
  await page.waitForFunction(()=>{const s=document.querySelector('input[data-plyr=seek]'),r=s.getBoundingClientRect();return document.elementFromPoint(r.x+r.width*0.65,r.y+r.height/2)===s;});
  await page.evaluate(() => {const v=document.querySelector('video'); v.addEventListener('seeked',()=>{v.dataset.qaSeekTime=String(v.currentTime);});});
  const seek = await page.evaluate(() => {const r=document.querySelector('input[data-plyr=seek]').getBoundingClientRect();return {x:r.x,y:r.y+r.height/2,w:r.width};});
  const startX = seek.x + seek.w * 0.10;
  const endX = seek.x + seek.w * 0.61;
  await page.cdp('Input.dispatchMouseEvent',{type:'mousePressed',x:startX,y:seek.y,button:'left',buttons:1,clickCount:1});
  await page.cdp('Input.dispatchMouseEvent',{type:'mouseMoved',x:endX,y:seek.y,button:'left',buttons:1});
  await page.cdp('Input.dispatchMouseEvent',{type:'mouseReleased',x:endX,y:seek.y,button:'left',buttons:0,clickCount:1});
  await page.waitForFunction(() => {const v=document.querySelector('video');return Number(v.dataset.qaSeekTime)>=16 && v.currentTime > 18 && !v.seeking && !v.error;},undefined,{timeout:12000});
  const evidence = await page.evaluate(() => {
    const v = document.querySelector('video');
    const segments = performance.getEntriesByType('resource').map(x=>new URL(x.name, location.href))
      .filter(u=>u.origin === location.origin && /^\/fixture-media\/ep2\/seg\d\d\.ts$/.test(u.pathname));
    return {after:v.currentTime, duration:v.duration, width:v.videoWidth, frames:v.getVideoPlaybackQuality().totalVideoFrames,
      mediaRequests:segments.length, episode:document.body.innerText.includes('第2集') ? '第2集' : '', protocol:location.protocol};
  });
  if (evidence.duration < 31 || !evidence.width || !evidence.frames || !evidence.mediaRequests || evidence.protocol !== new URL(origin).protocol) {
    throw Error('Missing playback evidence: '+JSON.stringify(evidence));
  }
  // Read through the canonical API only after the app's normal progress autosave.
  await page.waitForFunction(async (title) => {
    const r=await fetch('/api/me/history'); if (!r.ok) return false;
    return (await r.json()).watchHistory.some(w=>w.title===title && w.episodeName==='第2集' && w.currentTime>=17);
  }, expectedTitle, {timeout:20000, polling:800});
  const loggedOut = await page.fetch('/api/auth/logout', {method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
  if (!loggedOut.ok) throw Error('QA browser logout failed');
  await page.goto(origin+'/#/history');
  await page.waitForSelector('input[autocomplete=username]');
  await page.fill('input[autocomplete=username]', username);
  await page.fill('input[autocomplete=current-password]', password);
  await page.click('button[type=submit]',{label:'重新登录获取独立会话'});
  await page.waitForSelector('button[aria-label*="账号菜单"]');
  await page.click('text="我的历史"', {label:'打开新会话的观看历史'});
  await page.waitForSelector('.ant-list-item:has-text("QA星河-B")');
  const resume = await page.evaluate(()=>Array.from(document.querySelectorAll('.ant-list-item')).findIndex(e=>e.innerText.includes('QA星河-B')));
  if (resume < 0) throw Error('Missing saved fixture episode');
  await page.click(`.ant-list-item:nth-child(${resume + 1}) button`, {label:'从观看历史继续播放'});
  await page.waitForFunction(() => {const v=document.querySelector('video');return v?.readyState>=2 && v.currentTime>=17 && !v.ended;},undefined,{timeout:15000});
  evidence.resumed = await page.evaluate(()=>document.querySelector('video').currentTime);
  const out = join(dirname(manifestPath), 'browser-proof.json');
  await writeFile(out+'.tmp', JSON.stringify({...evidence, before}));
  await rename(out+'.tmp', out);
  console.log({...evidence, before});
}
