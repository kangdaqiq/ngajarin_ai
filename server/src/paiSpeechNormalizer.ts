/**
 * Narrator-only speech normalizer for Indonesian PAI (Pendidikan Agama Islam) abbreviations.
 *
 * Applied ONLY right before TTS synthesis (never mutating whiteboard text!) so Kak Arin
 * pronounces classic Islamic abbreviations naturally, fluently, and respectfully:
 *   - QS. Al-Ma'idah: 48    -> Qur'an Surah Al-Ma'idah ayat 48
 *   - Allah SWT             -> Allah Subhanahu Wa Ta'ala
 *   - Nabi Muhammad SAW     -> Nabi Muhammad Sallallahu Alaihi Wasallam
 *   - Nabi Ibrahim AS       -> Nabi Ibrahim Alaihis Salam
 *   - Umar bin Khattab RA   -> Umar bin Khattab Radhiyallahu Anhu
 *   - Aisyah RA             -> Aisyah Radhiyallahu Anha
 *   - HR. Bukhari           -> Hadits Riwayat Bukhari
 *   - 622 M / 2 H           -> 622 Masehi / 2 Hijriyah
 *   - SPI / SKI / ZISWAF    -> Sejarah Peradaban Islam / Sejarah Kebudayaan Islam / ...
 */

const PROPHET_OR_ANGEL_NAMES =
  '(?:Nabi|Rasul|Malaikat|Adam|Idris|Nuh|Hud|Saleh|Shalih|Ibrahim|Luth|Lut|Ismail|Ishaq|Ishak|Yaqub|Yakub|Yusuf|Ayyub|Ayub|Syuaib|Syu[\'’]aib|Musa|Harun|Zulkifli|Dzulkifli|Daud|Dawud|Sulaiman|Ilyas|Ilyasa|Yunus|Zakaria|Zakariya|Yahya|Isa|Khidir|Khidr|Jibril|Mikail|Israfil|Izrail|Munkar|Nakir|Raqib|Atid|Malik|Ridwan)';

const FEMALE_SAHABIYAH_NAMES =
  '(?:Aisyah|[\'’]Aisyah|Khadijah|Fatimah|Fathimah|Hafshah|Hafsah|Ummu\\s+Salamah|Ummu\\s+Habibah|Zainab|Asma|Sumayyah|Ruqayyah|Safiyyah|Shafiyyah|Maimunah|Saudah|Juwairiyah)';

const ULAMA_PREFIXES = '(?:Imam|Syaikh|Syekh|Syeikh|Ibnu|Al-Imam|Buya|KH\\.?|Kiai)';

/**
 * Expands PAI abbreviations & Surah:Ayah notation into smooth spoken Indonesian
 * specifically for Kak Arin's TTS narration.
 */
