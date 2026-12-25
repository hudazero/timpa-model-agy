// Memakai paket ChatGPT milik pengguna sendiri lewat jalur resmi OpenAI "Sign in with ChatGPT":
// https://developers.openai.com/siwc/token-sharing-open-source
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { ProviderError, errorText, readText, send } from './providers.mjs';
import { DATA_DIR, readJson, writeJson } from './store.mjs';

// Alamat pengganti hanya untuk pengujian, dan hanya boleh menunjuk ke komputer ini.
const mock = /^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.MODEL_SENDIRI_UJI_OPENAI || '') ? process.env.MODEL_SENDIRI_UJI_OPENAI : '';
const ISSUER = mock || 'https://auth.openai.com';
const OAUTH = `${ISSUER}/api/accounts`;
const RESOURCE = 'https://api.openai.com/v1';
export const API = mock ? `${mock}/v1` : RESOURCE;
const APP_NAME = 'Gateway Timpa Model AGY';
const PLAN_SCOPE = 'chatgpt.tokens.use.direct';
const SCOPES = `openid profile email offline_access resource.invoke ${PLAN_SCOPE}`;
const FILE = path.join(DATA_DIR, 'akun-chatgpt.json');
const LOCK = `${FILE}.kunci`;
const LOGIN_MINUTES = 10;

const read = () => readJson(FILE, null) || {};
const random = () => crypto.randomBytes(32).toString('base64url');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function account() {
  const saved = read();
  return { signedIn: Boolean(saved.refreshToken), email: saved.email || '' };
}

// ---------- Permintaan ke server login ----------

async function post(url, form) {
  const response = await send(url, { form, signal: AbortSignal.timeout(30000) });
  const text = await readText(response);
  let data = {};
  try { data = JSON.parse(text); } catch { /* pencabutan menjawab kosong */ }
  if (response.statusCode === 200) return data;
  const error = new ProviderError(response.statusCode, data.error_description || errorText(text) || `Server login menjawab dengan kode ${response.statusCode}.`);
  error.code = typeof data.error === 'string' ? data.error : data.error?.code;
  throw error;
}

const decode = (part) => JSON.parse(Buffer.from(part, 'base64url'));

async function verify(idToken, { clientId, nonce }) {
  const [head, body, signature] = String(idToken).split('.');
  const { alg, kid } = decode(head);
  const response = await send(`${ISSUER}/.well-known/jwks.json`, { method: 'GET', signal: AbortSignal.timeout(20000) });
  const jwk = JSON.parse(await readText(response)).keys?.find((k) => k.kid === kid);
  const genuine = alg === 'RS256' && jwk && crypto.verify('RSA-SHA256', Buffer.from(`${head}.${body}`), crypto.createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(signature, 'base64url'));
  const claims = decode(body);
  if (!genuine || claims.iss !== ISSUER || ![claims.aud].flat().includes(clientId) || !(claims.exp * 1000 > Date.now()) || claims.nonce !== nonce || !claims.sub) throw new Error('Bukti login dari ChatGPT tidak sah, jadi tidak dipakai. Coba masuk lagi.');
  return claims;
}

const tokens = (data) => ({ accessToken: data.access_token, refreshToken: data.refresh_token, expires: Date.now() + (data.expires_in || 3600) * 1000 });

// ---------- Masuk ----------

let login = null; // { url, error, done, first, stop }
export const loginState = () => login && { url: login.url, error: login.error, done: login.done, first: login.first };

function openBrowser(url) {
  if (mock) return;
  const [command, ...args] = process.platform === 'win32' ? ['rundll32', 'url.dll,FileProtocolHandler', url] : [process.platform === 'darwin' ? 'open' : 'xdg-open', url];
  execFile(command, args, () => {}); // kalau gagal, tautannya tetap tampil di halaman
}

const page = (title, text) => `<!doctype html><html lang="id"><meta charset="utf-8"><title>${title}</title><body style="font:16px system-ui;max-width:32rem;margin:18vh auto;padding:0 1rem"><h1 style="font-size:1.4rem">${title}</h1><p>${text}</p>`;

async function finish(query, attempt, redirect) {
  const { saved, verifier, nonce } = attempt;
  const clientId = query.get('client_id') || saved.clientId;
  if (!clientId) throw new Error('ChatGPT belum menyelesaikan pendaftaran aplikasi ini. Coba masuk lagi.');
  if (saved.clientId && clientId !== saved.clientId) throw new Error('Jawaban login berasal dari pendaftaran lain, jadi ditolak.');
  const data = await post(`${OAUTH}/oauth/token`, { grant_type: 'authorization_code', client_id: clientId, code: query.get('code'), code_verifier: verifier, redirect_uri: redirect, resource: RESOURCE });
  const claims = await verify(data.id_token, { clientId, nonce });
  if (saved.subject && saved.subject !== claims.sub) throw new Error(`Ini akun ChatGPT yang berbeda. Masuk dengan ${saved.email || 'akun sebelumnya'}, atau hapus dulu penyedia ChatGPT.`);
  const scopes = String(data.scope || '').split(' ');
  if (!scopes.includes(PLAN_SCOPE)) throw new Error('Akun ini tidak mengizinkan pemakaian paket ChatGPT di aplikasi lain. Pada akun kantor atau sekolah, izinnya diatur admin.');
  if (!data.refresh_token) throw new Error('ChatGPT tidak memberi izin masuk jangka panjang. Coba masuk lagi.');
  writeJson(FILE, { hostId: saved.hostId, clientId, issuer: claims.iss, subject: claims.sub, email: claims.email || '', idToken: data.id_token, scopes, ...tokens(data), savedAt: new Date().toISOString() });
  return !saved.clientId;
}

