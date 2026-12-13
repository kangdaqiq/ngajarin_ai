export interface SessionTurnEntry {
  role: 'student' | 'tutor';
  kind: 'lesson' | 'socratic' | 'qa' | 'choice';
  text: string;
}

export interface StudentProfileSnapshot {
  masteredConcepts: string[];
  weakConcepts: string[];
  showsCriticalThinking?: boolean;
}

export interface ActiveChoiceOptionSummary {
  index: number;
  label: string;
  nextPrompt: string;
}

export interface SessionContextPayload {
  boardSummary: string[];
  conversationHistory: SessionTurnEntry[];
  studentProfile?: StudentProfileSnapshot;
  activeChoiceOptions?: ActiveChoiceOptionSummary[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clampText(text: unknown, maxLen: number): string {
  if (typeof text !== 'string') return '';
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 3)}...` : clean;
}

export function sanitizeSessionContext(raw: unknown): SessionContextPayload | undefined {
  if (!isRecord(raw)) return undefined;

  const boardSummary = Array.isArray(raw.boardSummary)
    ? raw.boardSummary
        .map((s) => clampText(s, 180))
        .filter(Boolean)
        .slice(-14)
    : [];

  const conversationHistory: SessionTurnEntry[] = [];
  if (Array.isArray(raw.conversationHistory)) {
    for (const item of raw.conversationHistory.slice(-12)) {
      if (!isRecord(item)) continue;
      const role = item.role === 'student' || item.role === 'tutor' ? item.role : null;
      const kind =
        item.kind === 'lesson' ||
        item.kind === 'socratic' ||
        item.kind === 'qa' ||
        item.kind === 'choice'
          ? item.kind
          : 'qa';
      const text = clampText(item.text, 240);
      if (role && text) {
        conversationHistory.push({ role, kind, text });
      }
    }
  }

  let studentProfile: StudentProfileSnapshot | undefined;
  if (isRecord(raw.studentProfile)) {
    const masteredConcepts = Array.isArray(raw.studentProfile.masteredConcepts)
      ? raw.studentProfile.masteredConcepts
          .map((s) => clampText(s, 120))
          .filter(Boolean)
          .slice(-8)
      : [];
    const weakConcepts = Array.isArray(raw.studentProfile.weakConcepts)
      ? raw.studentProfile.weakConcepts
          .map((s) => clampText(s, 120))
          .filter(Boolean)
          .slice(-6)
      : [];
    const showsCriticalThinking = raw.studentProfile.showsCriticalThinking === true;
    if (masteredConcepts.length > 0 || weakConcepts.length > 0 || showsCriticalThinking) {
      studentProfile = {
        masteredConcepts,
        weakConcepts,
        showsCriticalThinking,
      };
    }
  }

  const activeChoiceOptions: ActiveChoiceOptionSummary[] = [];
  if (Array.isArray(raw.activeChoiceOptions)) {
    raw.activeChoiceOptions.slice(0, 6).forEach((item, idx) => {
      if (!isRecord(item)) return;
      const label = clampText(item.label, 120);
      const nextPrompt = clampText(item.nextPrompt, 220);
      if (label) {
        activeChoiceOptions.push({
          index: typeof item.index === 'number' && Number.isFinite(item.index) ? item.index : idx,
          label,
          nextPrompt,
        });
      }
    });
  }

  if (
    boardSummary.length === 0 &&
    conversationHistory.length === 0 &&
    !studentProfile &&
    activeChoiceOptions.length === 0
  ) {
    return undefined;
  }

  return {
    boardSummary,
    conversationHistory,
    studentProfile,
    activeChoiceOptions: activeChoiceOptions.length > 0 ? activeChoiceOptions : undefined,
  };
}

export function formatSessionContextForPrompt(ctx?: SessionContextPayload): string {
  if (!ctx) return '';

  const sections: string[] = [];

  if (ctx.boardSummary.length > 0) {
    sections.push(
      `Ringkasan materi yang SUDAH tampil di papan tulis saat ini:\n${ctx.boardSummary
        .map((item) => `- ${item}`)
        .join('\n')}`
    );
  }

  if (ctx.conversationHistory.length > 0) {
    sections.push(
      `Riwayat percakapan terakhir di sesi ini (urutan kronologis):\n${ctx.conversationHistory
        .map((t) => `- [${t.role === 'student' ? 'Siswa' : 'Tutor'} | ${t.kind}] ${t.text}`)
        .join('\n')}`
    );
  }

  if (ctx.studentProfile) {
    const profileLines: string[] = [];
    if (ctx.studentProfile.masteredConcepts.length > 0) {
      profileLines.push(`Konsep sudah dikuasai: ${ctx.studentProfile.masteredConcepts.join('; ')}`);
    }
    if (ctx.studentProfile.weakConcepts.length > 0) {
      profileLines.push(
        `Konsep perlu penguatan: ${ctx.studentProfile.weakConcepts.join('; ')}`
      );
    }
    if (ctx.studentProfile.showsCriticalThinking) {
      profileLines.push(
        'Gaya belajar siswa: KRITIS & ANALITIS (suka diskusi bernuansa/dalil/perbandingan, hindari penjelasan yang terlalu kekanak-kanakan atau mengulang dasar yang sudah dipahami).'
      );
    }
    if (profileLines.length > 0) {
      sections.push(`Profil pemahaman siswa sesi ini:\n${profileLines.map((l) => `- ${l}`).join('\n')}`);
    }
  }

  if (ctx.activeChoiceOptions && ctx.activeChoiceOptions.length > 0) {
    sections.push(
      `Kartu pilihan lanjutan yang SEDANG TAMPIL di layar saat ini:\n${ctx.activeChoiceOptions
        .map((opt) => `  [${opt.index}] "${opt.label}" (prompt: ${opt.nextPrompt})`)
        .join('\n')}`
    );
  }

  return sections.length > 0 ? `\n\n--- MEMORI SESI KELAS ---\n${sections.join('\n\n')}\n--- AKHIR MEMORI SESI ---` : '';
}
