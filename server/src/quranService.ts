import fs from 'node:fs/promises';
import path from 'node:path';

export interface QuranQariOption {
  id: string;
  name: string;
}

export const QURAN_QARI_OPTIONS: readonly QuranQariOption[] = [
  { id: '05', name: 'Misyari Rasyid Al-Afasi' },
  { id: '03', name: 'Abdurrahman As-Sudais' },
  { id: '01', name: 'Abdullah Al-Juhany' },
  { id: '02', name: 'Abdul Muhsin Al-Qasim' },
  { id: '04', name: 'Ibrahim Al-Dossari' },
  { id: '06', name: 'Yasser Al-Dosari' },
] as const;

const VALID_QARI_IDS = new Set(QURAN_QARI_OPTIONS.map((q) => q.id));
const QARI_NAME_BY_ID = new Map(QURAN_QARI_OPTIONS.map((q) => [q.id, q.name]));

const EQURAN_BASE_URL = 'https://equran.id/api/v2/surat';
const QURAN_CACHE_DIR = path.resolve(process.cwd(), '.cache', 'quran');

interface EquranRawAyah {
  nomorAyat: number;
  teksArab: string;
  teksLatin: string;
  teksIndonesia: string;
  audio: Record<string, string>;
}

interface EquranRawSurahData {
  nomor: number;
  nama: string;
  namaLatin: string;
  jumlahAyat: number;
  tempatTurun?: string;
  arti: string;
  ayat: EquranRawAyah[];
}

interface EquranApiResponse {
  code: number;
  message?: string;
  data?: EquranRawSurahData;
}

export interface QuranAyahItem {
  number: number;
  arabic: string;
  latin: string;
  translation: string;
  audioUrl: string;
  audioByQari: Record<string, string>;
}

export interface QuranAyahRangeResult {
  surahNumber: number;
  surahNameArabic: string;
  surahNameLatin: string;
  surahMeaning: string;
  totalAyahs: number;
  qariId: string;
  qariName: string;
  ayahs: QuranAyahItem[];
  fromCache: boolean;
}

const surahMemoryCache = new Map<number, EquranRawSurahData>();

async function loadSurahData(surahNumber: number): Promise<{
  data: EquranRawSurahData;
  fromCache: boolean;
}> {
  const memHit = surahMemoryCache.get(surahNumber);
  if (memHit) {
    return { data: memHit, fromCache: true };
  }

  const diskPath = path.join(QURAN_CACHE_DIR, `surat-${surahNumber}.json`);
  try {
    const raw = await fs.readFile(diskPath, 'utf8');
    const parsed = JSON.parse(raw) as EquranRawSurahData;
    if (parsed && Array.isArray(parsed.ayat) && parsed.ayat.length > 0) {
      surahMemoryCache.set(surahNumber, parsed);
      return { data: parsed, fromCache: true };
    }
  } catch {
    // Disk cache miss — fetch from EQuran.id API v2
  }

  const res = await fetch(`${EQURAN_BASE_URL}/${surahNumber}`, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(10000),
  });

  if (!res.ok) {
    throw new Error(`EQuran.id API HTTP ${res.status} untuk surat ${surahNumber}.`);
  }

  const json = (await res.json()) as EquranApiResponse;
  if (json.code !== 200 || !json.data || !Array.isArray(json.data.ayat)) {
    throw new Error(json.message || `Data surat ${surahNumber} tidak ditemukan di EQuran.id.`);
  }

  surahMemoryCache.set(surahNumber, json.data);

  // Persist to disk cache best-effort
  try {
    await fs.mkdir(QURAN_CACHE_DIR, { recursive: true });
    await fs.writeFile(diskPath, JSON.stringify(json.data), 'utf8');
  } catch {
    // Non-fatal cache write error
  }

  return { data: json.data, fromCache: false };
}

export async function fetchQuranAyahRange(input: {
  surah: number;
  ayah: number;
  endAyah?: number;
  qari?: string;
}): Promise<QuranAyahRangeResult> {
  const surahNumber = Math.max(1, Math.min(114, Math.round(input.surah || 1)));
  const qariId = input.qari && VALID_QARI_IDS.has(input.qari) ? input.qari : '05';
  const qariName = QARI_NAME_BY_ID.get(qariId) || 'Misyari Rasyid Al-Afasi';

  const { data, fromCache } = await loadSurahData(surahNumber);
  const startAyah = Math.max(1, Math.min(data.jumlahAyat, Math.round(input.ayah || 1)));
  const requestedEnd =
    typeof input.endAyah === 'number' && Number.isFinite(input.endAyah)
      ? Math.round(input.endAyah)
      : startAyah;
  // Cap at 5 ayahs per whiteboard card so layout & audio duration stay comfortable
  const endAyah = Math.min(data.jumlahAyat, Math.max(startAyah, requestedEnd), startAyah + 4);

  const selected = data.ayat
    .filter((a) => a.nomorAyat >= startAyah && a.nomorAyat <= endAyah)
    .map<QuranAyahItem>((a) => {
      const audioMap: Record<string, string> = {};
      if (a.audio && typeof a.audio === 'object') {
        for (const [k, v] of Object.entries(a.audio)) {
          if (typeof v === 'string' && v.startsWith('https://')) {
            audioMap[k] = v;
          }
        }
      }
      const primaryAudio = audioMap[qariId] || audioMap['05'] || Object.values(audioMap)[0] || '';
      return {
        number: a.nomorAyat,
        arabic: (a.teksArab || '').trim(),
        latin: (a.teksLatin || '').trim(),
        translation: (a.teksIndonesia || '').trim(),
        audioUrl: primaryAudio,
        audioByQari: audioMap,
      };
    });

  if (selected.length === 0) {
    throw new Error(`Ayat ${startAyah} pada surat ${data.namaLatin} tidak ditemukan.`);
  }

  return {
    surahNumber: data.nomor,
    surahNameArabic: data.nama,
    surahNameLatin: data.namaLatin,
    surahMeaning: data.arti,
    totalAyahs: data.jumlahAyat,
    qariId,
    qariName,
    ayahs: selected,
    fromCache,
  };
}
