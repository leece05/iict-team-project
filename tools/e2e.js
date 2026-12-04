// 프로토타입을 헤드리스 크롬(없으면 엣지)으로 열고, 실제 마우스와 키 입력을 보내 작업 단계별 확인 항목을 검사한다.
// 기본은 index.html을 file://로 연다. Live Server와 같은 http:// 경로는 --url로 준다.
// 사용: node tools/e2e.js                (모든 단계)
//       node tools/e2e.js --stage 1,2    (고른 단계만)
//       node tools/e2e.js --url http://127.0.0.1:8123/
//       node tools/e2e.js --browser edge (엣지로 검사)
// 외부 라이브러리 없이 Node 내장 WebSocket으로 크롬 개발자 도구 프로토콜(CDP)에 붙는다.
// 결과는 단계마다 PASS와 FAIL 줄, 마지막에 요약 한 줄을 낸다.

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..');
const PROTO = path.join(ROOT, 'secret-tidy-prototype');
const LOGICAL_W = 1280;
const LOGICAL_H = 720;

function parseArgs() {
  const args = { url: pathToFileURL(path.join(PROTO, 'index.html')).href, stages: null, browser: 'chrome' };
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--url') args.url = argv[++i];
    else if (argv[i] === '--stage') args.stages = argv[++i].split(',').map(Number);
    else if (argv[i] === '--browser') args.browser = argv[++i];
  }
  return args;
}

function findBrowser(name) {
  const chrome = [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Google/Chrome/Application/chrome.exe'),
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  ];
  const edge = [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
  ];
  const candidates = name === 'edge' ? edge : chrome.concat(edge);
  const found = candidates.find(p => p && fs.existsSync(p));
  if (!found) throw new Error((name === 'edge' ? '엣지' : '크롬이나 엣지') + '를 찾지 못했다');
  return found;
}

// ---------- 브라우저 실행과 CDP 연결 ----------

async function launchBrowser(url, browserName) {
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'secret-tidy-e2e-'));
  const exe = findBrowser(browserName);
  console.log('브라우저: ' + exe);
  const proc = spawn(exe, [
    '--headless=new',
    '--remote-debugging-port=0',
    '--user-data-dir=' + userDir,
    '--window-size=' + LOGICAL_W + ',' + LOGICAL_H,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
    url
  ], { stdio: 'ignore' });

  // 엣지 실행기는 진짜 브라우저를 따로 띄우고 바로 끝나므로, 표준 출력 대신
  // 프로필 폴더에 생기는 DevToolsActivePort 파일(첫 줄 포트, 둘째 줄 브라우저 주소)로 연결할 곳을 찾는다.
  const portFile = path.join(userDir, 'DevToolsActivePort');
  let port = null;
  let browserPath = null;
  for (let tries = 0; tries < 150 && !port; tries++) {
    if (fs.existsSync(portFile)) {
      const [p, wsPath] = fs.readFileSync(portFile, 'utf8').split('\n');
      if (p && wsPath) {
        port = p.trim();
        browserPath = wsPath.trim();
      }
    }
    if (!port) await sleep(100);
  }
  if (!port) throw new Error('브라우저가 개발자 도구 포트를 열지 않았다');

  let pageWs = null;
  for (let tries = 0; tries < 50 && !pageWs; tries++) {
    const list = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    const target = list.find(t => t.type === 'page');
    if (target) pageWs = target.webSocketDebuggerUrl;
    else await sleep(100);
  }
  if (!pageWs) throw new Error('페이지 대상을 찾지 못했다');
  return { proc, userDir, pageWs, browserWs: 'ws://127.0.0.1:' + port + browserPath };
}

// 브라우저를 개발자 도구 명령으로 닫는다. 실행기 프로세스만 끝내면 엣지 본체가 남기 때문이다.
async function closeBrowser(browser) {
  try {
    const b = new Cdp(browser.browserWs);
    await b.open();
    b.send('Browser.close').catch(() => {});
    await sleep(500);
    b.close();
  } catch (e) {
    // 이미 닫혔으면 할 일이 없다.
  }
  browser.proc.kill();
  for (let tries = 0; tries < 10; tries++) {
    try {
      fs.rmSync(browser.userDir, { recursive: true, force: true });
      return;
    } catch (e) {
      await sleep(300);
    }
  }
}

class Cdp {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.nextId = 1;
    this.pending = new Map();
    this.errors = [];
    this.ws.onmessage = ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        this.errors.push(msg.params.exceptionDetails.exception
          ? msg.params.exceptionDetails.exception.description
          : msg.params.exceptionDetails.text);
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        this.errors.push(msg.params.args.map(a => a.value || a.description).join(' '));
      }
    };
  }

  open() {
    return new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = reject;
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }

  close() {
    this.ws.close();
  }
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// ---------- 페이지 조작 도구 ----------

let cdp = null;
let viewport = { w: LOGICAL_W, h: LOGICAL_H };

// 페이지 안에서 식을 계산해 값을 돌려받는다. 식 안에서 await를 쓸 수 있다.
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

// dpr은 화면 배율이다. 2면 고해상도(레티나) 화면처럼 캔버스 픽셀이 두 배가 된다.
async function setViewport(w, h, dpr = 1) {
  viewport = { w, h };
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: dpr, mobile: false });
  await sleep(250);
}

// 논리 좌표를 화면 좌표로 바꾼다. 게임 코드의 View를 쓰지 않고 창 크기에서 따로 계산해,
// 확대와 축소 계산이 어긋나면 클릭이 빗나가도록 한다.
function toScreen(lx, ly) {
  const s = Math.min(viewport.w / LOGICAL_W, viewport.h / LOGICAL_H);
  const ox = (viewport.w - LOGICAL_W * s) / 2;
  const oy = (viewport.h - LOGICAL_H * s) / 2;
  return { x: ox + lx * s, y: oy + ly * s };
}

async function mouse(type, lx, ly, buttons) {
  const p = toScreen(lx, ly);
  await cdp.send('Input.dispatchMouseEvent', {
    type,
    x: p.x,
    y: p.y,
    button: type === 'mouseMoved' && !buttons ? 'none' : 'left',
    buttons,
    clickCount: type === 'mouseMoved' ? 0 : 1
  });
}

async function click(lx, ly) {
  await mouse('mouseMoved', lx, ly, 0);
  await mouse('mousePressed', lx, ly, 1);
  await mouse('mouseReleased', lx, ly, 0);
  await sleep(40);
}

async function clickRect(r) {
  await click(r.x + r.w / 2, r.y + r.h / 2);
}

// points: [[x, y], ...] 첫 점에서 누르고 마지막 점에서 뗀다. 점 사이를 steps개로 잘게 나눠 움직인다.
async function drag(points, steps = 8) {
  const [sx, sy] = points[0];
  await mouse('mouseMoved', sx, sy, 0);
  await mouse('mousePressed', sx, sy, 1);
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1];
    const [bx, by] = points[i];
    for (let k = 1; k <= steps; k++) {
      await mouse('mouseMoved', ax + (bx - ax) * k / steps, ay + (by - ay) * k / steps, 1);
    }
  }
  const [ex, ey] = points[points.length - 1];
  await mouse('mouseReleased', ex, ey, 0);
  await sleep(40);
}

