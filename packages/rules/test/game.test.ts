import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deck, mulberry32, parseHand, shuffle } from '../src/cards.ts';
import { classify } from '../src/pattern.ts';
import { chooseAction } from '../src/ai.ts';
import { createGame, declare, judgePlay, pass, play, settle, validatePlay } from '../src/game.ts';
import { DEFAULT_RULES } from '../src/rules.ts';
import { makeFinished, makeState } from './helpers.ts';

const sum = (a: readonly number[]) => a.reduce((x, y) => x + y, 0);

function trick(seat: number, code: string) {
  const cards = parseHand(code);
  const pattern = classify(cards);
  if (!pattern) throw new Error(`非法牌面 ${code}`);
  return { seat, pattern, cards };
}

test('2v2 计分：双上 / 一三 / 一四', () => {
  const shuangshang = settle(makeFinished([0, 1, 2, 3], { team: [0, 1] }));
  assert.deepEqual(shuangshang.deltas, [4, 4, -4, -4]);
  assert.equal(shuangshang.reason, '双上');

  const yisan = settle(makeFinished([0, 2, 1, 3], { team: [0, 1] }));
  assert.deepEqual(yisan.deltas, [2, 2, -2, -2]);
  assert.equal(yisan.reason, '一三');

  const yisi = settle(makeFinished([0, 2, 3, 1], { team: [0, 1] }));
  assert.deepEqual(yisi.deltas, [0, 0, 0, 0]);
  assert.equal(yisi.reason, '一四');
});

test('2v2 计分：胜负以头游所在队为准', () => {
  const r = settle(makeFinished([2, 3, 0, 1], { team: [0, 1] }));
  assert.deepEqual(r.deltas, [-4, -4, 4, 4]);
});

test('独食计分：头游 +12，二游 +6，三四游 −12（三家均摊）', () => {
  assert.deepEqual(settle(makeFinished([0, 1, 2, 3], { soloSeat: 0 })).deltas, [12, -4, -4, -4]);
  assert.deepEqual(settle(makeFinished([1, 0, 2, 3], { soloSeat: 0 })).deltas, [6, -2, -2, -2]);
  assert.deepEqual(settle(makeFinished([1, 2, 0, 3], { soloSeat: 0 })).deltas, [-12, 4, 4, 4]);
  assert.deepEqual(settle(makeFinished([1, 2, 3, 0], { soloSeat: 0 })).deltas, [-12, 4, 4, 4]);
});

test('摆牌：只有头游兑奖（+24），二游及以后一律按四游翻倍 −24', () => {
  assert.deepEqual(
    settle(makeFinished([0, 1, 2, 3], { soloSeat: 0, baiPai: true })).deltas,
    [24, -8, -8, -8],
  );
  assert.deepEqual(
    settle(makeFinished([1, 0, 2, 3], { soloSeat: 0, baiPai: true })).deltas,
    [-24, 8, 8, 8],
    '二游平时是 +6，但摆牌只有头游兑奖 —— 二游照四游翻倍，仍是大输',
  );
  assert.deepEqual(
    settle(makeFinished([1, 2, 3, 0], { soloSeat: 0, baiPai: true })).deltas,
    [-24, 8, 8, 8],
  );
});

test('投降：按四游算（−12，三家各 +4）', () => {
  assert.deepEqual(
    settle(makeFinished([0, 1, 2, 3], { soloSeat: 0, surrendered: true })).deltas,
    [-12, 4, 4, 4],
  );
});

test('所有结算都是零和', () => {
  const allPlaces = [
    [0, 1, 2, 3], [0, 1, 3, 2], [0, 2, 1, 3], [0, 2, 3, 1],
    [0, 3, 1, 2], [0, 3, 2, 1], [1, 0, 2, 3], [1, 0, 3, 2],
    [1, 2, 0, 3], [1, 2, 3, 0], [1, 3, 0, 2], [1, 3, 2, 0],
    [2, 0, 1, 3], [2, 1, 0, 3], [2, 3, 0, 1], [3, 0, 1, 2],
  ];
  const teams: ([number, number] | null)[] = [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3], null];
  for (const places of allPlaces) {
    for (const team of teams) {
      for (const baiPai of [false, true]) {
        const r = settle(makeFinished(places, { team, soloSeat: team ? null : 0, baiPai }));
        assert.equal(sum(r.deltas), 0, `非零和: places=${places} team=${team} baiPai=${baiPai}`);
      }
    }
  }
});

test('首出必须包含 ♦4', () => {
  const s = makeState(['S3 H4 C5 D6 S7', 'H9 C9 D9 S9', 'C8 H8 D8 S8', 'C10 H10 D10 S10']);
  const v = validatePlay(s, 0, parseHand('S3'));
  assert.equal(v.ok, false);
  assert.match(v.reason!, /♦4/);
});

