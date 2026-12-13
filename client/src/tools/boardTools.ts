export type BoardColor =
  | 'black'
  | 'grey'
  | 'light-violet'
  | 'violet'
  | 'blue'
  | 'light-blue'
  | 'yellow'
  | 'orange'
  | 'green'
  | 'light-green'
  | 'light-red'
  | 'red';

export type BoardSize = 's' | 'm' | 'l' | 'xl';

export type BoardShapeKind = 'rectangle' | 'ellipse' | 'diamond' | 'cloud' | 'hexagon';

export interface IllustrationAnchor {
  partKey: string;
  label: string;
  rx: number;
  ry: number;
  suggestedSide: 'left' | 'right';
}

export type BoardFont = 'sans' | 'serif' | 'mono' | 'draw';

export interface WriteBoardPointArgs {
  id: string;
  text: string;
  x: number;
  y: number;
  color?: BoardColor;
  size?: BoardSize;
  font?: BoardFont;
  maxWidth?: number;
}

export interface WriteMathFormulaArgs {
  id: string;
  latex: string;
  title?: string;
  caption?: string;
  x?: number;
  y?: number;
  color?: BoardColor;
}

export interface DrawShapeNodeArgs {
  id: string;
  label: string;
  shape?: BoardShapeKind;
  x: number;
  y: number;
  width?: number;
  height?: number;
  color?: BoardColor;
  fill?: 'none' | 'semi' | 'solid';
}

export interface DrawArrowArgs {
  id: string;
  fromId: string;
  toId: string;
  label?: string;
  color?: BoardColor;
  bend?: number;
}

export interface HighlightFocusArgs {
  elementIds: string[];
  padding?: number;
  select?: boolean;
}

export interface ClearBoardArgs {
  confirm?: boolean;
}

export interface GenerateIllustrationArgs {
  id: string;
  topic: string;
  visualDescription: string;
  partsToHighlight?: string[];
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}

export interface AnnotatePartArgs {
  id: string;
  imageId: string;
  partKey?: string;
  rx?: number;
  ry?: number;
  label: string;
  note?: string;
  side?: 'left' | 'right';
  color?: BoardColor;
  showRing?: boolean;
}

export interface SketchPoint {
  x: number;
  y: number;
}

export interface DrawSketchArgs {
  id: string;
  mode: 'freehand' | 'circle_spot' | 'underline';
  imageId?: string;
  targetId?: string;
  partKey?: string;
  rx?: number;
  ry?: number;
  radius?: number;
  points?: SketchPoint[];
  normalizedToImage?: boolean;
  color?: BoardColor;
  size?: BoardSize;
}

export type BoardToolName =
  | 'generate_illustration'
  | 'annotate_part'
  | 'draw_sketch'
  | 'write_math_formula'
  | 'write_board_point'
  | 'draw_shape_node'
  | 'draw_arrow'
  | 'highlight_focus'
  | 'clear_board';

export interface BoardToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface BoardToolExecutionResult {
  success: boolean;
  message: string;
  elementId?: string;
  elementIds?: string[];
  anchors?: IllustrationAnchor[];
  error?: string;
}

export interface JsonSchemaProperty {
  type: 'STRING' | 'NUMBER' | 'INTEGER' | 'BOOLEAN' | 'ARRAY' | 'OBJECT';
  description?: string;
  enum?: readonly string[];
  items?: JsonSchemaProperty;
  properties?: Record<string, JsonSchemaProperty>;
  required?: readonly string[];
}

export interface GeminiFunctionDeclaration {
  name: BoardToolName;
  description: string;
  parameters: {
    type: 'OBJECT';
    properties: Record<string, JsonSchemaProperty>;
    required?: readonly string[];
  };
}

const BOARD_COLORS: readonly BoardColor[] = [
  'black',
  'grey',
  'light-violet',
  'violet',
  'blue',
  'light-blue',
  'yellow',
  'orange',
  'green',
  'light-green',
  'light-red',
  'red',
];

