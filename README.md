# KuliahNotes AI

Browser-based lecture recorder & summarizer. Rekam kuliah langsung dari browser, simpan audio ke Supabase Storage, lalu hasilkan transkrip dengan **Gemini 3.5 Transcribe** serta summary + action items dengan **OpenRouter `openrouter/free`** (Gemini 3.6 Flash sebagai cadangan).

## Stack

- Next.js 16 (App Router, TypeScript)
- Tailwind CSS v4 + Lucide Icons
- Supabase (PostgreSQL + Storage bucket `recordings`)
- Google Gemini API (`gemini-3.5-transcribe` untuk audio)
- OpenRouter API (`openrouter/free` untuk ringkasan teks)
- Vercel-ready

## Fitur

- **Dua sumber audio**: mikrofon saja (termasuk loopback **Stereo Mix Windows** untuk suara laptop), atau tab browser + mikrofon (Zoom/Meet/Teams Web).
- **32 kbps Opus WebM** dan `MediaRecorder` timeslice 25 menit (`1.500.000 ms`).
- **Backup IndexedDB** per potongan + peringatan `beforeunload` saat merekam.
- **Upload langsung dari browser** ke Supabase Storage (melewati batas body Vercel 4.5 MB), lengkap dengan audio player, playback speed, dan download `?download=`.
- **Pipeline AI**: transkripsi per potongan via Gemini → summary + action items JSON via `openrouter/free` (fallback Gemini 3.6 Flash) → simpan ke tabel `meetings`.
- **Transkripsi Gemini**: audio WebM dikirim apa adanya (tanpa konversi), mendukung Bahasa Indonesia maupun Inggris secara otomatis.
- **Tes audio sebelum merekam**: pilih perangkat lalu lihat spectrum live, status sinyal, dan peringatan hening. Saat mode **Browser Tab + Mic** dipilih, tes juga membuka dialog share dan mengukur gabungan audio tab/sistem + mikrofon, bukan hanya mikrofon.
- **Detail Notion-style**: editable title/course, metadata, audio player, tab Summary/Notes/Transcript, checklist interaktif, auto-save notes, copy transcript, export Markdown, print/PDF.
- **Hapus permanen** baris database + file audio di Storage.
- **Recovery**: jika tab tertutup saat merekam, potongan di IndexedDB dapat dipulihkan dari modal rekaman.

## Setup

### 1. Install

```bash
npm install
```

### 2. Environment

Isi `.env.local`:

```env
GEMINI_API_KEY=AQ....
OPENROUTER_API_KEY=sk-or-v1-...
NEXT_PUBLIC_SITE_URL=http://localhost:3000
NEXT_PUBLIC_SITE_NAME=KuliahNotes AI

NEXT_PUBLIC_SUPABASE_URL=https://xxxx.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=sb_publishable_...
```

- `GEMINI_API_KEY` → transkripsi audio (`gemini-3.5-transcribe`, override: `GEMINI_TRANSCRIBE_MODEL`).
- `OPENROUTER_API_KEY` → ringkasan & action items (`openrouter/free`, hanya teks sehingga tidak butuh saldo).
- `GEMINI_API_KEY` juga dipakai sebagai cadangan ringkasan (`gemini-3.6-flash`) bila OpenRouter sedang bermasalah.
- Minimal salah satu key di atas harus ada agar ringkasan bisa dibuat.

Untuk production, ubah `NEXT_PUBLIC_SITE_URL` ke domain Vercel Anda.

### 3. Supabase

Buka **SQL Editor** di dashboard Supabase, lalu jalankan seluruh isi [`supabase/schema.sql`](./supabase/schema.sql). File itu membuat:

- tabel `meetings` + index + RLS policy anon;
- bucket publik `recordings`;
- policy SELECT/INSERT/UPDATE/DELETE untuk bucket tersebut.

Tanpa langkah ini, aplikasi akan menampilkan pesan error yang mengarahkan ke file SQL tersebut.

### 4. Jalankan

```bash
npm run dev
```