export function expandPaiAbbreviationsForSpeech(rawText: string): string {
  let text = rawText.replace(/\\n/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return '';

  // 1. Unicode Arabic honorific ligatures
  text = text
    .replace(/ﷺ/g, ' Sallallahu Alaihi Wasallam ')
    .replace(/ﷻ/g, " Subhanahu Wa Ta'ala ")
    .replace(/ؓ/g, ' Radhiyallahu Anhu ')
    .replace(/ؑ/g, ' Alaihis Salam ');

  // 2. Surah:Ayah colon & range notation:
  //    "QS. Al-Baqarah: 155-156" -> "Qur'an Surah Al-Baqarah ayat 155 sampai 156"
  //    "QS. Al-Ma'idah: 48"      -> "Qur'an Surah Al-Ma'idah ayat 48"
  //    "QS. 5:48"                -> "Qur'an Surah 5 ayat 48"
  text = text.replace(
    /\b(?:Q\.S\.?|QS\.?)\s+([A-Za-z][A-Za-z'’\- ]{1,28}?)\s*(?:\(\d{1,3}\))?\s*[:/]\s*(\d{1,3})\s*[-–—]\s*(\d{1,3})\b/g,
    "Qur'an Surah $1 ayat $2 sampai $3"
  );
  text = text.replace(
    /\b(?:Q\.S\.?|QS\.?)\s+([A-Za-z][A-Za-z'’\- ]{1,28}?)\s*(?:\(\d{1,3}\))?\s*[:/]\s*(\d{1,3})\b/g,
    "Qur'an Surah $1 ayat $2"
  );
  text = text.replace(
    /\b(?:Q\.S\.?|QS\.?)\s+(\d{1,3})\s*[:/]\s*(\d{1,3})\s*[-–—]\s*(\d{1,3})\b/g,
    "Qur'an Surah nomor $1 ayat $2 sampai $3"
  );
  text = text.replace(
    /\b(?:Q\.S\.?|QS\.?)\s+(\d{1,3})\s*[:/]\s*(\d{1,3})\b/g,
    "Qur'an Surah nomor $1 ayat $2"
  );

  // Standalone "Q.S." / "QS." (avoid double "Al-Qur'an Qur'an Surah")
  text = text.replace(/\b(Al-?Qur['’]?an)\s+(?:Q\.S\.?|QS\.?)\s+/gi, '$1 Surah ');
  text = text.replace(/\bQ\.S\.?(?=\s|$)/gi, "Qur'an Surah");
  text = text.replace(/\bQS\.?(?=\s+[A-Z0-9])/g, "Qur'an Surah");

  // Remaining "Surah Al-Ma'idah: 48-50" or "(Al-Ma'idah: 48)" colon ayah references
  text = text.replace(
    /\b((?:Surah|Surat)\s+[A-Za-z][A-Za-z'’\- ]{1,24}?)\s*:\s*(\d{1,3})\s*[-–—]\s*(\d{1,3})\b/gi,
    '$1 ayat $2 sampai $3'
  );
  text = text.replace(
    /\b((?:Surah|Surat)\s+[A-Za-z][A-Za-z'’\- ]{1,24}?)\s*:\s*(\d{1,3})\b/gi,
    '$1 ayat $2'
  );
  text = text.replace(
    /\b(Al-[A-Za-z'’\-]{2,20}|An-[A-Za-z'’\-]{2,20}|As-[A-Za-z'’\-]{2,20}|At-[A-Za-z'’\-]{2,20}|Az-[A-Za-z'’\-]{2,20}|Ad-[A-Za-z'’\-]{2,20}|Ar-[A-Za-z'’\-]{2,20}|Ash-[A-Za-z'’\-]{2,20}|Ali\s+Imran|Luqman|Yunus|Hud|Yusuf|Ibrahim|Maryam|Taha|Thaha|Yasin|Muhammad|Nuh)\s*:\s*(\d{1,3})\s*[-–—]\s*(\d{1,3})\b/gi,
    '$1 ayat $2 sampai $3'
  );
  text = text.replace(
    /\b(Al-[A-Za-z'’\-]{2,20}|An-[A-Za-z'’\-]{2,20}|As-[A-Za-z'’\-]{2,20}|At-[A-Za-z'’\-]{2,20}|Az-[A-Za-z'’\-]{2,20}|Ad-[A-Za-z'’\-]{2,20}|Ar-[A-Za-z'’\-]{2,20}|Ash-[A-Za-z'’\-]{2,20}|Ali\s+Imran|Luqman|Yunus|Hud|Yusuf|Ibrahim|Maryam|Taha|Thaha|Yasin|Muhammad|Nuh)\s*:\s*(\d{1,3})\b/gi,
    '$1 ayat $2'
  );

  // 3. Honorifics: SWT, SAW, AS, RA, RH, AZ, JJ
  text = text.replace(/\bS\.W\.T\.?/gi, "Subhanahu Wa Ta'ala");
  text = text.replace(/\bSWT\.?\b/g, "Subhanahu Wa Ta'ala");
  text = text.replace(/\b(Allah)\s+swt\.?\b/gi, "$1 Subhanahu Wa Ta'ala");

  text = text.replace(/\bS\.A\.W\.?/gi, 'Sallallahu Alaihi Wasallam');
  text = text.replace(/\b(?:SAW|PBUH)\.?\b/g, 'Sallallahu Alaihi Wasallam');
  text = text.replace(/\b(Muhammad|Rasulullah|Nabi)\s+saw\.?\b/gi, '$1 Sallallahu Alaihi Wasallam');

  // A.S. / AS (context-safe so "Amerika Serikat" or English "as" is never touched!)
  text = text.replace(/\b(Maryam)\s+(?:A\.S\.?|a\.s\.?|AS\.?)\b/gi, '$1 Alaihas Salam');
  text = text.replace(/\b(para\s+(?:nabi|rasul|malaikat))\s+(?:A\.S\.?|a\.s\.?|AS\.?)\b/gi, '$1 Alaihimus Salam');
  text = text.replace(
    new RegExp(`\\b(${PROPHET_OR_ANGEL_NAMES}(?:\\s+[A-Z][a-z'’]+){0,2})\\s+(?:A\\.S\\.?|a\\.s\\.?|AS\\.?)\\b`, 'g'),
    '$1 Alaihis Salam'
  );
  text = text.replace(/\bA\.S\.?(?=\s|[,.;:!?)]|$)/gi, 'Alaihis Salam');

  // R.A. / RA (gender-aware for sahabiyah vs sahabat!)
  text = text.replace(
    new RegExp(`\\b(${FEMALE_SAHABIYAH_NAMES}(?:\\s+(?:binti|bint)\\s+[A-Z][a-z'’]+){0,2})\\s+(?:R\\.A\\.?|r\\.a\\.?|RA\\.?)\\b`, 'gi'),
    '$1 Radhiyallahu Anha'
  );
  text = text.replace(/\b(para\s+sahabat)\s+(?:R\.A\.?|r\.a\.?|RA\.?)\b/gi, '$1 Radhiyallahu Anhum');
  text = text.replace(
    /\b([A-Z][a-z'’]+(?:\s+(?:bin|ibn|ibnu|Abu|Abi|Al-[A-Z][a-z'’]+|[A-Z][a-z'’]+)){0,3})\s+(?:R\.A\.?|RA\.?)\b/g,
    '$1 Radhiyallahu Anhu'
  );
  text = text.replace(/\bR\.A\.?(?=\s|[,.;:!?)]|$)/gi, 'Radhiyallahu Anhu');

  // RH / Rahimahullah (ulama)
  text = text.replace(
    new RegExp(`\\b(${ULAMA_PREFIXES}\\s+[A-Z][A-Za-z'’\\-]+(?:\\s+[A-Z][A-Za-z'’\\-]+){0,2})\\s+(?:R\\.H\\.?|r\\.h\\.?|RH\\.?|rh\\.)\\b`, 'g'),
    '$1 Rahimahullah'
  );
  text = text.replace(/\b(Allah)\s+(?:A\.Z\.?|AZ)\b/g, '$1 Azza Wa Jalla');
  text = text.replace(/\b(Allah)\s+(?:J\.J\.?|JJ)\b/g, '$1 Jalla Jalaluhu');

  // 4. Hadits Riwayat (HR. / H.R.)
  text = text.replace(/\b(?:H\.R\.?|HR\.?)\s+([A-Z])/g, 'Hadits Riwayat $1');
  text = text.replace(/\bH\.R\.?(?=\s|$)/gi, 'Hadits Riwayat');

  // 5. Hijriyah / Masehi / Sebelum Masehi years (strictly uppercase H/M after year digits!)
  text = text.replace(/\b(\d{1,4})\s*SM\.?(?=\s|[,.;:!?)]|$)/g, '$1 Sebelum Masehi');
  text = text.replace(/\b(\d{1,4})\s*H\.?(?=\s|[,.;:!?)]|$)/g, '$1 Hijriyah');
  text = text.replace(/\b(\d{2,4})\s*M\.?(?=\s|[,.;:!?)]|$)/g, '$1 Masehi');

  // 6. Common PAI / Islamic institution & curriculum acronyms (strictly uppercase)
  text = text
    .replace(/\bPAI\b/g, 'Pendidikan Agama Islam')
    .replace(/\bSPI\b/g, 'Sejarah Peradaban Islam')
    .replace(/\bSKI\b/g, 'Sejarah Kebudayaan Islam')
    .replace(/\bZISWAF\b/g, 'Zakat, Infak, Sedekah, dan Wakaf')
    .replace(/\bZIS\b/g, 'Zakat, Infak, dan Sedekah')
    .replace(/\bBMT\b/g, 'Baitul Maal wat Tamwil')
    .replace(/\bKHI\b/g, 'Kompilasi Hukum Islam')
    .replace(/\bLAZ\b/g, 'Lembaga Amil Zakat')
    .replace(/\bDSN-MUI\b/g, 'Dewan Syariah Nasional MUI');

  // 7. Common Indonesian shorthand that sounds awkward if read literally by TTS
  text = text
    .replace(/\bdll\.?(?=\s|[,.;:!?)]|$)/gi, 'dan lain-lain')
    .replace(/\bdst\.?(?=\s|[,.;:!?)]|$)/gi, 'dan seterusnya')
    .replace(/\bdsb\.?(?=\s|[,.;:!?)]|$)/gi, 'dan sebagainya')
    .replace(/\bs\.d\.?(?=\s)/gi, 'sampai dengan')
    .replace(/\bmis\.\s+/gi, 'misalnya ');

  // Clean up duplicate "Qur'an Qur'an" / "Al-Qur'an Qur'an" and spacing artifacts
  return text
    .replace(/\b(Al-?Qur['’]?an)\s+Qur['’]?an\b/gi, '$1')
    .replace(/\b(Qur['’]?an)\s+Qur['’]?an\b/gi, '$1')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}
