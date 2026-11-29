/**
 * 生成 README 用的真实截图（手机 390×844 @2x + 桌面 1280×800）。
 *
 * 为什么要有这个脚本而不是手工截：
 *  - 每次改完 UI 都能重跑一遍，图不会和代码脱节；
 *  - 用独立数据库 + 固定流程，每次截出来的内容一致（不会出现"上一局残留的比分"）。
 *
 * 用法：先起一个带 CDP 的浏览器（Edge/Chrome --remote-debugging-port=9333），然后
 *   node scripts/shots.mjs
 * 输出：assets/shots/*.png
 */

import WebSocket from 'ws';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const PORT = 3001;
const BASE = `http://127.0.0.1:${PORT}`;
const CDP = 'http://127.0.0.1:9333/json/list';
const OUT = 'assets/shots';
const MOBILE = { width: 390, height: 844, deviceScaleFactor: 2, mobile: true };
const DESKTOP = { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false };

mkdirSync(OUT, { recursive: true });

// ── 服务：独立数据目录，别碰正式库 ──
const srv = spawn(process.execPath, ['packages/server/src/index.ts'], {
  env: { ...process.env, PORT: String(PORT), DUSHI_DATA_DIR: 'D:/tmp/dushi-shots' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
srv.stderr.on('data', (d) => {
  const t = String(d);
  if (!/Warning|trace-warnings|ExperimentalWarning/.test(t)) process.stderr.write(t);
});
for (let i = 0; i < 80; i++) {
  try {
    await fetch(`${BASE}/api/me`);
    break;
  } catch {
    await sleep(200);
  }
}

// ── CDP ──
const targets = await (await fetch(CDP)).json();
const page = targets.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl, { maxPayload: 40 * 1024 * 1024 });
let id = 0;
const pending = new Map();
ws.on('message', (raw) => {
  const m = JSON.parse(String(raw));
  if (m.id && pending.has(m.id)) {
    pending.get(m.id)(m);
    pending.delete(m.id);
  }
});
await new Promise((r) => ws.once('open', r));
const send = (method, params) =>
  new Promise((res) => {
    const i = ++id;
    pending.set(i, res);
    ws.send(JSON.stringify({ id: i, method, params }));
  });
const ev = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  return r.result?.result?.value;
};
const viewport = (v) => send('Emulation.setDeviceMetricsOverride', v);
const shot = async (name) => {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${OUT}/${name}.png`, Buffer.from(r.result.data, 'base64'));
  console.log(`  → ${OUT}/${name}.png`);
};
const click = (text) =>
  ev(`(() => { const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim().includes(${JSON.stringify(text)}) && !x.disabled);
        if(!b) return 'no-btn'; b.click(); return 'ok'; })()`);
const waitFor = async (expr, ms = 15000) => {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await ev(expr)) return true;
    await sleep(150);
  }
  return false;
};

await send('Runtime.enable');
await send('Page.enable');
await viewport(MOBILE);
await send('Page.navigate', { url: `${BASE}/` });
await sleep(1500);

// ── 登录（新库，注册一个"阿良"）──
const user = '阿良';
await ev(`fetch('/api/register',{method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify({username:'${user}',password:'abcd1234'})}).then(r=>r.status)`);
await ev(`location.reload()`);
await sleep(1400);
await shot('01-lobby');

// ── 单人练习 → 引导卡三页 ──
await click('单人练习');
await sleep(2200);
if (await waitFor(`!!document.querySelector('.intro-box')`, 4000)) {
  await shot('02-intro-1');
  await click('下一页');
  await sleep(350);
  await shot('03-intro-2');
  await click('下一页');
  await sleep(350);
  await shot('04-intro-3');
  await click('开始打牌');
  await sleep(400);
}

// ── 准备开局，等轮到自己 ──
await click('准备开局');
await sleep(1800);
await waitFor(`document.body.innerText.includes('不表态') ? true : [...document.querySelectorAll('.actions button')].some(b=>!b.disabled && b.textContent.trim()==='提示')`, 20000);
if (await waitFor(`[...document.querySelectorAll('.modal-box')].some(m=>m.innerText.includes('独食者'))`, 800)) {
  await click('不表态');
  await sleep(600);
}
await waitFor(`[...document.querySelectorAll('.actions button')].some(b=>!b.disabled && b.textContent.trim()==='提示')`, 25000);
await sleep(400);

// 故意选一张"出不了"的牌，让"为什么不能出"那行字露出来
// 故意选一张"出不了"的牌：首出时挑一张不是 ♦4 的，其余情况挑最后一张
const picked = await ev(`(() => {
  const cards = [...document.querySelectorAll('.hand .pcard')];
  if (!cards.length) return 'no-card';
  const mustD4 = document.body.innerText.includes('首出必须带 ♦4');
  const target = mustD4
    ? cards.find((c) => !(c.textContent.includes('♦') && c.textContent.includes('4'))) ?? cards[0]
    : cards[cards.length - 1];
  target.click();
  return mustD4 ? 'non-d4' : 'last';
})()`);
await sleep(350);
await shot('05-table');
console.log(
  '  选牌:', picked,
  '| 提示行:', await ev(`document.querySelector('.why')?.textContent ?? '(无)'`),
  '| 出牌按钮 disabled:', await ev(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='出牌')?.disabled`),
  '| 手牌横向滚动:', await ev(`(() => { const h=document.querySelector('.hand'); return h ? h.scrollWidth > h.clientWidth : null; })()`),
);

// ── 规则抽屉 ──
await click('规则');
await sleep(400);
await shot('06-rules');
await click('知道了');
await sleep(300);

// ── 打到结算 ──
await ev(`(() => {
  if (window.__auto) clearInterval(window.__auto);
  let n = 0;
  window.__auto = setInterval(() => {
    if (n++ > 500) { clearInterval(window.__auto); return; }
    const btn = (x) => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === x && !b.disabled);
    const none = btn('不表态'); if (none) { none.click(); return; }
    if (document.body.innerText.includes('本场结束') || document.querySelector('.settle-row')) { clearInterval(window.__auto); return; }
    const hint = btn('提示');
    if (hint) {
      hint.click();
      setTimeout(() => { const play = btn('出牌'); if (play) play.click(); else { const p = btn('不出'); if (p) p.click(); } }, 70);
      return;
    }
    const p = btn('不出'); if (p) p.click();
  }, 320);
})()`);
await waitFor(`!!document.querySelector('.settle-row')`, 120000);
await sleep(1200); // 等逐行翻出的动画放完
await shot('07-settle');

// ── 桌面尺寸再来一张牌桌 ──
await viewport(DESKTOP);
await sleep(400);
// 清掉重连凭证，否则刷新会直接回到刚才那桌的结算界面
await ev(`sessionStorage.clear()`);
await send('Page.navigate', { url: `${BASE}/` });
await sleep(1800);
await click('单人练习');
await sleep(2400);
await click('准备开局');
await sleep(2600);
await shot('08-desktop-table');
await viewport(MOBILE);

console.log('\n截图完成');
ws.close();
srv.kill();
process.exit(0);
