// 데이터와 배치를 브라우저 없이 검사한다. 사용: node tools/check.js
// config.js, data/, src/의 모듈을 vm 안에서 <script> 태그처럼 차례로 불러온다.
// p5 함수는 불러오지 않으므로, 여기서 쓰는 모듈은 불러오는 순간 p5를 부르지 않아야 한다.
// 글자가 상자 안에 두 줄 이내로 들어가는지는 글꼴이 있어야 잴 수 있어서 tools/e2e.js의 2단계가 본다.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const PROTO = path.resolve(__dirname, '..', 'secret-tidy-prototype');
const FILES = [
  'config.js',
  'data/content.js',
  'data/cleaning.js',
  'data/layout.js',
  'src/iso.js',
  'src/timer.js',
  'src/state.js',
  'src/objects.js',
  'src/gestures.js',
  'src/scoring.js',
  'src/ui.js',
  'src/scenes/room.js'
];

const ctx = vm.createContext({ console });
for (const file of FILES) {
  const full = path.join(PROTO, file);
  if (!fs.existsSync(full)) continue;
  vm.runInContext(fs.readFileSync(full, 'utf8'), ctx, { filename: file });
}
const get = name => vm.runInContext('typeof ' + name + ' === "undefined" ? undefined : ' + name, ctx);

const results = [];
function check(group, name, ok, detail = '') {
  results.push({ ok: !!ok });
  if (!ok || process.argv.includes('--verbose')) {
    console.log('[' + group + '] ' + (ok ? 'PASS' : 'FAIL') + ' ' + name + (detail ? '  (' + detail + ')' : ''));
  }
}

// ---------- 기획서 문구 ----------

// 2026-11-21에 받은 data/content.js의 SHA-256. 문구를 고치지 않았는지 본다.
// 줄 끝은 LF로 맞춘 뒤 잰다. core.autocrlf가 켜진 윈도 체크아웃(새 worktree 등)은 같은 커밋도 CRLF로 꺼내기 때문이다.
const CONTENT_SHA256 = '0eb64f4adb5f2a66b7602888b815d130e5d82a0ea383c9f44c15723ab461e84d';
const contentText = fs.readFileSync(path.join(PROTO, 'data/content.js'), 'utf8').split(String.fromCharCode(13)).join('');
const contentHash = crypto.createHash('sha256').update(contentText, 'utf8').digest('hex');
check('문구', 'data/content.js가 받은 그대로다', contentHash === CONTENT_SHA256, contentHash.slice(0, 12));

// ---------- 데이터 개수 ----------

const ITEMS = get('ITEMS');
const PHOTOS = get('PHOTOS');
const CLEANING = get('CLEANING');
const DROP_SPOTS = get('DROP_SPOTS');
const LAYOUT = get('LAYOUT');
const UI = get('UI');
const SceneRoom = get('SceneRoom');
const ZONES = ['closet', 'desk', 'bed', 'floor'];

function countBy(list, key) {
  const out = {};
  for (const x of list) out[x[key]] = (out[x[key]] || 0) + 1;
  return out;
}

const itemZones = countBy(ITEMS, 'zone');
check('데이터', '판정 물건이 옷장 7, 책상 8, 침대 6, 바닥 9개다',
  itemZones.closet === 7 && itemZones.desk === 8 && itemZones.bed === 6 && itemZones.floor === 9, JSON.stringify(itemZones));
const cats = countBy(ITEMS, 'category');
check('데이터', '판정 물건이 ex 15, current 7, mine 8개다', cats.ex === 15 && cats.current === 7 && cats.mine === 8, JSON.stringify(cats));
const photoZones = countBy(PHOTOS, 'zone');
check('데이터', '사진이 옷장 1, 책상 2, 침대 1, 바닥 2장이다',
  photoZones.closet === 1 && photoZones.desk === 2 && photoZones.bed === 1 && photoZones.floor === 2, JSON.stringify(photoZones));
check('데이터', 'kind가 current인 사진이 4장이다', PHOTOS.filter(p => p.kind === 'current').length === 4);

