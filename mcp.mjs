// Server MCP yang menampilkan halaman Gateway Timpa Model AGY di Antigravity dan menjalankan tombol-tombolnya.
import crypto from 'node:crypto';
import fs from 'node:fs';
import readline from 'node:readline';
import { EFFORTS, HOST, MAX_ENTRIES, TYPES, activate, allVariants, background, chatVariants, deactivate, isActive, load, newId, save, signature, usage } from './lib/store.mjs';
import { listModels, readText, send } from './lib/providers.mjs';
import { probe, test } from './lib/gateway.mjs';
import { API, account, cancelLogin, loginState, logout, startLogin } from './lib/chatgpt.mjs';

const VERSION = JSON.parse(fs.readFileSync(new URL('./plugin.json', import.meta.url), 'utf8')).version;
const PAGE = 'ui://model-sendiri/halaman.html';
const PAGE_TYPE = 'text/html;profile=mcp-app';
const EFFORT_ORDER = ['high', 'medium', 'low', 'xhigh', 'max']; // yang pertama menjadi bawaan di menu

const TOOLS = [
  {
    name: 'open_model_settings',
    title: 'Gateway Timpa Model AGY',
    description: 'Opens the page where the user manages their own model providers for Antigravity.',
    inputSchema: { type: 'object', properties: {} },
    _meta: {
      ui: { resourceUri: PAGE, visibility: ['app'] },
      'com.google.antigravity/ui': { entrypoints: [{ type: 'global', title: 'Gateway Timpa Model AGY' }] },
    },
  },
  {
    name: 'page_action',
    description: 'Internal to the Gateway Timpa Model AGY page. Not for agents: only the user changes these settings.',
    inputSchema: { type: 'object', properties: { action: { type: 'string' }, data: { type: 'object' } }, required: ['action'] },
    _meta: { ui: { resourceUri: PAGE, visibility: ['app'] } },
  },
];

// ---------- Yang ditampilkan di halaman ----------

async function serverStatus(settings) {
  try {
    const response = await send(`http://${HOST}:${settings.port}/status`, { method: 'GET', signal: AbortSignal.timeout(1500) });
    const status = JSON.parse(await readText(response));
    return status.app === 'model-sendiri' ? { running: true, started: status.started } : { running: false };
  } catch {
    return { running: false };
  }
}

async function state(settings) {
  const active = isActive(settings);
  const { running, started } = await serverStatus(settings);
  return {
    // API key tidak pernah dikirim ke halaman, hanya keterangan sudah diisi atau belum.
    providers: settings.providers.map(({ apiKey, ...p }) => ({ ...p, hasKey: p.type === 'chatgpt' ? account().signedIn : Boolean(apiKey), ...(p.type === 'chatgpt' && { email: account().email }) })),
    login: loginState(),
    models: settings.models,
    choices: chatVariants(settings).map(({ name, label }) => ({ name, label })),
    background: background(settings)?.name || '',
    used: allVariants(settings).length, limit: MAX_ENTRIES,
    active, running, usage: usage(), version: VERSION,
    // Antigravity hanya membaca daftar model saat dibuka.
    needsReopen: running && started !== (active ? signature(settings) : ''),
  };
}

// ---------- Tombol ----------

const text = (value, name) => {
  const out = String(value ?? '').trim();
  if (!out) throw new Error(`${name} belum diisi.`);
  return out;
};
const pick = (list, id, name) => {
  const found = list.find((x) => x.id === id);
  if (!found) throw new Error(`${name} tidak ditemukan. Muat ulang halaman ini.`);
  return found;
};
const size = (value, name, min) => {
  const n = Math.round(Number(value));
  if (!(n >= min)) throw new Error(`${name} minimal ${min.toLocaleString('id-ID')} token.`);
  return n;
};

// Simpan, lalu samakan setelan Antigravity kalau plugin sedang aktif.
function commit(settings) {
  if (allVariants(settings).length > MAX_ENTRIES) throw new Error(`Antigravity hanya menerima ${MAX_ENTRIES} model, dan tiap tingkat berpikir dihitung satu. Kurangi model atau tingkat berpikirnya.`);
  const active = isActive(settings);
  save(settings);
  if (!active) return;
  if (chatVariants(settings).length) activate(settings);
  else deactivate(settings);
}

