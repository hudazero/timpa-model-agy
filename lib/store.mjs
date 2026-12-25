// Setelan plugin dan sambungannya ke setelan Antigravity.
// Setelan disimpan di luar folder plugin, supaya tidak hilang saat plugin diperbarui.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import os from 'node:os';
import path from 'node:path';

const GEMINI = path.join(os.homedir(), '.gemini');
export const DATA_DIR = path.join(GEMINI, 'model-sendiri');
const SETTINGS = path.join(DATA_DIR, 'settings.json');
const CONFIG = path.join(GEMINI, 'config', 'config.json');
const USAGE = path.join(DATA_DIR, 'pemakaian.json');
const CONFIG_BACKUP = path.join(DATA_DIR, 'config-sebelum-aktif.json');

export const HOST = '127.0.0.1';
const DEFAULT_PORT = 20148;
export const MAX_ENTRIES = 32; // batas Antigravity untuk model di luar bawaannya
export const EFFORTS = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra High', max: 'Max' }; // label ini dikenali Antigravity dan dijadikan submenu
export const TYPES = ['openai-chat', 'openai-responses', 'anthropic']; // 'chatgpt' hanya dibuat lewat login, bukan lewat formulir

// Tulis ke berkas sementara lalu ganti namanya, supaya berkas tidak pernah terbaca setengah jadi.
export function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(temp, file);
}

export function readJson(file, fallback) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return fallback; throw e; }
  try { return JSON.parse(text.replace(/^\uFEFF/, '')); } catch { throw new Error(`Berkas ${file} rusak (bukan JSON yang benar), jadi tidak saya ubah.`); }
}

export function load() {
  const saved = readJson(SETTINGS, null);
  if (saved) return saved;
  const fresh = { port: DEFAULT_PORT, token: crypto.randomBytes(24).toString('hex'), providers: [], models: [], roles: {} };
  writeJson(SETTINGS, fresh);
  return fresh;
}

export const save = (settings) => writeJson(SETTINGS, settings);

// ---------- Pemakaian ----------

// Token per model selama bulan berjalan, seperti yang dilaporkan penyedia.
const month = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
export function usage() {
  let saved;
  try { saved = readJson(USAGE, null); } catch { /* catatan rusak: mulai lagi, tidak ada setelan yang hilang */ }
  return saved?.month === month() ? saved : { month: month(), models: {} };
}
export function addUsage(id, { input, output }) {
  const all = usage();
  const mine = (all.models[id] ||= { requests: 0, input: 0, output: 0 });
  mine.requests += 1;
  mine.input += input;
  mine.output += output;
  writeJson(USAGE, all);
}

// ---------- Nama model ----------

// Awalan openai/ atau anthropic/ wajib ada supaya modelnya bisa dipakai di Orchestrator.
const vendor = (model) => (/claude/i.test(model) ? 'anthropic' : 'openai');

// Alat pembuat gambar mencari nama berakhiran "-image". Sebaliknya, kata "image" di nama model chat
// membuat Antigravity salah mengira model itu pembuat gambar.
export function newId({ model, image }, models) {
  const plain = model.split('/').pop().toLowerCase().replace(/[^a-z0-9.]+/g, '-').replace(/-?image/g, '').replace(/^-+|-+$/g, '') || 'model';
  for (let n = 1; ; n++) {
    const id = `${vendor(model)}/${plain}${n > 1 ? `-v${n}` : ''}${image ? '-image' : ''}`;
    if (!models.some((m) => m.id === id)) return id;
  }
}

// Gateway tidak punya kolom tingkat berpikir, jadi tiap tingkat menjadi model sendiri: "openai/gpt-6-astra-high".
export function variants(model) {
  if (model.image || !model.efforts.length) return [{ name: model.id, label: model.label, model }];
  return model.efforts.map((effort) => ({ name: `${model.id}-${effort}`, label: `${model.label} (${EFFORTS[effort]})`, effort, model }));
}

export const allVariants = (settings) => settings.models.filter((m) => !m.off).flatMap(variants);
export const chatVariants = (settings) => allVariants(settings).filter((v) => !v.model.image);

