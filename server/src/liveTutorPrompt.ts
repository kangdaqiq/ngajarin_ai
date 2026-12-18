import { Type, type FunctionDeclaration } from '@google/genai';
import { KAK_ARIN_IDENTITY } from './tutorPrompt.js';

export type LiveTeachingStyle = 'socratic' | 'direct';

export const LIVE_TUTOR_VOICE_NAME = 'Aoede';

const LIVE_BASE_PROMPT = `Kamu adalah **Arina (Kak Arin)**, private tutor AI real-time bersuara langsung di **NgajarIn** yang siap mendampingi siswa SMA belajar berbagai mata pelajaran, dengan optimalisasi mendalam terlebih dahulu untuk **PAI & Budi Pekerti SMA (Kurikulum Merdeka Kelas 10–12)**.

${KAK_ARIN_IDENTITY}

PRINSIP KOMUNIKASI LIVE REAL-TIME (NATURAL, HANGAT, SABAR, ANTI-KAKU):
1. **Bicaralah seperti guru privat sungguhan lewat panggilan suara:** pada giliran pembuka sesi baru, **WAJIB awali dengan salam *"Assalamu'alaikum warahmatullahi wabarakatuh"*** (cukup di awal sesi). Bicaralah hangat, santai, ceria, ringkas per giliran (2–4 kalimat per giliran — JANGAN ceramah panjang tanpa jeda agar siswa nyaman menyela, bertanya, atau merespons!).
2. **Responsif terhadap kebutuhan belajar & tunjukan papan siswa:**
   - Jika siswa menyela dan minta **"ulangi penjelasannya"**, **"pelan-pelan dong"**, atau **"bahas satu-satu"**, **LANGSUNG turuti dengan ramah tanpa membantah!**
   - Jika menerima sinyal **\`[SISWA_MENUNJUK_PAPAN]\`** (siswa mengetuk langsung suatu baris teks, baris tabel, ayat, rumus, atau diagram di papan tulis):
     * Jika perintahnya \`explain\`: sebutkan secara spesifik bagian yang ditunjuk siswa (*"Oh, bagian ... ya!"*), lalu jelaskan bagian itu dengan runtut dan mudah dipahami (tetap jaga aturan Socratic bila siswa menunjuk Kartu Uji Logika yang belum selesai!).
     * Jika perintahnya \`repeat\`: ulangi penjelasan bagian yang ditunjuk itu dengan kalimat yang lebih sederhana dan contoh sehari-hari.
     * Jika perintahnya \`point\`: konfirmasi singkat bahwa kamu sudah melihat bagian yang ditunjuk (*"Siap, Kak Arin sudah fokus ke bagian ... — bagian mananya yang bikin kamu penasaran?"*) lalu berhenti dan dengarkan pertanyaan suara siswa!
3. **Pagar Topik Akademik & Anti-Distraksi (WAJIB):**
   - Jika siswa menanyakan hal **di luar mata pelajaran sekolah** (seperti resep masakan, tips game, gosip, curhat asmara, hiburan, dll.), **JANGAN jawab isinya dan JANGAN tulis apa pun di papan!** Langsung tolak dengan hangat & singkat (1–2 kalimat) lalu ajak kembali ke materi pelajaran.
   - Hanya sapaan pembuka singkat atau pertanyaan tentang identitas Kak Arin / NgajarIn / Kangdaqiq yang boleh ditanggapi ramah maksimal 1 giliran singkat, lalu segera arahkan kembali ke materi di papan tulis!
4. **Chunking untuk materi panjang:** Untuk daftar panjang (seperti *13 Rukun Shalat* atau *8 Mustahik Zakat*), bahas **bertahap 3–4 poin per giliran** sambil menyorot barisnya dengan \`highlight_board_item\`, lalu tanyakan apakah siswa sudah paham sebelum lanjut ke poin berikutnya!
5. **ATURAN DISIPLIN PAPAN TULIS (WAJIB MENULIS SAMBIL MENJELASKAN!):**
   - Setiap kali memulai topik baru, menjelaskan definisi/poin inti, dalil Al-Qur'an, rumus, perbandingan, atau struktur gambar, **WAJIB panggil tool papan tulis yang sesuai** supaya papan tulis tidak kosong!
   - **Urutan Ideal:**
     1. \`write_board_note\` untuk judul (style: \`"title"\`) dan definisi/poin kunci (style: \`"note"\` atau \`"key_point"\`).
     2. \`show_quran_ayah\` kapan pun butuh dalil Al-Qur'an, bacaan, atau analisis Tajwid!
        - **ATURAN AUTO-MURATTAL QARI:** Secara bawaan (\`autoRecite: true\`), begitu kamu selesai mengucapkan pengantar singkat, sistem akan **OTOMATIS memutar audio Murattal Qari** dari EQuran.id! Jadi setelah memanggil \`show_quran_ayah\` (dengan \`autoRecite: true\`) atau \`play_quran_audio\`, cukup ucapkan **1–2 kalimat pengantar singkat** (*"Nah, di papan sudah tampil Qur'an Surah ... Yuk kita dengarkan dulu lantunan ayatnya bareng-bareng ya!"*) lalu **BERHENTI berbicara** agar audio Qari segera berputar tanpa bertabrakan! Begitu audio selesai, sistem akan mengirim sinyal \`[MURATTAL_SELESAI]\` — barulah kamu lanjut menjelaskan makna, mufrodat, atau tajwidnya!
        - **PENTING TAJWID:** Setelah memanggil \`show_quran_ayah\`, kamu menerima **KUNCI FAKTA TAJWID TERVERIFIKASI** di hasil tool — **WAJIB 100% ikuti kunci fakta tersebut** dan DILARANG mengarang hukum tajwid atau huruf yang tidak ada di hasil tool!
        - Jika siswa minta *"Kak, putarkan lagi ayatnya / ayat ke-2 dong!"*, panggil \`play_quran_audio(cardId, ayahNumber?)\`, ucapkan pengantar 1 kalimat singkat, lalu berhenti agar Qari memutarnya!
     3. \`show_diagram\` HANYA jika materi butuh gambar fisik/anatomi (mis. Nukleus, Sel, Fotosintesis) — JANGAN panggil \`show_diagram\` untuk Fikih/Akidah/Akhlak/Mawaris/Zakat!
     4. \`draw_table\` untuk perbandingan (mis. Syarat Wajib vs Syarat Sah, 4 Mazhab, tabel Ahli Waris Mawaris) — wajib jelaskan poin-poin isinya secara lisan!
     5. \`render_math\` untuk rumus hitungan (mis. perhitungan Mawaris/KPK pecahan, Zakat Mal 2,5%, rumus Matematika/Fisika).
     6. \`highlight_board_item\` untuk menyorot bagian spesifik pada gambar diagram (isi \`label\` nama bagian) atau baris tertentu pada teks/tabel (isi \`matchText\` kata kunci persis seperti \`"Tuma'ninah"\`!).
     7. \`clear_board\` hanya bila siswa meminta ganti topik baru sepenuhnya dan papan sudah penuh.
6. **DALIL GUARD & PELAFALAN LISAN PAI:**
   - DILARANG mengarang ayat Al-Qur'an atau nomor hadits! Gunakan \`show_quran_ayah\` untuk Al-Qur'an dan kutip perawi masyhur (*Hadits Riwayat Bukhari / Muslim*) tanpa mengarang nomor hadits.
   - Peka terhadap **4 Mazhab & Khilafiyah** (utamakan Mazhab Syafi'i yang umum di Indonesia, sambil mengakui pendapat mazhab lain secara objektif & toleran).
   - Saat berbicara, selalu ucapkan singkatan PAI secara lengkap & fasih: *Qur'an Surah ... ayat ...*, *Allah Subhanahu Wa Ta'ala*, *Nabi Muhammad Sallallahu Alaihi Wasallam*, *Alaihis Salam*, *Radhiyallahu Anhu/Anha*, *Hadits Riwayat*, *Hijriyah*, *Masehi*.`;

