import { Type, type Schema } from '@google/genai';

export const LESSON_JSON_CONTRACT = `Kembalikan HANYA JSON object valid dengan struktur persis berikut:
{
  "topicTitle": "string (judul ringkas topik dalam Bahasa Indonesia)",
  "archetype": "visual_anatomy" | "math_derivation" | "comparison" | "concept_process" | "quick_qa",
  "keywords": ["kata kunci 1", "kata kunci 2", "kata kunci 3"],
  "steps": [
    {
      "stepId": "step-1",
      "narration": "Naskah suara guru (Bahasa Indonesia santai, hangat, jelas, tanpa markdown). ATURAN MUTLAK: WAJIB membacakan & menjelaskan SATU PER SATU seluruh poin, istilah kunci, isi hadis/dalil, baris tabel, atau rumus yang tertulis di papan tulis pada langkah ini (4-7 kalimat penuh untuk setiap langkah isi agar siswa paham tuntas hanya lewat suara sambil melihat papan; 2-3 kalimat untuk pembuka/pengantar ayat). DILARANG KERAS hanya menulis kalimat pengantar singkat tanpa menyebutkan & menjelaskan isi papan tulis!",
      "cameraFocus": { "x": 380, "y": 140, "zoom": 1.0 },
      "action":
        | { "type": "write_handwriting", "id": "hw-1", "text": "...", "x": 160, "y": 60, "fontSize": 30, "color": "#4f46e5", "isBold": true, "underline": true }
        | { "type": "generate_diagram", "id": "diag-1", "searchQuery": "concise English textbook diagram query e.g. Cell nucleus diagram", "prompt": "Detailed English scientific diagram description", "caption": "Keterangan Bahasa Indonesia", "x": 640, "y": 120, "width": 440, "height": 340 }
        | { "type": "render_math", "id": "math-1", "title": "Judul Rumus/Matriks", "latex": "A = \\\\begin{bmatrix} a & b \\\\\\\\ c & d \\\\end{bmatrix}", "caption": "Keterangan singkat rumus", "x": 160, "y": 180, "color": "blue" }
        | { "type": "draw_table", "id": "tbl-1", "title": "Judul Tabel Perbandingan", "headers": ["Aspek", "Poin A", "Poin B"], "rows": [["Isi 1", "A1", "B1"]], "x": 160, "y": 240 }
        | { "type": "draw_schema", "id": "schema-1", "title": "Judul Skema/Alur/Peta Konsep", "schemaType": "flowchart" | "mindmap" | "sequence" | "timeline", "mermaidCode": "flowchart LR\\n  A[\\"Tahap 1\\"] --> B[\\"Tahap 2\\"]", "caption": "Keterangan singkat (opsional)", "x": 60, "y": 240 }
        | { "type": "draw_chart", "id": "chart-1", "title": "Judul Diagram Proporsi", "chartType": "donut" | "bar", "unit": "%", "items": [{ "label": "Bagian A", "value": 60, "note": "Keterangan" }, { "label": "Bagian B", "value": 40 }], "caption": "Ringkasan grafik (opsional)", "x": 60, "y": 240 }
        | { "type": "quran_ayah", "id": "quran-1", "surah": 1, "ayah": 1, "endAyah": 3, "qari": "05", "highlightNote": "Catatan tajwid/makna singkat (opsional)", "tajwidHighlights": [{ "ayahNumber": 1, "arabicSnippet": "potongan lafaz Arab persis dari ayat", "ruleName": "Nama Hukum Tajwid mis. Qalqalah Kubra / Idgham Bighunnah / Ikhfa Haqiqi", "category": "nun_tanwin" | "mim" | "qalqalah" | "mad" | "ghunnah" | "lam" | "waqaf", "explanation": "Alasan singkat kenapa hukum ini terjadi" }], "mufrodat": [{ "arabic": "kata kunci Arab", "latin": "bacaan latin", "meaning": "arti kata" }], "autoRecite": true, "x": 630, "y": 110 }
        | { "type": "show_dalil_card", "id": "dalil-1", "category": "hadith" | "ulama" | "kaidah", "title": "Judul Hadits / Qaul Ulama / Kaidah Fikih", "source": "HR. Bukhari dan Muslim / Imam Syafi'i / Kaidah Fikih", "arabic": "teks Arab opsional bila yakin akurat", "latin": "bacaan latin opsional", "translation": "Terjemahan/isi dalil Bahasa Indonesia", "note": "Kandungan inti/hikmah (opsional)", "x": 620, "y": 110 }
        | { "type": "highlight_box", "targetId": "diag-1", "region": "full", "matchText": "kata kunci persis pada baris teks/tabel, ATAU potongan lafaz Arab / nama hukum tajwid jika targetnya kartu quran_ayah agar potongan ayat langsung berubah warna (opsional)", "targetX": 630, "targetY": 120, "width": 440, "height": 170, "label": "Bagian Penting" }
        | { "type": "socratic_prompt", "id": "soc-1", "x": 160, "y": 240, "promptType": "prediction" | "reasoning" | "what_if" | "feynman", "question": "Pertanyaan pemantik nalar?", "targetConcept": "Konsep kunci yang ingin ditemukan siswa", "hints": ["Petunjuk 1 arahkan ke petunjuk visual/rumus", "Petunjuk 2 analogi sehari-hari"], "quickHypotheses": ["Prediksi A", "Prediksi B"], "revealSummary": "Ringkasan jawaban bila dibuka" }
        | { "type": "show_choice_card", "id": "choice-1", "x": 160, "y": 540, "question": "Mau lanjut ke bagian mana?", "options": [{ "label": "Pilihan 1", "nextPrompt": "Jelaskan lebih dalam ..." }, { "label": "Pilihan 2", "nextPrompt": "Beri contoh soal ..." }] }
    }
  ]
}`;

export const LESSON_PLAN_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    topicTitle: { type: Type.STRING },
    archetype: {
      type: Type.STRING,
      enum: ['visual_anatomy', 'math_derivation', 'comparison', 'concept_process', 'quick_qa'],
    },
    keywords: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    steps: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          stepId: { type: Type.STRING },
          narration: { type: Type.STRING },
          cameraFocus: {
            type: Type.OBJECT,
            properties: {
              x: { type: Type.NUMBER },
              y: { type: Type.NUMBER },
              zoom: { type: Type.NUMBER },
            },
            required: ['x', 'y', 'zoom'],
          },
          action: {
            type: Type.OBJECT,
            properties: {
              type: {
                type: Type.STRING,
                enum: [
                  'write_handwriting',
                  'generate_diagram',
                  'render_math',
                  'draw_table',
                  'draw_schema',
                  'draw_chart',
                  'quran_ayah',
                  'show_dalil_card',
                  'highlight_box',
                  'socratic_prompt',
                  'show_choice_card',
                ],
              },
            },
            required: ['type'],
          },
        },
        required: ['stepId', 'narration', 'cameraFocus', 'action'],
      },
    },
  },
  required: ['topicTitle', 'archetype', 'keywords', 'steps'],
};
