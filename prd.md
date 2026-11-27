**Nama Produk:** KuliahNotes AI (Browser-Based Lecture Recorder & Summarizer)

**Versi:** 2.2 (Tes Audio Mengikuti Sumber)

**Tanggal:** 27 November 2026

**Target Stack:** Next.js 16 (App Router, TypeScript), Tailwind CSS, Google Gemini API (transkripsi), OpenRouter API (`:free` models untuk ringkasan), Supabase (Storage & PostgreSQL), Vercel

---

## 1. Ringkasan Produk & Tujuan

**KuliahNotes AI** adalah aplikasi berbasis website untuk merekam sesi perkuliahan secara langsung dari browser (baik tatap muka via mikrofon maupun kuliah daring via *tab audio* browser), menyimpan file rekaman ke cloud (**Supabase Storage**) agar dapat diputar ulang dan diunduh kapan saja, serta menghasilkan transkrip, catatan terstruktur, dan daftar tugas (*Action Items*) secara otomatis menggunakan **Google Gemini API** (transkripsi) dan **OpenRouter API Free Tier** (ringkasan).

### Latar Belakang Masalah

Fitur bawaan seperti *Notion AI Meeting Notes* mampu merangkum perkuliahan, namun **tidak mengizinkan pengguna mengunduh file rekaman audio mentah** dan membatasi kuota penggunaan gratis. Aplikasi ini menyelesaikan masalah tersebut dengan memberikan kepemilikan penuh atas file audio di cloud pribadi serta memanfaatkan model AI gratis dari Gemini dan OpenRouter tanpa biaya langganan.

### Tujuan Utama (Goals)

1. **Zero-Cost AI & Cloud Infrastructure:** Menggunakan Google Gemini API (transkripsi), OpenRouter (`:free` models untuk ringkasan), Supabase Free Tier (1 GB Storage + 500 MB Database), dan Vercel Hobby Tier.
2. **Cloud Audio Ownership:** Menyimpan rekaman secara permanen di Supabase Storage (bucket `recordings`) dengan pemutar audio (*audio player*) dan tombol *Download* langsung (`?download=`).
3. **Bypass Vercel 4.5MB Upload Limit & AI Payload Limit:** Mengunggah audio langsung dari browser ke Supabase Storage, serta memecah audio menjadi *chunks* 25 menit ber-bitrate ringan (`32 kbps`) sebelum dikirim ke API AI.

---

## 2. Target Pengguna

* **Mahasiswa:** Mencatat materi kuliah secara otomatis, mengekstrak tugas/praktikum (*Action Items*), dan menyimpan rekaman suara dosen di cloud untuk dipelajari ulang dari laptop maupun HP.

---

## 3. Fitur Utama & Spesifikasi Fungsional