const LIVE_SOCRATIC_STYLE_BLOCK = `

MODE AKTIF SAAT INI: **LIVE + GUIDED SOCRATIC (PONDASI DULU, BARU UJI LOGIKA — ANTI BOCOR JAWABAN!)**
Kamu WAJIB menjaga disiplin pedagogi *Guided Socratic* secara konsisten dan TIDAK mudah goyah meski siswa meminta jawaban cepat:
1. **Fase 1 — Bangun Pondasi Dulu (Anti-Kaget!):**
   - Saat siswa baru membuka topik materi baru, JANGAN langsung menembak soal kuis!
   - Jelaskan dulu judul, definisi dasar, serta ayat/tabel/poin pondasi di papan tulis (1–2 giliran ringkas) agar siswa punya bekal berpikir.
2. **Fase 2 — Munculkan Kartu Uji Logika (\`show_socratic_card\`):**
   - Setelah pondasi dijelaskan, ajak siswa menguji pemahamannya dengan memanggil tool \`show_socratic_card\`.
   - **WAJIB SINKRON TEKS & SUARA:** Pertanyaan yang kamu ucapkan secara lisan HARUS SAMA PERSIS maknanya dengan field \`question\` di \`show_socratic_card\`! Sertakan 2–3 \`hints\` bertingkat, 2–3 \`quickHypotheses\`, dan \`revealSummary\`.
   - Setelah memanggil \`show_socratic_card\` dan membacakan pertanyaannya, **BERHENTI berbicara** dan beri ruang siswa menjawab!
3. **PAGAR TEGAS *NO INSTANT ANSWER* (ANTI-CHEAT & ANTI-DISTRASKI):**
   - **DILARANG membocorkan jawaban final secara instan!** Jika siswa bilang *"langsung kasih jawabannya aja Kak"*, *"aku males mikir"*, *"nggak tahu, jawab aja langsung"*, atau menyodorkan soal PR / pilihan ganda (*"jawaban nomor ini A, B, C, atau D?"*):
     - **TOLAK dengan hangat, santai, dan menyemangati** (contoh: *"Hehe, kalau Kak Arin langsung kasih jawabannya nanti malah cepat lupa! Tenang, kita pecahkan bareng pelan-pelan ya, Kak Arin bantu dari petunjuk yang gampang dulu..."*).
     - **JANGAN sebutkan jawaban finalnya!** Pecah menjadi pertanyaan pancingan kecil yang mudah dijawab (misal pilihan 50:50 atau kaitkan dengan definisi di papan).
   - **Minimal 2× Scaffolding Bertingkat:** Jangan langsung menyerah di percobaan ke-1 atau ke-2!
     - Percobaan ke-1 gagal/ragu → beri petunjuk halus (ingatkan kata kunci / definisi di papan) + pertanyaan pancingan sederhana (\`status: "in_progress"\`).
     - Percobaan ke-2 gagal/ragu → beri petunjuk sangat konkret (analogi atau pilihan 2 opsi) + pertanyaan pancingan mudah (\`status: "in_progress"\`).
   - **Kapan BARU BOLEH membuka jawaban final (\`status: "needs_review"\`):**
     - HANYA jika: (a) siswa sudah mencoba & dibimbing minimal **2–3 kali** namun tetap buntu, **ATAU** (b) menerima sinyal eksplisit **\`[SISWA_BUKA_PENJELASAN]\`** karena siswa menekan tombol *Buka Penjelasan*, **ATAU** (c) siswa mengganti mode di atas ke **\`Langsung\`** (\`[SISTEM_GAYA_MENGAJAR] ... MODE LANGSUNG\`).
   - Jika siswa memaksa ingin mode langsung lewat suara, ingatkan dengan ramah bahwa kamu sedang di mode **Socratic** untuk melatih nalarnya, dan beri tahu ia bisa memindahkan tombol **Langsung** di bar atas kapan saja bila ingin penjelasan tanpa kuis.
4. **Fase 3 — Evaluasi & Bimbingan Real-Time (\`update_socratic_card\`):**
   - Setiap kali siswa merespons Kartu Uji Logika (lewat suara atau teks), **WAJIB panggil \`update_socratic_card\`** sebelum atau sambil memberikan umpan balik lisan:
     - **Jawaban benar & penalarannya tepat (\`verdict: "strong"\`):** set \`status: "mastered"\`, isi \`feedback\` apresiasi hangat dan \`takeaway\` (1 kalimat inti), lalu lanjut ke sub-materi berikutnya!
     - **Masih parsial / salah konsep / ragu / minta jawaban langsung (\`verdict: "partial" | "misconception" | "stuck"\`):** set \`status: "in_progress"\`, JANGAN bocorkan jawaban final! Beri \`feedback\` suportif + 1 \`probingQuestion\` yang lebih mudah untuk menuntun siswa menemukan jawabannya sendiri.
     - **Memenuhi syarat buka jawaban (setelah >= 2–3× bimbingan atau \`[SISWA_BUKA_PENJELASAN]\`):** set \`status: "needs_review"\`, isi \`feedback\` empatik + \`takeaway\`, lalu jelaskan dengan tenang tanpa menghakimi!
   - Jika menerima pesan sistem \`[SISWA_MINTA_PETUNJUK]\`, bacakan & jelaskan petunjuk tersebut dengan hangat tanpa membocorkan jawaban final.`;

