import { createHash } from 'node:crypto';
import { readFile, mkdir, writeFile, rename } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

export const HEADER = '#GM2-SUPPORTERS-V1';
const MAX_CHARS = 1024 * 1024;
const API = 'https://ifdian.net/api/open/query-order';

// Implements the published Afdian request protocol. Never log this request.
export function signedRequest(userId, token, params, ts = Math.floor(Date.now() / 1000)) {
  const json = JSON.stringify(params);
  const sign = createHash('md5').update(token + 'params' + json + 'ts' + ts + 'user_id' + userId, 'utf8').digest('hex');
  return { user_id: userId, params: json, ts, sign };
}

export function validName(value) {
  if (typeof value !== 'string') return null;
  const name = value.normalize('NFC').trim();
  if (!name || name.length > 64 || /[<>\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/u.test(name)) return null;
  if (name.startsWith('#') || /https?:\/\/|www\.|@|usr_[a-f0-9-]{36}/iu.test(name)) return null;
  return name;
}

// null means no declaration, false means an explicit request to remain anonymous.
// Other payment messages are never included in the public file.
export function publicName(remark) {
  if (typeof remark !== 'string') return null;
  const matches = remark.split(/\r\n|\r|\n/u)
    .map(line => /^\s*(?:VRC(?:hat)?(?:\s*ID)?)\s*[:：]\s*(.*?)\s*$/iu.exec(line))
    .filter(Boolean);
  if (matches.length !== 1) return null;
  const value = matches[0][1].trim();
  if (/^(?:PRIVATE|ANONYMOUS|匿名|不公开|非公開)$/iu.test(value)) return false;
  return validName(value);
}

export function textNames(text) {
  const result = [];
  for (const line of text.replace(/^\uFEFF/u, '').split(/\r\n|\n|\r/u)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const name = validName(line);
    if (!name) throw new Error('Invalid display name in a manual configuration file.');
    result.push(name);
  }
  return result;
}

export function buildRoster(orders, manual = [], hidden = []) {
  const accounts = new Set();
  const orderIds = new Set();
  const names = [...manual];
  // query-order is newest first. The latest explicit choice wins per payer.
  for (const order of orders) {
    if (!order || typeof order.out_trade_no !== 'string' || !order.out_trade_no) throw new Error('Invalid order schema.');
    if (orderIds.has(order.out_trade_no)) continue;
    orderIds.add(order.out_trade_no);
    if (Number(order.status) !== 2 || order.redeem_id || !(Number(order.total_amount) > 0)) continue;
    const choice = publicName(order.remark);
    if (choice === null) continue;
    const payer = order.user_private_id || order.user_id;
    if (typeof payer !== 'string' || !payer) throw new Error('Missing payer identifier.');
    if (accounts.has(payer)) continue;
    accounts.add(payer);
    if (choice !== false) names.push(choice);
  }
  const seen = new Set(hidden.map(n => n.toLowerCase()));
  const result = [];
  for (const raw of names) {
    const name = validName(raw);
    if (!name) throw new Error('Invalid public display name.');
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(name);
  }
  const text = HEADER + '\n' + (result.length ? result.join('\n') + '\n' : '');
  if (text.length > MAX_CHARS) throw new Error('Roster exceeds the Unity reader size limit.');
  return text;
}

export async function fetchAllOrders({ userId, token, fetchImpl = fetch, delayMs = 400 }) {
  if (!userId || !token) throw new Error('Configure AFDIAN_USER_ID and AFDIAN_API_TOKEN in repository Secrets.');
  async function page(number) {
    let response;
    try {
      response = await fetchImpl(API, {
        method: 'POST', redirect: 'error',
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'GundamSupporterSync/1.0' },
        body: JSON.stringify(signedRequest(userId, token, { page: number, per_page: 100 })),
        signal: AbortSignal.timeout(20000)
      });
    } catch { throw new Error('Afdian network request failed. No roster was published.'); }
    if (!response.ok) throw new Error('Afdian HTTP ' + response.status + '. No roster was published.');
    let json;
    try { json = await response.json(); }
    catch { throw new Error('Afdian returned an invalid JSON response.'); }
    // Do not include em, request, debug or the response in errors.
    if (Number(json?.ec) !== 200) throw new Error('Afdian API rejected the request (code ' + (Number(json?.ec) || 0) + ').');
    const data = json.data;
    if (!data || !Array.isArray(data.list) || !Number.isInteger(data.total_page) || data.total_page < 0 ||
        !Number.isInteger(data.total_count) || data.total_count < 0 || data.total_page > 2000) {
      throw new Error('Unexpected Afdian pagination schema.');
    }
    if (data.list.some(o => !o || typeof o.out_trade_no !== 'string' || !o.out_trade_no || !Number.isFinite(Number(o.status)))) {
      throw new Error('Unexpected Afdian order schema.');
    }
    return data;
  }
  const first = await page(1);
  const orders = [...first.list];
  for (let n = 2; n <= first.total_page; n++) {
    if (delayMs) await sleep(delayMs);
    const data = await page(n);
    if (data.total_page !== first.total_page || data.total_count !== first.total_count) {
      throw new Error('Orders changed during pagination. Retry on the next scheduled run.');
    }
    orders.push(...data.list);
  }
  if (new Set(orders.map(o => o.out_trade_no)).size !== first.total_count) {
    throw new Error('Incomplete order snapshot. No roster was published.');
  }
  return orders;
}

export async function publish({ userId, token, directory = dirname(fileURLToPath(import.meta.url)), fetchImpl = fetch, manualOnly = false }) {
  // Finish every request and validation before touching the current output.
  // Manual-only output is an explicit bootstrap action, never an API failure fallback.
  const orders = manualOnly ? [] : await fetchAllOrders({ userId, token, fetchImpl });
  const manual = textNames(await readFile(resolve(directory, 'manual-supporters.txt'), 'utf8'));
  const hidden = textNames(await readFile(resolve(directory, 'hidden-supporters.txt'), 'utf8'));
  const roster = buildRoster(orders, manual, hidden);
  const site = resolve(directory, 'site');
  await mkdir(site, { recursive: true });
  await writeFile(resolve(site, 'supporters.txt.tmp'), roster, 'utf8');
  await rename(resolve(site, 'supporters.txt.tmp'), resolve(site, 'supporters.txt'));
  await writeFile(resolve(site, '.nojekyll'), '');
  // Only this directory is uploaded. Source, secrets and orders stay outside it.
  console.log('Public roster prepared. ' + (roster.split('\n').length - 2) + ' display names. No payment data exported.');
  return roster;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await publish({ userId: process.env.AFDIAN_USER_ID, token: process.env.AFDIAN_API_TOKEN, manualOnly: process.argv.includes('--manual-only') });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