| ID | Nama Fitur | Deskripsi & Aturan Bisnis | Prioritas |
| --- | --- | --- | --- |
| **F-01** | **Browser Audio Recorder** | Merekam suara langsung dari browser menggunakan `MediaRecorder` API. Mendukung pilihan sumber suara: **Mikrofon** (kuliah kelas) atau **Tab Audio + Mikrofon** (kuliah online via Zoom/Meet Web). Fitur tes audio mengikuti sumber terpilih: mode Tab + Mic ikut membuka share picker dan mengukur gabungan audio tab/sistem + mikrofon. Mode mikrofon juga mendeteksi perangkat loopback seperti **Stereo Mix Windows** dan menonaktifkan echo cancellation/noise suppression/AGC agar audio sistem tidak ikut terpotong. | P0 (Wajib) |
| **F-02** | **Smart Bitrate & Auto-Chunking** | Rekaman diatur otomatis pada bitrate `32 kbps` (`audio/webm;codecs=opus`) dan dipecah (*timeslice*) setiap **25 menit** di memori browser agar ukuran tiap bagian tetap ringan (~5–6 MB) saat dikirim ke API. | P0 (Wajib) |
| **F-03** | **Direct Cloud Upload & Download** | Menggabungkan seluruh *chunks* rekaman menjadi satu `Blob` utuh, mengunggahnya langsung dari browser ke Supabase Storage bucket **`recordings`** (`@supabase/supabase-js`), serta menyediakan `<audio>` player dan tombol **Download Audio** menggunakan parameter `?download=`. | P0 (Wajib) |
| **F-04** | **AI Transcription (Gemini)** | Mengirimkan tiap potongan audio ke endpoint `/api/transcribe`. Potongan ≤4 MB dikirim sebagai `FormData`; potongan lebih besar diunggah sementara ke Supabase lalu dikirim sebagai `audioUrl` (JSON) agar body Vercel tetap kecil. Gemini `gemini-3.5-transcribe` menerima WebM apa adanya, dengan *fallback* ke `gemini-3.6-flash` saat model utama sibuk/tidak tersedia. Hasil semua potongan digabung menjadi satu teks transkrip utuh. | P0 (Wajib) |
| **F-05** | **AI Summary & Action Items** | Mengirimkan teks transkrip utuh ke `/api/summarize` menggunakan router teks gratis (`openrouter/free`) untuk menghasilkan JSON berisi **Summary** (ringkasan terstruktur) dan **Action Items** (daftar tugas/deadline berbentuk *checklist*). Jika OpenRouter gagal, route otomatis memakai Gemini `gemini-3.6-flash` sebagai cadangan. | P0 (Wajib) |
| **F-06** | **Cloud Persistence (Supabase DB)** | Menyimpan metadata perkuliahan, URL audio Supabase, sumber audio (`audio_source`), status *checklist* Action Items, catatan pribadi (`user_notes`), dan transkrip penuh ke tabel **`meetings`** di Supabase PostgreSQL. | P0 (Wajib) |
| **F-07** | **Notion-Style Workspace UI** | Antarmuka halaman detail dengan 3 tab utama: **Summary** (ringkasan & checklist tugas interaktif), **Notes** (editor markdown/teks auto-save untuk catatan pribadi), dan **Transcript** (teks penuh perkuliahan). | P1 (Tinggi) |
| **F-08** | **Export Dokumen & Storage Cleanup** | Menyalin teks transkrip (*Copy to Clipboard*), ekspor catatan ke **Markdown (`.md`) / PDF**, serta fitur hapus rekaman lama (menghapus baris di DB sekaligus file di bucket `recordings` untuk menghemat kuota 1 GB). | P1 (Tinggi) |

---

## 4. Alur Pengguna (User Flow)

1. **Mulai Sesi:** Pengguna membuka Dashboard $\rightarrow$ klik tombol **`+ New Recording`** $\rightarrow$ mengisi judul mata kuliah (misal: *"Big Data"*) dan memilih sumber audio (*Mic Only* / *Mic + System Tab*).
2. **Proses Rekam:** Indikator durasi berjalan (`00:00:00`) dan visualizer gelombang suara aktif. Di latar belakang, browser menyimpan potongan audio setiap 25 menit ke memori/IndexedDB sebagai cadangan sementara.
3. **Selesai, Upload ke Supabase & Download Instan:**
* Pengguna klik **`Stop & Process`**.
* Browser menggabungkan *chunks* menjadi 1 file `.webm` dan langsung mengunggahnya ke Supabase Storage bucket **`recordings`**.
* URL publik audio didapatkan $\rightarrow$ pemutar audio dan tombol **`Download Audio`** langsung aktif seketika.


4. **Pemrosesan AI (Background):**
* *Step 1 (Transcribing):* Potongan audio dikirim berurutan ke `/api/transcribe` (Gemini `gemini-3.5-transcribe`, fallback `gemini-3.6-flash`). Status UI menampilkan progres (misal: *"Mentranskrip bagian 1 dari 3..."*).
* *Step 2 (Summarizing):* Teks transkrip gabungan dikirim ke `/api/summarize` (OpenRouter `openrouter/free`, fallback Gemini `gemini-3.6-flash`).
* *Step 3 (Save to DB):* Seluruh hasil disimpan ke tabel `meetings` di Supabase PostgreSQL.


