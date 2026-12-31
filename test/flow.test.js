import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../db.js';
import { createApp } from '../app.js';

const PNG = `data:image/png;base64,${Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(200)]).toString('base64')}`;
const card = (o = {}) => ({ name: '김하나', gender: 'F', birthYear: 1994, area: '서울', job: '교사', intro: '안녕하세요', ideal: '', comment: '좋은 친구', ...o });

async function setup(t) {
  const server = createApp(openDb(':memory:'));
  await new Promise((r) => server.listen(0, r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://localhost:${server.address().port}/api`;
  const client = (headers = {}) => async (method, path, body, want = 200) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
    const raw = await res.text();
    assert.equal(res.status, want, `${method} ${path} → ${res.status} ${raw.slice(0, 200)}`);
    return res.headers.get('content-type').includes('json') ? JSON.parse(raw) : raw;
  };
  const user = async (loginId, name) => {
    const res = await fetch(`${base}/signup`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ loginId, name, password: 'password1', adult: true }) });
    assert.equal(res.status, 200);
    return client({ cookie: res.headers.get('set-cookie').split(';')[0] });
  };
  const link = async (x, y) => y('POST', `/invites/${(await x('POST', '/invites')).code}`);
  const [me, maker, stranger] = [await user('meme', '나나'), await user('maker', '주선'), await user('stranger', '남남')];
  await link(maker, me);
  await maker('POST', '/cards', card({ photo: PNG }));
  const { id, token } = (await maker('GET', '/cards'))[0];
  const subject = client({ 'x-card-token': token });
  const consent = async () => subject('POST', '/mine/consent', { agree: true, contact: '010-SUBJECT', version: (await subject('GET', '/mine')).version });
  return { base, client, user, link, me, maker, stranger, subject, id, token, consent };
}

test('동의 전에는 지인에게도 보이지 않고, 동의 후에도 남에게는 보이지 않는다', async (t) => {
  const { me, stranger, subject, id, consent, client } = await setup(t);
  assert.equal((await me('GET', '/feed')).length, 0);
  await me('GET', `/feed/${id}`, null, 404);
  await me('GET', `/photo/${id}`, null, 404);
  await consent();
  const [p] = await me('GET', '/feed');
  assert.equal(p.name, '김○○');
  assert.ok(!/SUBJECT|token|김하나/.test(JSON.stringify(p)));
  await me('GET', `/photo/${id}`);
  assert.equal((await stranger('GET', '/feed')).length, 0);
  await stranger('GET', `/feed/${id}`, null, 404);
  await stranger('GET', `/photo/${id}`, null, 404);
  await stranger('POST', `/feed/${id}/request`, { message: 'hi' }, 404);
  await stranger('PUT', `/cards/${id}`, card(), 404);
  await stranger('DELETE', `/cards/${id}`, null, 404);
  await client()('GET', '/feed', null, 401);
  await client({ 'x-card-token': 'nope' })('GET', '/mine', null, 404);
  await subject('POST', '/mine/pause');
  await me('GET', `/feed/${id}`, null, 404);
});

test('요청 → 전달 → 수락해야 연락처가 열린다', async (t) => {
  const { me, maker, stranger, subject, id, consent } = await setup(t);
  await consent();
  await me('POST', `/feed/${id}/request`, { message: '반가워요' }, 400); // 내 소개장이 먼저
  await me('PUT', '/me/card', card({ name: '나나나', contact: '010-ME', photo: PNG }));
  const selfId = (await me('GET', '/me')).self.id;
  await maker('GET', `/photo/${selfId}`, null, 404); // 요청 전에는 주선자도 못 본다
  await me('POST', `/feed/${id}/request`, { message: '반가워요' });
  await me('POST', `/feed/${id}/request`, { message: '또' }, 409);
  await maker('GET', `/photo/${selfId}`);
  assert.equal((await subject('GET', '/mine')).requests.length, 0);
  const got = await maker('GET', '/requests');
  assert.ok(!/010-/.test(JSON.stringify(got)));
  const rid = got.received[0].id;
  await subject('POST', `/mine/requests/${rid}/accept`, null, 409);
  await me('POST', `/requests/${rid}/offer`, null, 404);
  await stranger('POST', `/requests/${rid}/offer`, null, 404);
  await maker('POST', `/requests/${rid}/offer`);
  const before = (await subject('GET', '/mine')).requests[0];
  assert.equal(before.from.name, '나○○');
  assert.equal(before.contact, null);
  assert.equal((await me('GET', '/requests')).sent[0].contact, null);
  await subject('POST', `/mine/requests/${rid}/accept`);
  await subject('POST', `/mine/requests/${rid}/decline`, null, 409);
  assert.equal((await subject('GET', '/mine')).requests[0].contact, '010-ME');
  assert.equal((await me('GET', '/requests')).sent[0].contact, '010-SUBJECT');
  assert.ok(!/010-/.test(JSON.stringify(await maker('GET', '/requests'))));
});

test('수정하면 동의가 풀리고, 바뀐 내용을 안 본 동의는 거절된다', async (t) => {
  const { me, maker, subject, id, consent } = await setup(t);
  await consent();
  const { version } = await subject('GET', '/mine');
  await new Promise((r) => setTimeout(r, 5));
  await maker('PUT', `/cards/${id}`, card({ intro: '바뀐 소개' }));
  assert.equal((await me('GET', '/feed')).length, 0);
  await subject('POST', '/mine/consent', { agree: true, contact: 'x', version }, 409);
  await consent();
  assert.equal((await me('GET', '/feed'))[0].intro, '바뀐 소개');
});

test('지인을 끊으면 소개장이 사라지고 진행 중 요청이 취소된다', async (t) => {
  const { me, maker, id, consent } = await setup(t);
  await consent();
  await me('PUT', '/me/card', card({ contact: 'c' }));
  await me('POST', `/feed/${id}/request`, { message: 'hi' });
  await me('DELETE', `/friends/${(await me('GET', '/me')).friends[0].id}`);
  assert.equal((await me('GET', '/feed')).length, 0);
  assert.equal((await me('GET', '/requests')).sent[0].status, 'cancelled');
  assert.equal((await maker('GET', '/requests')).received.length, 0);
});

test('초대는 한 번만, 미성년·잘못된 사진·폼 전송은 거절', async (t) => {
  const { base, me, stranger, maker } = await setup(t);
  const { code } = await me('POST', '/invites');
  await me('POST', `/invites/${code}`, null, 400);
  await stranger('POST', `/invites/${code}`);
  await maker('POST', `/invites/${code}`, null, 404);
  await maker('POST', '/cards', card({ birthYear: new Date().getFullYear() - 18 }), 400);
  await maker('POST', '/cards', card({ photo: `data:image/png;base64,${Buffer.from('<svg onload=alert(1)>'.repeat(20)).toString('base64')}` }), 400);
  assert.equal((await maker('GET', '/cards')).length, 1); // 실패한 저장은 남지 않는다
  assert.equal((await fetch(`${base}/login`, { method: 'POST', body: new URLSearchParams({ a: 1 }) })).status, 415);
});

test('본인 삭제와 회원 탈퇴는 데이터를 실제로 지운다', async (t) => {
  const { me, maker, subject, consent } = await setup(t);
  await consent();
  await subject('DELETE', '/mine');
  assert.equal((await maker('GET', '/cards')).length, 0);
  await me('DELETE', '/me', { password: 'wrong' }, 403);
  await me('DELETE', '/me', { password: 'password1' });
  assert.equal((await me('GET', '/me')).user, null);
  assert.equal((await maker('GET', '/me')).friends.length, 0);
});
