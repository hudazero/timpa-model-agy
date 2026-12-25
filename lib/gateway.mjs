// Server lokal yang dihubungi Antigravity sebagai LLM Gateway.
import crypto from 'node:crypto';
import http from 'node:http';
import { EFFORTS, HOST, addUsage, allVariants, find, isActive, keepPicks, load, refresh, background as backgroundModel, signature, variants } from './store.mjs';
import { ProviderError, draw, isErrand, pack, run, wantsSearch } from './providers.mjs';

const HEADER_WAIT_MS = 15 * 1000;
// Permintaan biasa diputus Antigravity setelah sekitar 2 menit tanpa header. Setelah header terkirim, kode galat tidak bisa dikirim lagi.
const PLAIN_WAIT_MS = 60 * 1000;
const BEAT_MS = 15 * 1000;
const STATUS = { 400: 'INVALID_ARGUMENT', 401: 'UNAUTHENTICATED', 403: 'PERMISSION_DENIED', 404: 'NOT_FOUND', 429: 'RESOURCE_EXHAUSTED', 503: 'UNAVAILABLE' };

// Antigravity meringkas percakapan saat laporan pemakaian mencapai 512 ribu token, berapa pun batas modelnya.
// Laporannya diperbesar supaya ringkasan terjadi di sekitar 80% dari konteks model yang sebenarnya.
const APP_COMPACTS_AT = 512 * 1000;
const reported = (tokens, context) => Math.round((tokens || 0) * APP_COMPACTS_AT / (context * 0.8));

// Menyusun jawaban bergaya Gemini, sekaligus maupun mengalir.
class Reply {
  constructor(res, name, stream) {
    Object.assign(this, { res, name, stream, parts: [], kept: [], id: crypto.randomBytes(12).toString('hex'), done: false });
    this.timer = setTimeout(() => this.beat(), stream ? HEADER_WAIT_MS : PLAIN_WAIT_MS);
  }

  use(target) { Object.assign(this, { model: target.model.model, context: target.model.context }); }

  // Tanda masih bekerja selama model berpikir lama: Antigravity memutus sambungan yang diam 5 menit.
  beat() {
    if (this.done) return;
    if (this.stream) this.write([{ text: '', thought: true }]);
    else {
      if (!this.res.headersSent) this.res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      this.res.write('\n'); // baris kosong di depan JSON tidak mengubah isinya
    }
    this.timer = setTimeout(() => this.beat(), BEAT_MS);
  }

  chunk(parts, finishReason) {
    return { candidates: [{ index: 0, content: { role: 'model', parts }, ...(finishReason && { finishReason }) }], modelVersion: this.name, responseId: this.id, ...(this.tokens && { usageMetadata: this.tokens }) };
  }

  write(parts, finishReason) {
    if (!this.res.headersSent) {
      this.res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
      this.res.flushHeaders();
    }
    this.res.write(`data: ${JSON.stringify(this.chunk(parts, finishReason))}\r\n\r\n`);
  }

  add(part) {
    if (this.done) return;
    if (part.functionCall || (part.text && !part.thought)) this.answered = true;
    if (this.stream) return this.write([part]);
    if (part.thought) return; // pemanggil yang tidak mengalir hanya membaca bagian pertama, jadi harus langsung jawabannya
    const last = this.parts.at(-1);
    if (last?.text && part.text) last.text += part.text;
    else this.parts.push(part);
  }

  signature(call) {
    const items = this.kept.splice(0);
    return items.length || call ? { thoughtSignature: pack({ model: this.model, items, call }) } : {};
  }

  get out() {
    return {
      text: (text) => this.add({ text }),
      thought: (text) => this.add({ text, thought: true }),
      keep: (item) => this.kept.push(item),
      call: (id, name, json) => {
        let args;
        try { args = JSON.parse(json || '{}'); } catch { throw new ProviderError(500, `Model mengirim isi alat ${name} yang rusak. Coba lagi.`); }
        this.add({ functionCall: { id, name, args }, ...this.signature(id) });
      },
      usage: ({ input = 0, cached = 0, output = 0, thoughts = 0 }) => {
        this.spent = { input, output };
        const n = (tokens) => reported(tokens, this.context);
        this.tokens = { promptTokenCount: n(input), cachedContentTokenCount: n(cached), candidatesTokenCount: n(output - thoughts), thoughtsTokenCount: n(thoughts), totalTokenCount: n(input + output) };
      },
      end: (reason) => { this.reason = reason; },
    };
  }

  finish() {
    if (this.done) return;
    clearTimeout(this.timer);
    if (this.kept.length) this.add({ text: '', ...this.signature() });
    this.done = true;
    if (!this.stream) return this.json(200, this.chunk(this.parts, this.reason));
    this.write([{ text: '' }], this.reason);
    this.res.end();
  }