test('34567 的报错信息要说清原因', () => {
  const s = makeState(['C3 H4 D5 S6 C7 S3', 'H9 C9 D9 S9', 'C8 H8 D8 S8', 'C10 H10 D10 S10']);
  const v = validatePlay(s, 0, parseHand('C3 H4 D5 S6 C7'));
  assert.equal(v.ok, false);
  assert.match(v.reason!, /顺子不能包含 2 或 3/);
});

test('报单不能过', () => {
  const s = makeState(['S3', 'H6', 'C8', 'D9'], { currentSeat: 0 });
  s.trick = trick(1, 'H6');
  assert.throws(() => pass(s, 0), /报单/);
});

test('完整对局可以打完（多个种子）', () => {
  for (const seed of [1, 2, 3, 7, 42, 99, 12345]) {
    const st = createGame(['A', 'B', 'C', 'D'], seed);
    if (st.phase === 'declaring') declare(st, 'none');

    let steps = 0;
    while (st.phase === 'playing' && steps < 1000) {
      const seat = st.currentSeat;
      const action = chooseAction(st, seat);
      if (action.type === 'play') play(st, seat, action.cards);
      else pass(st, seat);
      steps++;
    }
    assert.equal(st.phase, 'settling', `seed ${seed} 没打完`);
    assert.deepEqual([...st.places].sort((a, b) => a - b), [0, 1, 2, 3]);
    const r = settle(st);
    assert.equal(sum(r.deltas), 0);
  }
});

// ── 身份牌留到最后（§2.15，v0.3.1 收紧）──────────────────
// 只有"最后一张、单张出"的身份牌才算；夹进同花/顺子/三带二里一起出掉不算。

test('身份牌留到最后：独食者拿 ♠3 收尾 → 判四游，−12', () => {
  const st = makeState(['S3', 'HK', 'HQ', 'HJ'], {
    soloSeat: 0,
    requireD4: false,
    firstPlayDone: true,
  });
  play(st, 0, parseHand('S3'));
  assert.equal(st.phase, 'settling');
  assert.deepEqual(st.places, [1, 2, 3, 0], '把出完的独食者挪到末位');
  const r = settle(st);
  assert.equal(r.reason, '独食四游');
  assert.deepEqual(r.deltas, [-12, 4, 4, 4]);
});

test('身份牌留到最后：队伍里的人一样判最后，连带把队伍成绩打成“一四”', () => {
  const st = makeState(['S3', 'HK', 'HQ', 'HJ'], {
    team: [0, 1],
    requireD4: false,
    firstPlayDone: true,
  });
  play(st, 0, parseHand('S3')); // 座位 0 用 ♠3 收尾，本以为是头游
  assert.equal(st.phase, 'playing', '队伍还没出完，牌局继续');
  pass(st, 1); // ♥K 压不过 ♠3
  pass(st, 2);
  pass(st, 3);
  play(st, 1, parseHand('HK')); // 座位 1 出完，队伍两人都出完
  assert.equal(st.phase, 'settling');
  assert.deepEqual(st.places, [1, 2, 3, 0]);
  const r = settle(st);
  assert.equal(r.reason, '一四');
  assert.deepEqual(r.deltas, [0, 0, 0, 0]);
});

test('身份牌夹进同花一起出掉：不算判末位（v0.3.1）', () => {
  const st = makeState(['S3 S5 S7 S9 SJ', 'HK', 'HQ', 'HJ'], {
    soloSeat: 0,
    requireD4: false,
    firstPlayDone: true,
  });
  const combo = parseHand('S3 S5 S7 S9 SJ');
  assert.equal(validatePlay(st, 0, combo).ok, true, '♠3 可以进同花');
  play(st, 0, combo);
  assert.equal(st.seats[0].identityLast, false, '整手出掉不算"留到最后一张"');
  assert.deepEqual(st.places, [0, 1, 2, 3], '照常算头游');
  assert.equal(settle(st).reason, '独食头游');
});

test('身份牌当对子、塞进三带二一起出掉：不算判末位', () => {
  const st = makeState(['S3 H3 H5 H5 H5', 'HK', 'HQ', 'HJ'], {
    soloSeat: 0,
    requireD4: false,
    firstPlayDone: true,
  });
  const combo = parseHand('S3 H3 H5 H5 H5');
  assert.equal(validatePlay(st, 0, combo).ok, true, '三带二合法');
  play(st, 0, combo);
  assert.equal(st.seats[0].identityLast, false);
  assert.deepEqual(st.places, [0, 1, 2, 3]);
});

test('先出掉别的牌、最后一张是 ♠3：仍然判末位', () => {
  const st = makeState(['S3 HK', 'HQ', 'HJ', 'H10'], {
    soloSeat: 0,
    requireD4: false,
    firstPlayDone: true,
  });
  play(st, 0, parseHand('HK')); // 先出 K，把 ♠3 留成最后一张
  pass(st, 1);
  pass(st, 2);
  pass(st, 3);
  play(st, 0, parseHand('S3')); // 单张收尾
  assert.equal(st.seats[0].identityLast, true);
  assert.equal(st.phase, 'settling');
  assert.deepEqual(st.places, [1, 2, 3, 0]);
  assert.equal(settle(st).reason, '独食四游');
});

