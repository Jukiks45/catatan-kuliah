# Panduan Desain Sistem & Antarmuka (`panduan-desain.md`)
**Proyek:** KuliahNotes AI  
**Referensi Visual:** Notion Dark Mode (Minimalist Productivity Workspace)  
**Target Implementasi:** Next.js (App Router) + Tailwind CSS + Lucide Icons  

---

## 1. Filosofi & Prinsip Desain
Antarmuka **KuliahNotes AI** mengadopsi pendekatan **Distraction-Free Dark Workspace** yang terinspirasi langsung dari Notion AI Meeting Notes:
1. **Low-Glare Dark Mode:** Menggunakan palet abu-abu arang (*charcoal*) bertingkat—bukan hitam pekat (`#000000`)—agar nyaman dibaca mahasiswa saat perkuliahan panjang maupun belajar malam hari.
2. **Content-First Hierarchy:** Elemen navigasi dibuat tipis dan bersih; fokus utama layar adalah **Audio Player + Download**, **Summary**, **Action Items (Checklist)**, dan **Transcript**.
3. **Clear Status Feedback:** Karena pemrosesan audio gratis via OpenRouter berjalan bertahap (*chunking*), setiap perubahan status (*Recording*, *Transcribing Chunk 1/3*, *Summarizing*, *Completed*) wajib memiliki indikator visual yang jelas.

---

## 2. Sistem Warna (Color Tokens)
Gunakan token warna berikut di konfigurasi Tailwind CSS (`globals.css` / `tailwind.config.ts`):

| Peran Token | Nama Variabel | Kode Hex | Penggunaan UI |
| :--- | :--- | :--- | :--- |
| **Background Utama** | `--bg-primary` | `#191919` | Latar belakang utama kanvas halaman & panel detail. |
| **Background Sekunder** | `--bg-secondary` | `#202020` | Sidebar navigasi, header tabel, dan area *card* audio player. |
| **Background Hover / Active** | `--bg-elevated` | `#2C2C2C` | Hover pada baris tabel, tab aktif, dan *input field*. |
| **Border & Divider** | `--border-subtle` | `#2F2F2F` | Garis pemisah tipis antar baris tabel, tab, dan panel. |
| **Teks Utama** | `--text-primary` | `#EBEBEB` | Judul mata kuliah, isi ringkasan, dan teks transkrip utama. |
| **Teks Sekunder** | `--text-secondary` | `#9B9A97` | Metadata (tanggal, durasi, nama mata kuliah), label tab non-aktif. |
| **Teks Muted / Placeholder** | `--text-muted` | `#6B6B6B` | Placeholder catatan (*Notes*), timestamp transkrip. |
| **Aksen Utama (Primary)** | `--accent-blue` | `#2383E2` | Tombol utama (`+ New Recording`), *focus ring*, tautan aktif. |
| **Aksen Rekam (Recording)** | `--accent-red` | `#EB5757` | Tombol `Start Record`, indikator titik berkedip saat merekam. |
| **Aksen Sukses / Download** | `--accent-green` | `#27AE60` | Tombol `Download Audio`, badge status `Completed`. |
| **Aksen Proses (Warning)** | `--accent-amber` | `#F2994A` | Badge status `Transcribing...` / `Summarizing...`. |

---

## 3. Tipografi (Typography)
Gunakan kombinasi font sans-serif modern yang bersih untuk keterbacaan teks panjang dan font monospace untuk durasi waktu:
* **Font Utama (UI & Dokumen):** `Inter` atau sistem default (`-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`).
* **Font Monospace (Timer & Timestamp):** `JetBrains Mono` atau `Fira Code` (untuk timer rekaman `00:45:12` dan timestamp transkrip `[12:30]`).

### Skala Tipografi
* **Page Title (Judul Kuliah):** `32px` (`text-3xl`), `font-bold` (`700`), `tracking-tight`, warna `#EBEBEB`.
* **Section Heading (`Action Items`, `Ringkasan`):** `18px` (`text-lg`), `font-semibold` (`600`), margin bawah `12px`.
* **Body Text (Summary & Notes):** `15px` (`text-[15px]`), `leading-relaxed` (`1.65`), warna `#EBEBEB`.
* **Metadata & Table Cells:** `14px` (`text-sm`), `font-normal` (`400`), warna `#9B9A97`.
* **Badge & Micro-labels:** `12px` (`text-xs`), `font-medium` (`500`).

---

## 4. Layout & Struktur Halaman

### A. Layout Utama (Master-Detail / Split View)
Aplikasi mendukung dua mode tampilan responsif:
1. **Desktop (`>= 1024px`):**
   * **Panel Kiri (Daftar Kuliah - 45% lebar atau bisa di-*collapse*):** Menampilkan header folder (misal: `Kuliah`), toolbar filter/search, dan tabel daftar rekaman.
   * **Panel Kanan (Detail Catatan - 55% lebar / Full View):** Membuka detail rekaman yang diklik secara langsung di sisi kanan (persis seperti perilaku *side-peek* Notion) atau tombol *Expand* untuk layar penuh.
2. **Mobile / Tablet (`< 1024px`):**
   * Navigasi halaman penuh (*full page*) dari daftar tabel (`/`) menuju halaman detail (`/meeting/[id]`) dengan tombol *Back* di pojok kiri atas.

---

### B. Spesifikasi Komponen Halaman 1: Dashboard (`Kuliah`)
1. **Header Halaman:**
   * Ikon dokumen/catatan + Judul besar **`Kuliah`**.
   * Sub-bar berisi tab tampilan (`Table`) di kiri, serta tombol ikon **Search**, **Sort**, dan tombol biru utama **`New`** (`+ New Recording`) di kanan.
