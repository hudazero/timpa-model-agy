# Gateway Timpa Model AGY

Plugin Antigravity untuk mengganti model bawaan Google dengan model dari penyedia pilihan Anda. Modelnya muncul di menu model dan bisa dipakai Orchestrator. Semua diatur dari halaman plugin di dalam Antigravity.

Penyedia yang didukung: paket ChatGPT, OpenAI, Anthropic, Google Gemini, OpenRouter, DeepSeek, Groq, Mistral, xAI, Moonshot (Kimi), Together AI, Ollama, LM Studio, dan layanan lain yang memakai format OpenAI atau Anthropic.

> Proyek ini tidak resmi dan tidak berafiliasi dengan Google, OpenAI, atau Anthropic.

**Isi:** [Kebutuhan](#kebutuhan) · [Pasang](#pasang) · [Mulai memakai](#mulai-memakai) · [Contoh Tambah custom](#contoh-tambah-custom) · [Pengaturan](#pengaturan) · [Perbarui](#perbarui) · [Matikan atau copot](#matikan-atau-copot) · [Batasan](#batasan) · [Mengatasi masalah](#mengatasi-masalah) · [Data Anda](#data-anda) · [Pengembangan](#pengembangan)

## Kebutuhan

- Aplikasi Antigravity.
- Perintah `agy` (Antigravity CLI) untuk memasang plugin.
- Salah satu dari: API key penyedia, langganan ChatGPT, atau model lokal seperti Ollama.

Node.js tidak wajib. Kalau tidak ada, plugin memakai yang dibawa Antigravity.

Cek apakah `agy` sudah ada:

```
agy --version
```

Kalau belum ada, pasang dengan [perintah resminya](https://antigravity.google/docs/cli/getting-started), lalu buka terminal baru.

Windows (PowerShell):

```powershell
irm https://antigravity.google/cli/install.ps1 | iex
```

macOS atau Linux:

```bash
curl -fsSL https://antigravity.google/cli/install.sh | bash
```

## Pasang

1. Tutup Antigravity sepenuhnya.
2. Jalankan perintah ini:

   ```
   agy plugin install https://github.com/hudazero/timpa-model-agy
   ```

3. Pastikan `model-sendiri` muncul di daftar. Itu nama internal plugin ini.

   ```
   agy plugin list
   ```

4. Buka Antigravity, lalu pilih **Gateway Timpa Model AGY** di menu kiri.

### Pasang dari folder

Pakai cara ini kalau ingin mengubah isinya dulu. Unduh lewat **Code → Download ZIP** di GitHub lalu ekstrak, atau pakai Git:

```
git clone https://github.com/hudazero/timpa-model-agy.git
agy plugin install ./timpa-model-agy
```

Arahkan `agy plugin install` ke folder yang berisi `plugin.json`, bukan ke berkas ZIP.

## Mulai memakai

1. Di halaman plugin, klik **Pilih penyedia**, lalu pilih salah satu:
   - **Layanan di daftar:** isi API key, lalu klik **Sambungkan**. Sambungannya dicek sebelum disimpan.
   - **Paket ChatGPT:** klik **Continue with ChatGPT**, lalu masuk di browser. Tidak perlu API key.
   - **Tambah custom:** untuk layanan lain. Lihat [contohnya](#contoh-tambah-custom).
2. Centang model yang ingin dipakai, lalu klik **Tambahkan**. Modelnya langsung diuji.
3. Klik **Aktifkan**.
4. Tutup lalu buka lagi Antigravity.
5. Pilih model Anda di menu model pada kotak chat. Model bisa diganti kapan saja dari menu itu.

Untuk Orchestrator, pilih model orkestrator dan pelaksananya di **Settings → Models** milik Antigravity.

**Setiap kali menambah atau mengubah model, buka ulang Antigravity.** Daftar model hanya dibaca saat aplikasi dibuka.

## Contoh Tambah custom

Klik **Tambah custom**, lalu isi nama, format, alamat, dan API key. Nama yang Anda ketik menjadi nama penyedianya.

| Layanan | Format | Alamat |
| --- | --- | --- |
| 9Router di komputer sendiri | OpenAI Chat Completions | `http://127.0.0.1:20128/v1` |
| Server lain yang meniru OpenAI | OpenAI Chat Completions | `https://alamat-server/v1` |
| Server lain yang meniru Anthropic | Anthropic Messages | `https://alamat-server` |

Ollama dan LM Studio sudah ada di daftar. Nyalakan dulu servernya sebelum menyambungkan.

## Pengaturan

- **Banyak penyedia dan model sekaligus.** Kemampuan model diisi otomatis kalau penyedianya memberi tahu.
- **Kemampuan model:** tingkat berpikir, baca gambar, pembuat gambar, panjang konteks, dan panjang jawaban.
- **Deteksi otomatis** mencoba tiap tingkat berpikir dan baca gambar dengan 6 permintaan kecil, lalu mencentang yang diterima.
- **Uji** dan **Uji semua** mengirim permintaan kecil sungguhan ke model, jadi memakai sedikit token.
- **Sakelar model** menyembunyikan model dari menu tanpa menghapusnya.
- **Pekerjaan latar** menentukan model untuk judul chat dan pencarian web. Pilih model yang murah dan cepat.
- **Pemakaian** menampilkan jumlah permintaan dan token tiap model selama bulan berjalan.
- **Pindahkan setelan** menyalin daftar penyedia dan model ke komputer lain. API key dan login ChatGPT tidak ikut.

### Ganti gambar latar

Halaman memakai `assets/latar.jpg` sebagai latar. Ganti berkas itu, atau hapus untuk latar polos, lalu [pasang dari folder](#pasang-dari-folder).

## Perbarui

Tutup Antigravity, lalu jalankan lagi perintah pasangnya:

```
agy plugin install https://github.com/hudazero/timpa-model-agy
```

Versi lama akan ditimpa. Penyedia, model, dan API key tidak hilang karena disimpan di luar folder plugin.

Kalau memasang dari folder Git, jalankan `git pull` di folder itu, lalu pasang ulang dari sana.

## Matikan atau copot

**Kembali ke model bawaan Google:** klik **Matikan** di halaman plugin, lalu buka ulang Antigravity. Penyedia dan model Anda tetap tersimpan.

**Copot plugin:**

1. Klik **Matikan** di halaman plugin. Kalau dilewati, Antigravity masih diarahkan ke server plugin yang sudah tidak ada.
2. Tutup Antigravity, lalu jalankan:

   ```
   agy plugin uninstall model-sendiri
   ```

3. Kalau ingin menghapus setelan dan API key juga, hapus folder `.gemini/model-sendiri` di folder pengguna Anda. Kalau memakai Paket ChatGPT, klik **Keluar** dulu sebelum mencopot supaya izinnya dicabut.

## Batasan

- Selama plugin aktif, model bawaan akun Google tidak dipakai.
- Antigravity menampung paling banyak 32 model. Tiap tingkat berpikir dihitung satu.
- Paket ChatGPT memotong jatah langganan Anda sendiri dan tidak bisa membuat gambar di sini. Batasnya diatur di [setelan pemakaian ChatGPT](https://chatgpt.com/settings/usage).
- Langganan Claude Pro dan Max tidak bisa dipakai karena [Anthropic tidak mengizinkannya](https://code.claude.com/docs/en/legal-and-compliance) untuk aplikasi pihak ketiga. Pakai API key Anthropic.
- Isian otomatis membatasi konteks sampai 500.000 token dan jawaban sampai 64.000 token supaya biayanya terkendali. Angkanya bisa diubah.
- Model harus bisa memanggil alat supaya dapat mengedit berkas dan menjalankan perintah.

### Status pengujian

Versi 0.4.0 sudah diuji di Windows 11 dengan model lewat 9Router, termasuk chat, alat, dan baca gambar.

Belum diuji: macOS dan Linux, API key langsung dari OpenAI dan Anthropic, serta chat lewat Paket ChatGPT. Login Paket ChatGPT sendiri sudah berhasil.

## Mengatasi masalah

| Masalah | Yang bisa dicoba |
| --- | --- |
| `agy` tidak dikenali | Buka terminal baru setelah memasang CLI. Di Windows, letaknya di `%LOCALAPPDATA%\agy\bin`. |
| Pemasangan ditolak | Tutup Antigravity sepenuhnya, termasuk ikon di dekat jam, lalu ulangi. |
| Halaman plugin tidak muncul | Cek `agy plugin list`, lalu buka ulang Antigravity. |
| Model baru tidak ada di menu | Buka ulang Antigravity. Pastikan plugin aktif dan sakelar modelnya menyala. |
| API key ditolak | Klik **Ubah** di penyedia itu, lalu isi lagi API key-nya. Pastikan alamatnya benar. |
| Jatah atau kuota habis | Tunggu jatahnya kembali atau pakai model dari penyedia lain. |
| Ollama atau LM Studio tidak tersambung | Pastikan servernya menyala dan sudah ada model yang diunduh. |
| Model menjawab, tetapi tidak bisa mengedit berkas | Model itu tidak bisa memanggil alat. Pakai model lain. |
| Gambar tidak terbaca | Jalankan **Deteksi otomatis** di formulir model, lalu buka ulang Antigravity. |
| Muncul "Antigravity sudah memakai gateway lain" | Matikan gateway itu dulu, baru klik **Aktifkan**. |
| Sudah aktif, tetapi modelnya tidak berubah | Cek variabel lingkungan berawalan `AGY_LLM_GATEWAY_`. Setelan itu mengalahkan plugin. |
| Server tidak menyala | Pastikan port `20148` tidak dipakai program lain, lalu buka ulang Antigravity. |

Kalau masih bermasalah, buat laporan di [Issues](https://github.com/hudazero/timpa-model-agy/issues). Sertakan versi plugin, sistem operasi, nama penyedia, dan pesan galatnya. **Jangan menyertakan API key atau isi folder `.gemini/model-sendiri`.**

## Data Anda

- Setelan, API key, dan token login ChatGPT disimpan sebagai **teks biasa** di `~/.gemini/model-sendiri`. Jangan membagikan folder itu.
- API key hanya dikirim ke alamat penyedia yang Anda isi. Isi chat dikirim ke penyedia model yang Anda pilih.
- Server plugin hanya bisa diakses dari komputer Anda sendiri, di `127.0.0.1:20148`.
- Biaya pemakaian ditagih penyedianya ke akun Anda.

## Pengembangan

Plugin ini tidak memakai paket npm dan tidak perlu di-build.

| Lokasi | Isi |
| --- | --- |
| `plugin.json` | Nama, versi, dan logo |
| `mcp_config.json`, `mcp.mjs` | Halaman plugin dan tombol-tombolnya |
| `ui/index.html` | Tampilan halaman |
| `sidecars/server/` | Menjalankan server lokal bersama Antigravity |
| `lib/gateway.mjs` | Menerima permintaan Antigravity dan menguji model |
| `lib/providers.mjs` | Sambungan ke format OpenAI dan Anthropic |
| `lib/chatgpt.mjs` | Login Paket ChatGPT |
| `lib/store.mjs` | Setelan dan sambungannya ke Antigravity |
| `assets/` | Logo dan gambar latar |

Setelah mengubah kode, jalankan dari folder plugin:

```
agy plugin validate . --strict
agy plugin install .
```

Nama internal `model-sendiri` jangan diganti, karena setelan pengguna lama disimpan dengan nama itu.

## Lisensi

[MIT](LICENSE). Bebas dipakai, diubah, dan dibagikan, asalkan pemberitahuan hak cipta dan lisensinya tetap disertakan.
