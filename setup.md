Buatkan proyek full-stack TypeScript bernama `ai-whiteboard-tutor` yang berfungsi sebagai **AI Voice Tutor dengan Papan Tulis Interaktif Real-Time** menggunakan **Google Gemini Multimodal Live API (`@google/genai`)** dan **Tldraw SDK**.

Bangun proyek ini secara bertahap dengan struktur folder dan spesifikasi teknis berikut:

### 1. Struktur Folder Proyek
Buat dua direktori utama (`client` dan `server`) di dalam root proyek:
- `server/` (Node.js + Express + WebSocket + TypeScript)
  - `src/index.ts`: HTTP & WebSocket server proxy yang menghubungkan client browser ke Gemini Multimodal Live API (`ai.aio.live.connect` atau `ai.live.connect` menggunakan `@google/genai`). Teruskan aliran audio PCM dan `toolCall` / `toolResponse` dua arah secara real-time.
  - `src/systemPrompt.ts`: System instruction yang mewajibkan AI berperan sebagai guru tutor interaktif yang selalu memvisualisasikan konsep ke papan tulis menggunakan tools sebelum/sambil menjelaskan lewat suara.
  - `.env.example`: Berisi `GEMINI_API_KEY=` dan `PORT=8080`.
- `client/` (React + Vite + TypeScript + Tldraw)
  - `src/tools/boardTools.ts`: Definisi deklarasi JSON Function Calling untuk Gemini Live API (`write_board_point`, `draw_shape_node`, `draw_arrow`, `highlight_focus`, dan `clear_board`).
  - `src/utils/audioStreamer.ts`: Utilitas Web Audio API (`AudioWorklet` atau `ScriptProcessorNode`) untuk merekam mikrofon menjadi PCM 16kHz mono base64, serta memutar audio stream PCM 24kHz dari Gemini secara mulus tanpa putus (queue playback) dan mendukung stop instan saat user memotong pembicaraan (barge-in).
  - `src/components/Whiteboard.tsx`: Komponen kanvas menggunakan `tldraw` (`<Tldraw />`) yang mengekspos ref/controller untuk mengeksekusi perintah JSON dari AI (`createShape` untuk teks, kotak/lingkaran, panah, serta `zoomToBounds` untuk fitur `highlight_focus`).
  - `src/hooks/useGeminiLive.ts`: Custom hook untuk mengelola koneksi WebSocket ke `ws://localhost:8080`, mengirim konfigurasi sesi (model, voice, systemInstruction, dan `boardTools`), mengirim audio mikrofon, serta mengeksekusi `toolCall` di papan tulis lalu segera mengirimkan `toolResponse` kembali ke server.
  - `src/App.tsx`: Antarmuka layar penuh papan tulis dengan panel kontrol melayang (tombol Mulai/Akhiri Sesi, Mute/Unmute Mic, indikator status AI sedang berbicara/mendengarkan, dan panel transkrip singkat).

### 2. Aturan Teknis & Kualitas Kode
1. Gunakan **TypeScript** dengan tipe data yang ketat (hindari `any` jika memungkinkan).
2. Pastikan setiap kali `Whiteboard.tsx` selesai menggambar elemen dari `toolCall`, aplikasi wajib mengembalikan balasan `toolResponse` dengan `id` yang sesuai agar sesi percakapan Gemini Live tidak menggantung.
3. Pada `Whiteboard.tsx`, buat pemetaan ID unik antara ID string dari AI (misalnya `"node-1"`) dengan `TLShapeId` milik Tldraw (`createShapeId()`) agar `highlight_focus` dan penghapusan elemen berjalan akurat.
4. Gunakan desain UI yang bersih, modern, minimalis, dan responsif.
5. Sertakan perintah terminal lengkap (`npm install`, konfigurasi `package.json`, dan cara menjalankan `server` serta `client` secara bersamaan).

Mulai dengan membuatkan `package.json` dan kode lengkap untuk bagian **server** terlebih dahulu, lalu lanjutkan ke bagian **client**.