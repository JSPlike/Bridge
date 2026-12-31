// 가상의 인물로 채운 체험용 서버. 데이터는 메모리에만 있고 끄면 사라진다.
import { readFileSync } from 'node:fs';
import { openDb } from '../db.js';
import { createApp } from '../app.js';

const server = createApp(openDb(':memory:'));
// 다른 프로그램이 쓰는 포트는 건너뛴다. localhost는 IPv6로 연결되어 다른 서버가
// 응답할 수 있으므로, 여는 주소와 접속하는 주소를 모두 127.0.0.1로 고정한다.
const listen = (port) => new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(port, '127.0.0.1', () => { server.off('error', reject); resolve(port); });
});
async function firstFreePort(start) {
  for (let port = start; port < start + 20; port++) {
    try { return await listen(port); } catch (e) { if (e.code !== 'EADDRINUSE') throw e; }
  }
  throw new Error(`${start}~${start + 19}번 포트가 모두 사용 중이에요. PORT=5000 npm run demo 처럼 다른 번호를 지정해 주세요.`);
}
const base = `http://127.0.0.1:${await firstFreePort(Number(process.env.PORT ?? 4000))}`;

// 체험용 그림 사진
const art = (...names) => names.map((n) => `data:image/jpeg;base64,${readFileSync(new URL(`./photos/${n}.jpg`, import.meta.url)).toString('base64')}`);

async function call(method, path, body, headers = {}) {
  const res = await fetch(`${base}/api${path}`, {
    method, headers: { 'Content-Type': 'application/json', ...headers }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`${method} ${path}: ${data.error}`);
  return { data, cookie: res.headers.get('set-cookie')?.split(';')[0] };
}
async function join(loginId, name) {
  const { cookie } = await call('POST', '/signup', { loginId, name, password: 'demo1234', adult: true });
  return (m, p, b) => call(m, p, b, { cookie }).then((r) => r.data);
}
const link = async (x, y) => y('POST', `/invites/${(await x('POST', '/invites')).code}`);

const me = await join('demo', '한지우');
const minji = await join('minji', '서민지');
const taeho = await join('taeho', '오태호');
await link(minji, me); await link(taeho, me);
await me('PUT', '/me/card', { name: '한지우', gender: 'F', birthYear: 1995, area: '서울 마포', job: '그림책 편집자', intro: '주말엔 동네 서점과 빵집을 돌아요. 말수는 적지만 잘 웃어요.', ideal: '대화가 편한 사람', contact: '카톡 demo-jiwoo' });
await minji('PUT', '/me/card', { name: '서민지', gender: 'F', birthYear: 1994, area: '서울 은평', job: '간호사', intro: '쉬는 날엔 북한산에 올라요. 내려와서 먹는 두부가 진짜 목적이에요.', photos: art('p5', 'mountain'), ideal: '같이 걷는 걸 좋아하는 사람', contact: '카톡 demo-minji' });

const people = [
  [minji, { name: '윤도현', gender: 'M', birthYear: 1993, area: '서울 성수', job: '목수, 가구 공방 운영', intro: '나무 만지는 일을 7년째 하고 있어요. 일요일 아침엔 한강을 뛰고, 비 오면 만화책을 봅니다.', ideal: '자기 일을 좋아하는 분', photos: art('p1', 'river', 'wood'), comment: '대학 동기예요. 약속 시간에 늦는 걸 10년 동안 본 적이 없어요.' }],
  [taeho, { name: '강선우', gender: 'M', birthYear: 1994, area: '경기 판교', job: '게임 사운드 디자이너', intro: '집에 신시사이저가 네 대 있어요. 요리는 파스타 하나만 잘합니다.', ideal: '웃음 포인트가 맞는 분', photos: art('p2', 'synth'), comment: '전 직장 옆자리 동료. 회식 끝나고 모두의 택시를 잡아주던 사람.' }],
  [minji, { name: '문하린', gender: 'F', birthYear: 1996, area: '서울 망원', job: '수의사', intro: '고양이 두 마리와 살아요. 쉬는 날엔 수영하고 낮잠 자는 게 최고예요.', ideal: '동물을 좋아하는 분', photos: art('p3', 'cat', 'river'), comment: '제 고양이를 살려준 은인이자 이제는 제일 친한 친구.' }],
  [taeho, { name: '백승민', gender: 'M', birthYear: 1991, area: '인천 송도', job: '고등학교 지구과학 교사', intro: '별 보러 강원도에 자주 가요. 설명이 길어지면 말려주세요.', ideal: '밤 드라이브 좋아하는 분', photos: art('p4', 'stars', 'mountain'), comment: '군대 선임인데 아직도 연락하는 유일한 선임입니다.' }],
];
for (const [owner, p] of people) {
  await owner('POST', '/cards', p);
  const { token } = (await owner('GET', '/cards'))[0];
  const h = { 'x-card-token': token };
  const { data } = await call('GET', '/mine', null, h);
  await call('POST', '/mine/consent', { agree: true, contact: '카톡 demo-friend', version: data.version }, h);
}
await me('POST', '/cards', { name: '정유나', gender: 'F', birthYear: 1993, area: '서울 연남', job: '플로리스트', intro: '새벽 꽃시장에 가는 게 일이고 취미예요. 매운 음식을 잘 먹어요.', ideal: '아침형 인간', comment: '제 고등학교 짝꿍. 힘든 날 말없이 꽃을 두고 가는 친구.' });
await me('POST', '/cards', { name: '임재윤', gender: 'M', birthYear: 1992, area: '서울 상수', job: '물리치료사', intro: '퇴근하면 클라이밍장으로 가요. 커피는 직접 내려 마십니다.', ideal: '활동적인 분', comment: '제 허리를 고쳐준 사촌오빠. 잔소리마저 다정해요.' });
const jaeyun = (await me('GET', '/cards'))[0];
const h = { 'x-card-token': jaeyun.token };
await call('POST', '/mine/consent', { agree: true, contact: '카톡 demo-jaeyun', version: (await call('GET', '/mine', null, h)).data.version }, h);
await minji('POST', `/feed/${jaeyun.id}/request`, { message: '클라이밍 배워보고 싶었어요. 산 얘기도 나누고 싶어요.' });

console.log(`체험 서버 → ${base}\n아이디 demo · 비밀번호 demo1234`);