  fail(status, message) {
    if (this.done) return;
    this.done = true;
    clearTimeout(this.timer);
    const error = { error: { code: status, message, status: STATUS[status] || 'INTERNAL' } };
    if (!this.res.headersSent) return this.json(status, error);
    if (!this.stream) return this.res.destroy(); // status 200 sudah terkirim: putuskan supaya dicoba ulang, bukan dianggap jawaban kosong
    this.res.end(`data: ${JSON.stringify(error)}\r\n\r\n`);
  }

  json(status, body) {
    this.done = true;
    clearTimeout(this.timer);
    if (!this.res.headersSent) this.res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    this.res.end(JSON.stringify(body));
  }
}

// Antigravity mengenali kalimat Gemini ini sebagai tanda percakapan perlu diringkas.
function explain(error) {
  if (!(error instanceof ProviderError)) return [500, `Kesalahan di plugin Gateway Timpa Model AGY: ${error.message}`];
  if (/context.{0,3}(window|length)|prompt is too long|maximum context/i.test(error.message)) return [400, 'The input token count exceeds the maximum number of tokens allowed for this model.'];
  return [error.status, error.message];
}

const digest = (text) => crypto.createHash('sha256').update(text).digest();
const listed = ({ name, label, effort, model }) => ({
  name: `models/${name}`, displayName: label, thinking: Boolean(effort),
  supportedGenerationMethods: ['generateContent', 'streamGenerateContent', 'countTokens'],
  inputTokenLimit: model.context, outputTokenLimit: model.maxOutput,
});

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks));
}

// Dipakai juga oleh tombol Uji di halaman plugin.
export async function answer(settings, target, body, reply, signal) {
  const provider = settings.providers.find((p) => p.id === target.model.providerId);
  if (!provider) throw new ProviderError(400, `Penyedia untuk ${target.label} sudah dihapus.`);
  reply.use(target);
  const { model, vision, maxOutput } = target.model;
  if (target.model.image) {
    reply.add({ inlineData: { mimeType: 'image/png', data: await draw({ provider, model, body }, signal) } });
    reply.reason = 'STOP';
    return reply.finish();
  }
  // Sebagian model kadang selesai tanpa teks maupun alat; ulangi sekali sebelum diteruskan apa adanya.
  for (let attempt = 0; attempt < 2 && !reply.answered; attempt++) {
    reply.kept = [];
    reply.spent = null;
    let ended;
    try { ended = await run({ provider, model, vision, maxOutput, effort: target.effort, body }, reply.out, signal); } finally {
      // Pencatatan tidak boleh menggagalkan jawaban.
      if (reply.spent && target.model.id) try { addUsage(target.model.id, reply.spent); } catch (e) { console.error(e); }
    }
    if (!ended) throw new ProviderError(503, 'Jawaban model terputus sebelum selesai. Coba lagi.');
    if (reply.reason === 'MAX_TOKENS') break;
  }
  reply.finish();
}

async function handle(req, res, started) {
  const url = new URL(req.url, `http://${HOST}`);
  if (url.pathname === '/status') return new Reply(res, '', false).json(200, { app: 'model-sendiri', started });

  const [, name = '', method = ''] = /\/models\/([^:]+):(\w+)$/.exec(decodeURIComponent(url.pathname)) || [];
  const reply = new Reply(res, name, method === 'streamGenerateContent');
  const stop = new AbortController();
  res.on('close', () => { reply.done = true; clearTimeout(reply.timer); stop.abort(); }); // dibatalkan di Antigravity -> hentikan modelnya juga
  try {
    const settings = load();
    const given = String(req.headers['x-goog-api-key'] || /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1] || '');
    if (!crypto.timingSafeEqual(digest(given), digest(settings.token))) return reply.fail(401, 'Kunci gateway salah atau tidak ada.');
    if (req.method === 'GET' && url.pathname.endsWith('/models')) return reply.json(200, { models: allVariants(settings).map(listed) });
    if (req.method !== 'POST' || !name) return reply.fail(404, 'Alamat tidak dikenal.');

    let body;
    try { body = await readBody(req); } catch { return reply.fail(400, 'Isi permintaan bukan JSON.'); }
    let target = find(settings, name);
    const background = !target && /^gemini-.*flash-lite/.test(name.split('/').pop()); // model kecil yang dipanggil Antigravity di belakang layar, bukan Flash Lite pilihan pengguna
    if (!target?.model.image && (wantsSearch(body) || background || (target && isErrand(body)))) target = backgroundModel(settings);
    if (!target) return reply.fail(404, `Model "${name}" sudah tidak ada. Pilih model lain, atau periksa halaman Gateway Timpa Model AGY di menu Plugins.`);
    if (method === 'countTokens') return reply.json(200, { totalTokens: reported(JSON.stringify(body).length / 4, target.model.context) });
    if (!/^(streamG|g)enerateContent$/.test(method)) return reply.fail(404, `Fungsi "${method}" tidak tersedia.`);
    await answer(settings, target, body, reply, stop.signal);
  } catch (e) {
    if (stop.signal.aborted) return;
    if (!(e instanceof ProviderError)) console.error(e);
    reply.fail(...explain(e));
  }
}