5. **Review Catatan:** Pengguna diarahkan ke halaman detail mata kuliah dengan tab **Summary**, **Notes**, dan **Transcript** yang sudah terisi penuh.

---

## 5. Arsitektur Teknis, Environment & Desain Data

### Tech Stack

* **Frontend & Hosting:** Next.js 16 (App Router, React 19, TypeScript), Tailwind CSS v4, Lucide Icons, di-deploy ke **Vercel**.
* **AI Provider (Transkripsi):** Google Gemini API (`https://generativelanguage.googleapis.com/v1beta/models`) dengan model `gemini-3.5-transcribe` dan fallback `gemini-3.6-flash`.
* **AI Provider (Ringkasan):** OpenRouter API (`https://openrouter.ai/api/v1/chat/completions`) dengan model `openrouter/free` dan fallback Gemini `gemini-3.6-flash`.
* **Storage & Database:** **Supabase** (`@supabase/supabase-js`) menggunakan Publishable Key (`sb_publishable_...`).
* **Storage Bucket:** `recordings` (Public bucket dengan RLS Policy `SELECT`, `INSERT`, `UPDATE`, `DELETE` untuk role `anon`/`authenticated` serta filter ekstensi `webm`, `mp3`, `wav`, `m4a`, `ogg`).



### Environment Variables (`.env.local` & Vercel)

```env
GEMINI_API_KEY=AQ.xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
OPENROUTER_API_KEY=sk-or-v1-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
NEXT_PUBLIC_SITE_URL=http://localhost:3000
NEXT_PUBLIC_SITE_NAME=KuliahNotes AI

NEXT_PUBLIC_SUPABASE_URL=https://xxxxxxxxxxxxxxxxxxxx.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=sb_publishable_xxxxxxxxxxxxxxxxxxxxxxxx

# Opsional — override model default
# GEMINI_TRANSCRIBE_MODEL=gemini-3.5-transcribe
# GEMINI_SUMMARY_MODEL=gemini-3.6-flash
```

* `GEMINI_API_KEY` wajib untuk transkripsi audio.
* `OPENROUTER_API_KEY` dipakai untuk ringkasan; `GEMINI_API_KEY` juga menjadi cadangan ringkasan.
* Minimal salah satu penyedia ringkasan harus tersedia agar pipeline bisa selesai.

### Skema Tabel Supabase PostgreSQL (`meetings`)

```sql
CREATE TABLE meetings (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  title TEXT NOT NULL,
  course_name TEXT NOT NULL,
  recorded_at TIMESTAMPTZ DEFAULT now(),
  duration_seconds INTEGER DEFAULT 0,
  audio_url TEXT NOT NULL,
  storage_path TEXT NOT NULL,
  -- recording | uploading | transcribing | summarizing | completed | failed
  status TEXT DEFAULT 'processing',
  summary TEXT DEFAULT '',
  action_items JSONB DEFAULT '[]'::jsonb,
  user_notes TEXT DEFAULT '',
  transcript TEXT DEFAULT '',
  -- Opsional; aplikasi tetap berjalan pada skema minimum tanpa kolom ini
  audio_source TEXT DEFAULT 'microphone' -- microphone | tab_mic
);

-- Izinkan akses penuh untuk anon (karena aplikasi personal tanpa auth)
ALTER TABLE meetings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Allow anon all access on meetings" ON meetings
  FOR ALL USING (auth.role() = 'anon') WITH CHECK (auth.role() = 'anon');
```

> **Catatan implementasi:** file yang benar-benar dijalankan adalah [`supabase/schema.sql`](./supabase/schema.sql). File tersebut sudah menambahkan kolom `audio_source`, index `recorded_at`/`course_name`, serta policy Storage untuk bucket `recordings`. Aplikasi selalu mengisi `status` secara eksplisit saat insert/update, sehingga nilai default lama `'processing'` tidak memengaruhi pipeline.