export function find(settings, name) {
  const bare = name.replace(/^(openai|anthropic)\//, '');
  return allVariants(settings).find((v) => v.name === name || v.name.replace(/^\w+\//, '') === bare);
}

// Model untuk pekerjaan latar (judul chat, pencarian web).
export function background(settings) {
  const list = chatVariants(settings);
  return list.find((v) => v.name === settings.roles.small) || list[0];
}

// ---------- Setelan Antigravity ----------

const gatewayUrl = ({ port }) => `http://${HOST}:${port}/gemini`;
export const isActive = (settings) => {
  const { gateway } = readJson(CONFIG, {});
  return Boolean(gateway?.enabled && gateway.url === gatewayUrl(settings));
};

// provider selalu 'anthropic': dengan nilai lain Antigravity membuang gambar yang dibaca alat sebelum sampai ke model.
const listEntry = ({ name, label, effort, model }) => ({
  modelId: name, displayName: label, provider: 'anthropic',
  maxTokens: model.context, maxOutputTokens: model.maxOutput,
  supportsThinking: Boolean(effort), supportsImages: model.vision,
});

// pro dan flash hanya nilai awal; Orchestrator dan pelaksana dipilih di Settings > Models milik Antigravity.
const forAntigravity = (settings) => {
  const [first] = chatVariants(settings);
  return {
    list: allVariants(settings).map(listEntry),
    tiers: { pro: [first.name], flash: [first.name], flashLite: [background(settings).name] },
  };
};

// Penanda isi daftar model; dibandingkan dengan yang dibaca saat aplikasi dibuka.
export const signature = (settings) => (chatVariants(settings).length ? crypto.createHash('sha256').update(JSON.stringify(forAntigravity(settings))).digest('hex').slice(0, 16) : '');

export function activate(settings) {
  if (!chatVariants(settings).length) throw new Error('Tambahkan minimal satu model chat dulu.');
  const config = readJson(CONFIG, {});
  if (!isActive(settings)) {
    if (config.gateway?.enabled) throw new Error(`Antigravity sudah memakai gateway lain (${config.gateway.url || 'alamat tidak tertulis'}). Matikan itu dulu.`);
    // Hanya bagian yang akan diganti yang dicadangkan, supaya setelan lain yang berubah belakangan tidak ikut mundur.
    writeJson(CONFIG_BACKUP, { gateway: config.gateway, models: config.models });
  }
  config.gateway = { enabled: true, url: gatewayUrl(settings), apiKey: settings.token };
  config.models = { ...config.models, ...forAntigravity(settings) };
  writeJson(CONFIG, config);
}

// Setelah plugin diperbarui, isi daftar model bisa berbeda dari yang tersimpan. Yang dibandingkan isinya,
// bukan teksnya, karena Antigravity mengurutkan ulang berkas ini setiap kali menyimpan setelan.
export function refresh(settings) {
  if (!isActive(settings) || !chatVariants(settings).length) return false;
  const { models } = readJson(CONFIG, {});
  const stale = Object.entries(forAntigravity(settings)).some(([key, value]) => !isDeepStrictEqual(models?.[key], value));
  if (stale) activate(settings);
  return stale;
}

// Antigravity menyimpan pilihan Orchestrator sebagai nomor, bukan nama. Kalau daftarnya
// berubah, nomor itu menunjuk model lain. Dipanggil saat aplikasi dibuka, ketika daftar baru sudah terbaca.
const FIRST_SLOT = 334;
const SLOTS = 32;

function crc32(text) {
  let crc = ~0;
  for (const byte of Buffer.from(text)) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return ~crc >>> 0;
}

// Antigravity menghitung nomor model dari namanya. Bila nomornya sudah dipakai model yang lebih atas
// di daftar, model itu mendapat nomor kosong berikutnya, jadi nomor bisa bergeser saat daftar berubah.
export function slots(names) {
  const taken = new Map();
  for (const name of names.slice(0, SLOTS)) {
    let n = crc32(name) % SLOTS;
    while (taken.has(n)) n = (n + 1) % SLOTS;
    taken.set(n, name);
  }
  return new Map([...taken].map(([n, name]) => [`MODEL_PLACEHOLDER_M${FIRST_SLOT + n}`, name]));
}

const PICKS = ['orchestratorModel', 'orchestratorExecutorModel'];

export function keepPicks(settings) {
  const names = allVariants(settings).map((v) => v.name);
  const before = settings.order || names;
  if (settings.order && JSON.stringify(before) === JSON.stringify(names)) return;
  const config = readJson(CONFIG, {});
  const old = slots(before);
  const now = new Map([...slots(names)].map(([slot, name]) => [name, slot]));
  let changed = false;
  for (const key of PICKS) {
    const picked = config.userSettings?.[key];
    const name = old.get(picked);
    if (!name) continue;
    // Tingkat berpikirnya dihapus: pindah ke tingkat lain dari model yang sama. Modelnya dihapus: kembali ke bawaan.
    const model = name.replace(new RegExp(`-(${Object.keys(EFFORTS).join('|')})$`), '');
    const slot = now.get(name) || now.get(allVariants(settings).find((v) => v.model.id === model)?.name);
    if (slot === picked) continue;
    if (slot) config.userSettings[key] = slot;
    else delete config.userSettings[key];
    changed = true;
  }
  if (changed) writeJson(CONFIG, config);
  settings.order = names;
  save(settings);
}

export function deactivate(settings) {
  if (!isActive(settings)) return;
  const config = readJson(CONFIG, {});
  const before = readJson(CONFIG_BACKUP, {});
  for (const key of ['gateway', 'models']) {
    if (before[key]) config[key] = before[key];
    else delete config[key];
  }
  writeJson(CONFIG, config);
}
