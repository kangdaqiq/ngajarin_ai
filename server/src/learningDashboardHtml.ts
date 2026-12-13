export function renderLearningDashboardHtml(): string {
  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>NgajarIn — Dashboard Log & Self-Improvement AI</title>
  <style>
    :root {
      --bg: #0f172a;
      --card: #1e293b;
      --border: rgba(148, 163, 184, 0.22);
      --text: #f8fafc;
      --muted: #94a3b8;
      --indigo: #6366f1;
      --emerald: #10b981;
      --amber: #f59e0b;
      --red: #ef4444;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.5;
      padding: 20px;
    }
    .wrap { max-width: 1100px; margin: 0 auto; display: flex; flex-direction: column; gap: 18px; }
    .header {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px;
      padding: 16px 20px; border-radius: 16px; background: var(--card); border: 1px solid var(--border);
    }
    h1 { margin: 0; font-size: 20px; }
    .sub { color: var(--muted); font-size: 13px; margin-top: 2px; }
    .toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    select, input, button {
      font-family: inherit; font-size: 13px; border-radius: 10px;
      border: 1px solid var(--border); background: #0f172a; color: var(--text); padding: 8px 12px;
    }
    button { cursor: pointer; font-weight: 700; transition: opacity .15s; }
    button:hover:not(:disabled) { opacity: 0.88; }
    button:disabled { opacity: 0.5; cursor: not-allowed; }
    .btn-primary { background: var(--indigo); border-color: var(--indigo); color: #fff; }
    .btn-ok { background: var(--emerald); border-color: var(--emerald); color: #fff; }
    .btn-warn { background: rgba(245,158,11,.2); border-color: var(--amber); color: #fde68a; }
    .btn-del { background: rgba(239,68,68,.18); border-color: var(--red); color: #fecaca; }
    .btn-sm { padding: 5px 10px; font-size: 12px; border-radius: 8px; }
    .stats {
      display: grid; grid-template-columns: repeat(auto-fit, minmax(145px, 1fr)); gap: 10px;
    }
    .stat-card {
      background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: 12px 14px;
    }
    .stat-label { font-size: 11.5px; color: var(--muted); }
    .stat-val { font-size: 22px; font-weight: 800; margin-top: 2px; }
    .panel {
      background: var(--card); border: 1px solid var(--border); border-radius: 16px; padding: 16px 18px;
      display: flex; flex-direction: column; gap: 12px;
    }
    .panel h2 { margin: 0; font-size: 16px; display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .banner {
      padding: 12px 14px; border-radius: 12px; font-size: 13px;
      background: rgba(99,102,241,.16); border: 1px solid rgba(129,140,248,.45); color: #e0e7ff;
    }
    .list { display: flex; flex-direction: column; gap: 10px; }
    .item {
      background: rgba(15, 23, 42, 0.7); border: 1px solid var(--border); border-radius: 12px; padding: 12px 14px;
      display: flex; flex-direction: column; gap: 6px;
    }
    .item-top { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
    .badges { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
    .badge {
      padding: 2px 9px; border-radius: 999px; font-size: 11px; font-weight: 700; text-transform: uppercase;
      background: rgba(148,163,184,.18); color: #cbd5e1;
    }
    .badge.active { background: rgba(16,185,129,.22); color: #6ee7b7; }
    .badge.draft { background: rgba(245,158,11,.22); color: #fcd34d; }
    .badge.disabled { background: rgba(100,116,139,.22); color: #94a3b8; }
    .badge.router { background: rgba(56,189,248,.2); color: #7dd3fc; }
    .badge.tutor { background: rgba(99,102,241,.24); color: #c7d2fe; }
    .badge.socratic { background: rgba(168,85,247,.22); color: #d8b4fe; }
    .badge.issue { background: rgba(239,68,68,.22); color: #fca5a5; }
    .rule-text { font-size: 14px; font-weight: 600; }
    .evidence { font-size: 12px; color: var(--muted); }
    .form-row { display: flex; flex-wrap: wrap; gap: 8px; }
    .form-row input { flex: 1; min-width: 220px; }
    .empty { color: var(--muted); font-size: 13px; padding: 8px 0; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="header">
      <div>
        <h1>NgajarIn — Self-Improvement &amp; Learning Log Dashboard</h1>
        <div class="sub">Evaluasi respon AI, jalankan refleksi otomatis, dan setujui aturan perbaikan untuk Router / Tutor / Socratic.</div>
      </div>
      <div class="toolbar">
        <select id="dateSelect" title="Pilih tanggal log"></select>
        <button id="refreshBtn" type="button">Muat Ulang</button>
        <button id="reflectBtn" class="btn-primary" type="button">Jalankan Refleksi AI dari Log</button>
      </div>
    </div>

    <div id="reflectBanner" class="banner" style="display:none;"></div>

    <div id="statsGrid" class="stats"></div>

    <div class="panel">
      <h2>
        <span>Buku Aturan Perbaikan AI (learned-rules.json)</span>
        <span id="rulesCount" class="sub"></span>
      </h2>
      <form id="manualRuleForm" class="form-row">
        <select id="manualTarget">
          <option value="router">Target: Router (voiceChatGuard)</option>
          <option value="tutor">Target: Tutor (tutorPrompt)</option>
          <option value="socratic">Target: Socratic (socraticEvaluator)</option>
        </select>
        <input id="manualRuleInput" type="text" placeholder="Tulis aturan perbaikan manual (otomatis langsung aktif)..." required />
        <button type="submit" class="btn-ok">+ Tambah Aturan</button>
      </form>
      <div id="rulesList" class="list"></div>
    </div>

    <div class="panel">
      <h2>
        <span>Daftar Isu, Koreksi 👎, &amp; Sinyal Hambatan Siswa</span>
        <a id="readableLink" href="/api/learning-logs/readable" target="_blank" style="color:#818cf8;font-size:12.5px;">Buka Log Lengkap (Teks) ↗</a>
      </h2>
      <div id="issuesList" class="list"></div>
    </div>
  </div>

  <script>
    const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const dateSelect = document.getElementById('dateSelect');
    const statsGrid = document.getElementById('statsGrid');
    const rulesList = document.getElementById('rulesList');
    const rulesCount = document.getElementById('rulesCount');
    const issuesList = document.getElementById('issuesList');
    const reflectBtn = document.getElementById('reflectBtn');
    const refreshBtn = document.getElementById('refreshBtn');
    const reflectBanner = document.getElementById('reflectBanner');
    const readableLink = document.getElementById('readableLink');

    async function loadAll(selectedDate) {
      const q = selectedDate ? '?date=' + encodeURIComponent(selectedDate) : '';
      readableLink.href = '/api/learning-logs/readable' + q;

      const [logsRes, issuesRes, rulesRes] = await Promise.all([
        fetch('/api/learning-logs' + q + (q ? '&limit=20' : '?limit=20')).then((r) => r.json()),
        fetch('/api/learning-logs/issues' + q).then((r) => r.json()),
        fetch('/api/learned-rules').then((r) => r.json()),
      ]);

      const dates = Array.isArray(logsRes.availableDates) ? logsRes.availableDates : [];
      if (!dates.includes(logsRes.date)) dates.unshift(logsRes.date);
      dateSelect.innerHTML = dates.map((d) => '<option value="' + esc(d) + '"' + (d === logsRes.date ? ' selected' : '') + '>' + esc(d) + '</option>').join('');

      const s = logsRes.summary || {};
      const cards = [
        ['Total Event', s.totalEvents ?? 0],
        ['Materi Dibuat', s.lessonsGenerated ?? 0],
        ['Evaluasi Socratic', s.socraticEvaluations ?? 0],
        ['Feedback 👍 / 👎', (s.thumbsUp ?? 0) + ' / ' + (s.thumbsDown ?? 0)],
        ['Ditinggal Tengah Jalan', s.lessonsAbandoned ?? 0],
        ['Skip / Ulangi', (s.stepsSkipped ?? 0) + ' / ' + (s.stepsReplayed ?? 0)],
        ['Buka Penjelasan', s.revealedWithoutMastery ?? 0],
        ['Suara Ditolak/Batal', s.voiceDropped ?? 0],
      ];
      statsGrid.innerHTML = cards.map(([k, v]) => '<div class="stat-card"><div class="stat-label">' + esc(k) + '</div><div class="stat-val">' + esc(v) + '</div></div>').join('');

      const rules = Array.isArray(rulesRes.rules) ? rulesRes.rules : [];
      const activeCnt = rules.filter((r) => r.status === 'active').length;
      const draftCnt = rules.filter((r) => r.status === 'draft').length;
      rulesCount.textContent = activeCnt + ' aktif • ' + draftCnt + ' draft • ' + rules.length + ' total';

      if (rules.length === 0) {
        rulesList.innerHTML = '<div class="empty">Belum ada aturan belajar. Klik "Jalankan Refleksi AI dari Log" untuk menghasilkan usulan aturan dari log hari ini.</div>';
      } else {
        rulesList.innerHTML = rules.map((r) => {
          const actions = [];
          if (r.status !== 'active') actions.push('<button class="btn-ok btn-sm" onclick="setStatus(\\'' + esc(r.id) + '\\', \\'active\\')">Aktifkan</button>');
          if (r.status === 'active') actions.push('<button class="btn-warn btn-sm" onclick="setStatus(\\'' + esc(r.id) + '\\', \\'disabled\\')">Nonaktifkan</button>');
          actions.push('<button class="btn-del btn-sm" onclick="delRule(\\'' + esc(r.id) + '\\')">Hapus</button>');
          return '<div class="item">' +
            '<div class="item-top"><div class="badges"><span class="badge ' + esc(r.status) + '">' + esc(r.status) + '</span><span class="badge ' + esc(r.target) + '">' + esc(r.target) + '</span><span class="badge">' + esc(r.source) + '</span></div><div class="toolbar">' + actions.join('') + '</div></div>' +
            '<div class="rule-text">' + esc(r.rule) + '</div>' +
            '<div class="evidence">Bukti: ' + esc(r.evidence) + ' • Diperbarui: ' + esc(r.updatedAt) + '</div>' +
          '</div>';
        }).join('');
      }

      const issues = Array.isArray(issuesRes.issues) ? issuesRes.issues.slice().reverse() : [];
      if (issues.length === 0) {
        issuesList.innerHTML = '<div class="empty">Tidak ada isu negatif tercatat pada tanggal ini.</div>';
      } else {
        issuesList.innerHTML = issues.map((it) => {
          return '<div class="item">' +
            '<div class="item-top"><div class="badges"><span class="badge issue">' + esc(it.type) + '</span>' + (it.topic ? '<span class="badge">' + esc(it.topic) + '</span>' : '') + '</div><span class="evidence">' + esc(it.timestamp) + (it.sessionId ? ' • Sesi ' + esc(it.sessionId) : '') + '</span></div>' +
            (it.studentInput ? '<div class="rule-text">Siswa: ' + esc(it.studentInput) + '</div>' : '') +
            (it.aiResponse ? '<div class="evidence">AI: ' + esc(it.aiResponse) + '</div>' : '') +
            (it.meta ? '<div class="evidence">Detail: ' + esc(JSON.stringify(it.meta)) + '</div>' : '') +
          '</div>';
        }).join('');
      }
    }

    window.setStatus = async (id, status) => {
      await fetch('/api/learned-rules/' + encodeURIComponent(id), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      await loadAll(dateSelect.value);
    };

    window.delRule = async (id) => {
      await fetch('/api/learned-rules/' + encodeURIComponent(id), { method: 'DELETE' });
      await loadAll(dateSelect.value);
    };

    reflectBtn.addEventListener('click', async () => {
      reflectBtn.disabled = true;
      reflectBtn.textContent = 'Menganalisa log dengan Gemini...';
      reflectBanner.style.display = 'none';
      try {
        const res = await fetch('/api/learning-logs/reflect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ date: dateSelect.value || undefined }),
        }).then((r) => r.json());
        if (res.error) throw new Error(res.error);
        reflectBanner.innerHTML = '<strong>Refleksi Selesai (' + esc(res.modelUsed) + '):</strong> ' + esc(res.reflectionSummary) +
          ' — <strong>' + esc((res.addedRules || []).length) + ' usulan draft baru</strong>' +
          ((res.invalidatedCacheModules || []).length ? ', <strong>' + esc(res.invalidatedCacheModules.length) + ' cache bermasalah di-refresh</strong>.' : '.');
        reflectBanner.style.display = 'block';
        await loadAll(dateSelect.value);
      } catch (err) {
        reflectBanner.textContent = 'Gagal menjalankan refleksi: ' + (err.message || err);
        reflectBanner.style.display = 'block';
      } finally {
        reflectBtn.disabled = false;
        reflectBtn.textContent = 'Jalankan Refleksi AI dari Log';
      }
    });

    document.getElementById('manualRuleForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const target = document.getElementById('manualTarget').value;
      const inputEl = document.getElementById('manualRuleInput');
      const rule = inputEl.value.trim();
      if (!rule) return;
      await fetch('/api/learned-rules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target, rule, status: 'active' }),
      });
      inputEl.value = '';
      await loadAll(dateSelect.value);
    });

    refreshBtn.addEventListener('click', () => void loadAll(dateSelect.value));
    dateSelect.addEventListener('change', () => void loadAll(dateSelect.value));
    void loadAll();
  </script>
</body>
</html>`;
}