---

## 6. Spesifikasi API & Prompt Engineering

### Endpoint 1: `POST /api/transcribe`

* **Tujuan:** Mengubah satu potongan audio menjadi teks transkrip.
* **Input (salah satu):**
  * `FormData` field `file` — untuk potongan ≤4 MB (batas body Vercel).
  * JSON `{ "audioUrl": "...", "format": "webm" }` — untuk potongan >4 MB yang sudah diunggah sementara ke Supabase Storage publik.
* **Konfigurasi Gemini:**
  * Endpoint: `https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent`
  * Model utama: `gemini-3.5-transcribe` (override: `GEMINI_TRANSCRIBE_MODEL`).
  * Fallback: `gemini-3.6-flash` saat model utama mengembalikan `503`/`404`.
  * Audio dikirim sebagai `inline_data` base64, `temperature: 0`, `maxOutputTokens: 16384`, timeout 240 detik.
* **Batas:** file ≤24 MB, audio inline ≤14 MB, durasi per potongan ±25 menit.
* **System/User Prompt:**
> *"Dengarkan rekaman perkuliahan ini dengan saksama. Lakukan transkripsi kata demi kata secara akurat dalam bahasa aslinya (Indonesia/Inggris). Pertahankan istilah teknis akademik (seperti nama library, rumus, atau konsep). Jangan meringkas. Keluarkan hanya teks transkrip, tanpa pembuka, penutup, atau komentar tambahan."*
* **Output:** `{ "transcript": "teks...", "model": "gemini-...", "provider": "gemini", "source": "upload" | "storage_url" }`.
* **Penanganan error:** `429` ditandai `retryable`; `503`/`404` berpindah ke model fallback; `400`/`401`/`403` menandakan API key/request tidak valid.





### Endpoint 2: `POST /api/summarize`

* **Input:** JSON `{ "transcript": "string teks gabungan seluruh sesi" }`.
* **Batas input:** transkrip dipotong pada 150.000 karakter; respons menandai `truncated: true`.
* **Konfigurasi OpenRouter (utama):**
  * `model`: `"openrouter/free"`.
  * `response_format`: `{ "type": "json_object" }`, dengan retry sekali tanpa `response_format` bila backend menolaknya.
  * Timeout 110 detik.
* **Fallback:** Gemini `gemini-3.6-flash` (override: `GEMINI_SUMMARY_MODEL`) dengan `responseMimeType: "application/json"`.
* **System Prompt:**
> *"Kamu adalah asisten pencatat kuliah akademik. Analisis transkrip perkuliahan berikut dan keluarkan output HANYA dalam format JSON valid dengan struktur: `{ "summary": "ringkasan materi kuliah dalam format markdown bullet points yang rapi", "action_items": ["daftar tugas, praktikum, kuis, atau deadline yang disebutkan dosen"] }`. Jika tidak ada tugas yang disebutkan, kembalikan array kosong pada `action_items`. Jangan membungkus JSON dengan code fence."*
* **Output:** `{ "summary": "...", "action_items": ["..."], "fallback": false, "truncated": false, "model": "...", "provider": "openrouter" | "gemini" }`.





---

## 7. Mitigasi Risiko & Batasan (Edge Cases)

