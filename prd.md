**Nama Produk:** KuliahNotes AI (Browser-Based Lecture Recorder & Summarizer)

**Versi:** 1.1 (Updated Cloud Storage & Vercel Deployment)

**Tanggal:** 19 November 2026

**Target Stack:** Next.js (App Router, TypeScript), Tailwind CSS, OpenRouter API (`:free` models), Supabase (Storage & PostgreSQL), Vercel

---

## 1. Ringkasan Produk & Tujuan

**KuliahNotes AI** adalah aplikasi berbasis website untuk merekam sesi perkuliahan secara langsung dari browser (baik tatap muka via mikrofon maupun kuliah daring via *tab audio* browser), menyimpan file rekaman ke cloud (**Supabase Storage**) agar dapat diputar ulang dan diunduh kapan saja, serta menghasilkan transkrip, catatan terstruktur, dan daftar tugas (*Action Items*) secara otomatis menggunakan **OpenRouter API (Free Tier)**.

### Latar Belakang Masalah

Fitur bawaan seperti *Notion AI Meeting Notes* mampu merangkum perkuliahan, namun **tidak mengizinkan pengguna mengunduh file rekaman audio mentah** dan membatasi kuota penggunaan gratis. Aplikasi ini menyelesaikan masalah tersebut dengan memberikan kepemilikan penuh atas file audio di cloud pribadi serta memanfaatkan model AI gratis dari OpenRouter tanpa biaya langganan.

### Tujuan Utama (Goals)

1. **Zero-Cost AI & Cloud Infrastructure:** Menggunakan OpenRouter (`:free` models), Supabase Free Tier (1 GB Storage + 500 MB Database), dan Vercel Hobby Tier.
2. **Cloud Audio Ownership:** Menyimpan rekaman secara permanen di Supabase Storage (bucket `recordings`) dengan pemutar audio (*audio player*) dan tombol *Download* langsung (`?download=`).
3. **Bypass Vercel 4.5MB Upload Limit & OpenRouter Payload Limit:** Mengunggah audio langsung dari browser ke Supabase Storage, serta memecah audio menjadi *chunks* 25 menit ber-bitrate ringan (`32 kbps`) sebelum dikirim ke OpenRouter.

---

## 2. Target Pengguna

* **Mahasiswa:** Mencatat materi kuliah secara otomatis, mengekstrak tugas/praktikum (*Action Items*), dan menyimpan rekaman suara dosen di cloud untuk dipelajari ulang dari laptop maupun HP.

---

## 3. Fitur Utama & Spesifikasi Fungsional

| ID | Nama Fitur | Deskripsi & Aturan Bisnis | Prioritas |
| --- | --- | --- | --- |
| **F-01** | **Browser Audio Recorder** | Merekam suara langsung dari browser menggunakan `MediaRecorder` API. Mendukung pilihan sumber suara: **Mikrofon** (kuliah kelas) atau **Tab Audio + Mikrofon** (kuliah online via Zoom/Meet Web). | P0 (Wajib) |
| **F-02** | **Smart Bitrate & Auto-Chunking** | Rekaman diatur otomatis pada bitrate `32 kbps` (`audio/webm;codecs=opus`) dan dipecah (*timeslice*) setiap **25 menit** di memori browser agar ukuran tiap bagian tetap ringan (~5–6 MB) saat dikirim ke API. | P0 (Wajib) |
| **F-03** | **Direct Cloud Upload & Download** | Menggabungkan seluruh *chunks* rekaman menjadi satu `Blob` utuh, mengunggahnya langsung dari browser ke Supabase Storage bucket **`recordings`** (`@supabase/supabase-js`), serta menyediakan `<audio>` player dan tombol **Download Audio** menggunakan parameter `?download=`. | P0 (Wajib) |
| **F-04** | **AI Transcription (OpenRouter)** | Mengirimkan tiap potongan audio dalam format Base64 ke endpoint `/api/transcribe` menggunakan model audio gratis OpenRouter (`thinkingmachines/inkling:free` dengan *fallback* ke `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`) lalu menggabungkan hasilnya menjadi satu teks transkrip utuh. | P0 (Wajib) |
| **F-05** | **AI Summary & Action Items** | Mengirimkan teks transkrip utuh ke `/api/summarize` menggunakan router teks gratis (`openrouter/free`) untuk menghasilkan JSON berisi **Summary** (ringkasan terstruktur) dan **Action Items** (daftar tugas/deadline berbentuk *checklist*). | P0 (Wajib) |
| **F-06** | **Cloud Persistence (Supabase DB)** | Menyimpan metadata perkuliahan, URL audio Supabase, status *checklist* Action Items, catatan pribadi (`user_notes`), dan transkrip penuh ke tabel **`meetings`** di Supabase PostgreSQL. | P0 (Wajib) |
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
* *Step 1 (Transcribing):* Potongan audio dikirim berurutan ke `/api/transcribe` (OpenRouter Audio `:free`). Status UI menampilkan progres (misal: *"Mentranskrip bagian 1 dari 3..."*).
* *Step 2 (Summarizing):* Teks transkrip gabungan dikirim ke `/api/summarize` (OpenRouter Text `:free`).
* *Step 3 (Save to DB):* Seluruh hasil disimpan ke tabel `meetings` di Supabase PostgreSQL.


5. **Review Catatan:** Pengguna diarahkan ke halaman detail mata kuliah dengan tab **Summary**, **Notes**, dan **Transcript** yang sudah terisi penuh.

---

## 5. Arsitektur Teknis, Environment & Desain Data

### Tech Stack