const cleanTable = {};
for (const c of CLEANING) cleanTable[c.kind + ':' + c.zone] = (cleanTable[c.kind + ':' + c.zone] || 0) + 1;
const EXPECTED_CLEAN = {
  'trash:closet': 1, 'trash:desk': 2, 'trash:bed': 1, 'trash:floor': 1,
  'laundry:closet': 3, 'laundry:floor': 2,
  'blanket:bed': 1,
  'stain:desk': 1, 'stain:floor': 1
};
check('데이터', '청소 물건 배치가 5장 표와 같다', JSON.stringify(cleanTable) === JSON.stringify(EXPECTED_CLEAN), JSON.stringify(cleanTable));
check('데이터', '청소 물건 id는 c로 시작하고 이름은 [임시]로 시작한다', CLEANING.every(c => /^c/.test(c.id) && /^\[임시\] /.test(c.name)));

for (const z of ZONES) {
  const spots = DROP_SPOTS.filter(s => s.zone === z);
  const needTrash = CLEANING.some(c => c.zone === z && c.kind === 'trash');
  const needLaundry = CLEANING.some(c => c.zone === z && c.kind === 'laundry');
  const ok = spots.filter(s => s.type === 'hide').length === 1 &&
    spots.filter(s => s.type === 'trash').length === (needTrash ? 1 : 0) &&
    spots.filter(s => s.type === 'laundry').length === (needLaundry ? 1 : 0);
  check('데이터', z + ': 숨김 장소 1개, 쓰레기가 있으면 휴지통, 빨래가 있으면 빨래 바구니가 있다', ok, spots.map(s => s.id).join(', '));
}

// ---------- 배치 ----------

// 근접 컷의 자리는 격자 좌표이고, 검사는 게임이 그리고 판정하는 윤곽(블록의 육각형과 이름표, 얼룩은 타원)으로 한다.
// 물건을 둘 수 있는 곳. 위쪽은 HUD, 아래쪽 570~710은 메모 카드 자리다.
const Iso = get('Iso');
const Objects = get('Objects');
const AREA = { x: 0, y: 90, w: 1280, h: 460 };
const MIN_GAP = 4;
const rectPoly = r => Iso.rectPoly(r);

function insideArea(polys) {
  const r = Iso.bbox(polys);
  return r.x >= AREA.x && r.y >= AREA.y && r.x + r.w <= AREA.x + AREA.w && r.y + r.h <= AREA.y + AREA.h;
}

// 원을 꼭짓점 16개로 잰다. 원 안쪽 점들이 모두 윤곽 안에 있으면 원이 윤곽 안에 있다고 본다.
function circlePoints(c, r) {
  const pts = [{ x: c.x, y: c.y }];
  for (let i = 0; i < 16; i++) pts.push({ x: c.x + Math.cos(i * Math.PI / 8) * r, y: c.y + Math.sin(i * Math.PI / 8) * r });
  return pts;
}
const circlePoly = (c, r) => circlePoints(c, r / Math.cos(Math.PI / 16)).slice(1);

const HUD_RECTS = [UI.PLACE_BOX, UI.BACK_BUTTON, UI.TIMER_BOX, { x: 540, y: 16, w: 200, h: 48 }];