// 디버그 키. 한글 입력 상태와 상관없이 자판 위치(code)로 보낸다.
const KEYS = {
  D: ['KeyD', 'd', 68], P: ['KeyP', 'p', 80], N: ['KeyN', 'n', 78], R: ['KeyR', 'r', 82],
  H: ['KeyH', 'h', 72], C: ['KeyC', 'c', 67], V: ['KeyV', 'v', 86], E: ['KeyE', 'e', 69],
  '[': ['BracketLeft', '[', 219], ']': ['BracketRight', ']', 221]
};

async function press(name) {
  const [code, keyText, vk] = KEYS[name];
  await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', code, key: keyText, windowsVirtualKeyCode: vk });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', code, key: keyText, windowsVirtualKeyCode: vk });
  await sleep(40);
}

async function scene() {
  return page('Game.sceneName');
}

async function waitFor(expression, timeoutMs = 5000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await page(expression)) return true;
    await sleep(50);
  }
  return false;
}

// 상태를 처음으로 되돌리고 디버그 키 N으로 바로 플레이를 시작한다.
async function startPlay() {
  await page('(Game.reset(), true)');
  await press('N');
}

// 방 전체에서 구역의 이름표 가운데를 누른다. 사람이 구역을 누를 때 가장 먼저 누르는 곳이다.
async function enterZone(zoneId) {
  const c = await page('SceneRoom.zoneCenter("' + zoneId + '")');
  await click(c.x, c.y);
}

async function backToRoom() {
  await clickRect(await page('UI.BACK_BUTTON'));
}

async function objRect(id) {
  return page('Objects.rect(Objects.get("' + id + '"))');
}

async function objCenter(id) {
  const r = await objRect(id);
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
}

// 물건 id를 눌러 to(물건 id나 {x, y})까지 끌고 가서 놓는다.
async function dragTo(id, to, steps = 6) {
  const a = await objCenter(id);
  const b = typeof to === 'string' ? await objCenter(to) : to;
  await drag([[a.x, a.y], [b.x, b.y]], steps);
}

// 논리 좌표 사각형 안에서 세 색 값의 합이 limit보다 작은 화소 수. 글자가 그려졌는지 볼 때 쓴다.
async function darkPixels(r, limit = 300) {
  await sleep(80);
  return page('(() => { const d = pixelDensity(); const x = Math.round((View.ox + ' + r.x + ' * View.s) * d); const y = Math.round((View.oy + ' + r.y + ' * View.s) * d); const w = Math.round(' + r.w + ' * View.s * d); const h = Math.round(' + r.h + ' * View.s * d); const px = drawingContext.getImageData(x, y, w, h).data; let n = 0; for (let i = 0; i < px.length; i += 4) if (px[i] + px[i + 1] + px[i + 2] < ' + limit + ') n++; return n; })()');
}

// 논리 좌표 한 점의 화소 색 [r, g, b]
async function pixelAt(lx, ly) {
  await sleep(80);
  return page('(() => { const d = pixelDensity(); const p = drawingContext.getImageData(Math.round((View.ox + ' + lx + ' * View.s) * d), Math.round((View.oy + ' + ly + ' * View.s) * d), 1, 1).data; return [p[0], p[1], p[2]]; })()');
}

// ---------- 결과 기록 ----------

const results = [];

function check(stage, name, ok, detail = '') {
  results.push({ stage, name, ok: !!ok, detail });
  const mark = ok ? 'PASS' : 'FAIL';
  const label = stage === 0 ? '[공통]' : '[' + stage + '단계]';
  console.log(label + ' ' + mark + ' ' + name + (detail ? '  (' + detail + ')' : ''));
}

// ---------- 단계별 시나리오 ----------

