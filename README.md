# AI Whiteboard Tutor

AI Voice Tutor dengan Papan Tulis Interaktif Real-Time menggunakan **Google Gemini Multimodal Live API (`@google/genai`)** dan **Tldraw SDK**.

## Struktur Proyek

```text
ai-whiteboard-tutor/
├── package.json              # Root scripts (concurrently dev, build, typecheck)
├── server/                   # Node.js + Express + WebSocket + TypeScript
│   ├── .env.example          # GEMINI_API_KEY, PORT, GEMINI_LIVE_MODEL
│   ├── package.json
│   ├── tsconfig.json
│   └── src/
│       ├── index.ts          # HTTP & WebSocket proxy <-> Gemini Live API
│       └── systemPrompt.ts   # System instruction tutor visual-first
└── client/                   # React + Vite + TypeScript + Tldraw
    ├── index.html
    ├── package.json
    ├── tsconfig.json
    ├── vite.config.ts
    └── src/
        ├── App.tsx                 # Fullscreen whiteboard + floating control dock
        ├── main.tsx                # Entry point
        ├── styles.css              # Modern glassmorphism floating UI styles
        ├── components/
        │   └── Whiteboard.tsx      # Tldraw canvas + AI ID <-> TLShapeId map
        ├── hooks/
        │   └── useGeminiLive.ts    # WebSocket session, audio, toolCall/toolResponse
        ├── tools/
        │   └── boardTools.ts       # Gemini Live JSON Function Calling schemas
        └── utils/
            └── audioStreamer.ts    # PCM 16kHz mic capture + 24kHz gapless playback + barge-in
```

## Cara Menjalankan

### 1. Instalasi Dependensi

Dari root proyek:

```bash
npm run install:all
```

Atau secara terpisah:

```bash
npm install
npm --prefix server install
npm --prefix client install
```

### 2. Konfigurasi Environment Variable

Salin `server/.env.example` menjadi `server/.env` dan masukkan API key Google Gemini Anda:

```bash
# PowerShell
Copy-Item server/.env.example server/.env
```

Lalu edit `server/.env`:

```env
GEMINI_API_KEY=your_gemini_api_key_here
PORT=8080
GEMINI_LIVE_MODEL=gemini-2.5-flash-native-audio-preview-12-2025
```

### 3. Jalankan Server & Client Secara Bersamaan

```bash
npm run dev
```

- **Backend Server (HTTP & WebSocket)**: `http://localhost:8080` (`ws://localhost:8080`, health check di `http://localhost:8080/health`)
- **Frontend Client (Vite)**: `http://localhost:5173`

Atau jalankan di dua terminal terpisah:

```bash
# Terminal 1
npm run dev:server

# Terminal 2
npm run dev:client
```

### 4. Typecheck & Build Produksi

```bash
npm run typecheck
npm run build
```

## Mode Pembelajaran (Dual Mode)

Aplikasi ini mendukung dua mode yang dapat diganti langsung dari bilah navigasi atas:

1. **Guided Lesson (Solvely-Style Timeline Engine)**:
   - Animasi tulisan tangan (`Patrick Hand`) karakter demi karakter dengan ikon pensil bergerak yang sinkron dengan narasi suara TTS (`id-ID`) & live subtitle.
   - Kartu ilustrasi diagram otomatis (`POST /api/generate-image`) dengan efek *shimmer loading* lalu *fade-in*.
   - Tabel perbandingan terstruktur (`BoardTable`), sorotan kotak biru beranimasi (`highlight_box`), pergerakan kamera otomatis (*auto-pan & zoom*) dengan tombol *Follow Tutor*, kontrol *Play/Pause/Skip/Speed (1.0x, 1.25x)*, input suara *Speech-to-Text*, dan kartu kuis/pilihan cabang materi interaktif di kanvas.
2. **Live Voice (Gemini Multimodal Live API + Tldraw)**:
   - Percakapan suara dua arah real-time (PCM 16kHz/24kHz + barge-in) dengan kanvas Tldraw, ilustrasi vektor, anotasi panah & lingkaran, sketsa freehand, renderer rumus/matriks LaTeX (MathJax SVG), serta unggah gambar siswa.
