// 장면마다 화면 사진을 찍어 PNG로 남긴다. 화면을 다듬을 때 고치기 전과 뒤를 견주는 데 쓴다.
// 브라우저 실행과 개발자 도구 연결은 tools/e2e.js의 것을 그대로 쓴다.
// 사용: node tools/shots.js --out 폴더                 (index.html을 file://로 연다)
//       node tools/shots.js --out 폴더 --only room,zone-floor   (이름에 이 글자가 들어간 사진만)
//       node tools/shots.js --out 폴더 --url http://127.0.0.1:8123/
//       node tools/shots.js --out 폴더 --dpr 2       (고해상도 화면처럼 두 배로 찍는다)

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { launchBrowser, closeBrowser, Cdp, sleep, LOGICAL_W, LOGICAL_H } = require('./e2e.js');

const PROTO = path.resolve(__dirname, '..', 'secret-tidy-prototype');

function parseArgs() {
  const args = { url: pathToFileURL(path.join(PROTO, 'index.html')).href, out: null, dpr: 1, width: LOGICAL_W, height: LOGICAL_H, only: null };
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--url') args.url = argv[++i];
    else if (argv[i] === '--out') args.out = argv[++i];
    else if (argv[i] === '--dpr') args.dpr = Number(argv[++i]);
    else if (argv[i] === '--size') [args.width, args.height] = argv[++i].split('x').map(Number);
    else if (argv[i] === '--only') args.only = argv[++i].split(',');
  }
  if (!args.out) throw new Error('--out 폴더를 적어 주세요');
  return args;
}

let cdp = null;
let viewport = null;

async function page(expression) {
  const res = await cdp.send('Runtime.evaluate', {
    expression: '(async () => (' + expression + '))()',
    awaitPromise: true,
    returnByValue: true
  });
  if (res.exceptionDetails) {
    const ex = res.exceptionDetails.exception;
    throw new Error('페이지 오류: ' + (ex ? ex.description : res.exceptionDetails.text));
  }
  return res.result.value;
}

function toScreen(lx, ly) {
  const s = Math.min(viewport.w / LOGICAL_W, viewport.h / LOGICAL_H);
  return { x: (viewport.w - LOGICAL_W * s) / 2 + lx * s, y: (viewport.h - LOGICAL_H * s) / 2 + ly * s };
}

async function mouse(type, lx, ly, buttons) {
  const p = toScreen(lx, ly);
  await cdp.send('Input.dispatchMouseEvent', {
    type, x: p.x, y: p.y,
    button: type === 'mouseMoved' && !buttons ? 'none' : 'left',
    buttons,
    clickCount: type === 'mouseMoved' ? 0 : 1
  });
}

async function click(lx, ly) {
  await mouse('mouseMoved', lx, ly, 0);
  await mouse('mousePressed', lx, ly, 1);
  await mouse('mouseReleased', lx, ly, 0);
  await sleep(60);
}

async function hover(lx, ly) {
  await mouse('mouseMoved', lx, ly, 0);
}

// 고른 사진만 찍는다. 장면을 만드는 동작은 사진을 찍지 않을 때도 그대로 한다.
let shotDir = null;
let onlyNames = null;

async function shoot(name) {
  if (onlyNames && !onlyNames.some(o => name.includes(o))) return;
  await sleep(180);
  const res = await cdp.send('Page.captureScreenshot', { format: 'png' });
  const file = path.join(shotDir, name + '.png');
  fs.writeFileSync(file, Buffer.from(res.data, 'base64'));
  console.log('찍음: ' + file);
}

async function fresh() {
  await page('(Game.debugView = false, Game.reset(), true)');
  await hover(5, 5);
}

async function has(expression) {
  return page('typeof ' + expression + ' !== "undefined"');
}

