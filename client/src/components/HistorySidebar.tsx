import { useState, type FormEvent } from 'react';
import {
  Check,
  CheckCircle2,
  ExternalLink,
  GraduationCap,
  LogIn,
  MessageSquare,
  Pencil,
  Plus,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import type {
  ChatMessageItem,
  ChatSessionListItem,
  StudentProfile,
} from '../utils/sessionApi';

interface HistorySidebarProps {
  isOpen: boolean;
  user: StudentProfile | null;
  lmsLoginUrl: string;
  devModeEnabled: boolean;
  devAccounts: StudentProfile[];
  sessions: ChatSessionListItem[];
  activeSessionId: string | null;
  activeMessages: ChatMessageItem[];
  isLoadingSessions: boolean;
  onClose: () => void;
  onNewSession: () => void;
  onSelectSession: (sessionId: string) => void;
  onRenameSession: (sessionId: string, title: string) => void;
  onDeleteSession: (sessionId: string) => void;
  onSwitchDevAccount: (studentId: string) => void;
}

function getTimeBucketLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Sebelumnya';
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startYesterday = startToday - 86400000;
  const startWeek = startToday - 7 * 86400000;
  const t = date.getTime();
  if (t >= startToday) return 'Hari Ini';
  if (t >= startYesterday) return 'Kemarin';
  if (t >= startWeek) return '7 Hari Terakhir';
  return 'Sebelumnya';
}

function formatShortTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'S';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[1]![0] ?? ''}`.toUpperCase();
}

export function HistorySidebar({
  isOpen,
  user,
  lmsLoginUrl,
  devModeEnabled,
  devAccounts,
  sessions,
  activeSessionId,
  activeMessages,
  isLoadingSessions,
  onClose,
  onNewSession,
  onSelectSession,
  onRenameSession,
  onDeleteSession,
  onSwitchDevAccount,
}: HistorySidebarProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [activeTab, setActiveTab] = useState<'sessions' | 'transcript'>('sessions');

  if (!isOpen) return null;

  const grouped = new Map<string, ChatSessionListItem[]>();
  for (const s of sessions) {
    const bucket = getTimeBucketLabel(s.updatedAt);
    const list = grouped.get(bucket) ?? [];
    list.push(s);
    grouped.set(bucket, list);
  }
  const bucketOrder = ['Hari Ini', 'Kemarin', '7 Hari Terakhir', 'Sebelumnya'];

  const startEditing = (s: ChatSessionListItem) => {
    setEditingId(s.id);
    setEditTitle(s.title);
  };

  const commitRename = (e: FormEvent, sessionId: string) => {
    e.preventDefault();
    const trimmed = editTitle.trim();
    if (trimmed) {
      onRenameSession(sessionId, trimmed);
    }
    setEditingId(null);
  };

  const readableMessages = activeMessages.filter((m) => m.kind !== 'board_action');

  return (
    <div className="history-backdrop" onClick={onClose} role="presentation">
      <aside
        className="history-drawer"
        onClick={(e) => e.stopPropagation()}
        aria-label="Riwayat Belajar Siswa"
      >
        <div className="history-drawer-header">
          <div className="history-drawer-title">
            <GraduationCap size={18} />
            <span>Riwayat Belajar</span>
          </div>
          <button
            type="button"
            className="history-close-btn"
            onClick={onClose}
            aria-label="Tutup sidebar riwayat"
          >
            <X size={16} />
          </button>
        </div>

        {!user ? (
          <div className="history-guest-card">
            <div className="history-guest-icon" aria-hidden="true">
              <LogIn size={22} />
            </div>
            <h3 className="history-guest-title">Belum Masuk Akun LMS</h3>
            <p className="history-guest-desc">
              Masuk melalui akun <strong>Millatuna LMS</strong> untuk mengakses profil siswa,
              menyimpan riwayat papan tulis, dialog belajar, dan nilai penguasaan materi.
            </p>
            <a
              href={lmsLoginUrl}
              target="_top"
              rel="noopener noreferrer"
              className="history-lms-login-btn"
            >
              <LogIn size={16} />
              <span>Login ke Millatuna LMS</span>
              <ExternalLink size={14} />
            </a>
          </div>
        ) : (
          <>
            {/* LMS Student Account Card */}
            <div className="history-profile-card">
              <div className="history-avatar">{getInitials(user.name)}</div>
              <div className="history-profile-info">
                <div className="history-profile-name">{user.name}</div>
                <div className="history-profile-meta">
                  <span>{user.className || 'Akun Siswa'}</span>
                  <span className={`history-auth-badge is-${user.authSource || 'lms'}`}>
                    <UserCheck size={10} />
                    <span>{user.authSource === 'lms' ? 'SSO LMS' : 'Simulasi LMS'}</span>
                  </span>
                </div>
              </div>
            </div>

            {/* Dev Mode Account Switcher (hidden automatically when ALLOW_DEV_LMS_LOGIN=false) */}
            {devModeEnabled && devAccounts.length > 1 && user.authSource !== 'lms' && (
              <div className="history-dev-switcher">
                <label htmlFor="dev-student-select" className="history-dev-label">
                  Uji Pindah Akun Siswa (Simulasi LMS):
                </label>
                <select
                  id="dev-student-select"
                  className="history-dev-select"
                  value={user.id || ''}
                  onChange={(e) => onSwitchDevAccount(e.target.value)}
                >
                  {devAccounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.name} ({acc.className || 'Siswa'})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <button
              type="button"
              className="history-new-btn"
              onClick={() => {
                onNewSession();
                onClose();
              }}
            >
              <Plus size={16} />
              <span>Sesi Belajar Baru</span>
            </button>

            <div className="history-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'sessions'}
                className={`history-tab-btn ${activeTab === 'sessions' ? 'is-active' : ''}`}
                onClick={() => setActiveTab('sessions')}
              >
                Daftar Sesi ({sessions.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'transcript'}
                className={`history-tab-btn ${activeTab === 'transcript' ? 'is-active' : ''}`}
                onClick={() => setActiveTab('transcript')}
              >
                Dialog Sesi Ini ({readableMessages.length})
              </button>
            </div>

        {user && (activeTab === 'sessions' ? (
          <div className="history-list-scroll">
            {isLoadingSessions && sessions.length === 0 ? (
              <p className="history-empty-note">Memuat riwayat belajarmu…</p>
            ) : sessions.length === 0 ? (
              <p className="history-empty-note">
                Belum ada riwayat tersimpan. Mulai ngobrol dengan Kak Arin — semua catatan papan dan
                percakapanmu akan tersimpan otomatis di sini!
              </p>
            ) : (
              bucketOrder.map((bucket) => {
                const items = grouped.get(bucket);
                if (!items || items.length === 0) return null;
                return (
                  <div key={bucket} className="history-group">
                    <div className="history-group-label">{bucket}</div>
                    {items.map((session) => {
                      const isActive = session.id === activeSessionId;
                      const isEditing = editingId === session.id;
                      return (
                        <div
                          key={session.id}
                          className={`history-session-row ${isActive ? 'is-active' : ''}`}
                        >
                          {isEditing ? (
                            <form
                              className="history-rename-form"
                              onSubmit={(e) => commitRename(e, session.id)}
                            >
                              <input
                                type="text"
                                className="history-rename-input"
                                value={editTitle}
                                onChange={(e) => setEditTitle(e.target.value)}
                                autoFocus
                              />
                              <button
                                type="submit"
                                className="history-icon-btn"
                                aria-label="Simpan judul"
                              >
                                <Check size={14} />
                              </button>
                            </form>
                          ) : (
                            <>
                              <button
                                type="button"
                                className="history-session-main"
                                onClick={() => {
                                  onSelectSession(session.id);
                                  onClose();
                                }}
                              >
                                <span className="history-session-title">{session.title}</span>
                                <span className="history-session-sub">
                                  <span>{formatShortTime(session.updatedAt)}</span>
                                  <span>•</span>
                                  <span>{session.boardItemCount} papan</span>
                                  {session.masteredCount > 0 && (
                                    <span className="history-mastered-pill">
                                      <CheckCircle2 size={11} />
                                      <span>{session.masteredCount}</span>
                                    </span>
                                  )}
                                </span>
                              </button>
                              <div className="history-session-actions">
                                <button
                                  type="button"
                                  className="history-icon-btn"
                                  onClick={() => startEditing(session)}
                                  title="Ubah judul sesi"
                                  aria-label="Ubah judul sesi"
                                >
                                  <Pencil size={13} />
                                </button>
                                <button
                                  type="button"
                                  className="history-icon-btn is-danger"
                                  onClick={() => onDeleteSession(session.id)}
                                  title="Hapus sesi"
                                  aria-label="Hapus sesi"
                                >
                                  <Trash2 size={13} />
                                </button>
                              </div>
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              })
            )}
          </div>
        ) : (
          <div className="history-list-scroll">
            {readableMessages.length === 0 ? (
              <p className="history-empty-note">
                Belum ada catatan dialog pada sesi ini. Mulai sesi Live atau buka riwayat lama di
                tab sebelah.
              </p>
            ) : (
              <div className="history-transcript-list">
                {readableMessages.map((msg) => (
                  <div key={msg.id} className={`history-msg-bubble role-${msg.role}`}>
                    <div className="history-msg-head">
                      <MessageSquare size={11} />
                      <span>{msg.role === 'student' ? user?.name || 'Kamu' : 'Kak Arin'}</span>
                      <span className="history-msg-time">{formatShortTime(msg.createdAt)}</span>
                    </div>
                    <p className="history-msg-body">{msg.content}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
          </>
        )}
      </aside>
    </div>
  );
}