// Galat dari penyedia sering hanya kode. Tambahkan apa yang bisa dilakukan pengguna.
async function modelsOf(provider) {
  try {
    return (await listModels(provider)).slice(0, 2000);
  } catch (e) {
    if (provider.type === 'chatgpt') throw e;
    const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(new URL(provider.baseUrl).hostname);
    const hint = [401, 403].includes(e.status) ? (provider.apiKey ? 'API key ditolak. Salin lagi kuncinya secara utuh.' : 'Penyedia ini meminta API key.')
      : e.status === 404 ? 'Alamatnya tidak punya daftar model. Periksa lagi alamatnya.'
        : e.status === 503 && local ? `Tidak ada yang menjawab di ${new URL(provider.baseUrl).host}. Buka dulu aplikasinya, lalu coba lagi.` : '';
    throw new Error(hint ? `${hint} (${e.message})` : e.message);
  }
}

const originOf = (url) => new URL(url).origin;

function putProvider(settings, data) {
  const old = data.id && pick(settings.providers, data.id, 'Penyedia');
  let url;
  try { url = new URL(text(data.baseUrl, 'Alamat')); } catch { throw new Error('Alamat harus lengkap, misalnya https://openrouter.ai/api/v1'); }
  if (!/^https?:$/.test(url.protocol)) throw new Error('Alamat harus diawali https:// atau http://');
  if (!TYPES.includes(data.type)) throw new Error('Format API belum dipilih.');
  const apiKey = String(data.apiKey || '').trim();
  // Kunci lama tidak boleh ikut terkirim ke alamat baru tanpa sepengetahuan pemiliknya.
  if (old?.apiKey && !apiKey && !data.clearKey && originOf(old.baseUrl) !== url.origin) throw new Error('Alamatnya berubah, jadi isi lagi API key-nya.');
  const provider = { id: old?.id || crypto.randomUUID(), name: text(data.name, 'Nama'), type: data.type, baseUrl: url.href.replace(/\/+$/, ''), apiKey: apiKey || (data.clearKey ? '' : old?.apiKey) || '' };
  if (old) Object.assign(old, provider);
  else settings.providers.push(provider);
  return provider;
}

// Hanya satu akun ChatGPT, dan tanpa API key: tokennya disimpan terpisah oleh lib/chatgpt.mjs.
function putChatGPT(settings) {
  const old = settings.providers.find((p) => p.type === 'chatgpt');
  if (old) return old;
  const provider = { id: crypto.randomUUID(), name: 'ChatGPT', type: 'chatgpt', baseUrl: API, apiKey: '' };
  settings.providers.push(provider);
  return provider;
}

function putModel(settings, data) {
  const old = data.id && pick(settings.models, data.id, 'Model');
  const provider = pick(settings.providers, data.providerId, 'Penyedia');
  if (data.image && provider.type === 'chatgpt') throw new Error('Paket ChatGPT tidak bisa membuat gambar di aplikasi lain.');
  const model = {
    providerId: data.providerId, model: text(data.model, 'ID model'), label: text(data.label, 'Nama di menu'),
    image: Boolean(data.image), vision: Boolean(data.vision) && !data.image,
    efforts: data.image ? [] : EFFORT_ORDER.filter((e) => e in EFFORTS && data.efforts?.includes(e)),
    context: size(data.context, 'Konteks', 16000), maxOutput: size(data.maxOutput, 'Panjang jawaban', 1000),
    off: Boolean(old ? old.off : data.off),
  };
  if (settings.models.some((m) => m !== old && m.label === model.label)) throw new Error(`Nama di menu "${model.label}" sudah dipakai model lain.`);
  if (old) Object.assign(old, model, old.image !== model.image && { id: newId(model, settings.models) });
  else settings.models.push({ id: newId(model, settings.models), ...model }); // di akhir, supaya pilihan model yang tersimpan tidak bergeser
}

const freeLabel = (settings, label) => {
  for (let n = 1; ; n++) {
    const name = n > 1 ? `${label} ${n}` : label;
    if (!settings.models.some((m) => m.label === name)) return name;
  }
};

