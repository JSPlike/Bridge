const app = document.getElementById('app');
const toastEl = document.getElementById('toast');
let me = null;          // GET /api/me 결과
let cardToken = null;   // 소개받는 본인이 연 개인 링크의 토큰

// ── 도구 ────────────────────────────────────────────────
class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const fmt = (v) => v == null || v === false ? '' : Array.isArray(v) ? v.map(fmt).join('') : v instanceof Raw ? v.s : esc(v);
/** 끼워 넣는 값은 모두 자동으로 이스케이프된다. */
const html = (s, ...v) => new Raw(s.reduce((out, part, i) => out + fmt(v[i - 1]) + part));
const $ = (sel) => app.querySelector(sel);

async function api(method, path, body) {
  const headers = {};
  if (method !== 'GET') headers['Content-Type'] = 'application/json';
  if (cardToken) headers['X-Card-Token'] = cardToken;
  let res;
  try { res = await fetch(`/api${path}`, { method, headers, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) }); }
  catch { throw new Error('인터넷 연결을 확인해 주세요.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error ?? '문제가 생겼어요.'), { status: res.status });
  return data;
}
let toastTimer;
function toast(msg) {
  toastEl.textContent = msg; toastEl.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => toastEl.classList.remove('on'), 3500);
}
async function share(url, message) {
  if (navigator.share && matchMedia('(pointer:coarse)').matches) {
    try { await navigator.share({ text: message, url }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(`${message}\n${url}`); toast('링크를 복사했어요. 메신저에 붙여 넣어 보내세요.'); }
  catch { prompt('이 링크를 복사해 보내세요.', url); }
}
const shareCard = (token, name) => share(`${location.origin}/#/c/${token}`, `${name}님을 소개하고 싶어서 소개장을 써 봤어요. 확인하고 공개할지 정해 주세요.`);
const on = (sel, type, fn) => app.querySelectorAll(sel).forEach((el) => el.addEventListener(type, (e) => fn(e, el)));
/** 버튼 동작: 중복 클릭을 막고 오류를 알린다. */
const act = (sel, fn) => on(sel, 'click', async (_, el) => {
  el.disabled = true;
  try { await fn(el); } catch (e) { toast(e.message); } finally { el.disabled = false; }
});
const submit = (sel, fn) => on(sel, 'submit', async (e, form) => {
  e.preventDefault();
  const btn = form.querySelector('[type=submit]'); const err = form.querySelector('.err');
  btn.disabled = true; err.textContent = '';
  try { await fn(Object.fromEntries(new FormData(form)), form); }
  catch (x) { err.textContent = x.message; } finally { btn.disabled = false; }
});
const go = (hash) => { if (location.hash === hash) render(); else location.hash = hash; };

// ── 그림 ────────────────────────────────────────────────
const COLORS = [['#ee4327', '#ffc9b8'], ['#2747c7', '#c3d2ff'], ['#1f1b36', '#ffd23f'], ['#c7356f', '#ffd0e0'], ['#0f7a78', '#bfe9e2']];
const MAX_PHOTOS = 6;
const blank = (p) => {
  const [fg, bg] = COLORS[p.id % COLORS.length];
  return html`<svg viewBox="0 0 80 100" preserveAspectRatio="xMidYMax slice" aria-hidden="true"><path fill="${bg}" d="M0 0h80v100H0z"/><circle cx="40" cy="42" r="16" fill="${fg}"/><path d="M8 100c0-26 12-37 32-37s32 11 32 37z" fill="${fg}"/><path d="M40 63l-7 1 7 11 7-11z" fill="${bg}"/></svg>`;
};
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=';
/** 개인 링크 화면의 사진은 토큰 헤더가 필요해서 loadPhotos()가 따로 불러온다. */
const img = (url, alt, lazy) => cardToken ? html`<img src="${BLANK}" data-photo="${url}" alt="${alt}">` : html`<img src="${url}" alt="${alt}" ${lazy && new Raw('loading="lazy"')}>`;
function loadPhotos() {
  const headers = { 'X-Card-Token': cardToken };
  app.querySelectorAll('[data-photo]').forEach(async (el) => {
    try {
      const res = await fetch(el.dataset.photo, { headers });
      if (!res.ok) return;
      const url = URL.createObjectURL(await res.blob());
      el.onload = () => URL.revokeObjectURL(url);
      el.src = url;
    } catch { /* 사진 없이도 화면은 쓸 수 있다 */ }
  });
}
/** 대표 사진 한 장 */
const pic = (p, cls = '') => html`<div class="pic ${cls}">${p.photos?.length ? img(p.photos[0].url, `${p.name}님 사진`) : blank(p)}</div>`;
/** 넘겨 보는 사진. 손가락으로 밀거나, 화살표 버튼·방향키로 넘긴다. */
const slider = (p, href) => {
  const n = p.photos.length;
  const wrap = (x) => href ? html`<a href="${href}" tabindex="-1" class="slide">${x}</a>` : html`<div class="slide">${x}</div>`;
  if (n < 2) return html`<div class="pic">${wrap(n ? img(p.photos[0].url, `${p.name}님 사진`) : blank(p))}</div>`;
  return html`<div class="pic slider" role="group" aria-label="${p.name}님 사진 ${n}장"><div class="track" tabindex="0">${p.photos.map((x, i) => wrap(img(x.url, `${p.name}님 사진 ${i + 1}`, i > 0)))}</div>
    <button type="button" class="nav prev" data-step="-1" aria-label="이전 사진" hidden></button><button type="button" class="nav next" data-step="1" aria-label="다음 사진"></button>
    <span class="count">1 / ${n}</span></div>`;
};
app.addEventListener('click', (e) => {
  const b = e.target.closest('[data-step]');
  if (!b) return;
  const track = b.parentElement.querySelector('.track');
  const at = Math.round(track.scrollLeft / track.clientWidth);
  track.scrollTo({ left: (at + Number(b.dataset.step)) * track.clientWidth, behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' });
});
app.addEventListener('scroll', (e) => {
  if (!e.target.classList?.contains('track')) return;
  const box = e.target.parentElement; const n = e.target.children.length;
  const at = Math.round(e.target.scrollLeft / e.target.clientWidth);
  box.querySelector('.count').textContent = `${at + 1} / ${n}`;
  box.querySelector('.prev').hidden = at === 0;
  box.querySelector('.next').hidden = at === n - 1;
}, true);
function dolls() {
  const doll = (x, color, shade, label, skirt) => `<g transform="translate(${x} 0)">
    <ellipse cx="0" cy="392" rx="92" ry="9" fill="#e3b21c"/>
    <path d="M-34 262h26v128h-26zM8 262h26v128H8z" fill="${shade}"/>
    <path d="${skirt ? 'M-38 138h76l44 164H-82z' : 'M-46 138h92v158h-92z'}" fill="${color}"/>
    <path d="M-30 138C-90 150-128 196-150 214l16 22c34-18 74-44 100-52zM30 138c60 12 98 58 120 76l-16 22c-34-18-74-44-100-52z" fill="${color}"/>
    <circle cx="0" cy="84" r="46" fill="${color}"/><path d="M0 38a46 46 0 0 1 0 92 60 60 0 0 0 0-92z" fill="${shade}"/>
    <text x="0" y="228" text-anchor="middle" fill="#fff" font-size="${label.length > 3 ? 19 : 26}" font-weight="700">${label}</text></g>`;
  return new Raw(`<svg viewBox="0 0 1100 400" role="img" aria-label="나, 지인, 지인의 지인이 차례로 손을 잡은 종이 인형">
    ${doll(-34, '#fff', '#f3e3a6', '', true)}${doll(1134, '#fff', '#f3e3a6', '', false)}
    ${doll(258, '#d93a1f', '#b02a12', '나', true)}${doll(550, '#1f1b36', '#0f0c20', '지인', false)}${doll(842, '#2747c7', '#1a3298', '지인의 지인', true)}</svg>`);
}

// ── 공통 조각 ───────────────────────────────────────────
const age = (y) => `${y}년생`;
const line = (p) => `${age(p.birthYear)} · ${p.area} · ${p.job}`;
const chain = (via, name) => html`<div class="chain"><span>나</span><i></i><span>${via}</span><i></i><span>${name}</span></div>`;
const facts = (p) => html`<div class="facts stack"><div><h3>소개</h3><p class="pre">${p.intro}</p></div>
  ${p.ideal && html`<div><h3>이런 분을 만나고 싶어요</h3><p class="pre">${p.ideal}</p></div>`}</div>`;
const TABS = [['#/', '둘러보기'], ['#/cards', '주선하기'], ['#/requests', '소개 요청'], ['#/me', '나']];
function page(tab, body, { narrow } = {}) {
  app.innerHTML = html`<header class="top"><div><a class="brand" href="#/">지인의 지인</a>
    <nav aria-label="주 메뉴">${TABS.map(([h, t]) => html`<a href="${h}" ${h === tab && new Raw('aria-current="page"')}>${t}${h === '#/requests' && me.todo > 0 && html`<b aria-label="확인할 요청 ${me.todo}건">${me.todo}</b>`}</a>`)}</nav></div></header>
    <main class="${narrow ? 'narrow' : ''}">${body}</main>`;
}
const plain = (body) => { app.innerHTML = html`<header class="top"><div><a class="brand" href="#/">지인의 지인</a></div></header><main class="narrow">${body}</main>`; };

// ── 가입 전 ─────────────────────────────────────────────
function landing() {
  app.innerHTML = html`<div class="hero"><div><div class="row between"><span class="brand">지인의 지인</span><a class="btn ghost" href="#/login">로그인</a></div>
    <h1>아는 사람이<br>아는 사람을 만나요</h1>
    <p>모르는 사람은 나오지 않아요. 내 지인이 직접 추천하고, 본인도 동의한 사람만 소개받습니다.</p>
    <div class="row"><a class="btn go" href="#/signup">시작하기</a></div>${dolls()}</div></div>
    <div class="how"><div><h2>지인이 소개장을 써요</h2><p>친구의 장점을 가장 잘 아는 사람이 대신 씁니다. 본인이 읽고 동의해야 공개돼요.</p></div>
    <div><h2>한 다리만 건너요</h2><p>나와 연결된 지인이 올린 사람만 보여요. 전체 공개나 검색은 없습니다.</p></div>
    <div><h2>둘 다 좋을 때만 이어져요</h2><p>주선자가 전하고 상대가 수락하면, 그때 서로의 연락처가 열려요.</p></div></div>`;
}
const pendingInvite = { get: () => sessionStorage.getItem('invite'), set: (c) => c ? sessionStorage.setItem('invite', c) : sessionStorage.removeItem('invite') };
function auth(signup) {
  plain(html`<form class="stack"><h1>${signup ? '가입하기' : '로그인'}</h1>
    ${signup && html`<label>이름<input name="name" autocomplete="name" maxlength="20" required><small>지인이 알아볼 수 있는 이름을 써 주세요.</small></label>`}
    <label>아이디<input name="loginId" autocomplete="username" autocapitalize="none" maxlength="30" required></label>
    <label>비밀번호<input name="password" type="password" autocomplete="${signup ? 'new-password' : 'current-password'}" ${signup && new Raw('minlength="8"')} required>${signup && html`<small>8자 이상</small>`}</label>
    ${signup && html`<label class="check"><input type="checkbox" name="adult" required><span>만 19세 이상입니다.</span></label>`}
    <p class="err" role="alert"></p><button class="btn go wide" type="submit">${signup ? '가입하기' : '로그인'}</button>
    <p class="small sub">${signup ? html`이미 회원이라면 <a href="#/login">로그인</a>` : html`처음이라면 <a href="#/signup">가입하기</a>`}</p></form>`);
  submit('form', async (f) => {
    await api('POST', signup ? '/signup' : '/login', { ...f, adult: f.adult === 'on' });
    go(pendingInvite.get() ? `#/invite/${pendingInvite.get()}` : '#/');
  });
}
async function invitePage(code) {
  pendingInvite.set(null);
  const { name } = await api('GET', `/invites/${code}`);
  plain(html`<div class="stack"><h1>${name}님이 지인으로 초대했어요</h1>
    <p>지인이 되면 서로가 주선하는 사람들의 소개장을 볼 수 있어요. 실제로 아는 사이일 때만 수락해 주세요.</p>
    ${me.user ? html`<button class="btn go" id="ok">${name}님과 지인 맺기</button>`
      : html`<a class="btn go" href="#/signup">가입하고 수락하기</a><a class="btn ghost" href="#/login">로그인하고 수락하기</a>`}</div>`);
  if (!me.user) pendingInvite.set(code);
  act('#ok', async () => { await api('POST', `/invites/${code}`); toast(`${name}님과 지인이 되었어요.`); go('#/'); });
}
const invite = async () => share(`${location.origin}/#/invite/${(await api('POST', '/invites')).code}`, `${me.user.name}님이 '지인의 지인'에 초대했어요.`);

// ── 둘러보기 ────────────────────────────────────────────
let gender = '';
const REQ = { asked: '주선자가 확인하고 있어요', offered: '상대가 확인하고 있어요', matched: '서로 연결됐어요', declined: '이번엔 이어지지 않았어요', cancelled: '취소한 요청이에요' };
async function feed() {
  const list = await api('GET', '/feed');
  const draw = () => {
    const shown = list.filter((p) => !gender || p.gender === gender);
    page('#/', !me.friends.length ? html`<div class="empty"><h1>먼저 지인을 초대해 보세요</h1><p>지인과 연결되면 그 지인이 추천하는 사람들이 여기에 보여요.</p><button class="btn go" id="invite">초대 링크 보내기</button></div>`
      : html`<h1>지인이 추천하는 사람들</h1>
        <div class="filter" role="group" aria-label="성별">${[['', '모두'], ['F', '여성'], ['M', '남성']].map(([v, t]) => html`<button data-g="${v}" aria-pressed="${String(v === gender)}">${t}</button>`)}</div>
        ${shown.length ? html`<div class="grid">${shown.map((p) => html`<article class="person">${slider(p, `#/p/${p.id}`)}<a href="#/p/${p.id}"><h2>${p.name}</h2><p class="sub">${line(p)}</p>
          <p class="say"><b>${p.via}</b> “${p.comment}”</p>${p.request && html`<p class="state">${REQ[p.request]}</p>`}</a></article>`)}</div>`
        : html`<div class="empty"><h2>아직 소개장이 없어요</h2><p>지인에게 주변의 좋은 사람을 올려 달라고 부탁해 보세요.</p></div>`}`);
    on('[data-g]', 'click', (_, el) => { gender = el.dataset.g; draw(); $(`[data-g="${gender}"]`).focus(); });
    act('#invite', invite);
  };
  draw();
}
async function person(id) {
  const p = await api('GET', `/feed/${id}`);
  page('#/', html`<div class="detail">${slider(p)}<div class="stack">${chain(p.via, p.name)}
    <div><h1>${p.name}</h1><p class="sub">${line(p)}</p></div>
    <div class="quote"><p class="pre">“${p.comment}”</p><p class="small"><b>${p.via}</b></p></div>${facts(p)}
    ${p.request ? html`<div class="box"><b>${REQ[p.request]}</b></div>`
      : !me.self ? html`<div class="box stack"><p>소개를 부탁하려면 내 소개장이 필요해요. 상대도 나를 알아야 하니까요.</p><a class="btn go" href="#/me/edit">내 소개장 쓰기</a></div>`
      : html`<form class="stack"><label>${p.via}님께 소개 부탁하기<textarea name="message" maxlength="300" required placeholder="어떤 점이 궁금했는지 적어 주세요."></textarea><small>${p.via}님이 먼저 읽고, 전하기로 하면 상대에게도 보여요. 내 소개장이 함께 전달돼요.</small></label>
        <p class="err" role="alert"></p><button class="btn go" type="submit">소개 부탁하기</button></form>`}</div></div>`);
  submit('form', async (f) => { await api('POST', `/feed/${id}/request`, f); toast(`${p.via}님께 부탁을 전했어요.`); render(); });
}

// ── 주선하기 ────────────────────────────────────────────
const CARD = { pending: ['본인 확인을 기다려요', 'wait'], active: ['공개 중이에요', ''], paused: ['본인이 쉬는 중이에요', 'off'] };
async function cards() {
  const list = await api('GET', '/cards');
  page('#/cards', html`<div class="row between"><h1>내가 주선하는 사람들</h1><a class="btn go" href="#/cards/new">소개장 쓰기</a></div>
    <p class="sub" style="margin:6px 0 24px">소개장을 쓰고 확인 링크를 본인에게 보내세요. 동의해야 공개돼요.</p>
    ${list.length ? list.map((p) => html`<div class="item"><div class="head">${pic(p, 'mini')}<div><h3>${p.name}</h3><p class="small sub">${line(p)}</p><p class="state ${CARD[p.status][1]}">${CARD[p.status][0]}</p></div></div>
      <div class="row"><button class="btn ${p.status === 'pending' ? '' : 'ghost'}" data-share="${p.token}" data-name="${p.name}">본인에게 확인 링크 보내기</button><a class="btn ghost" href="#/cards/${p.id}">수정</a><button class="link" data-del="${p.id}" data-name="${p.name}">삭제</button></div></div>`)
    : html`<div class="empty"><h2>주변에 좋은 사람이 있나요?</h2><p>친구의 장점을 한 줄만 적어도 충분해요.</p></div>`}`);
  act('[data-share]', (el) => shareCard(el.dataset.share, el.dataset.name));
  act('[data-del]', async (el) => {
    if (!confirm(`${el.dataset.name}님의 소개장과 소개 기록을 모두 삭제할까요?`)) return;
    await api('DELETE', `/cards/${el.dataset.del}`); toast('삭제했어요.'); render();
  });
}
/** 사진을 줄여서 다시 그린다. 이 과정에서 위치 같은 촬영 정보도 지워진다. */
async function shrink(file) {
  let img;
  try { img = await createImageBitmap(file); } catch { throw new Error('열 수 없는 사진이에요. JPG나 PNG로 골라 주세요.'); }
  const k = Math.min(1, 1000 / Math.max(img.width, img.height));
  const c = Object.assign(document.createElement('canvas'), { width: Math.round(img.width * k), height: Math.round(img.height * k) });
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.82);
}
async function editor(kind, id) {
  const self = kind === 'self';
  let p = self ? me.self : id ? (await api('GET', '/cards')).find((c) => c.id === Number(id)) : null;
  if (id && !p) throw new Error('소개장을 찾을 수 없어요.');
  const live = !self && p && p.status !== 'pending';
  p ??= { id: self ? 1 : 0, name: self ? me.user.name : '' };
  const max = new Date().getFullYear() - 20;
  page(self ? '#/me' : '#/cards', html`<form class="stack"><h1>${self ? '내 소개장' : id ? '소개장 수정' : '지인 소개장 쓰기'}</h1>
    <p class="sub">${self ? '소개를 부탁할 때만 주선자와 상대에게 전달돼요. 둘러보기에는 나오지 않아요.' : live ? '내용을 고치면 비공개로 바뀌고, 본인이 다시 확인해야 공개돼요.' : '쓴 뒤에 본인에게 확인 링크를 보내면 돼요. 사진은 본인이 허락한 것만 올려 주세요.'}</p>
    <div class="field">사진<small id="photocount"></small><div id="photos"></div><input type="file" id="photo" accept="image/*" multiple aria-label="사진 고르기"></div>
    <label>이름<input name="name" value="${p.name}" maxlength="20" required><small>연결되기 전에는 성만 보여요.</small></label>
    <div class="two"><label>성별<select name="gender" required><option value="">선택</option>${[['F', '여성'], ['M', '남성']].map(([v, t]) => html`<option value="${v}" ${p.gender === v && new Raw('selected')}>${t}</option>`)}</select></label>
    <label>태어난 해<input name="birthYear" type="number" inputmode="numeric" min="${max - 70}" max="${max}" value="${p.birthYear}" placeholder="1994" required></label></div>
    <div class="two"><label>사는 곳<input name="area" value="${p.area}" maxlength="30" placeholder="서울 마포" required></label><label>하는 일<input name="job" value="${p.job}" maxlength="40" required></label></div>
    ${!self && html`<label>주선자의 한마디<textarea name="comment" maxlength="200" placeholder="어떻게 아는 사이인지, 왜 추천하는지" required>${p.comment}</textarea></label>`}
    <label>${self ? '나는 이런 사람' : '이런 사람이에요'}<textarea name="intro" maxlength="600" required>${p.intro}</textarea></label>
    <label>만나고 싶은 사람<input name="ideal" value="${p.ideal}" maxlength="300"><small>비워 둬도 돼요.</small></label>
    ${self && html`<label>연락처<input name="contact" value="${p.contact}" maxlength="60" placeholder="전화번호나 카카오톡 아이디" required><small>서로 수락한 상대에게만 보여요.</small></label>`}
    <p class="err" role="alert"></p><button class="btn go" type="submit">저장하기</button></form>`, { narrow: true });
  // 기존 사진은 { id, url }, 새로 고른 사진은 { url: data URL }
  let photos = [...(p.photos ?? [])];
  const draw = () => {
    $('#photos').innerHTML = html`${photos.map((x, i) => html`<div class="thumb"><img src="${x.url}" alt="사진 ${i + 1}">${i === 0 && html`<span class="count">대표</span>`}
      <div>${i > 0 && html`<button type="button" data-move="${i}" aria-label="사진 ${i + 1} 앞으로">앞으로</button>`}<button type="button" data-drop="${i}" aria-label="사진 ${i + 1} 빼기">빼기</button></div></div>`)}`;
    $('#photo').disabled = photos.length >= MAX_PHOTOS;
    $('#photocount').textContent = `${photos.length} / ${MAX_PHOTOS}장. 첫 사진이 대표로 보여요.`;
    on('[data-move]', 'click', (_, el) => { const i = Number(el.dataset.move); [photos[i - 1], photos[i]] = [photos[i], photos[i - 1]]; draw(); });
    on('[data-drop]', 'click', (_, el) => { photos.splice(Number(el.dataset.drop), 1); draw(); });
  };
  draw();
  on('#photo', 'change', async (_, el) => {
    const files = [...el.files]; const room = MAX_PHOTOS - photos.length;
    const btn = $('[type=submit]'); btn.disabled = true;
    try { for (const f of files.slice(0, room)) { photos.push({ url: await shrink(f) }); draw(); } }
    catch (e) { toast(e.message); }
    finally { btn.disabled = false; el.value = ''; }
    if (files.length > room) toast(`사진은 ${MAX_PHOTOS}장까지 올릴 수 있어요.`);
  });
  submit('form', async (f) => {
    const body = { ...f, photos: photos.map((x) => x.id ?? x.url) };
    if (self) { await api('PUT', '/me/card', body); toast('저장했어요.'); go('#/me'); return; }
    await api(id ? 'PUT' : 'POST', id ? `/cards/${id}` : '/cards', body);
    toast('저장했어요. 이제 본인에게 확인 링크를 보내세요.'); go('#/cards');
  });
}

// ── 소개 요청 ───────────────────────────────────────────
const contactBox = (name, c) => html`<div class="contact"><small>${name}님 연락처</small>${c}</div>`;
async function requests() {
  const { sent, received } = await api('GET', '/requests');
  const got = { asked: ['내 확인이 필요해요', 'wait'], offered: ['지인의 답을 기다려요', ''], matched: ['두 사람이 연결됐어요', ''], declined: ['이어지지 않았어요', 'off'] };
  page('#/requests', html`<h1 style="margin-bottom:28px">소개 요청</h1>
    <section><h2>내 지인을 소개해 달라는 부탁</h2>${received.length ? received.map((r) => html`<div class="item">
      <div class="head">${r.from.id && pic(r.from, 'mini')}<div><h3>${r.from.name} → ${r.card.name}</h3>${r.from.id && html`<p class="small sub">${line(r.from)}</p>`}<p class="state ${got[r.status][1]}">${got[r.status][0]}</p></div></div>
      <p class="box pre">${r.message}</p>
      ${r.status === 'asked' && html`<details><summary>${r.from.name}님 소개장 보기</summary><div class="stack" style="padding-top:12px">${r.from.photos.length > 0 && slider(r.from)}${facts(r.from)}</div></details>
        ${r.card.status !== 'active' && html`<p class="small">${r.card.name}님이 소개장을 공개한 뒤에 전할 수 있어요.</p>`}
        <div class="row"><button class="btn go" data-r="${r.id}/offer" ${r.card.status !== 'active' && new Raw('disabled')}>${r.card.name}님에게 전하기</button><button class="btn ghost" data-r="${r.id}/decline">정중히 거절</button></div>`}
      ${r.status === 'offered' && html`<div class="row"><button class="btn" data-share="${r.card.token}">${r.card.name}님에게 링크 보내기</button></div>`}</div>`)
      : html`<p class="sub">아직 들어온 부탁이 없어요.</p>`}</section>
    <section><h2>내가 보낸 부탁</h2>${sent.length ? sent.map((r) => html`<div class="item"><div><h3>${r.card.name}</h3><p class="small sub">${line(r.card)} · ${r.via}님 주선</p><p class="state ${['declined', 'cancelled'].includes(r.status) ? 'off' : ''}">${REQ[r.status]}</p></div>
      <p class="box pre">${r.message}</p>${r.contact && contactBox(r.card.name, r.contact)}
      ${['asked', 'offered'].includes(r.status) && html`<div><button class="link" data-r="${r.id}/cancel">부탁 취소하기</button></div>`}</div>`)
      : html`<p class="sub">마음에 드는 사람을 찾으면 주선자에게 부탁해 보세요.</p>`}</section>`);
  const send = (token) => share(`${location.origin}/#/c/${token}`, '소개해 달라는 분이 있어요. 소개장을 보고 답해 주세요.');
  act('[data-r]', async (el) => {
    await api('POST', `/requests/${el.dataset.r}`);
    toast(el.dataset.r.endsWith('offer') ? '이제 링크를 보내서 답을 받아 주세요.' : '처리했어요.'); render();
  });
  act('[data-share]', (el) => send(el.dataset.share));
}

// ── 나 ──────────────────────────────────────────────────
function mePage() {
  const s = me.self;
  page('#/me', html`<h1 style="margin-bottom:28px">${me.user.name}님</h1>
    <section><h2>내 소개장</h2>${s ? html`<div class="item"><div class="head">${pic(s, 'mini')}<div><h3>${s.name}</h3><p class="small sub">${line(s)}</p></div></div><div><a class="btn ghost" href="#/me/edit">수정</a></div></div>`
      : html`<div class="empty"><p>소개를 부탁할 때 상대에게 전달돼요.</p><a class="btn go" href="#/me/edit">내 소개장 쓰기</a></div>`}</section>
    <section><h2>내 지인 ${me.friends.length}명</h2><p class="sub small" style="margin-bottom:14px">초대 링크는 7일 동안, 한 사람만 쓸 수 있어요.</p>
      ${me.friends.map((f) => html`<div class="item"><div class="row between"><div><h3>${f.name}</h3><p class="small sub">${f.cards ? `${f.cards}명 주선 중` : '아직 주선하는 사람이 없어요'}</p></div><button class="link" data-f="${f.id}" data-name="${f.name}">지인 끊기</button></div></div>`)}
      <button class="btn go" id="invite" style="margin-top:18px">지인 초대하기</button></section>
    <section class="row"><button class="btn ghost" id="out">로그아웃</button></section>
    <section><details><summary class="small sub">회원 탈퇴</summary><form class="stack" style="padding-top:14px"><p>내 소개장, 내가 올린 소개장과 소개 기록이 모두 바로 삭제되고 되돌릴 수 없어요.</p><label>비밀번호 확인<input type="password" name="password" autocomplete="current-password" required></label><p class="err" role="alert"></p><button class="btn" type="submit">탈퇴하고 모두 삭제</button></form></details></section>`, { narrow: true });
  act('#invite', invite);
  act('#out', async () => { await api('POST', '/logout'); go('#/'); });
  act('[data-f]', async (el) => {
    if (!confirm(`${el.dataset.name}님과 지인을 끊을까요? 서로의 소개장이 보이지 않고 진행 중인 요청은 취소돼요.`)) return;
    await api('DELETE', `/friends/${el.dataset.f}`); render();
  });
  submit('form', async (f) => { await api('DELETE', '/me', f); toast('탈퇴했어요.'); go('#/'); });
}

// ── 소개받는 본인의 개인 링크 ───────────────────────────
async function mine(token) {
  cardToken = token;
  const p = await api('GET', '/mine');
  const live = p.status === 'active';
  plain(html`<div class="stack"><h1>${live ? `${p.name}님의 소개장이 공개 중이에요` : p.status === 'paused' ? '소개를 잠시 쉬고 있어요' : `${p.via}님이 ${p.name}님을 소개하고 싶대요`}</h1>
    <p class="sub">이 페이지는 ${p.name}님만을 위한 링크예요. 다른 사람에게 전달하지 마세요.</p></div>
    ${p.requests.length > 0 && html`<section><h2>${p.name}님을 만나고 싶어 해요</h2>${p.requests.map((r) => html`<div class="item">
      <div class="head">${pic(r.from, 'mini')}<div><h3>${r.from.name}</h3><p class="small sub">${line(r.from)}</p></div></div>${r.from.photos.length > 0 && slider(r.from)}
      <p class="box pre">${r.message}</p>${facts(r.from)}
      ${r.status === 'matched' ? contactBox(r.from.name, r.contact) : html`<div class="row"><button class="btn go" data-r="${r.id}/accept" ${!live && new Raw('disabled')}>만나볼게요</button><button class="btn ghost" data-r="${r.id}/decline">괜찮아요</button></div><p class="small sub">${live ? '수락하면 서로의 연락처가 공개돼요.' : '소개장을 공개하면 수락할 수 있어요.'}</p>`}</div>`)}</section>`}
    <section class="stack"><h2>이렇게 보여요</h2>${slider(p)}<div><h3>${[...p.name][0]}○○ <span class="small sub">(연결 전에는 성만 보여요)</span></h3><p class="sub">${line(p)}</p></div><div class="quote"><p class="pre">“${p.comment}”</p><p class="small"><b>${p.via}</b></p></div>${facts(p)}</section>
    <section>${live ? html`<button class="btn ghost" id="pause">잠시 쉬기</button>` : html`<form class="stack"><label>연락처<input name="contact" value="${p.contact}" maxlength="60" placeholder="전화번호나 카카오톡 아이디" required><small>내가 수락한 상대에게만 보여요. ${p.via}님에게도 보이지 않아요.</small></label>
      <label class="check"><input type="checkbox" name="agree" required><span>위 소개장과 사진을 ${p.via}님의 지인들에게 공개하고, 수락한 상대에게 연락처를 전하는 데 동의해요. 언제든 쉬거나 삭제할 수 있어요.</span></label>
      <p class="err" role="alert"></p><button class="btn go" type="submit">동의하고 공개하기</button></form>`}
      <div><button class="link" id="del">소개장을 영구 삭제하기</button></div></section>`);
  loadPhotos();
  submit('form', async (f) => { await api('POST', '/mine/consent', { contact: f.contact, agree: f.agree === 'on', version: p.version }); toast('공개했어요.'); render(); scrollTo(0, 0); });
  act('#pause', async () => { await api('POST', '/mine/pause'); render(); scrollTo(0, 0); });
  act('#del', async () => {
    if (!confirm('소개장과 소개 기록을 모두 삭제할까요? 되돌릴 수 없어요.')) return;
    await api('DELETE', '/mine'); plain(html`<h1>모두 삭제했어요</h1>`);
  });
  act('[data-r]', async (el) => { await api('POST', `/mine/requests/${el.dataset.r}`); toast(el.dataset.r.endsWith('accept') ? '연결됐어요! 연락처를 확인해 보세요.' : '답을 전했어요.'); render(); });
}

// ── 라우터 ──────────────────────────────────────────────
let last = '';
async function render() {
  const hash = location.hash || '#/';
  if (hash !== last) scrollTo(0, 0);
  last = hash; cardToken = null;
  const [a = '', b, ] = hash.slice(2).split('/');
  try {
    if (a === 'c') return await mine(b);
    me = await api('GET', '/me');
    if (location.hash !== hash && location.hash) return; // 그사이 다른 화면으로 이동
    if (a === 'invite') return await invitePage(b);
    if (!me.user) return a === 'signup' || a === 'login' ? auth(a === 'signup') : landing();
    if (a === 'p') return await person(b);
    if (a === 'cards') return b ? await editor('friend', b === 'new' ? null : b) : await cards();
    if (a === 'requests') return await requests();
    if (a === 'me') return b === 'edit' ? await editor('self') : mePage();
    return await feed();
  } catch (e) {
    plain(html`<div class="empty"><h1>열 수 없어요</h1><p>${e.message}</p><a class="btn" href="#/">처음으로</a></div>`);
  }
}
addEventListener('hashchange', render);
render();