const BOARD_SIZES: readonly BoardSize[] = ['s', 'm', 'l', 'xl'];

const BOARD_SHAPES: readonly BoardShapeKind[] = [
  'rectangle',
  'ellipse',
  'diamond',
  'cloud',
  'hexagon',
];

export const BOARD_TOOL_DECLARATIONS: readonly GeminiFunctionDeclaration[] = [
  {
    name: 'generate_illustration',
    description:
      'Membuat dan menampilkan gambar ilustrasi diagram ilmiah/edukatif berkualitas buku teks (seperti DNA double helix, nukleus/sel, jantung, atom, daun fotosintesis, rangkaian listrik, dll.) ke papan tulis beserta daftar koordinat anchor tiap bagian agar bisa dijelaskan satu per satu dengan annotate_part dan draw_sketch.',
    parameters: {
      type: 'OBJECT',
      properties: {
        id: {
          type: 'STRING',
          description: 'ID unik string untuk gambar ilustrasi ini (contoh: "img-dna", "img-nucleus").',
        },
        topic: {
          type: 'STRING',
          description: 'Judul singkat topik ilustrasi (contoh: "Struktur DNA Double Helix").',
        },
        visualDescription: {
          type: 'STRING',
          description:
            'Deskripsi visual mendetail tentang bentuk, warna, susunan bagian yang harus digambar (misalnya: "Dua untai tulang punggung gula-fosfat antiparalel biru dan hijau saling melilit, dihubungkan pasangan basa A-T dan G-C warna kontras, terlihat major groove dan minor groove").',
        },
        partsToHighlight: {
          type: 'ARRAY',
          description:
            'Daftar 4-6 nama bagian utama pada gambar yang ingin dijelaskan satu per satu nanti.',
          items: { type: 'STRING' },
        },
        x: {
          type: 'NUMBER',
          description: 'Koordinat X kiri-atas gambar (default 340 agar kiri & kanan lega untuk callout).',
        },
        y: {
          type: 'NUMBER',
          description: 'Koordinat Y kiri-atas gambar (default 120).',
        },
        width: {
          type: 'NUMBER',
          description: 'Lebar gambar dalam piksel (default 520).',
        },
        height: {
          type: 'NUMBER',
          description: 'Tinggi gambar dalam piksel (default 520).',
        },
      },
      required: ['id', 'topic', 'visualDescription', 'partsToHighlight'],
    },
  },
  {
    name: 'annotate_part',
    description:
      'Menandai satu bagian spesifik pada gambar ilustrasi (imageId) dengan lingkaran sorotan, panah penunjuk rapi, dan kartu label + penjelasan singkat di sisi kiri atau kanan gambar tanpa saling bertumpuk. Cocok untuk menjelaskan tiap bagian gambar secara bertahap.',
    parameters: {
      type: 'OBJECT',
      properties: {
        id: {
          type: 'STRING',
          description: 'ID unik string untuk anotasi ini (contoh: "callout-backbone", "callout-nucleolus").',
        },
        imageId: {
          type: 'STRING',
          description: 'ID gambar target yang sudah ada di papan tulis (dari generate_illustration atau gambar unggahan siswa).',
        },
        partKey: {
          type: 'STRING',
          description:
            'Nama partKey dari daftar anchors yang dikembalikan generate_illustration (opsional jika rx & ry diisi langsung).',
        },
        rx: {
          type: 'NUMBER',
          description: 'Koordinat X relatif di dalam gambar (0.0 kiri sampai 1.0 kanan). Opsional jika partKey cocok dengan anchor.',
        },
        ry: {
          type: 'NUMBER',
          description: 'Koordinat Y relatif di dalam gambar (0.0 atas sampai 1.0 bawah). Opsional jika partKey cocok dengan anchor.',
        },
        label: {
          type: 'STRING',
          description: 'Judul singkat bagian yang dijelaskan (contoh: "Tulang Punggung Gula-Fosfat").',
        },
        note: {
          type: 'STRING',
          description: 'Penjelasan ringkas 1 kalimat tentang fungsi bagian tersebut.',
        },
        side: {
          type: 'STRING',
          description: 'Sisi penempatan kartu label di luar gambar: "left" atau "right".',
          enum: ['left', 'right'],
        },
        color: {
          type: 'STRING',
          description: 'Warna aksen sorotan dan panah.',
          enum: BOARD_COLORS,
        },
        showRing: {
          type: 'BOOLEAN',
          description: 'Jika true (default), tampilkan lingkaran sorotan putus-putus pada titik bagian di gambar.',
        },
      },
      required: ['id', 'imageId', 'label'],
    },
  },
  {
    name: 'draw_sketch',
    description:
      'Menggambar coretan/sketsa tangan asli (freehand spidol) di papan tulis: bisa melingkari titik tertentu di gambar (circle_spot), menggarisbawahi elemen (underline), atau menggambar kurva/sketsa bebas dari titik-titik (freehand).',
    parameters: {
      type: 'OBJECT',
      properties: {
        id: {
          type: 'STRING',
          description: 'ID unik string untuk sketsa ini (contoh: "sketch-circle-at", "sketch-wave").',
        },
        mode: {
          type: 'STRING',
          description:
            '"circle_spot" untuk melingkari bagian gambar/elemen dengan spidol tangan, "underline" untuk menggarisbawahi elemen, atau "freehand" untuk menggambar kurva bebas dari daftar points.',
          enum: ['freehand', 'circle_spot', 'underline'],
        },
        imageId: {
          type: 'STRING',
          description: 'ID gambar jika ingin melingkari titik (partKey atau rx/ry) atau menggambar di atas gambar.',
        },
        targetId: {
          type: 'STRING',
          description: 'ID elemen papan tulis jika ingin melingkari atau menggarisbawahi elemen tertentu.',
        },
        partKey: {
          type: 'STRING',
          description: 'Nama partKey dari anchors gambar (untuk mode circle_spot pada imageId).',
        },
        rx: {
          type: 'NUMBER',
          description: 'Koordinat X relatif 0..1 pada imageId (untuk mode circle_spot).',
        },
        ry: {
          type: 'NUMBER',
          description: 'Koordinat Y relatif 0..1 pada imageId (untuk mode circle_spot).',
        },
        radius: {
          type: 'NUMBER',
          description: 'Radius lingkaran sketsa dalam piksel untuk mode circle_spot (default 44).',
        },
        points: {
          type: 'ARRAY',
          description:
            'Daftar titik {x, y} untuk mode "freehand" (minimal 2 titik). Jika normalizedToImage=true dan imageId diisi, x dan y bernilai 0..1 relatif terhadap gambar.',
          items: {
            type: 'OBJECT',
            properties: {
              x: { type: 'NUMBER' },
              y: { type: 'NUMBER' },
            },
            required: ['x', 'y'],
          },
        },
        normalizedToImage: {
          type: 'BOOLEAN',
          description: 'Set true jika points pada mode freehand menggunakan koordinat relatif 0..1 terhadap imageId.',
        },
        color: {
          type: 'STRING',
          description: 'Warna spidol sketsa (default "red" agar kontras).',
          enum: BOARD_COLORS,
        },
        size: {
          type: 'STRING',
          description: 'Ketebalan spidol sketsa.',
          enum: BOARD_SIZES,
        },
      },
      required: ['id', 'mode'],
    },
  },
  {
    name: 'write_math_formula',
    description:
      'Merender rumus matematika, matriks, pecahan, akar, integral, sistem persamaan, atau langkah perhitungan aljabar dalam format LaTeX asli menjadi kartu vektor tajam berkualitas buku teks di papan tulis. WAJIB gunakan tool ini untuk matriks (\\begin{bmatrix}...\\end{bmatrix}), pecahan (\\frac{}{}), dan rumus matematika!',
    parameters: {
      type: 'OBJECT',
      properties: {
        id: {
          type: 'STRING',
          description: 'ID unik string untuk kartu rumus ini (contoh: "math-matrix-a", "math-rumus-abc").',
        },
        latex: {
          type: 'STRING',
          description:
            'Ekspresi LaTeX murni tanpa tanda $$. Contoh matriks: "A = \\\\begin{bmatrix} a_{11} & a_{12} & a_{13} \\\\\\\\ a_{21} & a_{22} & a_{23} \\\\end{bmatrix}" atau rumus: "x = \\\\frac{-b \\\\pm \\\\sqrt{b^2 - 4ac}}{2a}".',
        },
        title: {
          type: 'STRING',
          description: 'Judul singkat di bagian atas kartu rumus (contoh: "Contoh Matriks Ordo 2 × 3").',
        },
        caption: {
          type: 'STRING',
          description: 'Keterangan singkat di bagian bawah kartu rumus (contoh: "2 baris (horizontal) dan 3 kolom (vertikal)").',
        },
        x: {
          type: 'NUMBER',
          description: 'Koordinat horizontal X kiri-atas kartu rumus (default 100).',
        },
        y: {
          type: 'NUMBER',
          description: 'Koordinat vertikal Y kiri-atas kartu rumus (default 260).',
        },
        color: {
          type: 'STRING',
          description: 'Warna aksen bingkai kartu rumus (default "blue").',
          enum: BOARD_COLORS,
        },
      },
      required: ['id', 'latex'],
    },
  },
  {
    name: 'write_board_point',
    description:
      'Menulis teks, judul, definisi, daftar poin, atau catatan terformat pada papan tulis di koordinat (x, y). Mendukung Markdown penuh: **tebal**, *miring*, ==sorotan==, `kode`, daftar bullet (- item), daftar bernomor (1. item), heading (## Judul), dan baris baru nyata. (Untuk matriks/rumus matematika kompleks, gunakan write_math_formula!).',
    parameters: {
      type: 'OBJECT',
      properties: {
        id: {
          type: 'STRING',
          description:
            'ID unik berbentuk string untuk elemen teks ini (contoh: "title-1", "def-matriks").',
        },
        text: {
          type: 'STRING',
          description:
            'Isi teks terformat Markdown. Gunakan baris baru untuk memisahkan judul/poin dan tanda **tebal** untuk istilah penting.',
        },
        x: {
          type: 'NUMBER',
          description: 'Koordinat horizontal X di kanvas (dalam piksel, misalnya 100).',
        },
        y: {
          type: 'NUMBER',
          description: 'Koordinat vertikal Y di kanvas (dalam piksel, misalnya 60).',
        },
        color: {
          type: 'STRING',
          description: 'Warna teks pada papan tulis.',
          enum: BOARD_COLORS,
        },
        size: {
          type: 'STRING',
          description: 'Ukuran teks: "s" (kecil), "m" (sedang/default), "l" (besar), "xl" (judul utama).',
          enum: BOARD_SIZES,
        },
        font: {
          type: 'STRING',
          description: 'Jenis huruf: "sans" (default), "serif", "mono" (untuk kode/tabel), atau "draw" (tulisan tangan).',
          enum: ['sans', 'serif', 'mono', 'draw'],
        },
        maxWidth: {
          type: 'NUMBER',
          description: 'Lebar maksimum bungkus teks dalam piksel (misal 560) agar paragraf terlipat rapi.',
        },
      },
      required: ['id', 'text', 'x', 'y'],
    },
  },
  {
    name: 'draw_shape_node',
    description:
      'Menggambar node berbentuk geometri (kotak, lingkaran/elips, belah ketupat, awan, atau heksagon) dengan label di dalamnya. Gunakan khusus untuk flowchart, langkah proses, atau peta konsep (untuk struktur fisik/biologi/anatomi, gunakan generate_illustration!).',
    parameters: {
      type: 'OBJECT',
      properties: {
        id: {
          type: 'STRING',
          description:
            'ID unik string untuk node ini (contoh: "node-input", "node-step-1"). Akan dipakai oleh draw_arrow dan highlight_focus.',
        },
        label: {
          type: 'STRING',
          description: 'Teks label singkat di dalam bentuk.',
        },
        shape: {
          type: 'STRING',
          description: 'Jenis bentuk geometri node. Default: "rectangle".',
          enum: BOARD_SHAPES,
        },
        x: {
          type: 'NUMBER',
          description: 'Koordinat horizontal X kiri-atas node (dalam piksel).',
        },
        y: {
          type: 'NUMBER',
          description: 'Koordinat vertikal Y kiri-atas node (dalam piksel).',
        },
        width: {
          type: 'NUMBER',
          description: 'Lebar node dalam piksel (default 220).',
        },
        height: {
          type: 'NUMBER',
          description: 'Tinggi node dalam piksel (default 110).',
        },
        color: {
          type: 'STRING',
          description: 'Warna garis dan aksen node.',
          enum: BOARD_COLORS,
        },
        fill: {
          type: 'STRING',
          description: 'Gaya isi bentuk: "none", "semi" (default, transparan rapi), atau "solid".',
          enum: ['none', 'semi', 'solid'],
        },
      },
      required: ['id', 'label', 'x', 'y'],
    },
  },
  {
    name: 'draw_arrow',
    description:
      'Menggambar panah penghubung dari satu elemen (fromId) ke elemen lain (toId) yang sudah ada di papan tulis. Gunakan bend jika panah perlu melengkung agar tidak menabrak kotak lain.',
    parameters: {
      type: 'OBJECT',
      properties: {
        id: {
          type: 'STRING',
          description: 'ID unik string untuk panah ini (contoh: "arrow-1").',
        },
        fromId: {
          type: 'STRING',
          description: 'ID elemen asal yang sudah dibuat sebelumnya.',
        },
        toId: {
          type: 'STRING',
          description: 'ID elemen tujuan yang sudah dibuat sebelumnya.',
        },
        label: {
          type: 'STRING',
          description: 'Label opsional di tengah panah (contoh: "menghasilkan", "ya", "proses").',
        },
        color: {
          type: 'STRING',
          description: 'Warna panah.',
          enum: BOARD_COLORS,
        },
        bend: {
          type: 'NUMBER',
          description: 'Kelengkungan panah dalam piksel (0 = lurus, positif/negatif = melengkung melewati rintangan).',
        },
      },
      required: ['id', 'fromId', 'toId'],
    },
  },
  {
    name: 'highlight_focus',
    description:
      'Mengarahkan dan melakukan zoom kamera papan tulis secara halus ke satu atau beberapa elemen berdasarkan ID-nya agar siswa fokus pada bagian yang sedang dijelaskan.',
    parameters: {
      type: 'OBJECT',
      properties: {
        elementIds: {
          type: 'ARRAY',
          description: 'Daftar ID elemen yang ingin disorot dan difokuskan oleh kamera.',
          items: {
            type: 'STRING',
          },
        },
        padding: {
          type: 'NUMBER',
          description: 'Ruang kosong (padding) di sekeliling area fokus dalam piksel (default 140).',
        },
        select: {
          type: 'BOOLEAN',
          description: 'Jika true, elemen tersebut juga ditandai/dipilih (default false untuk gambar agar bingkai seleksi tidak mengganggu).',
        },
      },
      required: ['elementIds'],
    },
  },
  {
    name: 'clear_board',
    description:
      'Menghapus seluruh elemen di papan tulis dan mereset pemetaan ID. Gunakan hanya ketika berpindah ke topik baru atau saat diminta siswa.',
    parameters: {
      type: 'OBJECT',
      properties: {
        confirm: {
          type: 'BOOLEAN',
          description: 'Set true untuk mengonfirmasi pembersihan papan tulis.',
        },
      },
    },
  },
];
