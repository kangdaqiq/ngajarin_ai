import { useRef, useState, type FormEvent } from 'react';
import { Eye, Lightbulb, Loader2, Send } from 'lucide-react';
import type { SocraticCardCanvasItem } from '../types/lesson';

interface ChatInputBarProps {
  isLoading: boolean;
  isLiveConnected: boolean;
  showSuggestions: boolean;
  activeSocraticCard: SocraticCardCanvasItem | null;
  onSubmitPrompt: (prompt: string) => void;
  onAskFollowUp: (question: string) => void;
  onSubmitSocraticAnswer: (cardId: string, answer: string) => void;
  onRevealSocraticHint: (cardId: string) => void;
  onRevealSocraticAndContinue: (cardId: string) => void;
}

type PaiElementId = 'quran' | 'akidah' | 'akhlak' | 'fikih' | 'spi';

const PAI_ELEMENTS: ReadonlyArray<{
  id: PaiElementId;
  label: string;
  topics: ReadonlyArray<{ label: string; prompt: string }>;
}> = [
    {
      id: 'quran',
      label: "Al-Qur'an & Tajwid",
      topics: [
        {
          label: "Tajwid & Makna Al-Ma'idah: 48",
          prompt:
            "Jelaskan makna kandungan, mufrodat, dan hukum tajwid QS. Al-Ma'idah ayat 48 tentang Fastabiqul Khairat untuk tingkat SMA",
        },
        {
          label: 'Berpikir Kritis (Ali Imran: 190–191)',
          prompt:
            'Jelaskan kandungan ayat, mufrodat, dan hukum tajwid QS. Ali Imran ayat 190-191 tentang berpikir kritis dan Ulul Albab untuk SMA',
        },
        {
          label: 'Hukum Tajwid Surat Al-Ikhlas',
          prompt:
            'Jelaskan makna tauhid dan bedah hukum tajwid (Qalqalah, Alif Lam, Mad, Idgham) pada Surat Al-Ikhlas ayat 1-4 untuk SMA',
        },
      ],
    },
    {
      id: 'akidah',
      label: 'Akidah',
      topics: [
        {
          label: "Syu'abul Iman (Cabang Iman)",
          prompt:
            "Jelaskan hakikat Syu'abul Iman (cabang-cabang iman) beserta 3 dimensinya (hati, lisan, perbuatan) untuk PAI SMA",
        },
        {
          label: 'Qadha, Qadar & Ikhtiar',
          prompt:
            'Jelaskan perbedaan Qadha dan Qadar, takdir Muallaq vs Mubram, serta kaitan ikhtiar dan tawakal untuk PAI SMA',
        },
        {
          label: 'Iman kepada Hari Akhir',
          prompt:
            'Jelaskan konsep Iman kepada Hari Akhir, tahapan peristiwa setelah kiamat, dan hikmahnya bagi perilaku pelajar SMA',
        },
      ],
    },
    {
      id: 'akhlak',
      label: 'Akhlak',
      topics: [
        {
          label: 'Sabar & Ujian (Al-Baqarah: 155–156)',
          prompt:
            'Jelaskan konsep Sabar dalam menghadapi musibah dan ujian berdasarkan QS. Al-Baqarah ayat 155-156, klasifikasi sabar, dan hikmahnya untuk SMA',
        },
        {
          label: 'Adab Medsos & Tabayyun',
          prompt:
            'Jelaskan adab bermedia sosial dalam Islam dan prinsip Tabayyun berdasarkan QS. Al-Hujurat ayat 6 untuk pelajar SMA',
        },
        {
          label: "Syaja'ah (Berani Membela Kebenaran)",
          prompt:
            "Jelaskan makna Syaja'ah, pembagiannya, dan contoh penerapan keberanian moral dalam kehidupan pelajar SMA",
        },
      ],
    },
    {
      id: 'fikih',
      label: 'Fikih',
      topics: [
        {
          label: 'Fikih Shalat Lengkap',
          prompt:
            'Jelaskan materi PAI tentang shalat secara lengkap untuk SMA mencakup definisi, syarat wajib, syarat sah, dan 13 rukun shalat',
        },
        {
          label: '8 Mustahik & Hitung Zakat Mal',
          prompt:
            'Jelaskan 8 golongan penerima zakat (Mustahik) berdasarkan QS. At-Taubah ayat 60 serta simulasi cara menghitung Zakat Mal tabungan',
        },
        {
          label: 'Ilmu Waris (Mawaris) & Simulasi',
          prompt:
            'Jelaskan dasar Ilmu Waris (Mawaris) dalam Islam, pembagian ahli waris Dzawil Furudh dan Ashabah, serta 1 contoh studi kasus perhitungannya',
        },
      ],
    },
    {
      id: 'spi',
      label: 'Sejarah Islam',
      topics: [
        {
          label: 'Dakwah Makkah & Madinah',
          prompt:
            'Jelaskan substansi dan strategi dakwah Nabi Muhammad SAW periode Makkah dibandingkan dengan periode Madinah untuk PAI SMA',
        },
        {
          label: 'Kejayaan Daulah Abbasiyah',
          prompt:
            'Jelaskan faktor kemajuan peradaban dan ilmu pengetahuan Islam pada masa kejayaan Daulah Abbasiyah serta tokoh ilmuwannya',
        },
        {
          label: 'Islam Nusantara & Wali Songo',
          prompt:
            'Jelaskan teori masuknya Islam ke Nusantara dan strategi dakwah kultural Wali Songo secara damai untuk PAI SMA',
        },
      ],
    },
  ];