// Membuka halaman login di browser dan langsung kembali; hasilnya dilihat lewat loginState().
export async function startLogin(onSuccess) {
  cancelLogin();
  let saved = read();
  if (!saved.hostId) writeJson(FILE, saved = { ...saved, hostId: `urn:uuid:${crypto.randomUUID()}` });
  const attempt = { saved, verifier: random(), nonce: random(), state: random() };
  const mine = { url: '', error: '', done: false, first: false, stop() {} };
  login = mine;

  let redirect;
  let used = false;
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const answer = (status, title, text) => res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', connection: 'close' }).end(page(title, text));
    if (url.pathname !== '/auth/callback') return answer(404, 'Tidak ditemukan', '');
    // Permintaan tanpa state yang cocok bukan dari login ini, jadi login yang asli tetap ditunggu.
    if (used || url.searchParams.get('state') !== attempt.state) return answer(400, 'Login tidak cocok', 'Ulangi dari halaman Gateway Timpa Model AGY.');
    used = true;
    try {
      const refused = url.searchParams.get('error');
      if (refused) throw new Error(refused === 'access_denied' ? 'Login dibatalkan di halaman ChatGPT.' : `ChatGPT menolak login: ${url.searchParams.get('error_description') || refused}`);
      if (!url.searchParams.get('code')) throw new Error('Jawaban login tidak lengkap. Coba masuk lagi.');
      const first = await finish(url.searchParams, attempt, redirect);
      onSuccess();
      Object.assign(mine, { first, done: true });
      answer(200, 'Berhasil masuk', 'Tab ini boleh ditutup. Kembali ke Antigravity.');
    } catch (e) {
      mine.error = e.message;
      answer(400, 'Belum berhasil masuk', 'Keterangannya ada di halaman Gateway Timpa Model AGY.');
    } finally { mine.stop(); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  redirect = `http://127.0.0.1:${server.address().port}/auth/callback`;
  const timer = setTimeout(() => { mine.error ||= 'Waktu login habis. Coba masuk lagi.'; mine.stop(); }, LOGIN_MINUTES * 60000);
  mine.stop = () => { clearTimeout(timer); server.close(); };

  mine.url = `${OAUTH}/authorize?${new URLSearchParams({
    client_id: saved.clientId || 'dynamic_agent_client', ext_agent_host_id: saved.hostId, response_type: 'code', redirect_uri: redirect,
    scope: SCOPES, resource: RESOURCE, state: attempt.state, nonce: attempt.nonce,
    code_challenge_method: 'S256', code_challenge: crypto.createHash('sha256').update(attempt.verifier).digest('base64url'),
    ...(saved.clientId ? saved.email && { login_hint: saved.email } : { agent_name_hint: APP_NAME }),
  })}`;
  openBrowser(mine.url);
}

export function cancelLogin() {
  login?.stop();
  login = null;
}

// ---------- Token ----------

// Halaman dan gateway adalah dua proses. Token pembaruan hanya berlaku sekali, jadi hanya satu yang boleh memakainya.
async function locked(work) {
  for (let attempt = 0; ; attempt++) {
    try { fs.closeSync(fs.openSync(LOCK, 'wx')); break; } catch (e) {
      if (!['EEXIST', 'EPERM'].includes(e.code) || attempt > 300) throw e;
      try { if (Date.now() - fs.statSync(LOCK).mtimeMs > 45000) fs.unlinkSync(LOCK); } catch { /* sudah dilepas */ }
      await wait(150);
    }
  }
  try { return await work(); } finally { fs.rmSync(LOCK, { force: true }); }
}

const ENDED = ['invalid_grant', 'invalid_refresh_token', 'token_expired', 'refresh_token_expired', 'refresh_token_invalidated', 'refresh_token_reused'];
const fresh = (saved) => saved.accessToken && saved.expires - Date.now() > 5 * 60000;
const signedOut = ({ hostId, clientId, subject, email }) => ({ hostId, clientId, subject, email });
const askLogin = () => new ProviderError(401, 'Belum masuk ke ChatGPT, atau masanya sudah habis. Masuk lagi di halaman Gateway Timpa Model AGY.');

export async function accessToken() {
  const saved = read();
  if (!saved.refreshToken) throw askLogin();
  if (fresh(saved)) return saved.accessToken;
  return locked(async () => {
    const now = read(); // mungkin baru saja diperbarui proses lain
    if (!now.refreshToken) throw askLogin();
    if (fresh(now)) return now.accessToken;
    let data;
    try {
      data = await post(`${OAUTH}/oauth/token`, { grant_type: 'refresh_token', client_id: now.clientId, refresh_token: now.refreshToken, resource: RESOURCE });
    } catch (e) {
      if (!ENDED.includes(e.code)) throw e; // gangguan jaringan tidak menghapus login
      writeJson(FILE, signedOut(now));
      throw askLogin();
    }
    const next = { ...now, ...tokens(data), refreshToken: data.refresh_token || now.refreshToken, idToken: data.id_token || now.idToken, savedAt: new Date().toISOString() };
    writeJson(FILE, next);
    return next.accessToken;
  });
}

// Mengembalikan false kalau izinnya tidak berhasil dicabut di server ChatGPT. Login di komputer ini tetap dihapus.
export async function logout({ forget } = {}) {
  cancelLogin();
  return locked(async () => {
    const saved = read();
    let revoked = true;
    if (saved.refreshToken) {
      try { await post(`${OAUTH}/oauth/revoke`, { token: saved.refreshToken, token_type_hint: 'refresh_token', client_id: saved.clientId }); } catch { revoked = false; }
    }
    // Setelah penyedianya dihapus, akun lain boleh masuk; nomor komputer ini tetap sama.
    writeJson(FILE, forget ? { hostId: saved.hostId } : signedOut(saved));
    return revoked;
  });
}
