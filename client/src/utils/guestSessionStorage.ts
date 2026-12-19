import type { CanvasBoardItem, TeachingStyle } from '../types/lesson';

const GUEST_STORAGE_PREFIX = 'ngajarin_guest_chat:';
const GUEST_INDEX_KEY = 'ngajarin_guest_chat_index';
const MAX_GUEST_SESSIONS = 5;

export interface GuestDialogueEntry {
  role: 'student' | 'tutor';
  content: string;
}

export interface GuestBoardSnapshot {
  id: string;
  teachingStyle: TeachingStyle;
  boardItems: CanvasBoardItem[];
  recentMessages?: GuestDialogueEntry[];
  updatedAt: string;
}

export function readGuestChatIdFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const url = new URL(window.location.href);
    const id = url.searchParams.get('chat')?.trim();
    if (id && /^g-[a-z0-9]{6,16}$/i.test(id)) {
      return id;
    }
  } catch {
    // Ignore
  }
  return null;
}

export function ensureGuestChatIdInUrl(): string | null {
  if (typeof window === 'undefined') return null;
  const existing = readGuestChatIdFromUrl();
  if (existing) return existing;

  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 10)
      : Math.random().toString(36).slice(2, 12);
  const nextId = `g-${rand}`;

  try {
    const url = new URL(window.location.href);
    url.searchParams.set('chat', nextId);
    window.history.replaceState({}, document.title, url.toString());
  } catch {
    // Ignore inside restricted frames
  }
  return nextId;
}

export function clearGuestChatFromUrlAndStorage(): void {
  if (typeof window === 'undefined') return;
  const currentId = readGuestChatIdFromUrl();
  if (currentId) {
    try {
      window.localStorage.removeItem(`${GUEST_STORAGE_PREFIX}${currentId}`);
    } catch {
      // Ignore
    }
  }
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.has('chat')) {
      url.searchParams.delete('chat');
      window.history.replaceState({}, document.title, url.toString());
    }
  } catch {
    // Ignore
  }
}

export function loadGuestBoardSnapshot(chatId: string): GuestBoardSnapshot | null {
  if (typeof window === 'undefined' || !chatId) return null;
  try {
    const raw = window.localStorage.getItem(`${GUEST_STORAGE_PREFIX}${chatId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<GuestBoardSnapshot>;
    if (!parsed || !Array.isArray(parsed.boardItems)) return null;
    const recentMessages = Array.isArray(parsed.recentMessages)
      ? parsed.recentMessages
          .filter(
            (m): m is GuestDialogueEntry =>
              Boolean(m) &&
              (m.role === 'student' || m.role === 'tutor') &&
              typeof m.content === 'string' &&
              m.content.trim().length > 0
          )
          .slice(-16)
      : [];
    return {
      id: chatId,
      teachingStyle: parsed.teachingStyle === 'direct' ? 'direct' : 'socratic',
      boardItems: parsed.boardItems,
      recentMessages,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function saveGuestBoardSnapshot(
  chatId: string,
  boardItems: CanvasBoardItem[],
  teachingStyle: TeachingStyle,
  recentMessages?: GuestDialogueEntry[]
): void {
  if (typeof window === 'undefined' || !chatId) return;
  try {
    const settled = boardItems.map((it) =>
      it.kind === 'handwriting'
        ? { ...it, isActiveStep: false, syncState: 'done' as const, instantComplete: true }
        : it
    );
    const cleanedMessages = (recentMessages ?? [])
      .filter((m) => m.content.trim().length > 0)
      .slice(-16)
      .map((m) => ({
        role: m.role,
        content: m.content.trim().slice(0, 400),
      }));
    const payload: GuestBoardSnapshot = {
      id: chatId,
      teachingStyle,
      boardItems: settled,
      recentMessages: cleanedMessages,
      updatedAt: new Date().toISOString(),
    };
    window.localStorage.setItem(`${GUEST_STORAGE_PREFIX}${chatId}`, JSON.stringify(payload));

    // Keep only the latest MAX_GUEST_SESSIONS guest snapshots to protect storage quota
    const rawIdx = window.localStorage.getItem(GUEST_INDEX_KEY);
    const list: string[] = rawIdx ? (JSON.parse(rawIdx) as string[]) : [];
    const nextList = [chatId, ...list.filter((id) => id !== chatId)];
    while (nextList.length > MAX_GUEST_SESSIONS) {
      const evicted = nextList.pop();
      if (evicted) {
        window.localStorage.removeItem(`${GUEST_STORAGE_PREFIX}${evicted}`);
      }
    }
    window.localStorage.setItem(GUEST_INDEX_KEY, JSON.stringify(nextList));
  } catch {
    // Non-fatal if storage full or private browsing blocked
  }
}