* **Frontend & Hosting:** Next.js 15+ (App Router, React, TypeScript), Tailwind CSS, Lucide Icons, di-deploy ke **Vercel**.
* **AI Provider:** OpenRouter API (`[https://openrouter.ai/api/v1/chat/completions](https://openrouter.ai/api/v1/chat/completions)`).
* **Storage & Database:** **Supabase** (`@supabase/supabase-js`) menggunakan Publishable Key (`sb_publishable_...`).
* **Storage Bucket:** `recordings` (Public bucket dengan RLS Policy `SELECT`, `INSERT`, `DELETE` untuk role `anon` dan filter ekstensi `'webm', 'mp3', 'wav', 'm4a', 'ogg'`).



### Environment Variables (`.env.local` & Vercel)

```env
OPENROUTER_API_KEY=sk-or-v1-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
NEXT_PUBLIC_SITE_URL=http://localhost:3000
NEXT_PUBLIC_SITE_NAME=KuliahNotes AI

NEXT_PUBLIC_SUPABASE_URL=https://xxxxxxxxxxxxxxxxxxxx.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=sb_publishable_xxxxxxxxxxxxxxxxxxxxxxxx

```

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
  status TEXT DEFAULT 'processing', -- recording | transcribing | summarizing | completed | failed
  summary TEXT DEFAULT '',
  action_items JSONB DEFAULT '[]'::jsonb,
  user_notes TEXT DEFAULT '',
  transcript TEXT DEFAULT ''
);

-- Izinkan akses penuh untuk anon (karena aplikasi personal tanpa auth)
ALTER TABLE meetings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Allow anon all access on meetings" ON meetings
  FOR ALL USING (auth.role() = 'anon') WITH CHECK (auth.role() = 'anon');

```

---

## 6. Spesifikasi API & Prompt Engineering

### Endpoint 1: `POST /api/transcribe`

* **Input:** `FormData` berisi satu *chunk* audio (`.webm` / `.wav` / `.mp3`, maksimal durasi 25 menit, ukuran < 10 MB).
* **Konfigurasi OpenRouter:**
* `models`: `["thinkingmachines/inkling:free", "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free"]`
* **System/User Prompt:**
> *"Dengarkan rekaman perkuliahan ini dengan saksama. Lakukan transkripsi kata demi kata secara akurat dalam bahasa aslinya (Indonesia/Inggris). Pertahankan istilah teknis akademik (seperti nama library, rumus, atau konsep). Jangan meringkas."*





### Endpoint 2: `POST /api/summarize`

* **Input:** JSON `{ "transcript": "string teks gabungan seluruh sesi" }`
* **Konfigurasi OpenRouter:**
* `model`: `"openrouter/free"`
* `response_format`: `{ "type": "json_object" }`
* **System Prompt:**
> *"Kamu adalah asisten pencatat kuliah akademik. Analisis transkrip perkuliahan berikut dan keluarkan output HANYA dalam format JSON valid dengan struktur: `{ "summary": "ringkasan materi kuliah dalam format markdown bullet points yang rapi", "action_items": ["daftar tugas, praktikum, kuis, atau deadline yang disebutkan dosen"] }`. Jika tidak ada tugas yang disebutkan, kembalikan array kosong pada `action_items`."*





---

## 7. Mitigasi Risiko & Batasan (Edge Cases)

| Risiko / Batasan | Dampak | Solusi Teknis di Aplikasi |
| --- | --- | --- |
| **Limit Upload Vercel (4.5 MB)** | Gagal jika file audio kuliah (>20 MB) dikirim melalui API Route Next.js untuk disimpan. | Upload audio dilakukan **100% dari sisi klien (browser)** langsung ke Supabase Storage bucket `recordings`. |
| **Rate Limit OpenRouter Free** (20 RPM / 50 RPD) | Gagal saat mengirim beberapa *chunks* berturut-turut (`HTTP 429`). | Terapkan jeda (*delay*) 4–5 detik antar pengiriman *chunk* dan aktifkan *array* `models` untuk otomatis berpindah ke model `:free` cadangan. |
| **Kuota Supabase Storage 1 GB** | Penyimpanan penuh setelah ~45–50 rekaman kuliah (masing-masing ~20 MB pada `32 kbps`). | Sediakan tombol **Hapus Rekaman** pada dashboard yang menghapus file dari bucket `recordings` (`supabase.storage.from('recordings').remove([storage_path])`) beserta datanya di database. |
| **Tab Browser Tertutup Saat Merekam** | Rekaman kuliah 1 jam hilang sebelum diunggah ke Supabase. | Simpan *chunks* secara inkremental ke **IndexedDB** browser selama rekaman berlangsung, dan tampilkan peringatan `beforeunload` jika user menutup tab saat status `recording`. |

---

## 8. Roadmap Pengembangan (MVP)

* **Fase 1 (Hari 1–2) — Core Recorder & Supabase Storage:** Setup proyek Next.js + Tailwind + `@supabase/supabase-js`, bangun komponen perekam browser (`MediaRecorder` + *auto-chunking* + *IndexedDB* backup), integrasikan upload ke bucket `recordings` dan penyimpanan ke tabel `meetings`.
* **Fase 2 (Hari 3–4) — Integrasi OpenRouter Pipeline:** Implementasi `/api/transcribe` (Base64 audio $\rightarrow$ teks) dan `/api/summarize` (teks $\rightarrow$ JSON Summary & Action Items) lengkap dengan penanganan error `429`.
* **Fase 3 (Hari 5) — Notion-Style UI, Export & Deploy Vercel:** Bangun halaman Dashboard tabel kuliah, halaman Detail dengan tab (*Summary*, *Notes*, *Transcript*), *checklist* interaktif pada *Action Items*, fitur *Export Markdown/PDF*, serta *deploy* ke Vercel.