const STAGES = {
  // 1단계 뼈대: 장면 흐름, 타이머, 디버그 키 N P [ ] R, 창 크기 바꾸기
  1: async () => {
    await page('(Game.reset(), true)');
    check(1, '시작 화면에서 시작한다', (await scene()) === 'title');
    await clickRect(await page('SceneTitle.START_BUTTON'));
    check(1, '[시작]을 누르면 오프닝으로 간다', (await scene()) === 'opening');

    const total = await page('STORY.reduce((n, s) => n + s.lines.length, 0)');
    const seen = new Set();
    for (let guard = 0; guard < 300 && (await scene()) === 'opening'; guard++) {
      seen.add(await page('SceneOpening.index'));
      await click(640, 300);
    }
    check(1, '오프닝에 STORY의 모든 줄이 한 번씩 나온다', seen.size === total, seen.size + '/' + total + '줄');
    check(1, '마지막 줄 다음 클릭은 게임 방법 안내로 간다', (await scene()) === 'guide');

    const r0 = await page('GameTimer.remaining');
    await sleep(600);
    check(1, '안내를 닫기 전에는 타이머가 줄지 않는다',
      !(await page('GameTimer.running')) && (await page('GameTimer.remaining')) === r0 && r0 === 300, '남은 ' + r0 + '초');

    const pages = await page('GUIDE.pages.length');
    for (let i = 0; i < pages - 1; i++) await click(640, 360);
    check(1, '안내를 클릭으로 넘겨 마지막 페이지에 닿는다', (await page('SceneGuide.page')) === pages - 1);
    await click(640, 360);
    check(1, '마지막 페이지에서는 빈 곳을 눌러도 타이머가 켜지지 않는다',
      (await scene()) === 'guide' && !(await page('GameTimer.running')));
    await clickRect(await page('SceneGuide.nextButton()'));
    check(1, '마지막 페이지의 [시작]은 타이머를 켜고 방 전체로 간다',
      (await scene()) === 'room' && (await page('GameTimer.running')));

    const t1 = await page('GameTimer.remaining');
    const wall1 = Date.now();
    await enterZone('desk');
    const inZone = (await scene()) === 'zone' && (await page('SceneZone.zoneId')) === 'desk';
    await sleep(700);
    await backToRoom();
    const back = (await scene()) === 'room';
    await sleep(500);
    const t2 = await page('GameTimer.remaining');
    const wall = (Date.now() - wall1) / 1000;
    check(1, '구역을 누르면 근접 컷, [방 전체로]를 누르면 방 전체로 간다', inZone && back);
    check(1, '장면을 오가도 타이머가 실제 흐른 시간만큼 준다', Math.abs((t1 - t2) - wall) < 0.35,
      '타이머 ' + (t1 - t2).toFixed(2) + '초, 실제 ' + wall.toFixed(2) + '초');

    await press('P');
    const p1 = await page('GameTimer.remaining');
    await sleep(500);
    const p2 = await page('GameTimer.remaining');
    const paused = await page('GameTimer.paused');
    await press('P');
    await sleep(300);
    const p3 = await page('GameTimer.remaining');
    check(1, 'P를 누르면 타이머가 멈추고, 다시 누르면 흐른다', paused && p1 === p2 && p3 < p2);

    const k1 = await page('GameTimer.remaining');
    await press(']');
    const k2 = await page('GameTimer.remaining');
    await press('[');
    await press('[');
    const k3 = await page('GameTimer.remaining');
    check(1, '] 는 30초를 더하고 [ 는 30초를 뺀다', Math.abs(k2 - k1 - 30) < 0.3 && Math.abs(k2 - k3 - 60) < 0.3);

    await enterZone('bed');
    for (let i = 0; i < 12; i++) await press('[');
    await waitFor('Game.sceneName === "ending"', 2000);
    check(1, '0초가 되면 근접 컷에서도 엔딩으로 가고, 일찍 끝냄으로 적지 않는다',
      (await scene()) === 'ending' && (await page('GameState.end.early === false && GameState.end.remainingSec === 0')));

    await press('R');
    check(1, 'R은 시작 화면으로 돌아가고 타이머를 처음으로 되돌린다',
      (await scene()) === 'title' && (await page('GameTimer.remaining')) === 300 && !(await page('GameTimer.running')));
    await press('N');
    check(1, 'N은 오프닝과 안내를 건너뛰고 바로 플레이를 시작한다', (await scene()) === 'room' && (await page('GameTimer.running')));

    await page('(Game.reset(), true)');
    await clickRect(await page('SceneTitle.START_BUTTON'));
    await clickRect(await page('SceneOpening.SKIP_BUTTON'));
    const skipped = (await scene()) === 'guide';
    await clickRect(await page('SceneGuide.SKIP_BUTTON'));
    check(1, '오프닝의 [건너뛰기]는 안내로, 안내의 [건너뛰기]는 타이머를 켜고 방 전체로 간다',
      skipped && (await scene()) === 'room' && (await page('GameTimer.running')));

    await clickRect(await page('SceneRoom.READY_BUTTON'));
    const opened = (await page('Game.overlayName')) === 'confirm';
    const tc1 = await page('GameTimer.remaining');
    await sleep(400);
    const tc2 = await page('GameTimer.remaining');
    await clickRect(await page('OverlayConfirm.NO_BUTTON'));
    const closed = (await page('Game.overlayName')) === null && (await scene()) === 'room';
    await clickRect(await page('SceneRoom.READY_BUTTON'));
    await clickRect(await page('OverlayConfirm.YES_BUTTON'));
    check(1, '[준비 완료] 확인 창: 떠 있는 동안 타이머가 흐르고, 취소하면 닫히고, 확인하면 일찍 끝냄으로 엔딩에 간다',
      opened && tc2 < tc1 && closed && (await scene()) === 'ending' && (await page('GameState.end.early === true')));

    await click(640, 360);
    const lineCount = await page('SceneEnding.lines.length');
    for (let i = 0; i < lineCount; i++) await click(640, 360);
    check(1, '엔딩 제목 화면과 대사를 넘기면 결과 화면이 나온다', (await scene()) === 'result');
    await clickRect(await page('SceneResult.RETRY_BUTTON'));
    check(1, '[다시 하기]는 시작 화면으로 가고 타이머를 처음으로 되돌린다',
      (await scene()) === 'title' && (await page('GameTimer.remaining')) === 300);

    for (const [w, h] of [[1000, 800], [1600, 700], [800, 450], [1280, 720]]) {
      await setViewport(w, h);
      await startPlay();
      const view = await page('[View.s, View.ox, View.oy]');
      const s = Math.min(w / 1280, h / 720);
      await enterZone('closet');
      const entered = (await scene()) === 'zone' && (await page('SceneZone.zoneId')) === 'closet';
      // [방 전체로] 버튼의 모서리 바로 안쪽과 바로 바깥을 눌러, 확대와 축소 뒤에도 판정 경계가 그림과 맞는지 본다.
      const b = await page('UI.BACK_BUTTON');
      await click(b.x + b.w + 3, b.y + b.h + 3);
      const outside = (await scene()) === 'zone';
      await click(b.x + b.w - 3, b.y + b.h - 3);
      const inside = (await scene()) === 'room';
      check(1, '창 ' + w + '×' + h + '에서 비율을 유지하고 클릭 판정이 어긋나지 않는다',
        Math.abs(view[0] - s) < 1e-6 && entered && outside && inside,
        '배율 ' + view[0].toFixed(3) + ', 여백 ' + view[1].toFixed(0) + ',' + view[2].toFixed(0));
    }
  },

  // 2단계 물건과 메모: 개수, 겹침, 이름 두 줄, 클릭과 드래그 구분, 메모 카드
  2: async () => {
    await startPlay();
    const counts = await page('(() => { const out = {}; for (const z of ["closet", "desk", "bed", "floor"]) { const l = Objects.inZone(z); out[z] = [l.filter(o => o.type === "item").length, l.filter(o => o.type === "photo").length]; } return out; })()');
    check(2, '근접 컷의 판정 물건이 옷장 7, 책상 8, 침대 6, 바닥 9개다',
      counts.closet[0] === 7 && counts.desk[0] === 8 && counts.bed[0] === 6 && counts.floor[0] === 9, JSON.stringify(counts));
    check(2, '근접 컷의 사진이 옷장 1, 책상 2, 침대 1, 바닥 2장이다',
      counts.closet[1] === 1 && counts.desk[1] === 2 && counts.bed[1] === 1 && counts.floor[1] === 2);

    const layout = await page(`(() => {
      const bad = [];
      const hud = [UI.PLACE_BOX, UI.BACK_BUTTON, UI.TIMER_BOX, UI.MEMO_CARD].map(r => [Iso.rectPoly(r)]);
      for (const z of ["closet", "desk", "bed", "floor"]) {
        const l = Objects.inZone(z);
        const ol = l.map(o => Objects.outline(o));
        for (let i = 0; i < l.length; i++) {
          const a = Iso.bbox(ol[i]);
          if (a.y < 90 || a.y + a.h > 550 || a.x < 0 || a.x + a.w > 1280) bad.push(l[i].id + " 자리 밖");
          if (hud.some(h => Iso.outlineGap(ol[i], h) < 0)) bad.push(l[i].id + " HUD나 메모 카드");
          for (let j = i + 1; j < l.length; j++) if (Iso.outlineGap(ol[i], ol[j]) < 0) bad.push(l[i].id + "/" + l[j].id);
        }
      }
      return bad;
    })()`);
    check(2, '어떤 물건의 윤곽도 서로 겹치거나 HUD, 메모 카드 자리에 걸치지 않는다', layout.length === 0, layout.slice(0, 5).join(', '));

    const labels = await page(`(() => {
      const bad = [];
      let maxLines = 0;
      for (const z of ["closet", "desk", "bed", "floor"]) {
        for (const o of Objects.inZone(z)) {
          if (o.type === "spot") continue;
          const inner = Objects.tagRect(o);
          push();
          textStyle(o.type === "item" || o.type === "stain" ? BOLD : NORMAL);
          const fit = UI.fitBoxLabel(SceneZone.label(o), inner);
          textSize(fit.size);
          const widest = Math.max(...fit.lines.map(l => textWidth(l)));
          pop();
          maxLines = Math.max(maxLines, fit.lines.length);
          if (fit.size < 14 || fit.lines.length > 2 || widest > inner.w - 16 || fit.lines.length * fit.size * UI.LABEL_LEADING > inner.h - 4) bad.push(o.id + " " + fit.size + "px " + fit.lines.join("/"));
        }
      }
      return { bad, maxLines };
    })()`);
    check(2, '모든 물건의 이름이 이름표 안에 14px 이상, 두 줄 이내로 들어간다', labels.bad.length === 0,
      labels.bad.length ? labels.bad.slice(0, 4).join(', ') : '가장 긴 이름 ' + labels.maxLines + '줄');

    // 메모 카드 자리에는 가구 다리가 걸칠 수 있어서, 글자 화소가 늘었는지와 함께 카드 오른쪽 아래 모서리(글자가 없는 곳)가
    // 카드 색으로 바뀌었는지 본다.
    await enterZone('desk');
    const memoArea = await page('UI.MEMO_CARD');
    const memoColor = await page('UI.COLOR.memo');
    const corner = [memoArea.x + memoArea.w - 20, memoArea.y + memoArea.h - 12];
    const isMemo = px => px.every((v, i) => Math.abs(v - memoColor[i]) <= 2);
    const before = await darkPixels(memoArea);
    const cornerBefore = await pixelAt(...corner);
    const mug = await objCenter('i11');
    await click(mug.x, mug.y);
    const opened = await page('SceneZone.memo && SceneZone.memo.id === "i11" && !SceneZone.memo.detailed');
    const after = await darkPixels(memoArea);
    const cornerAfter = await pixelAt(...corner);
    check(2, '판정 물건을 클릭하면 화면 아래에 메모 카드가 열린다',
      opened && !isMemo(cornerBefore) && isMemo(cornerAfter) && after > before + 300, '글자 화소 ' + before + ' → ' + after);

    // 7px만 움직이고 떼면 클릭, 9px을 넘게 움직이면 드래그다.
    const note = await objCenter('i09');
    await drag([[note.x, note.y], [note.x + 7, note.y]], 3);
    const shortIsClick = await page('SceneZone.memo && SceneZone.memo.id === "i09" && GameState.stats.memoOpens === 2');
    check(2, '8px보다 덜 움직이고 떼면 클릭이라 다른 물건의 카드로 바뀐다', shortIsClick);

    await mouse('mouseMoved', note.x, note.y, 0);
    await mouse('mousePressed', note.x, note.y, 1);
    await mouse('mouseMoved', note.x + 7, note.y, 1);
    const stillPressed = await page('Pointer.state === "pressed" && SceneZone.drag === null');
    await mouse('mouseMoved', note.x + 9, note.y, 1);
    const dragging = await page('Pointer.state === "dragging" && SceneZone.drag && SceneZone.drag.obj.id === "i09" && SceneZone.memo === null');
    const back = await page('UI.BACK_BUTTON');
    for (let k = 1; k <= 6; k++) await mouse('mouseMoved', note.x + (back.x + 40 - note.x) * k / 6, note.y + (back.y + 20 - note.y) * k / 6, 1);
    await mouse('mouseReleased', back.x + 40, back.y + 20, 0);
    await sleep(60);
    const r09 = await objRect('i09');
    const base = await page('Objects.get("i09").base');
    check(2, '8px 이상 움직이면 드래그가 시작되고 메모 카드가 닫힌다', stillPressed && dragging);
    check(2, '드래그하는 동안에는 버튼이 반응하지 않고, 놓을 곳이 아니면 제자리로 돌아간다',
      (await scene()) === 'zone' && (await page('SceneZone.drag === null && !GameState.isHidden("i09")')) && r09.x === base.x && r09.y === base.y);

    await click(mug.x, mug.y);
    const detailBtn = await page('UI.MEMO_DETAIL_BUTTON');
    const detailBefore = await darkPixels({ x: 64, y: 650, w: 1100, h: 40 }, 600);
    await clickRect(detailBtn);
    const detailAfter = await darkPixels({ x: 64, y: 650, w: 1100, h: 40 }, 600);
    check(2, '[자세히 보기]를 누르면 memo2가 이어서 나오고 횟수가 기록된다',
      (await page('SceneZone.memo.detailed === true && GameState.stats.detailClicks === 1')) && detailAfter > detailBefore,
      '아래 줄 글자 화소 ' + detailBefore + ' → ' + detailAfter);

    await sleep(600);
    const openSec = await page('GameState.stats.memoOpenSec');
    check(2, '메모 카드가 열려 있던 시간이 쌓인다', openSec > 0.5, openSec.toFixed(2) + '초');

    const emptyHere = await page('Objects.at("desk", { x: 640, y: 500 }) === null && !UI.inRect({ x: 640, y: 500 }, UI.MEMO_CARD)');
    await click(640, 500);
    check(2, '빈 곳을 클릭하면 카드가 닫힌다', emptyHere && (await page('SceneZone.memo === null')));
    const trash = await objCenter('c02');
    await click(trash.x, trash.y);
    check(2, '쓰레기는 클릭해도 메모 카드가 없다', await page('SceneZone.memo === null'));
    await dragTo('c02', { x: 640, y: 500 });
    const trashBack = await objRect('c02');
    const trashBase = await page('Objects.get("c02").base');
    check(2, '쓰레기도 끌 수 있고, 빈 곳에 놓으면 제자리로 돌아간다', trashBack.x === trashBase.x && trashBack.y === trashBase.y);
    const photo = await objCenter('p2');
    await mouse('mouseMoved', photo.x, photo.y, 0);
    await mouse('mousePressed', photo.x, photo.y, 1);
    await mouse('mouseMoved', photo.x + 60, photo.y + 40, 1);
    const photoHeld = await page('SceneZone.drag !== null');
    await mouse('mouseReleased', photo.x + 60, photo.y + 40, 0);
    await sleep(40);
    check(2, '사진은 끌어도 옮겨지지 않는다', !photoHeld);
  },

  // 3단계 숨기기와 청소: 놓는 곳 판정, 이불, 얼룩, 숨긴 개수, ALLOW_UNHIDE
  3: async () => {
    await startPlay();
    await enterZone('desk');
    const base = id => page('Objects.get("' + id + '").base');
    const atBase = async id => {
      const r = await objRect(id);
      const b = await base(id);
      return r.x === b.x && r.y === b.y;
    };

    await dragTo('i09', 'desk_hide');
    await dragTo('i11', 'desk_hide');
    const hidden = await page('GameState.items.i09.hiddenIn === "desk" && GameState.items.i11.hiddenIn === "desk" && !Objects.isVisible(Objects.get("i09")) && !Objects.isVisible(Objects.get("i11"))');
    check(3, '판정 물건은 분류와 관계없이 숨김 장소에 놓으면 숨겨지고 화면에서 사라진다', hidden);
    check(3, '숨긴 개수가 HUD와 놓는 곳에 나온다',
      (await page('SceneZone.hud().hiddenCount === 2 && GameState.hiddenInZone("desk").length === 2')));

    await dragTo('i08', 'desk_trash');
    await dragTo('i10', { x: 640, y: 500 });
    check(3, '판정 물건을 휴지통이나 빈 곳에 놓으면 제자리로 돌아간다',
      (await page('!GameState.isHidden("i08") && !GameState.isHidden("i10")')) && (await atBase('i08')) && (await atBase('i10')));

    await dragTo('c02', 'desk_hide');
    const trashRejected = (await page('!GameState.cleaning.c02.done')) && (await atBase('c02'));
    await dragTo('c02', 'desk_trash');
    check(3, '쓰레기는 숨김 장소에서 돌아오고, 휴지통에 놓아야 사라진다',
      trashRejected && (await page('GameState.cleaning.c02.done && !Objects.isVisible(Objects.get("c02")) && GameState.cleanedCount("desk", "trash") === 1')));

    await backToRoom();
    await enterZone('closet');
    await dragTo('c06', 'closet_trash');
    const laundryRejected = (await page('!GameState.cleaning.c06.done')) && (await atBase('c06'));
    await dragTo('c06', 'closet_laundry');
    await dragTo('c01', 'closet_laundry');
    const trashInBasket = (await page('!GameState.cleaning.c01.done')) && (await atBase('c01'));
    await dragTo('c01', 'closet_trash');
    check(3, '빨래는 빨래 바구니에만, 쓰레기는 휴지통에만 들어간다',
      laundryRejected && trashInBasket && (await page('GameState.cleaning.c06.done && GameState.cleaning.c01.done')));

    await backToRoom();
    await enterZone('bed');
    const b = await objRect('c11');
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    await drag([[cx, b.y + 15], [cx + 30, b.y + b.h - 10]], 6);
    const afterVertical = await page('GameState.cleaning.c11.strokes');
    await drag([[b.x + 60, cy], [b.x + 60 + b.w * 0.4, cy + 10]], 6);
    const afterShort = await page('GameState.cleaning.c11.strokes');
    check(3, '이불을 세로로 긁거나 짧게 끈 것은 쓸기로 세지 않는다', afterVertical === 0 && afterShort === 0);

    const heights = [b.h];
    for (let i = 0; i < 3; i++) {
      const r = await objRect('c11');
      await drag([[r.x + 20, r.y + r.h / 2], [r.x + r.w - 20, r.y + r.h / 2 + 8]], 8);
      heights.push((await objRect('c11')).h);
    }
    const r4 = await objRect('c11');
    await drag([[r4.x + 20, r4.y + r4.h / 2], [r4.x + r4.w - 20, r4.y + r4.h / 2]], 8);
    const folded = await page('GameState.cleaning.c11');
    check(3, '이불을 가로로 길게 3번 쓸면 갠 상태가 되고, 쓸 때마다 높이가 준다',
      folded.done && folded.strokes === 3 && heights[1] < heights[0] && heights[2] < heights[1] && heights[3] < heights[2],
      '높이 ' + heights.map(h => Math.round(h)).join(' → '));

    await backToRoom();
    await enterZone('desk');
    const s = await objRect('c12');
    const sx = s.x + s.w / 2;
    const sy = s.y + s.h / 2;
    // 얼룩 안에서 10px 움직인 뒤 한 번에 밖으로 나가 돌아다니면, 밖의 움직임은 세지 않는다.
    await drag([[sx, sy], [sx + 10, sy], [sx + 200, sy], [sx + 200, sy + 150], [sx + 260, sy]], 1);
    const outsideWiped = await page('GameState.cleaning.c12.wiped');
    check(3, '얼룩 밖으로 나간 움직임은 닦은 거리에 넣지 않는다', Math.abs(outsideWiped - 10) < 0.01, outsideWiped.toFixed(1) + 'px');
    const pts = [[sx, sy]];
    for (let i = 0; i < 8; i++) pts.push([sx + (i % 2 === 0 ? 35 : -35), sy + (i % 3 - 1) * 10]);
    await drag(pts, 4);
    const partial = await page('[GameState.cleaning.c12.wiped, GameState.cleaning.c12.done]');
    const more = [[sx, sy]];
    for (let i = 0; i < 24; i++) more.push([sx + (i % 2 === 0 ? 38 : -38), sy]);
    await drag(more, 4);
    check(3, '얼룩은 안에서 문지른 거리가 쌓이다가 STAIN_WIPE_DISTANCE에 닿으면 사라진다',
      partial[0] > 300 && !partial[1] && (await page('GameState.cleaning.c12.done && !Objects.isVisible(Objects.get("c12"))')),
      '중간 ' + Math.round(partial[0]) + 'px');

    await page('(CONFIG.SHOW_HIDDEN_COUNT = false, true)');
    const noCount = await page('SceneZone.hud().hiddenCount === null && SceneRoom.hud().hiddenCount === null');
    await page('(CONFIG.SHOW_HIDDEN_COUNT = true, true)');
    check(3, 'SHOW_HIDDEN_COUNT가 false면 숨긴 개수를 표시하지 않는다', noCount);

    await clickRect(await objRect('desk_hide'));
    const closedList = (await page('Game.overlay === null'));
    await page('(CONFIG.ALLOW_UNHIDE = true, true)');
    await clickRect(await objRect('desk_hide'));
    const listOpen = await page('Game.overlayName === "hiddenList" && OverlayHiddenList.items.map(i => i.id).join(",") === "i09,i11"');
    const row = await page('OverlayHiddenList.rows()[0]');
    await clickRect(row);
    await page('(CONFIG.ALLOW_UNHIDE = false, true)');
    check(3, 'ALLOW_UNHIDE가 false면 숨김 장소를 눌러도 아무것도 뜨지 않는다', closedList);
    check(3, 'ALLOW_UNHIDE가 true면 숨김 장소의 목록에서 고른 물건이 원래 자리로 돌아온다',
      listOpen && (await page('Game.overlay === null && !GameState.isHidden("i09") && GameState.isHidden("i11")')) && (await atBase('i09')));
  },

  // 4단계 사진, 고양이, 전화
  4: async () => {
    await startPlay();
    await enterZone('closet');
    const timerBox = await page('UI.TIMER_BOX');
    const t0 = await page('GameTimer.remaining');
    const wall0 = Date.now();
    await clickRect(await objRect('p1'));
    const started = await page('Game.overlayName === "flashback"');
    await click(...Object.values(await objCenter('i01')));
    await dragTo('i02', 'closet_hide');
    await clickRect(await page('UI.BACK_BUTTON'));
    const ignored = await page('Game.overlayName === "flashback" && SceneZone.memo === null && !GameState.isHidden("i02") && Game.sceneName === "zone"');
    const shownMid = await page('GameTimer.format(GameTimer.remaining)');
    const timerInk = await darkPixels({ x: timerBox.x + 10, y: timerBox.y + 10, w: timerBox.w - 20, h: timerBox.h - 20 });
    check(4, '회상 중 클릭과 드래그는 무시된다', started && ignored);
    await waitFor('Game.overlay === null', 12000);
    const t1 = await page('GameTimer.remaining');
    const wall = (Date.now() - wall0) / 1000;
    const shownEnd = await page('GameTimer.format(GameTimer.remaining)');
    check(4, '회상 중에도 HUD의 타이머가 보이고, 회상 시간만큼 타이머가 준다',
      timerInk > 100 && t0 - t1 >= 10 && Math.abs((t0 - t1) - wall) < 0.6 && shownMid !== shownEnd,
      '타이머 ' + (t0 - t1).toFixed(1) + '초 줄어듦, 실제 ' + wall.toFixed(1) + '초, 화면 ' + shownMid + ' → ' + shownEnd);
    check(4, '회상을 끝까지 보면 그 사진을 본 것으로 적는다',
      (await page('GameState.photos.p1.seen && GameState.stats.flashbackSec >= 10')));

    await clickRect(await objRect('p1'));
    const review = await page('Game.overlayName === "photoView"');
    await click(640, 360);
    const reviewClosed = await page('Game.overlay === null && Game.sceneName === "zone"');
    await page('(CONFIG.PHOTO_REVIEW_COSTS_TIME = true, CONFIG.FLASHBACK_SEC = 1.2, true)');
    await clickRect(await objRect('p1'));
    const replay = await page('Game.overlayName === "flashback"');
    await waitFor('Game.overlay === null', 3000);
    await page('(CONFIG.PHOTO_REVIEW_COSTS_TIME = false, true)');
    check(4, '본 사진을 다시 누르면 PHOTO_REVIEW_COSTS_TIME이 false일 때 같은 내용이 뜨고 클릭하면 바로 닫히며, true면 회상이 다시 재생된다',
      review && reviewClosed && replay);

    // 회상 중에 전화 시간(180초)이 되면, 전화는 회상이 끝난 직후에 온다.
    await page('(CONFIG.FLASHBACK_SEC = 2.5, GameTimer.remaining = 181, true)');
    await backToRoom();
    await enterZone('desk');
    await clickRect(await objRect('p2'));
    await waitFor('GameTimer.remaining < 179.8', 3000);
    const waiting = await page('Game.overlayName === "flashback" && !!GameState.calls.call1 && !GameState.calls.call1.started');
    await waitFor('Game.overlayName !== "flashback"', 4000);
    const callAfter = await page('Game.overlayName === "call" && GameState.photos.p2.seen');
    await page('(CONFIG.FLASHBACK_SEC = 10, true)');
    check(4, '회상 중 전화 시간이 되면 회상이 끝난 뒤 전화가 온다', waiting && callAfter);

    const tCall0 = await page('GameTimer.remaining');
    const lineCount = await page('OverlayCall.lines.length');
    const mug = await objCenter('i11');
    await click(mug.x, mug.y);
    await dragTo('i13', 'desk_hide');
    const blocked = await page('SceneZone.memo === null && !GameState.isHidden("i13") && SceneZone.drag === null');
    for (let i = 0; i < lineCount + 4 && (await page('OverlayCall.phase')) === 'talk'; i++) await click(640, 360);
    const choosing = await page('OverlayCall.phase === "choose"');
    await click(640, 470);
    const stillChoosing = await page('OverlayCall.phase === "choose"');
    const choiceB = await page('OverlayCall.choiceButtons()[1]');
    await clickRect(choiceB);
    const reply1 = await page('OverlayCall.phase === "reply" && OverlayCall.currentLine().speaker === "설윤"');
    await click(640, 360);
    const reply2 = await page('OverlayCall.currentLine().speaker === "남자친구" && OverlayCall.isLastLine()');
    await click(640, 300);
    const notClosedByClick = await page('Game.overlayName === "call"');
    await clickRect(await page('OverlayCall.END_BUTTON'));
    const tCall1 = await page('GameTimer.remaining');
    check(4, '통화 중 클릭과 드래그가 방에 전달되지 않는다', blocked);
    check(4, '지문과 대사를 넘기면 선택지 3개가 나오고, 고른 말과 대답 뒤 [통화 종료]로 닫힌다',
      choosing && stillChoosing && reply1 && reply2 && notClosedByClick && (await page('Game.overlay === null && GameState.calls.call1.choice === "B"')));
    check(4, '통화 중에도 타이머가 흐르고 통화 시간이 기록된다',
      tCall0 - tCall1 > 0.3 && (await page('GameState.stats.callSec')) > 0.3, (tCall0 - tCall1).toFixed(1) + '초');

    // 전화가 오면 드래그 중이던 것은 제자리로 돌아가고 메모 카드는 닫힌다.
    await click(mug.x, mug.y);
    const memoBefore = await page('SceneZone.memo !== null');
    const note = await objCenter('i09');
    await mouse('mouseMoved', note.x, note.y, 0);
    await mouse('mousePressed', note.x, note.y, 1);
    await mouse('mouseMoved', note.x + 60, note.y + 60, 1);
    const holding = await page('SceneZone.drag !== null');
    await page('(GameTimer.remaining = 60.05, true)');
    await waitFor('Game.overlayName === "call"', 2000);
    const spot = await objCenter('desk_hide');
    await mouse('mouseMoved', spot.x, spot.y, 1);
    await mouse('mouseReleased', spot.x, spot.y, 0);
    await sleep(60);
    check(4, '전화가 오면 드래그 중이던 물건은 제자리로 돌아가고 메모 카드는 닫힌다',
      memoBefore && holding && (await page('Game.overlayName === "call" && SceneZone.drag === null && SceneZone.memo === null && !GameState.isHidden("i09")')));
    await page('(Game.closeOverlay(), true)');

    // 확인 창이 떠 있을 때 전화가 오면 확인 창을 닫고 전화를 띄운다.
    await startPlay();
    await clickRect(await page('SceneRoom.READY_BUTTON'));
    await page('(GameTimer.remaining = 180.05, true)');
    await waitFor('Game.overlayName === "call"', 2000);
    check(4, '확인 창이 떠 있을 때 전화가 오면 확인 창이 닫히고 전화가 뜬다', await page('Game.overlayName === "call" && GameState.calls.call1.started'));
    await page('(Game.closeOverlay(), true)');
    await clickRect(await page('SceneRoom.READY_BUTTON'));
    await clickRect(await page('OverlayConfirm.YES_BUTTON'));
    check(4, '[준비 완료]로 먼저 끝나면 남은 전화는 오지 않는다', await page('Game.sceneName === "ending" && !GameState.calls.call2'));

    // 고양이
    await startPlay();
    const home = await page('LAYOUT.room.catHome');
    const outsideAll = await page('SceneRoom.zoneAt({ x: 1100, y: 540 }) === null');
    await drag([[home.x, home.y], [1100, 540]], 6);
    const notPlaced = outsideAll && (await page('GameState.cat.zone === null && GameState.cat.placements === 0'));
    const desk = await page('SceneRoom.zoneCenter("desk")');
    await drag([[home.x, home.y], [desk.x, desk.y]], 8);
    const placed = await page('GameState.cat.zone === "desk" && GameState.cat.placements === 1');
    const spotDesk = await page('LAYOUT.room.catSpots.desk');
    const bed = await page('SceneRoom.zoneCenter("bed")');
    await drag([[spotDesk.x, spotDesk.y], [bed.x, bed.y]], 8);
    const stuck = await page('GameState.cat.zone === "desk" && GameState.cat.placements === 1');
    check(4, '고양이를 구역 위에 놓으면 배치되고, 구역 밖에 놓으면 돌아오며, CAT_MAX_PLACEMENTS번을 쓰면 더 끌 수 없다',
      notPlaced && placed && stuck && (await scene()) === 'room');

    await enterZone('desk');
    const visits = new Set();
    let onlyMine = true;
    for (let i = 0; i < 14; i++) {
      const c = await page('SceneZone.catPosition()');
      visits.add(c.itemId);
      const ok = await page('(() => { const c = SceneZone.catPosition(); if (!c.itemId) return false; const it = ITEMS.find(x => x.id === c.itemId); const s = Objects.catSpot(Objects.get(c.itemId)); return it.zone === "desk" && it.category === "mine" && !GameState.isHidden(it.id) && c.x === s.x && c.y === s.y; })()');
      if (!ok) onlyMine = false;
      await sleep(300);
    }
    const mineDesk = await page('ITEMS.filter(i => i.zone === "desk" && i.category === "mine").map(i => i.id)');
    check(4, '고양이가 배치된 구역의 mine 물건 옆만 1.5초마다 돌아다닌다',
      onlyMine && mineDesk.every(id => visits.has(id)) && visits.size === mineDesk.length, [...visits].join(', '));
    await dragTo(mineDesk[0], 'desk_hide');
    const afterHide = new Set();
    for (let i = 0; i < 8; i++) {
      afterHide.add(await page('SceneZone.catPosition().itemId'));
      await sleep(250);
    }
    await dragTo(mineDesk[1], 'desk_hide');
    const rest = await page('SceneZone.catPosition()');
    const restSpot = await page('LAYOUT.catRest.desk');
    check(4, '숨긴 mine 물건 옆으로는 가지 않고, 남은 것이 없으면 쉬는 자리에 앉는다',
      afterHide.size === 1 && afterHide.has(mineDesk[1]) && rest.itemId === null && rest.x === restSpot.x && rest.y === restSpot.y);
    await backToRoom();
    await enterZone('closet');
    check(4, '고양이가 배치되지 않은 구역에는 고양이가 없다', await page('SceneZone.catPosition() === null'));

    await page('(CONFIG.CAT_MAX_PLACEMENTS = 0, true)');
    await backToRoom();
    const sd = await page('LAYOUT.room.catSpots.desk');
    await drag([[sd.x, sd.y], [bed.x, bed.y]], 8);
    const sb = await page('LAYOUT.room.catSpots.bed');
    const closetZone = await page('SceneRoom.zoneCenter("closet")');
    await drag([[sb.x, sb.y], [closetZone.x, closetZone.y]], 8);
    check(4, 'CAT_MAX_PLACEMENTS가 0이면 고양이를 몇 번이든 옮길 수 있다',
      await page('GameState.cat.zone === "closet" && GameState.cat.placements === 3'));
    await page('(CONFIG.CAT_MAX_PLACEMENTS = 1, true)');
  },

  // 5단계 점수, 엔딩, 마무리: 디버그 키 H C V E D, 엔딩 대사, 결과 화면, 테스트용 기록, 다시 하기
  5: async () => {
    // 아무것도 하지 않고 시간이 다 되면 bad1이고, 첫 줄 앞에 놓친 물건이 나온다.
    await startPlay();
    await page('(GameTimer.remaining = 0.3, true)');
    await waitFor('Game.sceneName === "ending"', 2000);
    const bad1 = await page('SceneEnding.ending.id === "bad1" && SceneEnding.lines[0].text === "놓친 물건: " + ITEMS.find(i => i.no === 1).name && SceneEnding.lines.length === ENDINGS.find(e => e.id === "bad1").lines.length + 1');
    check(5, '아무것도 하지 않고 0초가 되면 bad1이고, 첫 줄 앞에 번호가 가장 작은 놓친 ex가 나온다', bad1);
    const dash = await page('JSON.stringify([STORY, GUIDE, ITEMS, PHOTOS, CALLS, ENDINGS]).includes("\\u2014")');
    const tidied = await page('[SceneEnding.ending.scene, SceneEnding.lines[1].text, GUIDE.title]');
    check(5, '화면에 나오는 기획서 문구에 줄표가 없다(장면 이름은 가운데 점, 말끝은 말줄임표)',
      !dash && tidied[0].includes('설윤의 방 · 오전') && tidied[1].endsWith('있어서…"') && tidied[2].includes('정리 · 고난도'), tidied.join(' / '));

    // 디버그 키로 만든 상황이 게임 화면에서도 표와 같은 엔딩으로 간다. mine과 current는 실제 마우스로 숨긴다.
    const scenarios = [
      { keys: ['H'], hide: null, expect: 'bad2' },
      { keys: ['H', 'C'], hide: null, expect: 'true' },
      { keys: ['H', 'C', 'V'], hide: null, expect: 'true' },
      { keys: ['H', 'C'], hide: 'i02', expect: 'normal' },
      { keys: ['H', 'C', 'V'], hide: 'i02', expect: 'special' },
      { keys: ['H', 'C'], hide: 'i04', expect: 'bad2' }
    ];
    for (const s of scenarios) {
      await startPlay();
      for (const k of s.keys) await press(k);
      if (s.hide) {
        await enterZone('closet');
        await dragTo(s.hide, 'closet_hide');
      }
      await press('E');
      const got = await page('Game.sceneName === "ending" ? SceneEnding.ending.id : Game.sceneName');
      const early = await page('GameState.end && GameState.end.early === true');
      check(5, s.keys.join(', ') + (s.hide ? ' 후 ' + s.hide + '을 숨기고' : ' 후') + ' E를 누르면 ' + s.expect, got === s.expect && early, got);
    }

    // H, C, V 상태의 디버그 표시와 엔딩, 결과 화면, console 기록
    await startPlay();
    await page('(window.__logs = [], window.__origLog = window.__origLog || console.log, console.log = (...a) => { window.__logs.push(a.join(" ")); window.__origLog(...a); }, true)');
    await press('H');
    await press('C');
    await press('V');
    const afterKeys = await page('GameState.hiddenCount() === 15 && ITEMS.filter(i => i.category === "ex").every(i => GameState.items[i.id].hiddenIn === i.zone) && CLEANING.every(c => GameState.cleaning[c.id].done) && PHOTOS.filter(p => p.kind === "current").every(p => GameState.photos[p.id].seen) && !GameState.photos.p3.seen');
    check(5, 'H는 ex 15개를 숨기고, C는 청소를 모두 끝내고, V는 current 사진 4장을 본 것으로 한다', afterKeys);
    await press('D');
    await enterZone('bed');
    const debugLines = await page('debugLines()');
    const badge = await darkPixels({ x: 312, y: 26, w: 60, h: 28 }, 765);
    check(5, 'D를 누르면 디버그 표시(실시간 점수, 지금 시간이 다 되면 나올 엔딩, 남은 일)와 DEBUG 표시가 나온다',
      (await page('Game.debugView')) && debugLines[0].startsWith('실시간 점수 100') && debugLines[1].includes('True Ending') && debugLines[3].includes('남은 일') && badge > 50,
      debugLines.slice(0, 2).join(' / '));
    await press('D');
    await backToRoom();
    await press('E');
    const card = await page('Game.sceneName === "ending" && SceneEnding.phase === "card" && SceneEnding.ending.id === "true"');
    await click(640, 360);
    const lineTotal = await page('SceneEnding.lines.length');
    const shown = new Set();
    for (let i = 0; i < lineTotal + 2 && (await scene()) === 'ending'; i++) {
      shown.add(await page('SceneEnding.index'));
      await click(640, 360);
    }
    check(5, '엔딩은 label, title, scene을 먼저 보여 주고 lines를 모두 대사 창으로 넘긴 뒤 결과 화면으로 간다',
      card && shown.size === lineTotal && lineTotal === (await page('ENDINGS.find(e => e.id === "true").lines.length')) && (await scene()) === 'result');

    const rec = await page('SceneResult.record');
    const logged = await page('window.__logs.find(l => l.startsWith("[테스트용 기록] "))');
    const parsed = logged ? JSON.parse(logged.slice('[테스트용 기록] '.length)) : null;
    await page('(console.log = window.__origLog, true)');
    check(5, '결과 화면의 테스트용 기록을 console에도 같은 JSON으로 남긴다', parsed && JSON.stringify(parsed) === JSON.stringify(rec));
    const keys = ['remainingSec', 'earlyFinish', 'memoOpens', 'memoOpenSec', 'detailClicks', 'flashbackSec', 'callSec', 'unhiddenEx', 'hiddenCurrent', 'hiddenMine', 'seenPhotos', 'callChoices', 'score'];
    check(5, '테스트용 기록에 10장의 항목이 모두 있다',
      keys.every(k => k in rec) && ['clean', 'penalty', 'timeBonus', 'beforeCap', 'afterCap'].every(k => k in rec.score) &&
      rec.earlyFinish === true && rec.seenPhotos.length === 4 && rec.score.afterCap === 100 && rec.score.beforeCap === 110,
      JSON.stringify(rec.score));
    const rightInk = await darkPixels({ x: 640, y: 170, w: 580, h: 400 }, 300);
    await page('(CONFIG.SHOW_TEST_STATS = false, true)');
    const rightInkOff = await darkPixels({ x: 640, y: 170, w: 580, h: 400 }, 300);
    await page('(CONFIG.SHOW_TEST_STATS = true, true)');
    check(5, 'SHOW_TEST_STATS가 false면 결과 화면에 테스트용 기록을 그리지 않는다', rightInk > 500 && rightInkOff === 0, rightInk + ' → ' + rightInkOff);

    // 다시 하기 뒤에는 타이머, 물건, 점수, 기록이 모두 처음 상태로 돌아간다.
    await startPlay();
    await enterZone('desk');
    await click(...Object.values(await objCenter('i11')));
    await clickRect(await page('UI.MEMO_DETAIL_BUTTON'));
    await dragTo('i09', 'desk_hide');
    await dragTo('c02', 'desk_trash');
    await page('(CONFIG.FLASHBACK_SEC = 0.5, true)');
    await clickRect(await objRect('p2'));
    await waitFor('Game.overlay === null', 2000);
    await page('(CONFIG.FLASHBACK_SEC = 10, GameState.placeCat("desk"), GameTimer.remaining = 180.05, true)');
    await waitFor('Game.overlayName === "call"', 2000);
    await page('(Game.closeOverlay(), true)');
    await press('E');
    for (let i = 0; i < 30 && (await scene()) === 'ending'; i++) await click(640, 360);
    await clickRect(await page('SceneResult.RETRY_BUTTON'));
    const fresh = await page(`(() => {
      const bad = [];
      if (Game.sceneName !== "title") bad.push("장면 " + Game.sceneName);
      if (GameTimer.remaining !== CONFIG.TIME_LIMIT_SEC || GameTimer.running || GameTimer.elapsed !== 0) bad.push("타이머");
      if (ITEMS.some(i => GameState.isHidden(i.id))) bad.push("숨긴 물건");
      if (CLEANING.some(c => GameState.cleaning[c.id].done || GameState.cleaning[c.id].strokes || GameState.cleaning[c.id].wiped)) bad.push("청소");
      if (PHOTOS.some(p => GameState.photos[p.id].seen)) bad.push("사진");
      if (GameState.cat.zone !== null || GameState.cat.placements !== 0) bad.push("고양이");
      if (Object.keys(GameState.calls).length) bad.push("전화");
      if (GameState.end !== null) bad.push("엔딩");
      if (Object.values(GameState.stats).some(v => v !== 0)) bad.push("기록");
      if (Game.overlay !== null || Pointer.state !== "idle") bad.push("창이나 입력");
      const s = Game.score(300, true);
      if (s.total !== 0 || s.clean.total !== 0) bad.push("점수");
      return bad;
    })()`);
    check(5, '다시 하기 뒤 타이머, 물건, 점수, 기록이 모두 처음 상태로 돌아간다', fresh.length === 0, fresh.join(', '));
    await press('N');
    await enterZone('desk');
    check(5, '다시 시작한 판에서는 메모 카드와 숨긴 물건이 남아 있지 않다',
      await page('SceneZone.memo === null && Objects.isVisible(Objects.get("i09")) && Objects.isVisible(Objects.get("c02"))'));
  }
};

