/**
 * 在线状态（"谁在线、在干什么"）。
 *
 * 这里刻意**不做好友关系**：这是个私人小服，能进来的人都是"好友"。
 * 加一套加好友/同意/好友列表的表和界面，对 4 个人打牌没有任何收益，
 * 只会多两个必须先做完才能看到列表的步骤。
 *
 * 判定口径：
 *  - **在房里**（`seated`）→ 一定在线，状态"打牌中"，附带房号（别人可以点进去）
 *  - **在大厅** → 靠心跳（前端每 15 秒调一次 `/api/presence`），超过 TTL 算离线
 *
 * 为什么大厅用心跳而不是长连接：大厅本来就没有 WebSocket（只有进房才连），
 * 为了一个列表单独开一条常驻连接、还要处理重连，成本比每 15 秒一个 GET 高得多。
 * 4 个人 × 每分钟 4 个请求，可以忽略不计。
 */

export type PresenceStatus = 'lobby' | 'playing';

export interface PresenceRow {
  readonly id: number;
  readonly username: string;
  readonly status: PresenceStatus;
  /** 打牌中才有；别人点"加入"时用它 */
  readonly roomCode: string | null;
  /** 本次在线开始的时间戳（前端可以显示"刚上线"） */
  readonly onlineSince: number;
}

/** 大厅心跳的有效期。留得比轮询间隔（15s）宽很多，避免切标签页被浏览器降频就"掉线" */
export const PRESENCE_TTL_MS = 90_000;

interface Entry {
  id: number;
  username: string;
  /** 最近一次心跳 */
  lastSeen: number;
  /** 在线起点 */
  since: number;
}

const beats = new Map<number, Entry>();
/**
 * 坐在房间里的人：userId → (房号 → 用户名)。
 *
 * 用"每个账号可以同时坐在多个房间"的结构，因为服务端确实允许（同账号只在**同一个房间**里
 * 有去重检查，跨房间不限制）。如果只记一个房号，测试里"同一账号再进另一个房号"会把前一个
 * 覆盖掉，离开第二个房间时又会把整个人从在线列表里删掉。
 */
const seated = new Map<number, Map<string, string>>();

/** 大厅心跳（`/api/presence` 每次调用都会顺带调它） */
export function touch(userId: number, username: string, now = Date.now()): void {
  const prev = beats.get(userId);
  beats.set(userId, {
    id: userId,
    username,
    lastSeen: now,
    since: prev?.since ?? now,
  });
}

/** 坐进房间：状态立刻变"打牌中"，不再依赖心跳 */
export function enterRoom(userId: number, username: string, roomCode: string, now = Date.now()): void {
  touch(userId, username, now);
  const rooms = seated.get(userId) ?? new Map<string, string>();
  rooms.set(roomCode, username);
  seated.set(userId, rooms);
}

/** 离开某个房间（主动退出 / 托管超时释放）。还有别的房间就把人留着 */
export function leaveRoom(userId: number, roomCode: string): void {
  const rooms = seated.get(userId);
  if (!rooms) return;
  rooms.delete(roomCode);
  if (rooms.size === 0) seated.delete(userId);
}

/**
 * 当前在线的人。自己排最前，其余"打牌中"优先，再按名字。
 * 顺手清理过期的心跳（没有定时器，靠读的时候扫，够用）。
 */
export function snapshot(selfId: number | null, now = Date.now()): PresenceRow[] {
  for (const [id, e] of beats) {
    if (!seated.has(id) && now - e.lastSeen > PRESENCE_TTL_MS) beats.delete(id);
  }
  // 在房里但心跳早过期的人（比如刚进房、还没调过接口）也要补进来
  const rows: PresenceRow[] = [];
  const seen = new Set<number>();
  for (const [id, e] of beats) {
    seen.add(id);
    rows.push({
      id,
      username: e.username,
      status: seated.has(id) ? 'playing' : 'lobby',
      roomCode: roomsOf(id),
      onlineSince: e.since,
    });
  }
  for (const [id, rooms] of seated) {
    if (seen.has(id)) continue;
    const [roomCode, username] = [...rooms.entries()][0] ?? [null, ''];
    rows.push({ id, username, status: 'playing', roomCode, onlineSince: now });
  }

  rows.sort((a, b) => {
    if (a.id === selfId) return -1;
    if (b.id === selfId) return 1;
    if (a.status !== b.status) return a.status === 'playing' ? -1 : 1;
    return a.username.localeCompare(b.username, 'zh');
  });
  return rows;
}

/** 房间销毁时清掉它名下所有座位（房间里其他人不受影响） */
export function clearRoom(roomCode: string): void {
  for (const [id, rooms] of seated) {
    rooms.delete(roomCode);
    if (rooms.size === 0) seated.delete(id);
  }
}

/** 这个人在哪个房间（多开时取第一个，列表只需要一个"加入"入口） */
function roomsOf(userId: number): string | null {
  const rooms = seated.get(userId);
  if (!rooms || rooms.size === 0) return null;
  return [...rooms.keys()][0];
}

/** 仅供测试：把内存清干净 */
export function resetPresence(): void {
  beats.clear();
  seated.clear();
}