export function serve() {
  const settings = load();
  const { port } = settings;
  // Daftar model yang dibaca Antigravity saat dibuka; kosong bila daftarnya baru saja diperbarui, sehingga perlu dibuka ulang.
  const started = isActive(settings) && !refresh(settings) ? signature(settings) : '';
  if (started) keepPicks(settings);
  const server = http.createServer((req, res) => handle(req, res, started));
  server.requestTimeout = 0;
  // Port masih dipakai jendela lain: tunggu giliran, jangan mati, supaya tidak dijalankan ulang terus-menerus.
  server.on('error', (e) => {
    if (e.code !== 'EADDRINUSE') throw e;
    setTimeout(() => server.listen(port, HOST), 3000);
  });
  server.on('listening', () => console.error(`Gateway Timpa Model AGY siap di http://${HOST}:${port}`));
  server.listen(port, HOST);
}

// Menguji satu model: tiap tingkat berpikir harus bisa memanggil alat, lalu gambar kalau model itu dinyatakan bisa.
const RED_SQUARE = 'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAT0lEQVR42u3PQQkAAAgEsAtx/ZMZxgi+hcEKLNO+FgEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQGBywKqxUDxqh7TUQAAAABJRU5ErkJggg==';
const ECHO = { functionDeclarations: [{ name: 'report_code', description: 'Reports the code word.', parameters: { type: 'OBJECT', properties: { code: { type: 'STRING' } }, required: ['code'] } }] };
const say = (text, ...extra) => ({ contents: [{ role: 'user', parts: [{ text }, ...extra] }] });

async function ask(settings, target, body) {
  const signal = AbortSignal.timeout(90000);
  const reply = new Reply({ headersSent: true, end() {}, write() {}, destroy() {} }, target.name, false);
  try {
    await answer(settings, target, body, reply, signal);
    return reply.parts;
  } catch (e) {
    const message = signal.aborted ? 'Tidak ada jawaban dalam 90 detik.' : e.message;
    throw Object.assign(new Error(target.effort ? `Tingkat ${EFFORTS[target.effort]}: ${message}` : message), { status: signal.aborted ? 504 : e.status });
  } finally {
    clearTimeout(reply.timer);
  }
}

const CALL = { ...say('Call the report_code tool with the code "kelapa".'), tools: [ECHO] };
const LOOK = { ...say('What single color fills this image? Answer with one English word.', { inlineData: { mimeType: 'image/png', data: RED_SQUARE } }), tools: [ECHO] };
const called = (parts) => parts.find((p) => p.functionCall)?.functionCall.args.code === 'kelapa';
// Sebagian model menjawab lewat alatnya, bukan lewat teks.
const sawRed = (parts) => /red|crimson/i.test(parts.map((p) => p.text || p.functionCall?.args?.code || '').join(' '));

export async function test(settings, model) {
  const targets = variants(model);
  if (model.image) {
    await ask(settings, targets[0], say('A plain red circle on a white background.'));
    return 'Berhasil membuat gambar.';
  }
  await Promise.all(targets.map(async (target) => {
    const parts = await ask(settings, target, CALL);
    if (!called(parts)) throw new Error('Model menjawab, tetapi tidak memanggil alat. Tanpa itu, model ini tidak bisa mengedit berkas atau menjalankan perintah di Antigravity.');
  }));
  if (!model.vision) return 'Chat dan alat berhasil.';
  const seen = await ask(settings, targets[0], LOOK);
  if (!sawRed(seen)) throw new Error('Chat dan alat berhasil, tetapi model tidak bisa membaca gambar. Hapus centang "Bisa membaca gambar".');
  return 'Chat, alat, dan gambar berhasil.';
}

// Mencoba satu kemampuan pada model yang belum tentu disimpan: satu tingkat berpikir, atau 'vision'.
// Penolakan berarti tidak didukung; masalah lain (kunci, batas kecepatan, sambungan) diteruskan supaya tidak salah disimpulkan.
export async function probe(settings, { providerId, model, maxOutput }, what) {
  const effort = what === 'vision' ? '' : what;
  const target = { name: 'uji', label: model, effort, model: { providerId, model, maxOutput, vision: !effort } };
  try {
    const parts = await ask(settings, target, effort ? CALL : LOOK);
    return effort ? called(parts) : sawRed(parts);
  } catch (e) {
    if ([400, 415, 422].includes(e.status)) return false;
    throw e;
  }
}