const ACTIONS = {
  state() {},

  saveProvider(settings, data) {
    const { id } = putProvider(settings, data);
    commit(settings);
    return { id };
  },

  // Mencoba isian formulir tanpa menyimpannya.
  async tryProvider(settings, data) {
    return { models: await modelsOf(putProvider(settings, data)) };
  },

  // Login berjalan di browser dan bisa lama, jadi halaman menanyakan hasilnya lewat aksi state.
  async startLogin() {
    await startLogin(() => {
      const settings = load(); // setelan bisa sudah berubah selama menunggu
      putChatGPT(settings);
      commit(settings);
    });
  },
  cancelLogin() { cancelLogin(); },
  async logout() { return { revoked: await logout() }; },

  async deleteProvider(settings, { id, withModels }) {
    if (!withModels && settings.models.some((m) => m.providerId === id)) throw new Error('Hapus dulu model yang memakai penyedia ini.');
    settings.models = settings.models.filter((m) => m.providerId !== id);
    const chatgpt = settings.providers.find((p) => p.id === id)?.type === 'chatgpt';
    settings.providers = settings.providers.filter((p) => p.id !== id);
    commit(settings);
    return { revoked: chatgpt ? await logout({ forget: true }) : true };
  },

  async fetchModels(settings, { id }) {
    return { models: await modelsOf(pick(settings.providers, id, 'Penyedia')) };
  },

  saveModel(settings, data) {
    putModel(settings, data);
    commit(settings);
  },

  addModels(settings, { providerId, models }) {
    if (!Array.isArray(models) || !models.length) throw new Error('Pilih minimal satu model.');
    for (const m of models) putModel(settings, { ...m, id: undefined, providerId, label: freeLabel(settings, text(m.label || m.model, 'Nama di menu')) });
    commit(settings);
  },

  toggleModel(settings, { id, on }) {
    pick(settings.models, id, 'Model').off = !on;
    commit(settings);
  },

  deleteModel(settings, { id }) {
    settings.models = settings.models.filter((m) => m.id !== id);
    commit(settings);
  },

  // API key dan kunci gateway sengaja tidak ikut, supaya hasilnya aman dibagikan.
  exportSettings(settings) {
    const providers = settings.providers.map(({ apiKey, ...p }) => p);
    return { text: JSON.stringify({ format: 'model-sendiri', version: 1, providers, models: settings.models, roles: { small: settings.roles.small } }, null, 2) };
  },

  importSettings(settings, data) {
    let given;
    try { given = JSON.parse(text(data.text, 'Setelan')); } catch (e) { throw e instanceof SyntaxError ? new Error('Isinya bukan setelan Gateway Timpa Model AGY yang utuh. Salin lagi semuanya.') : e; }
    if (given?.format !== 'model-sendiri' || ![given.providers, given.models].every((list) => Array.isArray(list) && list.every((x) => x && typeof x === 'object'))) throw new Error('Isinya bukan setelan Gateway Timpa Model AGY.');
    const ids = new Map();
    const [oldProviders, oldModels] = [[...settings.providers], [...settings.models]]; // dibandingkan dengan yang sudah ada sebelum impor saja
    let added = 0, skipped = 0;
    for (const p of given.providers) {
      const base = String(p.baseUrl).replace(/\/+$/, '');
      const same = oldProviders.find((x) => x.baseUrl === base && x.type === p.type);
      ids.set(p.id, (same || (p.type === 'chatgpt' ? putChatGPT(settings) : putProvider(settings, { name: p.name, type: p.type, baseUrl: p.baseUrl }))).id);
    }
    const names = new Map();
    for (const m of given.models) {
      const providerId = ids.get(m.providerId);
      if (!providerId) throw new Error(`Penyedia untuk model "${m.label}" tidak ada di setelan itu.`);
      const same = oldModels.find((x) => x.providerId === providerId && x.model === m.model);
      if (same) { skipped++; names.set(m.id, same.id); continue; }
      putModel(settings, { ...m, id: undefined, providerId, label: freeLabel(settings, text(m.label, 'Nama di menu')) });
      names.set(m.id, settings.models.at(-1).id);
      added++;
    }
    // Model latar yang sudah dipilih di komputer ini tidak ditimpa.
    const wanted = String(given.roles?.small || '');
    const from = [...names.keys()].filter((id) => wanted === id || wanted.startsWith(`${id}-`)).sort((a, b) => b.length - a.length)[0];
    if (!settings.roles.small && from) settings.roles.small = names.get(from) + wanted.slice(from.length);
    commit(settings);
    return { added, skipped };
  },

  setBackground(settings, { name }) {
    if (!chatVariants(settings).some((v) => v.name === name)) throw new Error('Model itu tidak ada lagi. Pilih yang lain.');
    settings.roles.small = name;
    commit(settings);
  },

  async testModel(settings, { id }) {
    const start = Date.now();
    const message = await test(settings, pick(settings.models, id, 'Model'));
    return { message: `${message} ${((Date.now() - start) / 1000).toLocaleString('id-ID', { maximumFractionDigits: 1 })} detik.` };
  },

  async probeModel(settings, { providerId, model, maxOutput, what }) {
    pick(settings.providers, providerId, 'Penyedia');
    if (what !== 'vision' && !(what in EFFORTS)) throw new Error('Kemampuan itu tidak dikenal.');
    return { supported: await probe(settings, { providerId, model: text(model, 'ID model'), maxOutput: size(maxOutput, 'Panjang jawaban', 1000) }, what) };
  },

  activate(settings) { activate(settings); },
  deactivate(settings) { deactivate(settings); },
};