async function main() {
  const args = parseArgs();
  const browser = await launchBrowser(args.url, args.browser);
  try {
    await runStages(args, browser.pageWs);
  } finally {
    if (cdp) cdp.close();
    await closeBrowser(browser);
  }
  const failed = results.filter(r => !r.ok);
  console.log('\n요약: ' + (results.length - failed.length) + '/' + results.length + ' 통과');
  process.exit(failed.length ? 1 : 0);
}

async function runStages(args, pageWs) {
  cdp = new Cdp(pageWs);
  await cdp.open();
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  await setViewport(LOGICAL_W, LOGICAL_H);

  let ready = false;
  for (let tries = 0; tries < 100 && !ready; tries++) {
    try {
      ready = await page('typeof Game !== "undefined" && Game.scene !== null && frameCount > 5');
    } catch (e) {
      ready = false;
    }
    if (!ready) await sleep(100);
  }
  console.log('열린 주소: ' + args.url);
  const version = ready ? await page('p5.VERSION') : '불러오지 못함';
  check(0, '페이지가 열리고 p5 2.x가 그리기를 시작한다', ready && /^2\./.test(version), 'p5 ' + version);

  const stageIds = args.stages || Object.keys(STAGES).map(Number);
  for (const id of stageIds) {
    if (!ready || !STAGES[id]) continue;
    try {
      await STAGES[id]();
    } catch (e) {
      check(id, '시나리오 실행 중 오류', false, e.message);
    }
  }

  check(0, '페이지에서 처리되지 않은 오류가 없다', cdp.errors.length === 0, cdp.errors.slice(0, 3).join(' | '));
}

if (require.main === module) {
  main().catch(e => {
    console.error(e);
    process.exit(2);
  });
}

// tools/shots.js가 브라우저 실행과 개발자 도구 연결을 같이 쓴다.
module.exports = { launchBrowser, closeBrowser, Cdp, sleep, LOGICAL_W, LOGICAL_H };