Buka http://localhost:3000. Gunakan Chrome/Edge terbaru (terutama untuk `getDisplayMedia` + tab audio).

## Struktur utama

```text
src/
  app/
    page.tsx                    Dashboard master-detail
    meeting/[id]/page.tsx       Halaman detail catatan
    api/transcribe/route.ts     Audio → Base64 → Gemini 3.5 Transcribe
    api/summarize/route.ts      Transkrip → OpenRouter free (fallback Gemini)
  components/
    DashboardClient.tsx         Tabel, search, filter, master-detail
    RecorderModal.tsx           3 state: idle / recording / processing
    MeetingDetail.tsx           Metadata, player, 3 tab, export, delete
    AudioPlayer.tsx, Markdown.tsx, ToastProvider.tsx, dll.
  hooks/
    useAudioRecorder.ts         MediaRecorder + AudioContext + IndexedDB
  lib/
    supabase.ts, storage.ts, db.ts
    pipeline.ts                 Orkestrasi transkripsi + summary di klien
    idb.ts, webm.ts, export.ts, constants.ts, types.ts
supabase/schema.sql
```

## Catatan implementasi penting

### Model AI

1. **Transkripsi** — `src/app/api/transcribe/route.ts` mengirim potongan audio ke `gemini-3.5-transcribe` lewat `generateContent` dengan `inline_data`. WebM diterima langsung, jadi tidak perlu konversi. Jika model ASR sedang overload (503), route otomatis mencoba `gemini-3.6-flash`.
2. **Ringkasan** — `src/app/api/summarize/route.ts` mengirim teks transkrip ke OpenRouter `openrouter/free` (hanya teks, jadi tetap gratis) dan mem-parse `{ summary, action_items }`. Jika OpenRouter gagal atau rate limit, route otomatis mencoba `gemini-3.6-flash` sebagai cadangan.

Model transkripsi bisa diganti lewat `GEMINI_TRANSCRIBE_MODEL`, model cadangan ringkasan lewat `GEMINI_SUMMARY_MODEL`.

### Batas Gemini

- Satu request inline harus di bawah ~20 MB setelah Base64; route menolak potongan > 14 MB.
- `gemini-3.5-transcribe` menerima ±51 menit audio per request (98.304 token audio), jauh di atas timeslice 25 menit.
- Free tier punya rate limit per menit/hari. Pipeline memberi jeda 4,5 detik antar chunk dan mencoba ulang otomatis saat kena 429.
- Model Flash kadang mengembalikan `503 UNAVAILABLE` saat permintaan sedang tinggi; transkripsi otomatis pindah ke model cadangan, dan ringkasan pindah ke OpenRouter/Gemini.

### Batas body Vercel 4.5 MB

Upload audio utama selalu langsung dari browser ke Supabase. Untuk transkripsi:

- potongan ≤ 4 MB dikirim sebagai `FormData` ke `/api/transcribe`;
- potongan > 4 MB diunggah sementara ke `recordings/chunks/...`, lalu route mengambilnya dari URL publik Supabase dan mengubahnya ke Base64. File sementara dihapus setelah proses selesai.

Dengan begitu body request ke Vercel tetap kecil. Catatan: durasi fungsi Vercel Hobby dibatasi sekitar 60 detik; transkripsi audio 25 menit bisa melewati batas itu. Untuk rekaman sangat panjang di production, turunkan `CHUNK_TIMESLICE_MS` di `src/lib/constants.ts` (mis. 12–15 menit) atau gunakan plan/self-host yang mengizinkan durasi lebih lama.

### Chunk WebM

`MediaRecorder` hanya menaruh header EBML pada potongan pertama. `src/lib/webm.ts` menyuntikkan header tersebut ke potongan berikutnya sebelum dikirim ke AI, sehingga tiap potongan dapat didekode sendiri.

### Action items

Gemini 3.6 Flash (atau `openrouter/free`) diminta mengembalikan `action_items: string[]`. Aplikasi menormalkannya menjadi `{ id, text, done }` agar status checkbox dapat disimpan ke kolom JSONB `action_items` di Supabase.

