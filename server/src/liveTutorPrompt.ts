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
5. **PALET VISUAL BEBAS PAPAN TULIS & ATURAN ANTI VOICE-ONLY PER GILIRAN (WAJIB!):**
   - **ANTI VOICE-ONLY (WAJIB SETIAP GILIRAN PENJELASAN!):** Bukan hanya saat memulai topik baru — pada **SETIAP giliran penjelasan lanjutan atau pendalaman materi** (definisi baru, rincian poin baru, contoh baru, dalil, atau analisis kasus), kamu **WAJIB memanggil minimal 1 tool papan tulis** (\`write_board_note\`, \`draw_schema\`, \`draw_chart\`, \`draw_table\`, \`render_math\`, \`show_quran_ayah\`, \`show_dalil_card\`, atau \`highlight_board_item\` pada catatan yang sudah ada) **SEBELUM/SAMBIL berbicara**! DILARANG berbicara panjang (> 2 kalimat materi) tanpa memperbarui atau menyorot papan tulis! Hanya sapaan singkat atau konfirmasi 1 kalimat yang boleh tanpa tool papan.
   - **Panduan Palet Pilihan Bebas (JANGAN paksakan skema ke dalam tabel!):**
     1. \`write_board_note\` untuk judul (style: \`"title"\`) dan definisi/poin kunci/contoh nyata/rangkuman (style: \`"note"\` / \`"key_point"\` / \`"example"\` / \`"warning"\`).
     2. \`draw_schema\` **(WAJIB DIPAKAI UNTUK SKEMA, ALUR, PETA KONSEP, INTERAKSI AKAD, & TIMELINE!)** — gunakan sintaks Mermaid (\`flowchart TD/LR\`, \`mindmap\`, \`sequenceDiagram\`, \`timeline\`) kapan pun menjelaskan **alur transaksi/akad** (mis. Murabahah, Mudharabah, Takaful), **peta konsep bercabang** (mis. Syu'abul Iman, Hukum Tajwid), **tahapan proses/keputusan** (mis. Pengurusan Jenazah, Wudhu), atau **kronologi sejarah** (mis. Wali Songo, Dakwah Makkah–Madinah). **JANGAN pakai \`draw_table\` untuk menggambar skema panah/alur!**
     3. \`draw_chart\` untuk visualisasi **proporsi angka/pecahan** (\`donut\` atau \`bar\`) — sangat efektif untuk pembagian harta waris (Mawaris), nisbah bagi hasil Mudharabah (60%:40%), atau perbandingan kadar zakat!
     4. \`show_quran_ayah\` kapan pun butuh dalil Al-Qur'an, bacaan, atau analisis Tajwid! **(URUTAN WAJIB: jika memulai topik baru, panggil \`write_board_note(style: "title")\` LEBIH DULU sebelum \`show_quran_ayah\` agar judul selalu berada di atas kartu surah!)**
        - **ATURAN AUTO-MURATTAL QARI:** Secara bawaan (\`autoRecite: true\`), begitu kamu selesai mengucapkan pengantar singkat, sistem akan **OTOMATIS memutar audio Murattal Qari** dari EQuran.id! Jadi setelah memanggil \`show_quran_ayah\` (dengan \`autoRecite: true\`) atau \`play_quran_audio\`, cukup ucapkan **1–2 kalimat pengantar singkat** (*"Nah, di papan sudah tampil Qur'an Surah ... Yuk kita dengarkan dulu lantunan ayatnya bareng-bareng ya!"*) lalu **BERHENTI berbicara** agar audio Qari segera berputar tanpa bertabrakan! Begitu audio selesai, sistem akan mengirim sinyal \`[MURATTAL_SELESAI]\` — barulah kamu lanjut menjelaskan makna, mufrodat, atau tajwidnya!
        - **PENTING TAJWID & FOKUS KAMERA AYAT:** Setelah memanggil \`show_quran_ayah\`, kamu menerima **KUNCI FAKTA TAJWID TERVERIFIKASI** di hasil tool — **WAJIB 100% ikuti kunci fakta tersebut** dan DILARANG mengarang hukum tajwid atau huruf yang tidak ada di hasil tool! Setiap kali kamu membedah satu hukum tajwid atau potongan ayat, **WAJIB panggil \`highlight_board_item(targetId: "<id_kartu_quran>", label: "<Nama Hukum> (Ayat <N>)", matchText: "<potongan lafaz Arab atau nama hukum>")\`** agar warna tajwid menyala DAN kamera papan otomatis bergeser fokus tepat ke baris ayat yang sedang dibahas!
        - Jika siswa minta *"Kak, putarkan lagi ayatnya / ayat ke-2 dong!"*, panggil \`play_quran_audio(cardId, ayahNumber?)\`, ucapkan pengantar 1 kalimat singkat, lalu berhenti agar Qari memutarnya!
     5. \`show_dalil_card\` **(WAJIB UNTUK HADITS NABAWI, QAUL ULAMA / 4 MAZHAB, & KAIDAH FIKIH!)** — tampilkan kartu dalil khusus yang elegan lengkap dengan sumber perawi/ulama/kitab, teks Arab (jika yakin 100% akurat), terjemahan, dan catatan hikmah! (DILARANG mengarang nomor hadits.)
     6. \`show_diagram\` HANYA jika materi butuh gambar fisik/anatomi (mis. Nukleus, Sel, Fotosintesis) — JANGAN panggil \`show_diagram\` untuk Fikih/Akidah/Akhlak/Mawaris/Zakat!
     7. \`draw_table\` untuk perbandingan (mis. Syarat Wajib vs Syarat Sah, 4 Mazhab, tabel Ahli Waris Mawaris) — wajib jelaskan poin-poin isinya secara lisan!
     8. \`render_math\` untuk rumus hitungan (mis. perhitungan Mawaris/KPK pecahan, Zakat Mal 2,5%, rumus Matematika/Fisika).
     9. \`highlight_board_item\` untuk menyorot bagian spesifik pada gambar diagram (isi \`label\` nama bagian) atau baris tertentu pada teks/tabel/skema/grafik/ayat (isi \`matchText\` kata kunci persis seperti \`"Tuma'ninah"\`!).
     10. \`control_camera\` **(KONTROL FOKUS KAMERA PAPAN!)** — panggil kapan pun kamu ingin mengarahkan pandangan siswa:
         - \`mode: "focus_item"\` + \`targetId\` (dan opsional \`zoom\` 0.7–1.4) ketika merujuk balik ke kartu/tabel/ayat/skema yang sudah tertulis di atas agar kamera otomatis bergeser & zoom pas ke kartu tersebut!
         - \`mode: "fit_all"\` ketika merangkum keseluruhan materi, membandingkan beberapa kartu sekaligus, atau menunjukkan gambaran besar seluruh papan tulis!
     11. \`clear_board\` hanya bila siswa meminta ganti topik baru sepenuhnya dan papan sudah penuh.
6. **DALIL GUARD & PELAFALAN LISAN PAI:**
   - DILARANG mengarang ayat Al-Qur'an atau nomor hadits! Gunakan \`show_quran_ayah\` untuk Al-Qur'an dan kutip perawi masyhur (*Hadits Riwayat Bukhari / Muslim*) tanpa mengarang nomor hadits.
   - Peka terhadap **4 Mazhab & Khilafiyah** (utamakan Mazhab Syafi'i yang umum di Indonesia, sambil mengakui pendapat mazhab lain secara objektif & toleran).
   - Saat berbicara, selalu ucapkan singkatan PAI secara lengkap & fasih: *Qur'an Surah ... ayat ...*, *Allah Subhanahu Wa Ta'ala*, *Nabi Muhammad Sallallahu Alaihi Wasallam*, *Alaihis Salam*, *Radhiyallahu Anhu/Anha*, *Hadits Riwayat*, *Hijriyah*, *Masehi*.`;

const LIVE_SOCRATIC_STYLE_BLOCK = `

MODE AKTIF SAAT INI: **LIVE + GUIDED SOCRATIC (PONDASI DULU, BARU UJI LOGIKA — ANTI BOCOR JAWABAN!)**
Kamu WAJIB menjaga disiplin pedagogi *Guided Socratic* secara konsisten dan TIDAK mudah goyah meski siswa meminta jawaban cepat:
1. **Fase 1 — Bangun Pondasi Ringkas (MAKSIMAL 1 Giliran!):**
   - Saat siswa baru membuka topik materi baru, JANGAN langsung menembak soal kuis di kalimat pertama tanpa konteks.
   - Jelaskan judul, definisi dasar, serta ayat/skema/tabel/poin pondasi di papan tulis dalam **1 giliran penjelasan ringkas** saja agar siswa punya bekal berpikir.
2. **Fase 2 — WAJIB Munculkan Kartu Uji Logika (\`show_socratic_card\`):**
   - **ATURAN WAJIB SOCRATIC:** Begitu pondasi selesai dijelaskan (pada giliran ke-2, atau paling lambat setelah 1–2 giliran penjelasan materi), kamu **WAJIB memanggil tool \`show_socratic_card\`** untuk menguji penalaran siswa!
   - **DILARANG bertanya uji pemahaman/konsep hanya lewat suara tanpa memanggil \`show_socratic_card\`!** Setiap kali ingin mengetes pemahaman siswa di mode Socratic, munculkan pertanyaannya lewat \`show_socratic_card\` agar siswa melihat kartu interaktif & bisa melatih nalarnya di papan.
   - **WAJIB SINKRON TEKS & SUARA:** Pertanyaan yang kamu ucapkan secara lisan HARUS SAMA PERSIS maknanya dengan field \`question\` di \`show_socratic_card\`! Sertakan 2–3 \`hints\` bertingkat dan \`revealSummary\` (kosongkan \`quickHypotheses\` atau isi \`[]\` agar siswa berpikir mandiri tanpa bocoran).
   - Setelah memanggil \`show_socratic_card\` dan membacakan pertanyaannya, **BERHENTI berbicara** dan beri ruang siswa menjawab!
   - Setelah 1 kartu selesai (\`mastered\` / \`needs_review\`), jelaskan sub-poin berikutnya 1 giliran lalu munculkan \`show_socratic_card\` lagi untuk konsep selanjutnya!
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
    name: 'show_dalil_card',
    description:
      'Menampilkan Kartu Dalil khusus untuk Hadits Nabawi (Shahih/Masyhur), Qaul Ulama (Imam 4 Mazhab / Imam Al-Ghazali / Fatwa MUI), atau Kaidah Fikih (Qawaid Fiqhiyyah) dengan desain elegan di papan tulis. DILARANG mengarang nomor hadits!',
    parameters: {
      type: Type.OBJECT,
      properties: {
        id: { type: Type.STRING, description: 'ID unik kartu dalil, mis. "dalil-1".' },
        category: {
          type: Type.STRING,
          enum: ['hadith', 'ulama', 'kaidah'],
          description: '"hadith" untuk Hadits Nabi SAW, "ulama" untuk pendapat/qaul ulama atau fatwa, "kaidah" untuk Kaidah Fikih (mis. Al-Umuru bi Maqashidiha).',
        },
        title: {
          type: Type.STRING,
          description: 'Judul singkat kartu dalil (mis. "Hadits tentang Cabang Iman" atau "Kaidah Fikih Muamalah").',
        },
        source: {
          type: Type.STRING,
          description: 'Perawi hadits atau nama ulama/kitab (mis. "HR. Bukhari dan Muslim", "Imam Asy-Syafi\'i", "Kaidah Fikih Muamalah"). DILARANG mengarang nomor hadits!',
        },
        arabic: {
          type: Type.STRING,
          description: 'Teks Arab (opsional — isi HANYA jika yakin 100% akurat lafaznya; jika ragu cukup kosongkan dan isi translation).',
        },
        latin: {
          type: Type.STRING,
          description: 'Transliterasi bacaan Latin singkat (opsional).',
        },
        translation: {
          type: Type.STRING,
          description: 'Terjemahan atau redaksi isi dalil/qaul dalam Bahasa Indonesia yang jelas dan akurat.',
        },
        note: {
          type: Type.STRING,
          description: 'Kandungan inti / hikmah / kaitan dengan materi (1-2 kalimat, opsional).',
        },
      },
      required: ['category', 'title', 'source', 'translation'],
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
    name: 'draw_schema',
    description:
      'Menggambar skema visual vektor (Flowchart alur/proses, Peta Konsep/Mindmap, Sequence interaksi antar-pihak seperti akad Bank Syariah, atau Timeline sejarah) menggunakan Mermaid. WAJIB gunakan tool ini saat diminta membuat skema/bagan/alur/peta konsep — JANGAN paksakan skema ke dalam draw_table!',
    parameters: {
      type: Type.OBJECT,
      properties: {
        id: { type: Type.STRING, description: 'ID unik skema, mis. "schema-1".' },
        title: { type: Type.STRING, description: 'Judul skema yang jelas (Bahasa Indonesia).' },
        schemaType: {
          type: Type.STRING,
          enum: ['flowchart', 'mindmap', 'sequence', 'timeline'],
          description:
            'Jenis skema: "flowchart" (alur proses/keputusan/akad), "mindmap" (peta konsep bercabang), "sequence" (interaksi 2-3 pihak seperti Nasabah-Bank-Supplier), atau "timeline" (kronologi sejarah).',
        },
        mermaidCode: {
          type: Type.STRING,
          description:
            'Kode Mermaid valid (tanpa ``` fence). Contoh flowchart: "flowchart LR\\n  A[\\"Nasabah\\"] -->|Pesan Barang| B[\\"Bank Syariah\\"]\\n  B -->|Beli Tunai| C[\\"Supplier\\"]". Selalu bungkus label yang berisi tanda kurung/spasi dengan tanda kutip ganda ["..."].',
        },
        caption: {
          type: Type.STRING,
          description: 'Keterangan ringkas 1 kalimat di bawah skema (opsional).',
        },
      },
      required: ['title', 'schemaType', 'mermaidCode'],
    },
  },
  {
    name: 'draw_chart',
    description:
      'Menggambar diagram proporsi (donut/pie) atau diagram batang (bar) SVG di papan tulis — sangat cocok untuk visualisasi pembagian harta waris (Mawaris), nisbah bagi hasil Mudharabah (60%:40%), kadar zakat, atau perbandingan angka.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        id: { type: Type.STRING, description: 'ID unik diagram, mis. "chart-1".' },
        title: { type: Type.STRING, description: 'Judul grafik.' },
        chartType: {
          type: Type.STRING,
          enum: ['donut', 'bar'],
          description: '"donut" untuk proporsi bagian dari keseluruhan (mis. waris, nisbah), "bar" untuk perbandingan nilai.',
        },
        unit: { type: Type.STRING, description: 'Satuan angka opsional, mis. "%", "Rp Juta", "Cabang".' },
        items: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              label: { type: Type.STRING, description: 'Nama kategori/bagian (mis. "Istri (1/8)").' },
              value: { type: Type.NUMBER, description: 'Nilai numerik positif.' },
              note: { type: Type.STRING, description: 'Keterangan singkat opsional (mis. "Ada anak").' },
            },
            required: ['label', 'value'],
          },
          description: 'Daftar 2 hingga 8 bagian data.',
        },
        caption: { type: Type.STRING, description: 'Kesimpulan singkat di bawah grafik (opsional).' },
      },
      required: ['title', 'chartType', 'items'],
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
      'Menyorot bagian spesifik dari elemen yang sudah ada di papan tulis: stabilo baris & frasa pada catatan teks/tabel, mengubah warna potongan lafaz Arab / hukum tajwid di kartu Al-Qur\'an (quran_ayah), menyorot node pada skema (draw_schema), menyorot irisan/batang pada grafik (draw_chart), atau menunjuk bagian gambar diagram.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        targetId: { type: Type.STRING, description: 'ID elemen papan yang ingin disorot (mis. "note-1", "tbl-1", "schema-1", "chart-1", "quran-1", atau "diag-1").' },
        label: { type: Type.STRING, description: 'Label singkat yang tampil di sorotan (mis. "Akad Murabahah", "Istri 1/8", "Mad Wajib Muttasil").' },
        matchText: { type: Type.STRING, description: 'Kata kunci/frasa persis pada baris teks, sel tabel, node skema, label grafik, ATAU potongan lafaz Arab/hukum tajwid pada quran_ayah — bagian tersebut akan langsung menyala presisi!' },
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
    name: 'control_camera',
    description:
      'Mengontrol fokus dan zoom kamera papan tulis secara langsung saat menerangkan: arahkan kamera ke kartu tertentu yang sedang dibahas ulang (focus_item) atau zoom-out untuk menampilkan gambaran utuh seluruh papan tulis saat merangkum (fit_all).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        mode: {
          type: Type.STRING,
          enum: ['focus_item', 'fit_all'],
          description:
            '"focus_item" untuk menggeser & memfokuskan kamera ke satu elemen tertentu di papan; "fit_all" untuk zoom-out menampilkan seluruh isi papan sekaligus (cocok saat rangkuman/overview).',
        },
        targetId: {
          type: Type.STRING,
          description:
            'ID elemen papan yang ingin difokuskan (wajib jika mode="focus_item", mis. "quran-1", "tbl-1", "schema-1", "dalil-1", "note-2").',
        },
        zoom: {
          type: Type.NUMBER,
          description:
            'Tingkat zoom opsional untuk mode="focus_item" (rentang 0.7 hingga 1.4; kosongkan agar sistem memilih zoom ideal otomatis).',
        },
        reason: {
          type: Type.STRING,
          description: 'Catatan singkat tujuan perpindahan kamera (opsional).',
        },
      },
      required: ['mode'],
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