async function callTool({ name, arguments: args = {} }) {
  if (name === 'open_model_settings') return { content: [{ type: 'text', text: 'The Gateway Timpa Model AGY page is open.' }] };
  if (name !== 'page_action') throw new Error(`Unknown tool: ${name}`);
  try {
    if (!Object.hasOwn(ACTIONS, args.action)) throw new Error('Tombol tidak dikenal. Muat ulang halaman ini.');
    const result = await ACTIONS[args.action](load(), args.data || {});
    const structuredContent = { ...result, state: await state(load()) };
    return { content: [{ type: 'text', text: 'OK' }], structuredContent };
  } catch (e) {
    return { isError: true, content: [{ type: 'text', text: e.message }] };
  }
}

// ---------- Protokol MCP lewat stdin/stdout ----------

const read = (file) => fs.readFileSync(new URL(file, import.meta.url), 'utf8');
// Gambar latar bersifat pilihan: hapus assets/latar.jpg untuk kembali ke latar polos.
const backdrop = () => {
  const file = new URL('./assets/latar.jpg', import.meta.url);
  if (!fs.existsSync(file)) return '';
  return `<style>:root { --latar: url("data:image/jpeg;base64,${fs.readFileSync(file, 'base64')}"); }</style><script>document.documentElement.classList.add('latar')</script>`;
};
const page = () => read('./ui/index.html').replace('<!--latar-->', backdrop).replace('<!--logo-->', () => `<img alt="" src="data:image/png;base64,${fs.readFileSync(new URL('./assets/logo.png', import.meta.url), 'base64')}">`).replace('__VERSION__', () => VERSION);
const resource = { uri: PAGE, name: 'Gateway Timpa Model AGY', mimeType: PAGE_TYPE };
const METHODS = {
  initialize: ({ protocolVersion }) => ({
    protocolVersion, serverInfo: { name: 'model-sendiri', version: VERSION },
    capabilities: { tools: {}, resources: {}, extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: [PAGE_TYPE] } } },
  }),
  ping: () => ({}),
  'tools/list': () => ({ tools: TOOLS }),
  'tools/call': callTool,
  'resources/list': () => ({ resources: [resource] }),
  'resources/templates/list': () => ({ resourceTemplates: [] }),
  'resources/read': ({ uri }) => {
    if (uri !== PAGE) throw new Error(`Unknown resource: ${uri}`);
    return { contents: [{ uri, mimeType: PAGE_TYPE, text: page() }] };
  },
};

const reply = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
readline.createInterface({ input: process.stdin }).on('line', async (line) => {
  let request;
  try { request = JSON.parse(line); } catch { return; }
  const { id, method, params = {} } = request;
  if (id === undefined || !method) return; // pemberitahuan tidak perlu dijawab
  if (!Object.hasOwn(METHODS, method)) return reply({ id, error: { code: -32601, message: `Unknown method: ${method}` } });
  try { reply({ id, result: await METHODS[method](params) }); } catch (e) { reply({ id, error: { code: -32602, message: e.message } }); }
});