| Risiko / Batasan | Dampak | Solusi Teknis di Aplikasi |
| --- | --- | --- |
| **Limit Upload Vercel (4.5 MB)** | Gagal jika file audio kuliah (>20 MB) dikirim melalui API Route Next.js untuk disimpan. | Upload audio dilakukan **100% dari sisi klien (browser)** langsung ke Supabase Storage bucket `recordings`. Potongan transkripsi >4 MB diunggah sementara ke `recordings/chunks/...`, lalu route mengambilnya lewat `audioUrl` dan menghapus file sementara setelah selesai. |
| **Rate Limit Penyedia AI Gratis** (OpenRouter/Gemini) | Gagal saat mengirim beberapa *chunks* berturut-turut (`HTTP 429`). | Terapkan jeda 4,5 detik antar *chunk*, retry otomatis dengan backoff, dan pindah ke model/penyedia cadangan (Gemini Flash untuk transkripsi, Gemini untuk ringkasan). |
| **Model Gemini Sibuk / Tidak Tersedia** (`503`/`404`) | Transkripsi berhenti di tengah pipeline. | Route `/api/transcribe` otomatis mencoba `gemini-3.6-flash`; route `/api/summarize` memakai OpenRouter lebih dulu lalu Gemini. |
| **Kuota Supabase Storage 1 GB** | Penyimpanan penuh setelah ~45–50 rekaman kuliah (masing-masing ~20 MB pada `32 kbps`). | Sediakan tombol **Hapus Rekaman** pada dashboard yang menghapus file dari bucket `recordings` (`supabase.storage.from('recordings').remove([storage_path])`) beserta datanya di database. |
| **Tab Browser Tertutup Saat Merekam** | Rekaman kuliah 1 jam hilang sebelum diunggah ke Supabase. | Simpan *chunks* secara inkremental ke **IndexedDB** browser selama rekaman berlangsung, dan tampilkan peringatan `beforeunload` jika user menutup tab saat status `recording`. |

---

## 8. Roadmap Pengembangan (MVP)

* **Fase 1 (Hari 1–2) — Core Recorder & Supabase Storage:** Setup proyek Next.js + Tailwind + `@supabase/supabase-js`, bangun komponen perekam browser (`MediaRecorder` + *auto-chunking* + *IndexedDB* backup), integrasikan upload ke bucket `recordings` dan penyimpanan ke tabel `meetings`.
* **Fase 2 (Hari 3–4) — Integrasi Pipeline AI (Gemini + OpenRouter):** Implementasi `/api/transcribe` (audio $\rightarrow$ teks via Gemini, fallback Flash) dan `/api/summarize` (teks $\rightarrow$ JSON Summary & Action Items via OpenRouter, fallback Gemini) lengkap dengan penanganan `429`, `503`, retry, dan jalur `audioUrl` untuk chunk besar.
* **Fase 3 (Hari 5) — Notion-Style UI, Export & Deploy Vercel:** Bangun halaman Dashboard tabel kuliah, halaman Detail dengan tab (*Summary*, *Notes*, *Transcript*), *checklist* interaktif pada *Action Items*, fitur *Export Markdown/PDF*, serta *deploy* ke Vercel.

---

## 9. Riwayat Versi

| Versi | Tanggal | Perubahan |
| --- | --- | --- |
| **2.2** | 27 Nov 2026 | Tes audio kini mengikuti sumber terpilih: mode **Browser Tab + Mic** membuka share picker saat tes, mencampur audio tab/sistem + mikrofon ke satu level meter, dan menghentikan/mengulang preview saat sumber atau perangkat diganti. |
| **2.1** | 27 Nov 2026 | Menambahkan deteksi perangkat loopback (Stereo Mix Windows, VB-Cable, dll.), constraint stereo tanpa AEC/NS/AGC, hint UI untuk audio laptop, dan panduan “Share system audio” pada mode Tab + Mic. |
| **2.0** | 27 Nov 2026 | Menyelaraskan PRD dengan implementasi: transkripsi memakai Gemini `gemini-3.5-transcribe` (fallback `gemini-3.6-flash`), ringkasan memakai OpenRouter `openrouter/free` (fallback Gemini), jalur `audioUrl` untuk chunk >4 MB, status `uploading`, kolom `audio_source`, serta pembaruan env, skema, dan mitigasi risiko. |
| **1.1** | 19 Nov 2026 | Penambahan cloud storage Supabase dan deployment Vercel. |