for (const z of ZONES) {
  const layout = LAYOUT.zones[z];
  const ids = [
    ...ITEMS.filter(i => i.zone === z).map(i => i.id),
    ...PHOTOS.filter(p => p.zone === z).map(p => p.id),
    ...CLEANING.filter(c => c.zone === z).map(c => c.id),
    ...DROP_SPOTS.filter(s => s.zone === z).map(s => s.id)
  ];
  const missing = ids.filter(id => !layout[id]);
  const extra = Object.keys(layout).filter(id => !ids.includes(id));
  check('배치', z + ': 모든 물건과 놓는 곳에 자리가 있고 남는 자리가 없다 (' + ids.length + '개)',
    missing.length === 0 && extra.length === 0 && !!LAYOUT.surfaces[z], '빠짐 ' + missing.join(',') + ' 남음 ' + extra.join(','));
  if (missing.length) continue;

  const objs = ids.map(id => Objects.get(id));
  const outlines = objs.map(o => Objects.outline(o, 0));

  const odd = objs.filter(o => (o.type === 'item' || o.type === 'trash' || o.type === 'laundry') &&
    !(o.spec.w >= 40 && o.spec.w <= 70 && o.spec.d >= 40 && o.spec.d <= 70 && o.spec.h >= 10 && o.spec.h <= 40));
  check('배치', z + ': 판정 물건, 쓰레기, 빨래 블록은 바닥 한 변 40~70, 높이 10~40이다', odd.length === 0, odd.map(o => o.id).join(', '));

  const out = ids.filter((id, i) => !insideArea(outlines[i]));
  check('배치', z + ': 윤곽이 모두 y 90~550 안에 있어 HUD와 메모 카드 자리에 걸치지 않는다', out.length === 0, out.join(', '));
  const onHud = ids.filter((id, i) => HUD_RECTS.some(h => Iso.outlineGap(outlines[i], [rectPoly(h)]) < 0));
  check('배치', z + ': HUD와 겹치지 않는다', onHud.length === 0, onHud.join(', '));

  const pairs = [];
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const g = Iso.outlineGap(outlines[i], outlines[j]);
      if (g < MIN_GAP) pairs.push(ids[i] + '/' + ids[j] + ' ' + g.toFixed(1));
    }
  }
  check('배치', z + ': 윤곽끼리 겹치지 않는다(틈 ' + MIN_GAP + 'px 이상)', pairs.length === 0, pairs.join(', '));

  const rest = LAYOUT.catRest[z];
  const catBox = [circlePoly(rest, 26)];
  const catHits = ids.filter((id, i) => Iso.outlineGap(outlines[i], catBox) < 0);
  check('배치', z + ': 고양이가 쉬는 자리가 물건과 겹치지 않는다', catHits.length === 0 && insideArea(catBox), catHits.join(', '));
}

const roomIds = Object.keys(LAYOUT.room.zones);
const roomOutlines = roomIds.map(id => SceneRoom.zoneOutline(id));
const roomOverlap = [];
for (let i = 0; i < roomIds.length; i++) {
  for (let j = i + 1; j < roomIds.length; j++) {
    if (Iso.outlineGap(roomOutlines[i], roomOutlines[j]) < MIN_GAP) roomOverlap.push(roomIds[i] + '/' + roomIds[j]);
  }
}
const homeBox = [circlePoly(LAYOUT.room.catHome, 30)];
const readyBox = [rectPoly(SceneRoom.READY_BUTTON)];
check('배치', '방 전체의 구역, 고양이 처음 자리, [준비 완료]가 서로 겹치지 않는다',
  roomOverlap.length === 0 && roomOutlines.every(ol => Iso.outlineGap(ol, homeBox) >= MIN_GAP && Iso.outlineGap(ol, readyBox) >= MIN_GAP) &&
  Iso.outlineGap(homeBox, readyBox) >= MIN_GAP,
  roomOverlap.join(', '));
const strayCats = ZONES.filter(z => {
  const s = LAYOUT.room.catSpots[z];
  const ol = SceneRoom.zoneOutline(z);
  const inside = circlePoints(s, 30).every(q => ol.some(poly => Iso.inPoly(q, poly)));
  return !inside || Iso.gap(circlePoly(s, 30), rectPoly(SceneRoom.zoneTag(z))) < 0;
});
check('배치', '방 전체에서 고양이가 앉는 곳이 그 구역 윤곽 안에 있고 구역 이름표를 가리지 않는다', strayCats.length === 0, strayCats.join(', '));

const failed = results.filter(r => !r.ok).length;
console.log('요약: ' + (results.length - failed) + '/' + results.length + ' 통과' + (failed ? '' : ' (자세히 보려면 --verbose)'));
process.exit(failed ? 1 : 0);