async function run() {
  await fresh();
  await shoot('01-title');

  await page('(Game.goTo("opening"), true)');
  await sleep(300);
  await shoot('02-opening-caption');
  // 이름이 있는 대사(S#2의 스마트폰)까지 넘긴다.
  for (let i = 0; i < 8; i++) await click(640, 300);
  await sleep(1800);
  await shoot('03-opening-speaker');

  await page('(Game.goTo("guide"), true)');
  const pages = await page('GUIDE.pages.length');
  for (let i = 0; i < pages; i++) {
    await page('(SceneGuide.page = ' + i + ', true)');
    await shoot('04-guide-' + (i + 1));
  }

  await page('(Game.startPlay(), true)');
  await hover(5, 5);
  await shoot('05-room');
  const desk = await page('SceneRoom.zoneCenter("desk")');
  await hover(desk.x, desk.y);
  await shoot('05b-room-hover');
  await hover(5, 5);
  await page('(Game.openOverlay("confirm"), true)');
  await shoot('06-room-confirm');
  await page('(Game.closeOverlay(), true)');

  for (const zoneId of ['closet', 'desk', 'bed', 'floor']) {
    await page('(Game.goTo("zone", { zoneId: "' + zoneId + '" }), true)');
    await shoot('07-zone-' + zoneId);
  }
  await page('(Game.debugView = true, true)');
  await shoot('08-zone-floor-debug');
  await page('(Game.debugView = false, true)');

  // 책상: 메모 카드, [자세히 보기], 물건을 끄는 중
  await page('(Game.goTo("zone", { zoneId: "desk" }), true)');
  const center = async id => page('(() => { const r = Objects.rect(Objects.get("' + id + '")); return { x: r.x + r.w / 2, y: r.y + r.h / 2 }; })()');
  const mug = await center('i11');
  await click(mug.x, mug.y);
  await hover(5, 300);
  await shoot('09-memo');
  const detail = await page('UI.MEMO_DETAIL_BUTTON');
  await click(detail.x + 20, detail.y + 20);
  await hover(5, 300);
  await shoot('10-memo-detail');
  const pen = await center('i12');
  const spot = await center('desk_hide');
  await mouse('mouseMoved', pen.x, pen.y, 0);
  await mouse('mousePressed', pen.x, pen.y, 1);
  for (let k = 1; k <= 8; k++) await mouse('mouseMoved', pen.x + (spot.x - pen.x) * k / 8, pen.y + (spot.y - pen.y) * k / 8, 1);
  await shoot('11-drag-over-spot');
  await mouse('mouseReleased', pen.x, pen.y, 0);
  await page('(Pointer.reset(), SceneZone.drag = null, true)');

  // 숨긴 물건 목록(ALLOW_UNHIDE), 반쯤 닦은 얼룩, 한 번 쓴 이불
  await page('(GameState.hide("i09", "desk"), GameState.hide("i13", "desk"), GameState.cleaning.c12.wiped = 600, CONFIG.ALLOW_UNHIDE = true, Game.openOverlay("hiddenList", { zoneId: "desk", spotName: "책상 서랍" }), true)');
  await hover(5, 300);
  await shoot('12-hidden-list');
  await page('(Game.closeOverlay(), CONFIG.ALLOW_UNHIDE = false, true)');
  await shoot('13-stain-half');
  await page('(GameState.cleaning.c11.strokes = 1, Game.goTo("zone", { zoneId: "bed" }), true)');
  await shoot('14-blanket-one-stroke');

  // 회상, 사진 다시 보기
  await page('(Game.goTo("zone", { zoneId: "closet" }), true)');
  const p1 = await center('p1');
  await click(p1.x, p1.y);
  await sleep(1500);
  await shoot('15-flashback');
  await page('(Game.closeOverlay(), GameState.seePhoto("p1"), true)');
  await click(p1.x, p1.y);
  await shoot('16-photo-view');
  await page('(Game.closeOverlay(), true)');

  // 전화: 지문, 선택지, 마지막 대답
  await page('(Game.openOverlay("call", { callId: "call1" }), true)');
  await shoot('17-call-talk');
  await page('(OverlayCall.phase = "choose", true)');
  await hover(640, 200);
  await shoot('18-call-choose');
  await page('(OverlayCall.choice = CALLS[0].choices[0], OverlayCall.phase = "reply", OverlayCall.index = 1, true)');
  await shoot('19-call-end');
  await page('(Game.closeOverlay(), true)');

  // 고양이: 책상에 배치하고 근접 컷에서 내 물건 옆에 있는 모습
  await page('(GameState.placeCat("desk"), Game.goTo("room"), true)');
  await hover(5, 5);
  await shoot('05c-room-cat-placed');
  await page('(Game.goTo("zone", { zoneId: "floor" }), GameState.placeCat("floor"), true)');
  await shoot('07b-zone-floor-cat');

  // 아무것도 하지 않고 시간이 다 된 경우(bad1)
  await page('(Game.goTo("room"), GameTimer.remaining = 0, true)');
  await sleep(200);
  await shoot('20-ending-card');
  await click(640, 360);
  await shoot('21-ending-first-line');
  await click(640, 360);
  await shoot('22-ending-second-line');
  await page('(Game.goTo("result", { result: SceneEnding.result, endingId: SceneEnding.ending.id }), true)');
  await shoot('23-result');

  // 디버그 표시: 방 전체와 근접 컷
  await fresh();
  await page('(Game.startPlay(), GameState.hide("i01", "closet"), GameState.placeCat("closet"), Game.debugView = true, true)');
  await shoot('24-room-debug');
  await page('(Game.goTo("zone", { zoneId: "closet" }), true)');
  await shoot('25-zone-debug');
  await page('(Game.debugView = false, true)');

  // 기록이 찬 결과 화면: H, C, V 뒤에 mine 하나를 숨기고 일찍 끝냄
  await page('(GameState.debugHideAllEx(), GameState.debugCleanAll(CONFIG), GameState.debugSeeCurrentPhotos(), GameState.hide("i02", "closet"), GameState.stats.memoOpens = 23, GameState.stats.memoOpenSec = 81.4, GameState.stats.detailClicks = 9, GameState.stats.flashbackSec = 40.2, GameState.stats.callSec = 31.5, GameState.calls.call1 = { started: true, choice: "A" }, GameState.calls.call2 = { started: true, choice: "C" }, Game.finish(true), true)');
  await shoot('26-ending-special-card');
  await page('(Game.goTo("result", { result: SceneEnding.result, endingId: SceneEnding.ending.id }), true)');
  await shoot('27-result-full');
}

async function main() {
  const args = parseArgs();
  fs.mkdirSync(args.out, { recursive: true });
  shotDir = args.out;
  onlyNames = args.only;
  const browser = await launchBrowser(args.url, 'chrome');
  try {
    cdp = new Cdp(browser.pageWs);
    await cdp.open();
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    viewport = { w: args.width, h: args.height };
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: args.width, height: args.height, deviceScaleFactor: args.dpr, mobile: false });
    let ready = false;
    for (let tries = 0; tries < 100 && !ready; tries++) {
      try {
        ready = await page('typeof Game !== "undefined" && Game.scene !== null && frameCount > 5');
      } catch (e) {
        ready = false;
      }
      if (!ready) await sleep(100);
    }
    if (!ready) throw new Error('페이지가 그리기를 시작하지 않았다');
    await run();
    if (cdp.errors.length) console.log('페이지 오류: ' + cdp.errors.slice(0, 3).join(' | '));
  } finally {
    if (cdp) cdp.close();
    await closeBrowser(browser);
  }
}

main().catch(e => {
  console.error(e);
  process.exit(2);
});
