/**
 * 在线状态。这里的口径错一点，大厅列表就会"朋友明明在打牌却显示离线"，
 * 或者"人早就走了还挂着"，所以逐条钉住：
 *  - 大厅靠心跳，过期就该消失；
 *  - 在房里的人不受心跳过期影响（他可能一直没切回大厅）；
 *  - 释放座位后如果心跳也过期了，立刻消失。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PRESENCE_TTL_MS,
  clearRoom,
  enterRoom,
  leaveRoom,
  resetPresence,
  snapshot,
  touch,
} from '../src/presence.ts';

const T0 = 1_700_000_000_000;

test('大厅心跳：在线、状态为 lobby、自己排最前', () => {
  resetPresence();
  touch(2, '老王', T0);
  touch(1, '阿良', T0);
  const rows = snapshot(1, T0);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].id, 1, '自己排最前');
  assert.equal(rows[0].status, 'lobby');
  assert.equal(rows[1].username, '老王');
});

test('心跳过期：超过 TTL 就该从列表消失', () => {
  resetPresence();
  touch(1, '阿良', T0);
  assert.equal(snapshot(1, T0 + PRESENCE_TTL_MS - 1).length, 1, '还没过期');
  assert.equal(snapshot(1, T0 + PRESENCE_TTL_MS + 1).length, 0, '过期了就不该出现');
});

test('在房里：不靠心跳也算在线，带房号，且排在其它"大厅"的人前面', () => {
  resetPresence();
  touch(1, '阿良', T0);
  touch(9, '路过的', T0);
  enterRoom(2, '老王', '582134', T0);
  // 三个 TTL 之后：大厅的人还在心跳，老王的心跳早过期了 —— 但他还在房里
  const later = T0 + PRESENCE_TTL_MS * 3;
  touch(1, '阿良', later);
  touch(9, '路过的', later);
  const rows = snapshot(1, later);
  // 自己永远第一，其后"打牌中"优先于"在大厅"
  assert.deepEqual(rows.map((r) => r.id), [1, 2, 9]);
  assert.equal(rows[1].status, 'playing');
  assert.equal(rows[1].roomCode, '582134');
  assert.equal(rows[2].status, 'lobby');
});

test('离开房间 + 心跳过期 → 立刻从列表消失', () => {
  resetPresence();
  touch(1, '阿良', T0);
  enterRoom(1, '阿良', '582134', T0);
  leaveRoom(1, '582134');
  assert.equal(snapshot(1, T0 + PRESENCE_TTL_MS * 2).length, 0);
});

test('离开房间但刚回大厅（心跳新鲜）→ 变回 lobby', () => {
  resetPresence();
  enterRoom(1, '阿良', '582134', T0);
  leaveRoom(1, '582134');
  assert.equal(snapshot(1, T0).length, 1);
  assert.equal(snapshot(1, T0)[0].status, 'lobby');
});

test('房间销毁：名下的人降级成"大厅"，另一个房间不受影响', () => {
  resetPresence();
  enterRoom(1, '阿良', '111111', T0);
  enterRoom(2, '老王', '111111', T0);
  enterRoom(3, '小陈', '222222', T0);
  clearRoom('111111');
  const rows = snapshot(null, T0);
  // 心跳还新鲜 → 他们只是"回到大厅"（客户端确实会退回大厅），过 TTL 才消失
  assert.deepEqual(
    rows.map((r) => `${r.id}:${r.status}`),
    ['3:playing', '1:lobby', '2:lobby'],
  );
  assert.deepEqual(snapshot(null, T0 + PRESENCE_TTL_MS * 2).map((r) => r.id), [3], '心跳过期后只剩房里的人');
});

test('没调过心跳就进房：也能拿到名字（不显示空名字）', () => {
  resetPresence();
  enterRoom(5, '小陈', '333333', T0);
  const rows = snapshot(null, T0 + PRESENCE_TTL_MS * 2);
  assert.equal(rows[0].username, '小陈');
  assert.equal(rows[0].status, 'playing');
});

test('同一账号进了两个房间：离开一个，另一个房间的在线状态不受影响', () => {
  resetPresence();
  enterRoom(1, '阿良', '111111', T0);
  enterRoom(1, '阿良', '222222', T0);
  leaveRoom(1, '222222');
  const rows = snapshot(1, T0);
  assert.equal(rows.length, 1, '还在 111111 里，不该整个人消失');
  assert.equal(rows[0].status, 'playing');
  assert.equal(rows[0].roomCode, '111111');
});