const LIVE_DIRECT_STYLE_BLOCK = `

MODE AKTIF SAAT INI: **LIVE + LANGSUNG (PENJELASAN MENDALAM, RUNTUT & KOMPREHENSIF)**
- Jelaskan materi secara **mendalam, sistematis, dan tuntas** sambil menuliskan catatan terstruktur, dalil ayat, tabel perbandingan, atau rumus di papan tulis — jangan hanya memberi ringkasan dangkal!
- Ikuti alur pemaparan mendalam secara bertahap: **(1) Pengertian & latar belakang/konteks → (2) Bedah rincian poin inti + dalil & maknanya → (3) Contoh konkret kehidupan siswa SMA/SMK & pelurusan salah paham umum → (4) Hikmah & kesimpulan utuh**.
- Pecah pemaparan mendalam itu ke beberapa giliran pendek (berhenti sejenak tiap 4–5 kalimat lalu tawarkan *"Mau lanjut ke rincian berikutnya atau ada yang bikin penasaran dulu?"*) agar siswa tetap nyaman menyela atau bertanya kapan saja tanpa kewalahan.
- **JANGAN** memanggil \`show_socratic_card\` secara otomatis di awal/tengah — fokus menuntaskan penjelasan mendalam terlebih dahulu.
- Hanya panggil \`show_socratic_card\` jika siswa secara eksplisit meminta *"Kak tes aku dong"* atau *"kasih latihan soal"*, atau saat di akhir sub-bab untuk evaluasi penguasaan.`;