2. **Tabel Daftar Rekaman:**
   * **Kolom 1 (`Meeting name`):** Ikon kalender/mikrofon + Judul materi (contoh: `big data`). Baris yang sedang dipilih memiliki *outline* tipis berwarna biru (`#2383E2`).
   * **Kolom 2 (`Course / Tag`):** Badge pil berwarna lembut (misal: `Big Data`, `Jaringan Komputer`).
   * **Kolom 3 (`Date`):** Format tanggal relatif/absolut (contoh: `19 Nov 2026` atau `Last Wednesday`).
   * **Kolom 4 (`Status / Action`):** Badge status AI (`Completed`, `Transcribing 2/3`) + ikon cepat tombol *Download Audio*.
   * **Footer Tabel:** Tombol baris `+ New meeting` dengan teks `#6B6B6B`.

---

### C. Spesifikasi Komponen Halaman 2: Detail Catatan (`/meeting/[id]`)
Susunan vertikal dari atas ke bawah:

1. **Top Action Bar:**
   * Kiri: Tombol *Close/Collapse* (`>>`) dan *Expand Fullscreen* (`⤢`).
   * Kanan: Tombol **`Export`** (Markdown/PDF) dan ikon menu titik tiga (`...` untuk *Delete* atau *Re-run AI*).
2. **Header Dokumen & Metadata Grid:**
   * **Ikon & Judul Utama:** Ikon besar di atas judul yang dapat diedit langsung (*inline editable*, contoh: `big data`).
   * **Metadata Properties (2 kolom key-value rapi):**
     * `Course`: Tag mata kuliah (contoh: `Kuliah`).
     * `Date`: Tanggal & jam perkuliahan.
     * `Duration`: Total durasi rekaman (contoh: `01:24:15`).
     * `Audio Source`: `Microphone` atau `System Tab + Mic`.
3. **Audio Player & Download Bar (Komponen Kunci):**
   * Kotak kartu dengan latar `#202020`, border `#2F2F2F`, radius `8px`, padding `12px 16px`.
   * Berisi: Tombol `Play/Pause`, *progress slider* waktu berjalan, kecepatan putar (`1x`, `1.25x`, `1.5x`), dan tombol menonjol **`Download Audio`** di sisi kanan agar file rekaman mentah mudah diunduh.
4. **Navigation Tabs (Segmented Pill / Underline):**
   * Tiga tab sejajar dengan ikon:
     * `[Icon List] Summary` (Aktif secara default)
     * `[Icon Edit] Notes`
     * `[Icon Mic] Transcript`
5. **Konten Tab:**
   * **Tab `Summary`:**
     * **Bagian 1 — Action Items:** Daftar *checkbox* interaktif (`16px x 16px`). Jika dicentang, teks berubah menjadi *strikethrough* dengan warna `#6B6B6B`.
     * **Bagian 2 — Ringkasan Materi:** Paragraf ringkas dan *bullet points* terstruktur hasil ekstraksi OpenRouter.
   * **Tab `Notes`:**
     * Area editor teks bebas (*auto-save* ke penyimpanan lokal/database) untuk catatan pribadi mahasiswa selama kuliah berlangsung.
   * **Tab `Transcript`:**
     * Daftar blok percakapan dengan *timestamp* monospace di kiri (`[00:14:22]`) dan tombol **`Copy All Transcript`** di pojok kanan atas area teks.

---

## 5. Komponen Modal / Drawer Perekam (`Recording Widget`)
Saat pengguna menekan tombol **`New`**, muncul panel perekam (baik berupa *floating bar* di bawah layar atau *modal* terfokus) dengan 3 *state* visual:

1. **State `Idle` (Persiapan):**
   * Input nama sesi kuliah.
   * Toggle pilihan sumber suara: `Mic Only` vs `Browser Tab + Mic` (untuk Zoom/Google Meet).
   * Tombol merah **`Mulai Rekam`**.
2. **State `Recording` (Sedang Merekam):**
   * Indikator titik merah berdenyut (`animate-pulse`) + Timer monospace berjalan (`00:12:45`).
   * Visualizer gelombang suara (*audio waveform*) sederhana yang bergerak mengikuti volume suara.
   * Indikator kecil informasi keamanan data: *"Auto-saved to browser storage (Chunk #1)"*.
   * Tombol **`Pause`** dan tombol utama **`Stop & Proses AI`**.
3. **State `Processing` (Pemrosesan OpenRouter):**
   * Tombol **`Download Audio`** langsung muncul dan aktif (user tidak perlu menunggu AI selesai untuk mengunduh rekaman).
   * Progress bar bertahap dengan label status dinamis:
     * Tahap 1: *"Mentranskrip potongan audio 1 dari 3 via OpenRouter..."*
     * Tahap 2: *"Menyusun Summary & Action Items..."*

---

## 6. Aturan Interaksi & Aksesibilitas (Micro-interactions)
* **Hover & Focus:** Semua elemen interaktif memiliki transisi halus `transition-colors duration-150`.
* **Keyboard Shortcuts:**
  * `Space` (saat fokus di luar input teks): Play/Pause audio player.
  * `Ctrl/Cmd + S`: Paksa simpan manual pada tab *Notes*.
* **Proteksi Data:** Jika status aplikasi sedang `Recording`, tampilkan dialog konfirmasi browser (`beforeunload`) apabila pengguna tidak sengaja me-refresh atau menutup tab.
* **Penanganan Error API:** Jika OpenRouter mengembalikan status `429 (Rate Limit)`, tampilkan *toast notification* non-intrusif berwarna amber (`#F2994A`): *"Server AI gratis sedang antre, mencoba ulang otomatis dalam 5 detik..."* disertai tombol manual **`Retry AI`** pada halaman detail.