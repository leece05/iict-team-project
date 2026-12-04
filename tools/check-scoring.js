// 점수와 엔딩 판정(기획서 5장과 9장)을 브라우저 없이 확인한다. 사용: node tools/check-scoring.js
// 게임이 쓰는 config.js, data/, src/state.js, src/scoring.js를 그대로 불러와, 디버그 키 H, C, V, E와 같은 함수로 상황을 만든다.
// E로 끝내는 경우는 남은 시간을 200초로 놓고, 시간이 다 된 경우는 0초로 놓는다.

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const PROTO = path.resolve(__dirname, '..', 'secret-tidy-prototype');
const ctx = vm.createContext({ console });
for (const file of ['config.js', 'data/content.js', 'data/cleaning.js', 'src/state.js', 'src/scoring.js']) {
  vm.runInContext(fs.readFileSync(path.join(PROTO, file), 'utf8'), ctx, { filename: file });
}
const get = name => vm.runInContext(name, ctx);
const CONFIG = get('CONFIG');
const GameState = get('GameState');
const Scoring = get('Scoring');
const ITEMS = get('ITEMS');

// 같은 분류에서 번호가 가장 작은 판정 물건 하나를 그 구역에 숨긴다.
function hideFirst(category) {
  const it = ITEMS.filter(i => i.category === category).sort((a, b) => a.no - b.no)[0];
  GameState.hide(it.id, it.zone);
  return it.name;
}

function play(steps, end, cfg) {
  GameState.reset();
  for (const s of steps) {
    if (s === 'H') GameState.debugHideAllEx();
    else if (s === 'C') GameState.debugCleanAll(cfg);
    else if (s === 'V') GameState.debugSeeCurrentPhotos();
    else if (s === 'mine' || s === 'current') hideFirst(s);
  }
  const early = end === 'E';
  const remaining = early ? 200 : 0;
  GameState.finish(early, remaining);
  return Scoring.compute(Scoring.snapshot(GameState, remaining, early), cfg);
}

const CASES = [
  { name: '아무것도 하지 않고 0초', steps: [], end: 'timeout', expect: 'bad1',
    extra: r => r.missed && r.missed.no === 1, extraNote: '놓친 물건이 번호가 가장 작은 ex' },
  { name: 'H 후 E', steps: ['H'], end: 'E', expect: 'bad2', extra: r => r.clean.total === 0, extraNote: '청소 점수 0' },
  { name: 'H, C 후 E', steps: ['H', 'C'], end: 'E', expect: 'true' },
  { name: 'H, C, V 후 E', steps: ['H', 'C', 'V'], end: 'E', expect: 'true' },
  { name: 'H, C, V 후 E (SPECIAL_BEFORE_TRUE가 true)', steps: ['H', 'C', 'V'], end: 'E', expect: 'special', cfg: { SPECIAL_BEFORE_TRUE: true } },
  { name: 'H, C 후 mine 하나를 숨기고 E', steps: ['H', 'C', 'mine'], end: 'E', expect: 'normal' },
  { name: 'H, C, V 후 mine 하나를 숨기고 E', steps: ['H', 'C', 'V', 'mine'], end: 'E', expect: 'special' },
  { name: 'H, C 후 current 하나를 숨기고 E', steps: ['H', 'C', 'current'], end: 'E', expect: 'bad2' }
];

let failed = 0;
for (const c of CASES) {
  const cfg = Object.assign({}, CONFIG, c.cfg || {});
  const r = play(c.steps, c.end, cfg);
  const ok = r.ending === c.expect && (!c.extra || c.extra(r));
  if (!ok) failed += 1;
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + c.name + ' → ' + r.ending + (ok ? '' : ' (기대 ' + c.expect + ')') +
    '  [청소 ' + r.clean.total + ', 감점 ' + r.penalty.total + ', 보너스 ' + r.timeBonus + ', 상한 전 ' + r.rawTotal + ', 최종 ' + r.total + ']' +
    (c.extraNote ? '  ' + c.extraNote + (c.extra(r) ? '' : ' 아님') : ''));
}
console.log('요약: ' + (CASES.length - failed) + '/' + CASES.length + ' 통과');
process.exit(failed ? 1 : 0);