test('最后一张不是身份牌：名次照常', () => {
  const st = makeState(['HK', 'HQ', 'HJ', 'H10'], {
    soloSeat: 0,
    requireD4: false,
    firstPlayDone: true,
  });
  play(st, 0, parseHand('HK'));
  assert.deepEqual(st.places, [0, 1, 2, 3]);
  assert.deepEqual(settle(st).deltas, [12, -4, -4, -4]);
});

// ── 暗独食的信息隔离（§5.2）──────────────────────────────
// 公共日志三个人都能看到。写上"某某不表态"等于开局第一秒点名独食者。

/** 找一个真的会进宣告阶段的种子 */
function soloGame() {
  for (let seed = 1; seed < 2000; seed++) {
    const st = createGame(['A', 'B', 'C', 'D'], seed);
    if (st.phase === 'declaring') return st;
  }
  throw new Error('2000 个种子里没有独食局');
}

test('暗独食不写日志：公共记录里不能出现独食者的名字', () => {
  const st = soloGame();
  const solo = st.soloSeat!;
  const name = st.seats[solo].name;
  const before = st.log.length;

  declare(st, 'none');

  assert.equal(st.log.length, before, '不表态不该往公共日志里写任何东西');
  assert.ok(!st.log.some((l) => l.includes(name)), '公共日志里不得出现独食者的名字');
  assert.equal(st.phase, 'playing', '不表态后照常开打');
});

test('摆牌照常留痕：手牌本来就亮给三家了', () => {
  const st = soloGame();
  const solo = st.soloSeat!;
  declare(st, 'baiPai');
  assert.ok(
    st.log.some((l) => l.includes(st.seats[solo].name) && l.includes('摆牌')),
    '摆牌是公开行为，该留痕',
  );
});

test('投降也留痕（本局直接结束，独食者身份已随结算公开）', () => {
  const st = soloGame();
  const solo = st.soloSeat!;
  declare(st, 'surrender');
  assert.equal(st.phase, 'settling');
  assert.ok(st.log.some((l) => l.includes(st.seats[solo].name) && l.includes('投降')));
});


// ── judgePlay / validatePlay 一致性（前端即时提示的地基）──────────
// 前端拿不到 GameState，只能用 judgePlay；服务端只用 validatePlay。
// 两者一旦漂移，就会出现"按钮亮着、点下去被拒"——比不校验更糟，所以用随机输入盯着。

test('judgePlay 与 validatePlay 判定完全一致（1 万组随机输入）', () => {
  const rnd = mulberry32(20261118);
  let rounds = 0;
  let okCount = 0;

  for (let i = 0; i < 10_000; i++) {
    const cards = shuffle(deck(), rnd);
    const hands = [0, 1, 2, 3].map((k) =>
      cards.slice(k * 13, k * 13 + 13).map((c) => `${c.s}${c.r}`).join(' '),
    );

    // 随机造桌面：一半首出、一半跟上家的单张/对子
    const roll = rnd();
    let trick = null;
    if (roll > 0.4) {
      const from = Math.floor(rnd() * 4) * 13;
      const donor = cards.slice(from, from + 13);
      const pick = donor.slice(0, roll > 0.7 ? 2 : 1);
      const pat = classify(pick);
      if (pat) trick = { seat: Math.floor(rnd() * 4), pattern: pat, cards: pick };
    }

    const st = makeState(hands, {
      currentSeat: 0,
      trick,
      requireD4: rnd() < 0.5,
      firstPlayDone: trick !== null || rnd() < 0.5,
      rules: { ...DEFAULT_RULES, tripsOnlyWhenThreeLeft: rnd() < 0.5 },
    });

    // 从自己的手牌里随机抓 0–6 张
    const hand = st.seats[0].hand;
    const n = Math.floor(rnd() * 7);
    const picked = [...hand].sort(() => rnd() - 0.5).slice(0, n);

    const a = judgePlay(
      {
        hand,
        trick: st.trick,
        tripsOnlyWhenThreeLeft: st.rules.tripsOnlyWhenThreeLeft,
        requireD4: !st.firstPlayDone && st.requireD4,
      },
      picked,
    );
    const b = validatePlay(st, 0, picked);

    assert.equal(a.ok, b.ok, `第 ${i} 组 ok 不一致：judge=${a.reason} server=${b.reason}`);
    assert.equal(a.reason, b.reason, `第 ${i} 组 reason 不一致`);
    rounds++;
    if (a.ok) okCount++;
  }

  assert.equal(rounds, 10_000);
  assert.ok(okCount > 500, `合法样本太少（${okCount}），说明随机输入没覆盖到能出牌的情况`);
});