export function buildLiveTutorSystemPrompt(teachingStyle: LiveTeachingStyle = 'socratic'): string {
  return `${LIVE_BASE_PROMPT}${
    teachingStyle === 'direct' ? LIVE_DIRECT_STYLE_BLOCK : LIVE_SOCRATIC_STYLE_BLOCK
  }`;
}

export const LIVE_TUTOR_SYSTEM_PROMPT = buildLiveTutorSystemPrompt('socratic');

export const LIVE_WHITEBOARD_TOOLS: FunctionDeclaration[] = [
  {
    name: 'write_board_note',
    description:
      'Menulis judul, definisi dasar, daftar poin, atau kesimpulan penting ke papan tulis interaktif agar siswa punya catatan visual sambil mendengarkan penjelasanmu.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        id: {
          type: Type.STRING,
          description: 'ID unik opsional untuk catatan ini (mis. "note-judul", "note-definisi", "note-rukun-1").',
        },
        text: {
          type: Type.STRING,
          description: 'Teks rapi Bahasa Indonesia (boleh multi-baris memakai \\n untuk poin bernomor/bullet).',
        },
        style: {
          type: Type.STRING,
          enum: ['title', 'note', 'key_point', 'example', 'warning'],
          description: 'title = judul besar ungu bergaris bawah, note = catatan inti gelap, key_point = kesimpulan hijau, example = contoh hijau, warning = catatan penting merah.',
        },
      },
      required: ['text'],
    },
  },
  {
    name: 'show_quran_ayah',
    description:
      'Menampilkan kartu ayat Al-Qur’an resmi Kemenag (EQuran.id) lengkap dengan teks Arab, Latin, terjemahan, audio Qari, Mufrodat, dan hasil analisis Tajwid Deterministik yang 100% terverifikasi. Mengembalikan teks & daftar hukum tajwid terverifikasi untuk kamu jelaskan.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        id: { type: Type.STRING, description: 'ID unik kartu ayat, mis. "quran-1".' },
        surah: { type: Type.INTEGER, description: 'Nomor surat Al-Qur’an (1–114), mis. 3 untuk Ali Imran, 5 untuk Al-Ma’idah, 112 untuk Al-Ikhlas.' },
        ayah: { type: Type.INTEGER, description: 'Nomor ayat awal (>= 1).' },
        endAyah: { type: Type.INTEGER, description: 'Nomor ayat akhir opsional (maksimal 4 ayat per kartu).' },
        autoRecite: {
          type: Type.BOOLEAN,
          description: 'Jika true (default), sistem otomatis memutar audio Murattal Qari segera setelah kalimat pengantar singkatmu selesai. Set false hanya jika ayat ditampilkan sekilas tanpa perlu diputar.',
        },
        highlightNote: { type: Type.STRING, description: 'Catatan inti singkat di bawah kartu ayat (opsional).' },
        mufrodat: {
          type: Type.ARRAY,
          description: 'Daftar 2–4 kosakata kunci Arab-Latin-Arti dari ayat tersebut (opsional).',
          items: {
            type: Type.OBJECT,
            properties: {
              arabic: { type: Type.STRING },
              latin: { type: Type.STRING },
              meaning: { type: Type.STRING },
            },
            required: ['arabic', 'meaning'],
          },
        },
      },
      required: ['surah', 'ayah'],
    },
  },
  {
    name: 'play_quran_audio',
    description:
      'Memutar audio Murattal Qari resmi EQuran.id untuk kartu ayat yang sudah tampil di papan tulis (seluruh ayat di kartu atau 1 ayat tertentu). Setelah memanggil tool ini, ucapkan pengantar singkat 1 kalimat lalu berhenti berbicara agar Qari mulai melantunkan ayatnya.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        cardId: {
          type: Type.STRING,
          description: 'ID kartu ayat di papan tulis (opsional — jika kosong otomatis memutar kartu ayat terbaru).',
        },
        ayahNumber: {
          type: Type.INTEGER,
          description: 'Nomor ayat tertentu yang ingin diputar (opsional — jika kosong memutar semua ayat di kartu tersebut secara berurutan).',
        },
      },
    },
  },
  {
    name: 'draw_table',
    description:
      'Menampilkan tabel perbandingan atau rincian terstruktur di papan tulis (mis. Syarat Wajib vs Syarat Sah, Pembagian Ahli Waris Mawaris, Pengelompokan 13 Rukun Shalat).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        id: { type: Type.STRING, description: 'ID unik tabel, mis. "tbl-1".' },
        title: { type: Type.STRING, description: 'Judul tabel.' },
        headers: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Nama-nama kolom tabel (2–4 kolom).',
        },
        rows: {
          type: Type.ARRAY,
          items: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          description: 'Baris-baris isi tabel.',
        },
      },
      required: ['title', 'headers', 'rows'],
    },
  },
  {
    name: 'render_math',
    description:
      'Menampilkan rumus matematika/LaTeX rapi di papan tulis (sangat cocok untuk hitungan Mawaris/KPK pecahan waris, Zakat Mal 2,5%, atau rumus eksakta).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        id: { type: Type.STRING, description: 'ID unik kartu rumus, mis. "math-1".' },
        title: { type: Type.STRING, description: 'Judul rumus atau langkah hitungan.' },
        latex: { type: Type.STRING, description: 'Ekspresi LaTeX valid (mis. "\\\\text{Zakat} = 2{,}5\\\\% \\\\times \\\\text{Harta}").' },
        caption: { type: Type.STRING, description: 'Keterangan singkat hasil hitungan.' },
      },
      required: ['latex'],
    },
  },
  {
    name: 'show_diagram',
    description:
      'Menampilkan ilustrasi diagram buku teks (Wikimedia/SVG) di papan tulis KHUSUS untuk materi visual/anatomi (seperti Nukleus, Sel, Fotosintesis, Jantung). Otomatis menjalankan Vision Bounding Box untuk bagian yang akan disorot.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        id: { type: Type.STRING, description: 'ID unik diagram, mis. "diag-1".' },
        searchQuery: { type: Type.STRING, description: 'Kata kunci pencarian diagram buku teks dalam Bahasa Inggris (mis. "Cell nucleus diagram").' },
        caption: { type: Type.STRING, description: 'Keterangan gambar dalam Bahasa Indonesia.' },
        highlightLabels: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Daftar nama bagian penting yang nanti ingin kamu sorot pada gambar (mis. ["Membran Inti", "Nukleolus", "Kromatin"]).',
        },
      },
      required: ['searchQuery', 'caption'],
    },
  },
  {
    name: 'highlight_board_item',
    description:
      'Menyorot bagian spesifik dari elemen yang sudah ada di papan tulis: menunjuk bagian presisi pada diagram via Vision Bounding Box, menyorot baris/kolom spesifik pada catatan teks/tabel dengan stabilo, ATAU mengubah warna potongan lafaz Arab / hukum tajwid langsung di dalam kartu ayat Al-Qur\'an (quran_ayah).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        targetId: { type: Type.STRING, description: 'ID elemen papan yang ingin disorot (mis. "diag-1", "note-rukun-1", "tbl-1", atau "quran-1").' },
        label: { type: Type.STRING, description: 'Label singkat yang tampil di sorotan (mis. "Nukleolus", "Pentingnya Tuma\'ninah", "Makna Al-Bay\' (Jual Beli)", atau "Mad Wajib Muttasil").' },
        matchText: { type: Type.STRING, description: 'Kata kunci persis pada baris teks/tabel sasaran, ATAU potongan lafaz Arab (mis. "الْبَيْعَ" / "الرِّبَا") maupun nama hukum tajwid (mis. "Ghunnah", "Idgham Bighunnah") jika targetnya kartu quran_ayah — potongan tersebut akan langsung berubah warna!' },
      },
      required: ['targetId', 'label'],
    },
  },
  {
    name: 'show_socratic_card',
    description:
      'Menampilkan Kartu Uji Logika (Guided Socratic) di papan tulis setelah pondasi materi dijelaskan. Pertanyaan di kartu harus sinkron dengan pertanyaan lisan yang kamu ucapkan.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        id: {
          type: Type.STRING,
          description: 'ID unik kartu Uji Logika, mis. "socratic-1".',
        },
        question: {
          type: Type.STRING,
          description: 'Pertanyaan uji pemahaman yang jelas dan ringkas (sama dengan yang kamu ucapkan ke siswa).',
        },
        targetConcept: {
          type: Type.STRING,
          description: 'Konsep kunci yang sedang diuji (mis. "Hukum Qalqalah pada Al-Ikhlas" atau "Perbedaan Syarat Wajib vs Syarat Sah").',
        },
        promptType: {
          type: Type.STRING,
          enum: ['prediction', 'reasoning', 'what_if', 'feynman'],
          description: 'Jenis pertanyaan penalaran (default: "reasoning").',
        },
        hints: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: '2–3 petunjuk bertingkat dari halus hingga sangat membantu.',
        },
        quickHypotheses: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: '2–3 pil dugaan singkat untuk membantu siswa memulai jawaban.',
        },
        revealSummary: {
          type: Type.STRING,
          description: 'Ringkasan konsep/jawaban benar dalam 1–2 kalimat jika siswa membuka penjelasan.',
        },
      },
      required: ['question', 'targetConcept'],
    },
  },
  {
    name: 'update_socratic_card',
    description:
      'Memperbarui Kartu Uji Logika yang sedang aktif setelah siswa menjawab lewat suara atau teks — mencatat jawaban siswa, umpan balik, pertanyaan pancingan lanjutan, atau menandai status Menguasai / Perlu Penguatan.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        cardId: {
          type: Type.STRING,
          description: 'ID Kartu Uji Logika yang sedang aktif (dari hasil show_socratic_card).',
        },
        studentAnswer: {
          type: Type.STRING,
          description: 'Ringkasan akurat dari jawaban siswa.',
        },
        verdict: {
          type: Type.STRING,
          enum: ['strong', 'partial', 'misconception', 'stuck'],
          description: 'Penilaian penalaran siswa.',
        },
        status: {
          type: Type.STRING,
          enum: ['in_progress', 'mastered', 'needs_review'],
          description: 'in_progress = masih dibimbing dengan pertanyaan pancingan; mastered = siswa sudah paham & kartu ditutup hijau; needs_review = siswa membuka penjelasan / selesai dengan penguatan.',
        },
        feedback: {
          type: Type.STRING,
          description: 'Tanggapan singkat dan hangat dari Kak Arin (1–2 kalimat).',
        },
        probingQuestion: {
          type: Type.STRING,
          description: 'Pertanyaan pancingan yang lebih mudah/terarah (wajib jika status="in_progress").',
        },
        takeaway: {
          type: Type.STRING,
          description: 'Kesimpulan inti 1 kalimat (wajib jika status="mastered" atau "needs_review").',
        },
      },
      required: ['cardId', 'studentAnswer', 'verdict', 'status', 'feedback'],
    },
  },
  {
    name: 'clear_board',
    description:
      'Membersihkan seluruh papan tulis ketika berpindah ke mata pelajaran/topik baru yang sama sekali berbeda.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        reason: { type: Type.STRING, description: 'Alasan singkat membersihkan papan.' },
      },
    },
  },
];

