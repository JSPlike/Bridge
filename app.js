import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes, createHash, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { extname, join, normalize } from 'node:path';

const scryptP = promisify(scrypt);
const DAY = 86_400_000;
const SESSION_MS = 30 * DAY;
const INVITE_MS = 7 * DAY;
const MAX_PHOTOS = 6;
const MAX_BODY = 100_000;
const MAX_CARD_BODY = 6_000_000; // 로그인한 회원이 사진을 올릴 때만
const PUBLIC = new URL('./public/', import.meta.url).pathname;
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.svg': 'image/svg+xml',
};

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, message) => { throw new HttpError(status, message); };
const sha = (s) => createHash('sha256').update(s).digest('hex');
const secret = (n = 24) => randomBytes(n).toString('base64url');
const mask = (name) => [...name][0] + '○'.repeat(Math.max(1, [...name].length - 1));

async function hashPw(pw) {
  const salt = secret(16);
  return `${salt}:${(await scryptP(pw, salt, 32)).toString('hex')}`;
}
async function checkPw(pw, stored) {
  const [salt, hash] = stored.split(':');
  return timingSafeEqual(await scryptP(pw, salt, 32), Buffer.from(hash, 'hex'));
}
const DUMMY_PW = await hashPw(secret());

function text(body, key, label, max, { required = true } = {}) {
  const v = body[key] ?? '';
  if (typeof v !== 'string') fail(400, `${label} 형식이 올바르지 않아요.`);
  const s = v.trim();
  if (required && !s) fail(400, `${label}을(를) 입력해 주세요.`);
  if ([...s].length > max) fail(400, `${label}은(는) ${max}자까지 쓸 수 있어요.`);
  return s;
}

function parsePhoto(dataUrl) {
  const m = /^data:image\/[a-z]+;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl));
  const buf = m && Buffer.from(m[1], 'base64');
  // 선언된 형식을 믿지 않고 실제 바이트로 판별한다.
  if (buf && buf.length > 100) {
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return [buf, 'image/jpeg'];
    if (buf.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return [buf, 'image/png'];
  }
  fail(400, 'JPG 또는 PNG 사진만 올릴 수 있어요.');
}

