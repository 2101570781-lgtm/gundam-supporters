import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { signedRequest, publicName, validName, textNames, buildRoster, fetchAllOrders, publish, HEADER } from './sync.mjs';

const order = (id, name, overrides = {}) => ({ out_trade_no: id, user_private_id: 'payer-' + id, status: 2, total_amount: '5.00', remark: 'VRC: ' + name, ...overrides });
const response = data => ({ ok: true, json: async () => ({ ec: 200, data }) });

test('official request signing example', () => {
  assert.deepEqual(signedRequest('abc', '123', { a: 333 }, 1624339905), {
    user_id: 'abc', params: '{"a":333}', ts: 1624339905, sign: 'a4acc28b81598b7e5d84ebdc3e91710c'
  });
});
test('explicit public names only, other remarks remain private', () => {
  assert.equal(publicName('VRC: Pilot'), 'Pilot');
  assert.equal(publicName('VRChat ID：测试驾驶员'), '测试驾驶员');
  assert.equal(publicName('私人留言\nVRC: パイロット\n谢谢'), 'パイロット');
  assert.equal(publicName('my phone 123456789'), null);
  assert.equal(publicName('VRC: A\nVRC: B'), null);
});
test('anonymous and unsafe names are excluded', () => {
  for (const value of ['PRIVATE', '匿名', '非公開']) assert.equal(publicName('VRC: ' + value), false);
  for (const value of ['<b>name</b>', 'email@example.com', 'https://example.com', 'a\u202eb', 'a\tb', 'a'.repeat(65), 'usr_12345678-1234-1234-1234-123456789abc']) assert.equal(validName(value), null);
});
test('manual list handles UTF-8 BOM, CRLF and comments', () => {
  assert.deepEqual(textNames('\uFEFF#comment\r\n  雨无正yuwuzheng  \r\n\nPilot'), ['雨无正yuwuzheng', 'Pilot']);
  assert.throws(() => textNames('<b>bad</b>'));
});
test('only paid successful orders count, names and orders deduplicate', () => {
  const a = order('1', 'A');
  const text = buildRoster([a, a, order('2', 'A'), order('3', 'B', { status: 0 }), order('4', 'C', { status: 3 }), order('5', 'D', { total_amount: '0.00' }), order('6', 'E', { redeem_id: 'code' })], ['Manual']);
  assert.equal(text, HEADER + '\nManual\nA\n');
});
test('latest explicit payer choice wins and opt-out suppresses older orders', () => {
  assert.equal(buildRoster([order('3', 'New', { user_private_id: 'same' }), order('2', 'Old', { user_private_id: 'same' })]), HEADER + '\nNew\n');
  assert.equal(buildRoster([order('3', 'PRIVATE', { user_private_id: 'same' }), order('2', 'Old', { user_private_id: 'same' })]), HEADER + '\n');
});
test('manual additions are preserved and explicit hiding wins', () => {
  assert.equal(buildRoster([order('1', 'Pilot')], ['雨无正yuwuzheng', 'Pilot'], ['pilot']), HEADER + '\n雨无正yuwuzheng\n');
});
test('all pages are fetched with the official parameters', async () => {
  const calls = [];
  const result = await fetchAllOrders({ userId: 'user', token: 'secret', delayMs: 0, fetchImpl: async (url, options) => {
    assert.equal(url, 'https://ifdian.net/api/open/query-order');
    assert.equal(options.redirect, 'error');
    const params = JSON.parse(JSON.parse(options.body).params); calls.push(params);
    return response({ list: [order(String(params.page), 'Pilot' + params.page)], total_count: 2, total_page: 2 });
  } });
  assert.equal(result.length, 2);
  assert.deepEqual(calls, [{ page: 1, per_page: 100 }, { page: 2, per_page: 100 }]);
});
test('incomplete, duplicated and changing snapshots never publish', async () => {
  for (const mode of ['incomplete', 'duplicate', 'changed']) {
    let call = 0;
    await assert.rejects(fetchAllOrders({ userId: 'u', token: 't', delayMs: 0, fetchImpl: async () => {
      call++; return response({ list: [order(mode === 'duplicate' ? 'same' : String(call), 'P')], total_count: mode === 'incomplete' ? 3 : mode === 'changed' && call > 1 ? 3 : 2, total_page: 2 });
    } }));
  }
});
test('API errors do not leak response data', async () => {
  await assert.rejects(fetchAllOrders({ userId: 'u', token: 'SECRET', fetchImpl: async () => ({ ok: true, json: async () => ({ ec: 400005, em: 'SECRET', data: { debug: 'SECRET' } }) }) }), error => !error.message.includes('SECRET'));
  await assert.rejects(fetchAllOrders({ userId: 'u', token: 't', fetchImpl: async () => response({ list: [], total_count: '0', total_page: 0 }) }));
});
test('network failure keeps the previous published file intact', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'sponsor-test-'));
  try {
    await mkdir(join(directory, 'site'));
    await writeFile(join(directory, 'site/supporters.txt'), 'old data');
    await assert.rejects(publish({ directory, userId: 'u', token: 't', fetchImpl: async () => { throw new Error('private details'); } }));
    assert.equal(await readFile(join(directory, 'site/supporters.txt'), 'utf8'), 'old data');
  } finally { await rm(directory, { recursive: true, force: true }); }
});
test('publish exports public names only and no raw orders', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'sponsor-test-'));
  try {
    await writeFile(join(directory, 'manual-supporters.txt'), '雨无正yuwuzheng');
    await writeFile(join(directory, 'hidden-supporters.txt'), '');
    const text = await publish({ directory, userId: 'u', token: 'SECRET', fetchImpl: async () => response({ list: [order('PRIVATE-ORDER', 'PublicPilot', { address_phone: 'PRIVATE-PHONE', remark: 'VRC: PublicPilot\nPRIVATE-MESSAGE' })], total_page: 1, total_count: 1 }) });
    assert.equal(text, HEADER + '\n雨无正yuwuzheng\nPublicPilot\n');
    assert.deepEqual((await readdir(join(directory, 'site'))).sort(), ['.nojekyll', 'supporters.txt']);
    assert.equal(await readFile(join(directory, 'site/supporters.txt'), 'utf8'), text);
    assert.ok(!text.includes('PRIVATE') && !text.includes('SECRET'));
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('manual bootstrap needs explicit opt-in and makes no API request', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'sponsor-test-'));
  try {
    await writeFile(join(directory, 'manual-supporters.txt'), '雨无正yuwuzheng\nHidden');
    await writeFile(join(directory, 'hidden-supporters.txt'), 'Hidden');
    let requests = 0;
    const fetchImpl = async () => { requests++; throw new Error('No request expected'); };
    await assert.rejects(publish({ directory, fetchImpl }), /Configure AFDIAN/);
    const text = await publish({ directory, manualOnly: true, fetchImpl });
    assert.equal(requests, 0);
    assert.equal(text, HEADER + '\n雨无正yuwuzheng\n');
  } finally { await rm(directory, { recursive: true, force: true }); }
});