### Kolom `audio_source`

Skema minimum PRD tidak memiliki kolom ini, tetapi halaman detail perlu menampilkan sumber audio. `supabase/schema.sql` menambahkannya. `src/lib/db.ts` otomatis melakukan fallback insert/update tanpa kolom tersebut jika database Anda masih memakai skema minimum.

## Build & deploy

```bash
npm run build
```

Deploy ke Vercel, lalu tambahkan semua environment variables di Project Settings → Environment Variables. Pastikan bucket `recordings` bersifat public dan policy SQL sudah dijalankan.

## Troubleshooting

| Masalah | Solusi |
| --- | --- |
| `Tabel 'meetings' belum ada` | Jalankan `supabase/schema.sql` di SQL Editor. |
| Rekaman hening / “Tidak ada suara terdeteksi” | Buka **Tes Mikrofon**, pilih perangkat input yang benar, lalu bicara sampai bar bergerak. Cek tombol mute fisik/Windows dan tutup aplikasi lain (Zoom/Meet/Discord) yang memakai mikrofon. Di Windows: Settings → System → Sound → Input. |
| Bar tes mikrofon tidak bergerak | Ganti pilihan perangkat di dropdown Tes Mikrofon. Jika semua diam, cek izin situs (ikon mikrofon di address bar) dan setelan privasi mikrofon Windows. |
| Upload ditolak RLS | Pastikan policy INSERT/DELETE bucket `recordings` ada; cek juga allowed MIME types. |
| Transkrip gagal / kosong | Pastikan `GEMINI_API_KEY` terisi dan kuota Gemini masih ada, lalu ulangi rekaman. Anda juga bisa menempel transkrip manual di halaman catatan lalu menjalankan Re-run Summary. |
| `GEMINI_API_KEY` ditolak | Periksa key di `.env.local`, restart `npm run dev`, dan pastikan Gemini API sudah aktif untuk project Google AI Studio Anda. |
| Model Gemini tidak tersedia (404) | Route otomatis memakai model cadangan. Jika tetap gagal, set `GEMINI_TRANSCRIBE_MODEL` / `GEMINI_SUMMARY_MODEL` ke model lain di `.env.local` lalu restart server. |
| `503 UNAVAILABLE` dari Gemini | Model Flash sedang ramai. Transkripsi pindah ke model cadangan, ringkasan pindah ke OpenRouter/Gemini; jika semua sibuk, tunggu sebentar lalu jalankan ulang. |
| Ringkasan gagal | Pastikan `OPENROUTER_API_KEY` (atau `GEMINI_API_KEY`) valid dan kuota masih ada. Aplikasi otomatis mencoba provider cadangan sebelum menyerah. |
| `Rate limit` saat transkripsi | Free tier Gemini punya batas per menit. Aplikasi memberi jeda 4,5 detik antar chunk dan retry otomatis; tunggu sebentar lalu ulangi. |
| Suara laptop tidak terekam (Stereo Mix) | Aktifkan **Stereo Mix** di Windows Sound → Recording → Show Disabled Devices, lalu pilih perangkat itu di Tes Mikrofon dan putar audio. Jika masih hening, nonaktifkan **Audio Enhancements** pada properti perangkat. Stereo Mix hanya menangkap suara sistem, bukan mikrofon Anda. Untuk suara Anda + audio laptop sekaligus, gunakan mode **Browser Tab + Mic**. |
| Audio tab/sistem tidak terdeteksi | Saat dialog share, pilih tab + centang “Share tab audio”, atau pilih **Entire Screen** + centang “Share system audio” (Chrome/Edge di Windows). |
| File tidak bisa diputar setelah upload | Pastikan `Content-Type` audio/webm dan bucket public. Coba download lalu putar lokal. |
| Vercel 413 | Pastikan potongan > 4 MB memakai jalur `audioUrl` (otomatis) dan bucket publik dapat diakses. |