export function createApp(db, { now = Date.now } = {}) {
  const get = (sql, ...a) => db.prepare(sql).get(...a);
  const all = (sql, ...a) => db.prepare(sql).all(...a);
  const run = (sql, ...a) => db.prepare(sql).run(...a);
  const tx = (fn) => {
    db.exec('BEGIN IMMEDIATE');
    try { const r = fn(); db.exec('COMMIT'); return r; }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  };

  // ── 권한 규칙 ─────────────────────────────────────────
  const connected = (x, y) =>
    !!get('SELECT 1 FROM connections WHERE a = ? AND b = ?', Math.min(x, y), Math.max(x, y));
  const myFriendCard = (uid, id) =>
    get("SELECT * FROM cards WHERE id = ? AND owner_id = ? AND kind = 'friend'", id, uid)
    ?? fail(404, '소개장을 찾을 수 없어요.');
  const selfCard = (uid) => get("SELECT * FROM cards WHERE owner_id = ? AND kind = 'self'", uid);
  /** 동의를 마쳤고, 나와 직접 연결된 지인이 올린 소개장만 볼 수 있다. */
  const visibleCard = (uid, id) => {
    const c = get("SELECT * FROM cards WHERE id = ? AND kind = 'friend' AND status = 'active'", id);
    if (!c || !connected(uid, c.owner_id)) fail(404, '볼 수 없는 소개장이에요.');
    return c;
  };
  const canSeePhoto = (uid, c) =>
    c.owner_id === uid
    || (c.kind === 'friend' && c.status === 'active' && connected(uid, c.owner_id))
    || (c.kind === 'self' && !!get(
      `SELECT 1 FROM requests r JOIN cards k ON k.id = r.card_id
       WHERE r.from_user = ? AND k.owner_id = ? AND r.status IN ('asked','offered','matched')`, c.owner_id, uid));

  // ── 응답 모양 ─────────────────────────────────────────
  const view = (c, { full = false, photoPath = '/api/photo' } = {}) => ({
    id: c.id, name: full ? c.name : mask(c.name), gender: c.gender, birthYear: c.birth_year,
    area: c.area, job: c.job, intro: c.intro, ideal: c.ideal, comment: c.comment,
    photos: all('SELECT id FROM photos WHERE card_id = ? ORDER BY pos', c.id).map((p) => ({ id: p.id, url: `${photoPath}/${p.id}` })),
  });
  const userName = (id) => get('SELECT name FROM users WHERE id = ?', id).name;

  function readCard(body, kind) {
    const f = {
      name: text(body, 'name', '이름', 20),
      gender: body.gender,
      birth_year: Number(body.birthYear),
      area: text(body, 'area', '사는 곳', 30),
      job: text(body, 'job', '하는 일', 40),
      intro: text(body, 'intro', '소개', 600),
      ideal: text(body, 'ideal', '만나고 싶은 사람', 300, { required: false }),
      comment: kind === 'friend' ? text(body, 'comment', '주선자의 한마디', 200) : '',
    };
    if (!['F', 'M'].includes(f.gender)) fail(400, '성별을 선택해 주세요.');
    const year = new Date(now()).getFullYear();
    if (!Number.isInteger(f.birth_year) || f.birth_year < year - 90) fail(400, '태어난 해를 확인해 주세요.');
    if (f.birth_year > year - 20) fail(400, '만 19세 이상만 등록할 수 있어요.');
    return f;
  }
  /** photos: 보여 줄 순서대로, 유지할 기존 사진의 id(숫자) 또는 새 사진(data URL). */
  function savePhotos(cardId, photos) {
    if (!Array.isArray(photos) || photos.length > MAX_PHOTOS) fail(400, `사진은 ${MAX_PHOTOS}장까지 올릴 수 있어요.`);
    const mine = new Set(all('SELECT id FROM photos WHERE card_id = ?', cardId).map((p) => p.id));
    photos.forEach((p, pos) => {
      if (typeof p === 'number') {
        if (!mine.delete(p)) fail(400, '사진 정보가 바뀌었어요. 새로고침해 주세요.');
        run('UPDATE photos SET pos = ? WHERE id = ?', pos, p);
      } else {
        const [buf, type] = parsePhoto(p);
        run('INSERT INTO photos (card_id, pos, type, data) VALUES (?,?,?,?)', cardId, pos, type, buf);
      }
    });
    for (const id of mine) run('DELETE FROM photos WHERE id = ?', id);
  }
  function saveCard(id, f, body) {
    run(`UPDATE cards SET name=?, gender=?, birth_year=?, area=?, job=?, intro=?, ideal=?, comment=?, updated_at=? WHERE id=?`,
      f.name, f.gender, f.birth_year, f.area, f.job, f.intro, f.ideal, f.comment, now(), id);
    if (body.photos !== undefined) savePhotos(id, body.photos);
  }
  function insertCard(uid, kind, f) {
    return Number(run(
      `INSERT INTO cards (owner_id, kind, status, token, name, gender, birth_year, area, job, intro, ideal, comment, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      uid, kind, kind === 'self' ? 'active' : 'pending', kind === 'friend' ? secret() : null,
      f.name, f.gender, f.birth_year, f.area, f.job, f.intro, f.ideal, f.comment, now()).lastInsertRowid);
  }
  /** 기대한 상태일 때만 바꾼다. 이미 처리된 요청이면 409. */
  const move = (id, from, to) => {
    if (!run('UPDATE requests SET status = ?, updated_at = ? WHERE id = ? AND status = ?', to, now(), id, from).changes)
      fail(409, '이미 처리된 요청이에요. 새로고침해 주세요.');
  };

  // ── 세션 ──────────────────────────────────────────────
  const attempts = new Map();
  function throttle(key) {
    const t = now();
    if (attempts.size > 10_000) for (const [k, v] of attempts) if (v.until < t) attempts.delete(k);
    const a = attempts.get(key);
    if (!a || a.until < t) attempts.set(key, { n: 1, until: t + 15 * 60_000 });
    else if (++a.n > 10) fail(429, '로그인 시도가 너무 많아요. 15분 뒤에 다시 해 주세요.');
  }
  const cookie = (req, value, age) => {
    const https = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    return `sid=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${age}${https}`;
  };
  function startSession(ctx, uid) {
    const t = secret(32);
    run('DELETE FROM sessions WHERE expires_at < ?', now());
    run('INSERT INTO sessions VALUES (?,?,?)', sha(t), uid, now() + SESSION_MS);
    ctx.res.setHeader('Set-Cookie', cookie(ctx.req, t, SESSION_MS / 1000));
    return { id: uid, name: userName(uid) };
  }
  const sid = (req) => /(?:^|;\s*)sid=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1];
  function currentUser(req) {
    const t = sid(req);
    return t ? get(`SELECT u.id, u.name FROM sessions s JOIN users u ON u.id = s.user_id
                    WHERE s.token_hash = ? AND s.expires_at > ?`, sha(t), now()) : undefined;
  }

  // ── 라우트 ────────────────────────────────────────────
  // auth: 'user' 로그인 필요 | 'card' 본인 확인 링크 필요 | undefined 공개
  const routes = [];
  const route = (method, path, auth, fn) => routes.push({
    method, auth, fn, re: new RegExp(`^/api${path.replace(/:id/g, '(\\d+)').replace(/:code/g, '([\\w-]+)')}$`),
  });

  route('POST', '/signup', undefined, async (ctx) => {
    const { body } = ctx;
    const login = text(body, 'loginId', '아이디', 30).toLowerCase();
    if (!/^[a-z0-9_.-]{4,30}$/.test(login)) fail(400, '아이디는 영문 소문자와 숫자로 4자 이상 써 주세요.');
    const name = text(body, 'name', '이름', 20);
    if (typeof body.password !== 'string' || body.password.length < 8 || body.password.length > 200)
      fail(400, '비밀번호는 8자 이상이어야 해요.');
    if (body.adult !== true) fail(400, '만 19세 이상만 가입할 수 있어요.');
    const pw = await hashPw(body.password);
    if (get('SELECT 1 FROM users WHERE login_id = ?', login)) fail(409, '이미 쓰고 있는 아이디예요.');
    const id = Number(run('INSERT INTO users (login_id, name, pw, created_at) VALUES (?,?,?,?)', login, name, pw, now()).lastInsertRowid);
    return startSession(ctx, id);
  });
  route('POST', '/login', undefined, async (ctx) => {
    const login = text(ctx.body, 'loginId', '아이디', 30).toLowerCase();
    const key = `${login}|${ctx.req.socket.remoteAddress}`;
    throttle(key);
    const u = get('SELECT * FROM users WHERE login_id = ?', login);
    const ok = await checkPw(String(ctx.body.password ?? '').slice(0, 200), u?.pw ?? DUMMY_PW);
    if (!u || !ok) fail(401, '아이디 또는 비밀번호가 맞지 않아요.');
    attempts.delete(key);
    return startSession(ctx, u.id);
  });
  route('POST', '/logout', undefined, (ctx) => {
    const t = sid(ctx.req);
    if (t) run('DELETE FROM sessions WHERE token_hash = ?', sha(t));
    ctx.res.setHeader('Set-Cookie', cookie(ctx.req, '', 0));
  });
  route('GET', '/me', undefined, ({ req }) => {
    const u = currentUser(req);
    if (!u) return { user: null };
    const c = selfCard(u.id);
    return {
      user: u,
      self: c ? { ...view(c, { full: true }), contact: c.contact } : null,
      friends: all(`SELECT u.id, u.name,
          (SELECT count(*) FROM cards c WHERE c.owner_id = u.id AND c.kind = 'friend' AND c.status = 'active') cards
        FROM connections x JOIN users u ON u.id = CASE WHEN x.a = ? THEN x.b ELSE x.a END
        WHERE x.a = ? OR x.b = ? ORDER BY u.name`, u.id, u.id, u.id),
      todo: get(`SELECT count(*) n FROM requests r JOIN cards c ON c.id = r.card_id
                 WHERE c.owner_id = ? AND r.status = 'asked'`, u.id).n,
    };
  });
  route('DELETE', '/me', 'user', async ({ user, body, req, res }) => {
    const u = get('SELECT * FROM users WHERE id = ?', user.id);
    if (!await checkPw(String(body.password ?? ''), u.pw)) fail(403, '비밀번호가 맞지 않아요.');
    run('DELETE FROM users WHERE id = ?', user.id);
    res.setHeader('Set-Cookie', cookie(req, '', 0));
  });

  // 내 소개장
  route('PUT', '/me/card', 'user', ({ user, body }) => tx(() => {
    const f = readCard(body, 'self');
    const contact = text(body, 'contact', '연락처', 60);
    const id = selfCard(user.id)?.id ?? insertCard(user.id, 'self', f);
    saveCard(id, f, body);
    run('UPDATE cards SET contact = ? WHERE id = ?', contact, id);
  }));

  // 지인 맺기: 7일 유효, 한 번만 쓸 수 있는 초대 링크
  route('POST', '/invites', 'user', ({ user }) => {
    run('DELETE FROM invites WHERE expires_at < ?', now());
    const code = secret(12);
    run('INSERT INTO invites VALUES (?,?,?)', code, user.id, now() + INVITE_MS);
    return { code };
  });
  const invite = (code) => get('SELECT * FROM invites WHERE code = ? AND expires_at > ?', code, now())
    ?? fail(404, '이미 사용했거나 기간이 지난 초대예요. 새 링크를 부탁해 보세요.');
  route('GET', '/invites/:code', undefined, ({ params }) => ({ name: userName(invite(params[0]).user_id) }));
  route('POST', '/invites/:code', 'user', ({ user, params }) => tx(() => {
    const i = invite(params[0]);
    if (i.user_id === user.id) fail(400, '내가 만든 초대예요. 지인에게 보내 주세요.');
    run('INSERT OR IGNORE INTO connections VALUES (?,?)', Math.min(user.id, i.user_id), Math.max(user.id, i.user_id));
    run('DELETE FROM invites WHERE code = ?', i.code);
  }));
  route('DELETE', '/friends/:id', 'user', ({ user, params }) => tx(() => {
    const other = Number(params[0]);
    run('DELETE FROM connections WHERE a = ? AND b = ?', Math.min(user.id, other), Math.max(user.id, other));
    run(`UPDATE requests SET status = 'cancelled', updated_at = ? WHERE status IN ('asked','offered') AND (
           (from_user = ? AND card_id IN (SELECT id FROM cards WHERE owner_id = ?)) OR
           (from_user = ? AND card_id IN (SELECT id FROM cards WHERE owner_id = ?)))`,
      now(), user.id, other, other, user.id);
  }));

  // 둘러보기
  const myRequest = (uid, cardId) =>
    get("SELECT status FROM requests WHERE card_id = ? AND from_user = ? AND status <> 'cancelled'", cardId, uid)?.status ?? null;
  route('GET', '/feed', 'user', ({ user }) => all(
    `SELECT c.*, u.name owner_name FROM cards c JOIN users u ON u.id = c.owner_id
     JOIN connections x ON (x.a = ? AND x.b = c.owner_id) OR (x.b = ? AND x.a = c.owner_id)
     WHERE c.kind = 'friend' AND c.status = 'active' ORDER BY c.consented_at DESC`, user.id, user.id,
  ).map((c) => ({ ...view(c), via: c.owner_name, request: myRequest(user.id, c.id) })));
  route('GET', '/feed/:id', 'user', ({ user, params }) => {
    const c = visibleCard(user.id, Number(params[0]));
    return { ...view(c), via: userName(c.owner_id), request: myRequest(user.id, c.id) };
  });
  const sendPhoto = (res, p) => {
    res.writeHead(200, { 'Content-Type': p.type, 'Cache-Control': 'private, no-store' });
    res.end(Buffer.from(p.data));
  };
  const photo = (id) => get('SELECT * FROM photos WHERE id = ?', Number(id)) ?? fail(404, '사진을 찾을 수 없어요.');
  route('GET', '/photo/:id', 'user', ({ user, params, res }) => {
    const p = photo(params[0]);
    if (!canSeePhoto(user.id, get('SELECT * FROM cards WHERE id = ?', p.card_id))) fail(404, '사진을 찾을 수 없어요.');
    sendPhoto(res, p);
  });

  // 내가 주선하는 지인
  route('GET', '/cards', 'user', ({ user }) =>
    all("SELECT * FROM cards WHERE owner_id = ? AND kind = 'friend' ORDER BY id DESC", user.id)
      .map((c) => ({ ...view(c, { full: true }), status: c.status, token: c.token })));
  route('POST', '/cards', 'user', ({ user, body }) => tx(() => {
    const f = readCard(body, 'friend');
    const id = insertCard(user.id, 'friend', f);
    saveCard(id, f, body);
    return { id };
  }));
  route('PUT', '/cards/:id', 'user', ({ user, params, body }) => tx(() => {
    const c = myFriendCard(user.id, Number(params[0]));
    saveCard(c.id, readCard(body, 'friend'), body);
    // 내용이 바뀌면 이전 동의는 효력이 없다. 본인이 다시 확인할 때까지 비공개.
    run("UPDATE cards SET status = 'pending', consented_at = NULL WHERE id = ?", c.id);
  }));
  route('DELETE', '/cards/:id', 'user', ({ user, params }) => {
    run('DELETE FROM cards WHERE id = ?', myFriendCard(user.id, Number(params[0])).id);
  });

  // 소개 요청
  route('POST', '/feed/:id/request', 'user', ({ user, params, body }) => tx(() => {
    const c = visibleCard(user.id, Number(params[0]));
    if (!selfCard(user.id)) fail(400, '먼저 내 소개장을 써 주세요. 상대도 나를 알아야 하니까요.');
    if (myRequest(user.id, c.id)) fail(409, '이미 소개를 부탁한 분이에요.');
    run('INSERT INTO requests (card_id, from_user, message, status, updated_at) VALUES (?,?,?,?,?)',
      c.id, user.id, text(body, 'message', '메시지', 300), 'asked', now());
  }));
  route('GET', '/requests', 'user', ({ user }) => ({
    sent: all('SELECT * FROM requests WHERE from_user = ? ORDER BY updated_at DESC', user.id).map((r) => {
      const c = get('SELECT * FROM cards WHERE id = ?', r.card_id);
      const matched = r.status === 'matched';
      return {
        id: r.id, status: r.status, message: r.message, via: userName(c.owner_id),
        card: { id: c.id, name: matched ? c.name : mask(c.name), birthYear: c.birth_year, area: c.area, job: c.job },
        contact: matched ? c.contact : null,
      };
    }),
    received: all(`SELECT r.* FROM requests r JOIN cards c ON c.id = r.card_id
                   WHERE c.owner_id = ? AND r.status <> 'cancelled' ORDER BY r.status = 'asked' DESC, r.updated_at DESC`, user.id)
      .map((r) => {
        const c = get('SELECT * FROM cards WHERE id = ?', r.card_id);
        const open = r.status !== 'declined';
        return {
          id: r.id, status: r.status, message: r.message,
          from: open ? view(selfCard(r.from_user), { full: true }) : { name: userName(r.from_user) },
          card: { id: c.id, name: c.name, status: c.status, token: c.token },
        };
      }),
  }));
  route('POST', '/requests/:id/:code', 'user', ({ user, params }) => {
    const [id, action] = [Number(params[0]), params[1]];
    const r = get('SELECT r.*, c.owner_id, c.status card_status FROM requests r JOIN cards c ON c.id = r.card_id WHERE r.id = ?', id);
    if (action === 'cancel' && r?.from_user === user.id) {
      if (r.status === 'asked' || r.status === 'offered') return move(id, r.status, 'cancelled');
      fail(409, '이미 처리된 요청이에요.');
    }
    if (r?.owner_id === user.id) {
      if (action === 'decline') return move(id, 'asked', 'declined');
      if (action === 'offer') {
        if (r.card_status !== 'active') fail(409, '지인이 소개장을 다시 확인한 뒤에 전할 수 있어요.');
        return move(id, 'asked', 'offered');
      }
    }
    fail(404, '요청을 찾을 수 없어요.');
  });

  // 소개받는 본인: 가입 없이 개인 링크로 확인
  route('GET', '/mine', 'card', ({ card }) => ({
    ...view(card, { full: true, photoPath: '/api/mine/photo' }), version: card.updated_at, status: card.status, contact: card.contact, via: userName(card.owner_id),
    requests: all("SELECT * FROM requests WHERE card_id = ? AND status IN ('offered','matched') ORDER BY updated_at DESC", card.id)
      .map((r) => {
        const s = selfCard(r.from_user);
        const matched = r.status === 'matched';
        return { id: r.id, status: r.status, message: r.message, from: view(s, { full: matched, photoPath: '/api/mine/photo' }), contact: matched ? s.contact : null };
      }),
  }));
  route('GET', '/mine/photo/:id', 'card', ({ card, params, res }) => {
    const p = photo(params[0]);
    // 내 소개장 사진이거나, 나에게 전달된 요청을 보낸 사람의 소개장 사진만.
    if (p.card_id !== card.id && !get(`SELECT 1 FROM requests r JOIN cards s ON s.owner_id = r.from_user AND s.kind = 'self'
        WHERE r.card_id = ? AND r.status IN ('offered','matched') AND s.id = ?`, card.id, p.card_id)) fail(404, '사진을 찾을 수 없어요.');
    sendPhoto(res, p);
  });
  route('POST', '/mine/consent', 'card', ({ card, body }) => {
    if (body.agree !== true) fail(400, '공개 동의에 체크해 주세요.');
    // 확인하던 사이 주선자가 내용을 바꿨다면 새 내용을 보고 다시 동의해야 한다.
    if (card.status === 'pending' && body.version !== card.updated_at) fail(409, '소개장 내용이 방금 바뀌었어요. 새로고침해서 다시 확인해 주세요.');
    run("UPDATE cards SET status = 'active', contact = ?, consented_at = ? WHERE id = ?",
      text(body, 'contact', '연락처', 60), now(), card.id);
  });
  route('POST', '/mine/pause', 'card', ({ card }) => {
    run("UPDATE cards SET status = 'paused' WHERE id = ? AND status = 'active'", card.id);
  });
  route('DELETE', '/mine', 'card', ({ card }) => { run('DELETE FROM cards WHERE id = ?', card.id); });
  route('POST', '/mine/requests/:id/:code', 'card', ({ card, params }) => {
    const id = Number(params[0]);
    if (!get('SELECT 1 FROM requests WHERE id = ? AND card_id = ?', id, card.id)) fail(404, '요청을 찾을 수 없어요.');
    if (params[1] === 'decline') return move(id, 'offered', 'declined');
    if (params[1] !== 'accept') fail(404, '없는 동작이에요.');
    if (card.status !== 'active') fail(409, '소개장을 공개한 뒤에 수락할 수 있어요.');
    move(id, 'offered', 'matched');
  });

  // ── HTTP ──────────────────────────────────────────────
  async function readBody(req, max) {
    // JSON 만 받는다 (다른 사이트의 폼 전송을 막는 CSRF 방어를 겸한다).
    if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) fail(415, '잘못된 요청 형식이에요.');
    const chunks = []; let size = 0;
    for await (const c of req) {
      if ((size += c.length) > max) fail(413, '사진 용량이 너무 커요.');
      chunks.push(c);
    }
    let body;
    try { body = JSON.parse(Buffer.concat(chunks).toString() || '{}'); } catch { /* 아래에서 처리 */ }
    if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, '잘못된 요청이에요.');
    return body;
  }
  async function api(req, res, path) {
    for (const r of routes) {
      const m = r.method === req.method && r.re.exec(path);
      if (!m) continue;
      const ctx = { req, res, params: m.slice(1), body: {} };
      if (r.auth === 'user') ctx.user = currentUser(req) ?? fail(401, '로그인이 필요해요.');
      if (req.method !== 'GET') ctx.body = await readBody(req, ctx.user ? MAX_CARD_BODY : MAX_BODY);
      if (r.auth === 'card') ctx.card = get('SELECT * FROM cards WHERE token = ?', String(req.headers['x-card-token'] ?? ''))
        ?? fail(404, '삭제되었거나 잘못된 링크예요.');
      const out = await r.fn(ctx);
      if (!res.writableEnded) {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify(out ?? { ok: true }));
      }
      return;
    }
    fail(404, '없는 주소예요.');
  }
  async function asset(res, path) {
    const file = normalize(join(PUBLIC, path === '/' ? 'index.html' : path));
    if (!file.startsWith(PUBLIC)) fail(404, 'Not found');
    let data;
    try { data = await readFile(file); } catch { fail(404, 'Not found'); }
    res.writeHead(200, {
      'Content-Type': MIME[extname(file)] ?? 'application/octet-stream',
      'Cache-Control': file.endsWith('.woff2') ? 'public, max-age=31536000' : 'no-cache',
    });
    res.end(data);
  }

  return http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Robots-Tag', 'noindex');
    res.setHeader('Content-Security-Policy',
      "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    try {
      const path = decodeURIComponent(req.url.split('?')[0]);
      if (path.startsWith('/api/')) await api(req, res, path);
      else await asset(res, path);
    } catch (e) {
      const status = e instanceof HttpError ? e.status : e instanceof URIError ? 400 : 500;
      if (status === 500) console.error(e);
      if (res.headersSent) return res.end();
      if (status === 413) res.setHeader('Connection', 'close');
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: status === 500 ? '잠시 문제가 생겼어요. 다시 시도해 주세요.' : e.message }));
    }
  });
}