export function ChatInputBar({
  isLoading,
  isLiveConnected,
  showSuggestions,
  activeSocraticCard,
  onSubmitPrompt,
  onAskFollowUp,
  onSubmitSocraticAnswer,
  onRevealSocraticHint,
  onRevealSocraticAndContinue,
}: ChatInputBarProps) {
  const [input, setInput] = useState('');
  const [selectedPaiElement, setSelectedPaiElement] = useState<PaiElementId>('quran');
  const inputRef = useRef<HTMLInputElement | null>(null);
  const activePaiGroup =
    PAI_ELEMENTS.find((el) => el.id === selectedPaiElement) ?? PAI_ELEMENTS[0]!;

  const isSocraticMode = Boolean(activeSocraticCard && !activeSocraticCard.isResolved);
  const isEvaluatingSocratic = Boolean(activeSocraticCard?.isEvaluating);
  const busy = isLoading || isEvaluatingSocratic;
  const hasMoreHints = Boolean(
    activeSocraticCard && activeSocraticCard.revealedHintsCount < activeSocraticCard.hints.length
  );

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || busy) return;

    if (activeSocraticCard && !activeSocraticCard.isResolved) {
      onSubmitSocraticAnswer(activeSocraticCard.id, trimmed);
    } else {
      onAskFollowUp(trimmed);
    }
    setInput('');
  };

  return (
    <div className={`solvely-chat-dock ${isSocraticMode ? 'is-socratic-turn' : ''}`}>
      {/* 5 Elemen Kurikulum PAI SMA when canvas is empty */}
      {showSuggestions && !isLoading && (
        <div className="solvely-pai-picker">
          <div className="solvely-pai-tabs" role="tablist" aria-label="Pilih elemen PAI SMA">
            {PAI_ELEMENTS.map((el) => (
              <button
                key={el.id}
                type="button"
                role="tab"
                aria-selected={selectedPaiElement === el.id}
                className={`solvely-pai-tab ${selectedPaiElement === el.id ? 'is-active' : ''}`}
                onClick={() => setSelectedPaiElement(el.id)}
              >
                {el.label}
              </button>
            ))}
          </div>
          <div className="solvely-suggestions">
            {activePaiGroup.topics.map((topic) => (
              <button
                key={topic.label}
                type="button"
                className="solvely-suggestion-chip"
                onClick={() => onSubmitPrompt(topic.prompt)}
              >
                {topic.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Socratic Turn Quick Actions right above dock (only Petunjuk & Buka Penjelasan — no spoiler answers!) */}
      {isSocraticMode && activeSocraticCard && (
        <div className="solvely-socratic-dock-strip">
          {hasMoreHints && (
            <button
              type="button"
              className="solvely-dock-chip is-hint"
              disabled={busy}
              onClick={() => onRevealSocraticHint(activeSocraticCard.id)}
            >
              <Lightbulb size={13} />
              <span>
                Petunjuk ({activeSocraticCard.revealedHintsCount}/{activeSocraticCard.hints.length})
              </span>
            </button>
          )}

          <button
            type="button"
            className="solvely-dock-chip is-reveal"
            disabled={busy}
            onClick={() => onRevealSocraticAndContinue(activeSocraticCard.id)}
          >
            <Eye size={13} />
            <span>Buka Penjelasan</span>
          </button>
        </div>
      )}

      <div className={`solvely-unified-dock ${isSocraticMode ? 'is-socratic-turn' : ''}`}>
        <form className="solvely-chat-form" onSubmit={handleSubmit}>
          <input
            ref={inputRef}
            type="text"
            className="solvely-chat-input"
            placeholder={
              isSocraticMode
                ? 'Jawab Uji Logika dengan pendapatmu lewat suara atau ketik di sini…'
                : isLiveConnected
                  ? 'Ketik pesan atau bicara langsung ke Kak Arin…'
                  : 'Ketik topik pelajaran untuk mulai ngobrol'
            }
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={busy}
          />

          <button
            type="submit"
            className={`solvely-send-btn ${isSocraticMode ? 'is-socratic' : ''}`}
            disabled={busy || !input.trim()}
            title={
              isSocraticMode
                ? 'Kirim jawaban penalaranmu'
                : isLiveConnected
                  ? 'Kirim pesan teks ke Kak Arin'
                  : 'Mulai sesi belajar'
            }
          >
            {busy ? (
              <>
                <Loader2 size={16} className="solvely-spin" />
                <span>{isEvaluatingSocratic ? 'Menyimak…' : 'Menghubungkan…'}</span>
              </>
            ) : isSocraticMode ? (
              <>
                <Send size={15} />
                <span>Jawab</span>
              </>
            ) : (
              <>
                <Send size={15} />
                <span>{isLiveConnected ? 'Kirim' : 'Mulai'}</span>
              </>
            )}
          </button>
        </form>
      </div>
    </div>
  );
}