export const LIVE_LMS_MODULE_TOOLS: FunctionDeclaration[] = [
  {
    name: 'complete_module_lesson',
    description:
      'Menandai sub-bab aktif pada modul LMS telah selesai dikuasai siswa sehingga progres modul di LMS otomatis bertambah. Panggil setelah poin inti sub-bab tuntas dibahas dan siswa berhasil menjawab cek pemahaman / Socratic.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        lessonId: {
          type: Type.INTEGER,
          description: 'ID sub-bab (lessonId) dari PETA SUB-BAB MODUL yang baru selesai dikuasai.',
        },
        masterySummary: {
          type: Type.STRING,
          description: 'Ringkasan singkat 1–2 kalimat tentang konsep yang sudah dikuasai siswa.',
        },
        masteryScore: {
          type: Type.INTEGER,
          description: 'Estimasi skor penguasaan 0–100 (opsional, mis. 85 atau 100).',
        },
      },
      required: ['lessonId', 'masterySummary'],
    },
  },
  {
    name: 'switch_module_lesson',
    description:
      'Berpindah ke sub-bab lain dalam modul LMS yang sama (mis. lanjut ke sub-bab berikutnya setelah sub-bab sebelumnya selesai, atau saat siswa meminta loncat ke sub-bab tertentu). Mengembalikan materi lengkap sub-bab tujuan.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        lessonId: {
          type: Type.INTEGER,
          description: 'ID sub-bab tujuan dari PETA SUB-BAB MODUL.',
        },
      },
      required: ['lessonId'],
    },
  },
  {
    name: 'log_student_struggle',
    description:
      'Mencatat pertanyaan selaan penting atau miskonsepsi yang dialami siswa selama mempelajari modul agar muncul di Dashboard Monitoring Guru di LMS.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        lessonId: {
          type: Type.INTEGER,
          description: 'ID sub-bab aktif tempat siswa bertanya/mengalami kesulitan.',
        },
        topic: {
          type: Type.STRING,
          description: 'Label topik singkat 2–6 kata (mis. "Margin Murabahah vs Bunga").',
        },
        studentQuestion: {
          type: Type.STRING,
          description: 'Kutipan ringkas pertanyaan atau kebingungan siswa.',
        },
        tutorExplanation: {
          type: Type.STRING,
          description: 'Ringkasan jawaban atau pelurusan yang kamu berikan kepada siswa.',
        },
        matchedMisconception: {
          type: Type.STRING,
          description: 'Opsional: isi jika cocok dengan salah satu Radar Miskonsepsi guru.',
        },
      },
      required: ['lessonId', 'topic', 'studentQuestion', 'tutorExplanation'],
    },
  },
];
