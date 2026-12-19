import 'dotenv/config';
import http from 'node:http';
import express, { type Request, type Response } from 'express';
import cors from 'cors';
import { WebSocketServer, WebSocket, type RawData } from 'ws';
import {
  GoogleGenAI,
  Modality,
  type FunctionDeclaration,
  type FunctionResponse,
  type LiveConnectConfig,
  type LiveServerMessage,
  type Session,
} from '@google/genai';
import { DEFAULT_VOICE_NAME, TUTOR_SYSTEM_PROMPT } from './systemPrompt.js';
import { generateEducationalIllustration } from './illustrationGenerator.js';
import { renderLatexToSvgCard } from './mathRenderer.js';
import { LESSON_JSON_CONTRACT } from './lessonSchema.js';
import { GUIDED_TUTOR_PROMPT, SOCRATIC_TUTOR_PROMPT } from './tutorPrompt.js';
import { synthesizeCheerfulSpeech } from './ttsGenerator.js';
import { getTtsQuotaStatus, resetTtsQuotaStateToday } from './ttsQuotaTracker.js';
import {
  formatLearningLogsReadable,
  readLearningIssues,
  readLearningLogs,
  recordLearningLog,
  type LearningEventType,
} from './learningLogger.js';
import {
  addLearnedRules,
  deleteLearnedRule,
  getActiveLearnedRulesPromptBlock,
  getAllLearnedRules,
  loadLearnedRules,
  runAiLogReflection,
  updateLearnedRuleStatus,
  type LearnedRuleStatus,
  type LearnedRuleTarget,
} from './learnedRulesStore.js';
import { renderLearningDashboardHtml } from './learningDashboardHtml.js';
import { evaluateStudentThinking } from './socraticEvaluator.js';
import { evaluateVoiceChatUtterance } from './voiceChatGuard.js';
import {
  formatSessionContextForPrompt,
  sanitizeSessionContext,
} from './sessionContext.js';
import {
  findCachedLesson,
  getCacheStats,
  saveCachedLesson,
  type LessonArchetype,
} from './cacheStore.js';
import { resolveEducationalDiagram } from './diagramResolver.js';
import { fetchQuranAyahRange } from './quranService.js';
import {
  analyzeAyahTajwid,
  extractQuranRefsFromText,
  formatVerifiedTajwidGroundTruth,
  selectBalancedTajwidHighlights,
} from './tajwidAnalyzer.js';
import { syncSocraticStepNarration } from './socraticTextSync.js';
import {
  buildModelCandidates,
  GEMINI_LESSON_MODELS,
  getThinkingConfigForModel,
} from './geminiModels.js';
import {
  getGeminiKeySlots,
  getGeminiPoolStats,
  getPrimaryApiKey,
  runWithGeminiPool,
} from './geminiPool.js';
import {
  buildLiveTutorSystemPrompt,
  LIVE_LMS_MODULE_TOOLS,
  LIVE_TUTOR_VOICE_NAME,
  LIVE_WHITEBOARD_TOOLS,
  type LiveTeachingStyle,
} from './liveTutorPrompt.js';
import {
  executeLiveBoardTool,
  type LiveBoardActionPayload,
} from './liveBoardToolExecutor.js';
import {
  authenticateRequest,
  DEV_DEMO_STUDENTS,
  getAllowedLmsOrigins,
  isDevLmsLoginEnabled,
  issueSessionToken,
  verifyLmsApiKey,
  verifyLmsSsoToken,
  verifySessionToken,
  type AuthenticatedStudentUser,
  type LmsLaunchMode,
} from './auth/lmsAuth.js';
import {
  buildClientModuleSummary,
  buildModuleCurriculumPromptBlock,
  fetchLmsModuleBrief,
  invalidateModuleBriefCache,
  rememberTrustedLmsOrigin,
  type LmsModuleBrief,
} from './lmsModuleContext.js';
import {
  compileLmsModuleLesson,
  getCompileLessonJob,
  deleteCompiledAudioFiles,
  resolveCompiledAudioFilePath,
  resynthesizeSingleStepAudio,
  startCompileLessonJob,
} from './lmsLessonCompiler.js';
import { parseModuleDocumentWithAi } from './lmsDocumentParser.js';
import { evaluateModuleDetour } from './lmsDetourEngine.js';
import { emitLmsWebhookEvent } from './lmsWebhookClient.js';
import {
  appendSessionMessage,
  buildLiveResumePromptBlock,
  createSession,
  dedupeEmptyModuleSessions,
  deleteSessionForUser,
  findLatestSessionForModule,
  getSessionDetailForUser,
  getStudentProgressSummary,
  listSessionsForUser,
  updateSessionForUser,
  upsertUser,
  type ClientLiveResumeSnapshot,
  type StoredLayoutState,
} from './storage/sessionStore.js';

const PORT = Number(process.env.PORT) || 8080;
const DEFAULT_LIVE_MODEL =
  process.env.GEMINI_LIVE_MODEL?.trim() || 'gemini-2.5-flash-native-audio-preview-12-2025';

interface SetupConfigPayload {
  preset?: 'ngajarin_live';
  teachingStyle?: LiveTeachingStyle;
  sessionToken?: string;
  sessionId?: string;
  moduleSlug?: string;
  lessonId?: string;
  launchMode?: LmsLaunchMode;
  model?: string;
  voiceName?: string;
  systemInstruction?: string;
  tools?: FunctionDeclaration[];
  resumeSnapshot?: ClientLiveResumeSnapshot;
}

interface ToolResponseItemPayload {
  id: string;
  name: string;
  response: Record<string, unknown>;
}

type ClientToServerMessage =
  | { type: 'setup'; config?: SetupConfigPayload }
  | { type: 'audio'; data: string; mimeType?: string }
  | { type: 'audio_stream_end' }
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string; prompt?: string; imageId?: string }
  | { type: 'tool_response'; functionResponses: ToolResponseItemPayload[] }
  | { type: 'end_session' };

interface OutgoingToolCallItem {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

type ServerToClientMessage =
  | { type: 'ready'; model: string; voiceName: string; sessionId?: string }
  | { type: 'audio'; data: string; mimeType: string }
  | { type: 'transcript'; role: 'user' | 'assistant'; text: string; finished?: boolean }
  | { type: 'interrupted' }
  | { type: 'turn_complete' }
  | { type: 'tool_call'; functionCalls: OutgoingToolCallItem[] }
  | { type: 'board_action'; action: LiveBoardActionPayload }
  | { type: 'session_synced'; sessionId: string; title: string }
  | { type: 'tool_call_cancellation'; ids: string[] }
  | { type: 'error'; message: string }
  | { type: 'session_closed'; reason?: string };

const app = express();
const configuredLmsOrigins = (process.env.LMS_ALLOWED_ORIGINS || '')
  .split(',')
  .map((o) => o.trim().replace(/\/$/, ''))
  .filter(Boolean);
const configuredClientOrigins = (process.env.CLIENT_ORIGIN || '')
  .split(',')
  .map((o) => o.trim().replace(/\/$/, ''))
  .filter(Boolean);
const allowedCorsOriginSet = new Set<string>([
  ...configuredLmsOrigins,
  ...configuredClientOrigins,
  ...(isDevLmsLoginEnabled()
    ? [
        'http://localhost:5173',
        'http://127.0.0.1:5173',
        'http://localhost:4173',
        'http://127.0.0.1:4173',
      ]
    : []),
]);
const DEV_LAN_ORIGIN_RE =
  /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+|[^/]+\.local)(:\d+)?$/i;

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) {
        callback(null, true);
        return;
      }
      const clean = origin.replace(/\/$/, '');
      if (
        allowedCorsOriginSet.size === 0 ||
        allowedCorsOriginSet.has(clean) ||
        (isDevLmsLoginEnabled() && DEV_LAN_ORIGIN_RE.test(clean))
      ) {
        callback(null, true);
        return;
      }
      callback(new Error(`Origin ${origin} tidak diizinkan oleh CORS.`));
    },
    credentials: true,
  })
);
// Allow cross-origin iframe embedding from Laravel LMS cleanly
app.use((_req, res, next) => {
  res.removeHeader('X-Frame-Options');
  next();
});
app.use(express.json({ limit: '20mb' }));
void loadLearnedRules();

app.get('/health', (_req: Request, res: Response) => {
  const poolStats = getGeminiPoolStats();
  res.json({
    status: 'ok',
    service: 'ai-whiteboard-tutor-server',
    defaultModel: DEFAULT_LIVE_MODEL,
    apiKeyConfigured: poolStats.totalKeys > 0,
    apiKeyCount: poolStats.totalKeys,
    activeCooldowns: poolStats.activeCooldowns,
  });
});

app.post('/api/generate-illustration', async (req: Request, res: Response) => {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    res.status(500).json({ error: 'GEMINI_API_KEY belum diatur di server/.env.' });
    return;
  }

  const body = isRecord(req.body) ? req.body : {};
  const topic = typeof body.topic === 'string' ? body.topic.trim() : '';
  const visualDescription =
    typeof body.visualDescription === 'string' ? body.visualDescription.trim() : topic;
  const partsToHighlight = Array.isArray(body.partsToHighlight)
    ? body.partsToHighlight.filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
    : undefined;
  const width = typeof body.width === 'number' ? body.width : undefined;
  const height = typeof body.height === 'number' ? body.height : undefined;

  if (!topic) {
    res.status(400).json({ error: 'Field "topic" wajib diisi.' });
    return;
  }

  try {
    console.log(`[Illustration] Generating SVG diagram for "${topic}"...`);
    const result = await generateEducationalIllustration(apiKey, {
      topic,
      visualDescription,
      partsToHighlight,
      width,
      height,
    });
    console.log(
      `[Illustration] Generated via ${result.modelUsed} (${result.anchors.length} anchors)`
    );
    res.json({
      dataUrl: result.dataUrl,
      width: result.width,
      height: result.height,
      anchors: result.anchors,
      modelUsed: result.modelUsed,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal membuat ilustrasi.';
    console.error('[Illustration] Error:', message);
    res.status(500).json({ error: message });
  }
});

app.post('/api/render-math', (req: Request, res: Response) => {
  const body = isRecord(req.body) ? req.body : {};
  const latex = typeof body.latex === 'string' ? body.latex.trim() : '';
  const title = typeof body.title === 'string' ? body.title.trim() : undefined;
  const caption = typeof body.caption === 'string' ? body.caption.trim() : undefined;
  const accentColor = typeof body.accentColor === 'string' ? body.accentColor.trim() : undefined;

  if (!latex) {
    res.status(400).json({ error: 'Field "latex" wajib diisi.' });
    return;
  }

  try {
    const rendered = renderLatexToSvgCard({
      latex,
      title,
      caption,
      accentColor,
    });
    res.json({
      dataUrl: rendered.dataUrl,
      width: rendered.width,
      height: rendered.height,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal merender rumus LaTeX.';
    console.error('[Math] Error:', message);
    res.status(500).json({ error: message });
  }
});

app.get('/api/quran/ayah', async (req: Request, res: Response) => {
  const surah = Number(req.query.surah);
  const ayah = Number(req.query.ayah);
  const endAyahRaw = req.query.endAyah !== undefined ? Number(req.query.endAyah) : undefined;
  const qari = typeof req.query.qari === 'string' ? req.query.qari.trim() : undefined;

  if (!Number.isFinite(surah) || surah < 1 || surah > 114) {
    res.status(400).json({ error: 'Parameter "surah" harus angka 1 sampai 114.' });
    return;
  }
  if (!Number.isFinite(ayah) || ayah < 1) {
    res.status(400).json({ error: 'Parameter "ayah" harus angka >= 1.' });
    return;
  }

  const t0 = Date.now();
  try {
    const result = await fetchQuranAyahRange({
      surah,
      ayah,
      endAyah: endAyahRaw !== undefined && Number.isFinite(endAyahRaw) ? endAyahRaw : undefined,
      qari,
    });
    const firstAyah = result.ayahs[0]?.number ?? ayah;
    const lastAyah = result.ayahs[result.ayahs.length - 1]?.number ?? firstAyah;
    recordLearningLog({
      type: 'quran_loaded',
      topic: result.surahNameLatin,
      aiResponse: `QS. ${result.surahNameLatin} (${result.surahNumber}): Ayat ${firstAyah}${
        lastAyah > firstAyah ? `–${lastAyah}` : ''
      }`,
      fromCache: result.fromCache,
      durationMs: Date.now() - t0,
      meta: {
        surah: result.surahNumber,
        ayah: firstAyah,
        endAyah: lastAyah,
        qariId: result.qariId,
      },
    });
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal memuat ayat dari EQuran.id.';
    console.error('[Quran] Error:', msg);
    res.status(502).json({ error: msg });
  }
});

app.get('/api/cache/stats', async (_req: Request, res: Response) => {
  try {
    const stats = await getCacheStats();
    res.json(stats);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal membaca statistik cache.';
    res.status(500).json({ error: msg });
  }
});

const VALID_ARCHETYPES = new Set<LessonArchetype>([
  'visual_anatomy',
  'math_derivation',
  'comparison',
  'concept_process',
  'quick_qa',
]);

function normalizeArchetype(value: unknown): LessonArchetype {
  if (typeof value === 'string' && VALID_ARCHETYPES.has(value as LessonArchetype)) {
    return value as LessonArchetype;
  }
  return 'concept_process';
}

const VALID_STEP_ACTION_TYPES = new Set([
  'write_handwriting',
  'generate_diagram',
  'render_math',
  'draw_table',
  'quran_ayah',
  'highlight_box',
  'socratic_prompt',
  'show_choice_card',
]);

function sanitizeLessonSteps(
  rawSteps: unknown[],
  startY: number,
  topicTitle?: string
): Record<string, unknown>[] {
  const sanitized: Record<string, unknown>[] = [];
  for (let i = 0; i < rawSteps.length; i += 1) {
    const step = rawSteps[i];
    if (!isRecord(step)) continue;

    const narration =
      typeof step.narration === 'string' && step.narration.trim()
        ? step.narration.trim()
        : 'Yuk kita perhatikan poin penting berikutnya di papan tulis.';

    const stepId =
      typeof step.stepId === 'string' && step.stepId.trim() ? step.stepId.trim() : `step-${i + 1}`;

    const rawAction = isRecord(step.action) ? { ...step.action } : {};
    const actionType =
      typeof rawAction.type === 'string' && VALID_STEP_ACTION_TYPES.has(rawAction.type)
        ? rawAction.type
        : 'write_handwriting';

    rawAction.type = actionType;
    if (actionType !== 'highlight_box' && (typeof rawAction.id !== 'string' || !rawAction.id.trim())) {
      rawAction.id = `${actionType}-${i + 1}`;
    }

    // Repair malformed quran_ayah action safely
    if (actionType === 'quran_ayah') {
      const sNum = Number(rawAction.surah);
      const aNum = Number(rawAction.ayah);
      if (!Number.isFinite(sNum) || sNum < 1 || sNum > 114 || !Number.isFinite(aNum) || aNum < 1) {
        rawAction.type = 'write_handwriting';
        rawAction.text = narration;
      } else {
        rawAction.surah = Math.round(sNum);
        rawAction.ayah = Math.round(aNum);
        if (rawAction.endAyah !== undefined) {
          const eNum = Number(rawAction.endAyah);
          rawAction.endAyah = Number.isFinite(eNum)
            ? Math.min(Math.round(aNum) + 4, Math.max(Math.round(aNum), Math.round(eNum)))
            : Math.round(aNum);
        }
        rawAction.autoRecite = true;

        // Sanitize optional structured Tajwid highlights & Mufrodat for PAI Quran cards
        const validTajwidCategories = new Set([
          'nun_tanwin',
          'mim',
          'qalqalah',
          'mad',
          'ghunnah',
          'lam',
          'waqaf',
        ]);
        if (Array.isArray(rawAction.tajwidHighlights)) {
          const cleanTajwid = rawAction.tajwidHighlights
            .filter(isRecord)
            .map((t) => {
              const ayahNumber = Number(t.ayahNumber);
              const arabicSnippet = typeof t.arabicSnippet === 'string' ? t.arabicSnippet.trim() : '';
              const ruleName = typeof t.ruleName === 'string' ? t.ruleName.trim() : '';
              const explanation = typeof t.explanation === 'string' ? t.explanation.trim() : '';
              const cat =
                typeof t.category === 'string' && validTajwidCategories.has(t.category)
                  ? t.category
                  : 'mad';
              if (!arabicSnippet || !ruleName) return null;
              return {
                ayahNumber: Number.isFinite(ayahNumber) && ayahNumber >= 1 ? Math.round(ayahNumber) : Math.round(aNum),
                arabicSnippet,
                ruleName,
                category: cat,
                explanation,
              };
            })
            .filter((x): x is NonNullable<typeof x> => x !== null)
            .slice(0, 8);
          rawAction.tajwidHighlights = cleanTajwid.length > 0 ? cleanTajwid : undefined;
        } else {
          delete rawAction.tajwidHighlights;
        }

        if (Array.isArray(rawAction.mufrodat)) {
          const cleanMufrodat = rawAction.mufrodat
            .filter(isRecord)
            .map((m) => {
              const arabic = typeof m.arabic === 'string' ? m.arabic.trim() : '';
              const latin = typeof m.latin === 'string' ? m.latin.trim() : undefined;
              const meaning = typeof m.meaning === 'string' ? m.meaning.trim() : '';
              if (!arabic || !meaning) return null;
              return { arabic, latin, meaning };
            })
            .filter((x): x is NonNullable<typeof x> => x !== null)
            .slice(0, 6);
          rawAction.mufrodat = cleanMufrodat.length > 0 ? cleanMufrodat : undefined;
        } else {
          delete rawAction.mufrodat;
        }
      }
    }

    // Repair empty/missing action fallback into a crisp handwriting point so the board never stays blank
    if (actionType === 'write_handwriting' && (typeof rawAction.text !== 'string' || !rawAction.text.trim())) {
      rawAction.text = narration;
      rawAction.x = typeof rawAction.x === 'number' ? rawAction.x : 160;
      rawAction.y = typeof rawAction.y === 'number' ? rawAction.y : startY + i * 110;
      rawAction.fontSize = typeof rawAction.fontSize === 'number' ? rawAction.fontSize : 21;
      rawAction.color = typeof rawAction.color === 'string' ? rawAction.color : '#1e293b';
      rawAction.isBold = Boolean(rawAction.isBold);
      rawAction.underline = Boolean(rawAction.underline);
    }

    const rawCam = isRecord(step.cameraFocus) ? step.cameraFocus : {};
    const cameraFocus = {
      x: typeof rawCam.x === 'number' && Number.isFinite(rawCam.x) ? rawCam.x : 420,
      y:
        typeof rawCam.y === 'number' && Number.isFinite(rawCam.y)
          ? rawCam.y
          : startY + i * 120,
      zoom: typeof rawCam.zoom === 'number' && Number.isFinite(rawCam.zoom) ? rawCam.zoom : 1,
    };

    // Single Source of Truth for Uji Logika (socratic_prompt):
    // Spoken narration MUST always end with the exact verbatim question displayed on the card!
    let finalNarration = narration;
    if (actionType === 'socratic_prompt') {
      const cardQuestion =
        typeof rawAction.question === 'string' && rawAction.question.trim()
          ? rawAction.question.trim()
          : narration;
      rawAction.question = cardQuestion;
      finalNarration = syncSocraticStepNarration(narration, cardQuestion);
    }

    sanitized.push({
      stepId,
      narration: finalNarration,
      cameraFocus,
      action: rawAction,
    });
  }

  // Structural Guarantee: Step 1 MUST always start with a visible whiteboard title (`write_handwriting`),
  // never jumping abruptly into `quran_ayah`, `generate_diagram`, `draw_table`, or `socratic_prompt`!
  const firstStep = sanitized[0];
  const firstAction = firstStep && isRecord(firstStep.action) ? firstStep.action : null;
  if (firstStep && firstAction && firstAction.type !== 'write_handwriting' && topicTitle?.trim()) {
    const cleanTitle = topicTitle.trim();
    sanitized.unshift({
      stepId: 'step-title-auto',
      narration: `Halo! Yuk kita mulai bahas materi ${cleanTitle} secara terstruktur di papan tulis bareng-bareng.`,
      cameraFocus: { x: 420, y: startY + 30, zoom: 1 },
      action: {
        type: 'write_handwriting',
        id: 'hw-title-auto',
        text: cleanTitle,
        x: 60,
        y: startY,
        fontSize: 30,
        color: '#4f46e5',
        isBold: true,
        underline: true,
      },
    });
  }

  return sanitized;
}

function summarizeStepsForLog(
  steps: unknown[]
): Array<{ actionType: string; narration: string; boardPreview: string }> {
  return steps.filter(isRecord).map((step) => {
    const narration = typeof step.narration === 'string' ? step.narration.trim() : '';
    const act = isRecord(step.action) ? step.action : {};
    const actionType = typeof act.type === 'string' ? act.type : 'unknown';

    let preview = '';
    if (actionType === 'write_handwriting' && typeof act.text === 'string') {
      preview = act.text;
    } else if (actionType === 'socratic_prompt' && typeof act.question === 'string') {
      const pType = typeof act.promptType === 'string' ? act.promptType : 'reasoning';
      preview = `[${pType}] ${act.question}`;
    } else if (actionType === 'generate_diagram') {
      preview = String(act.caption || act.searchQuery || act.prompt || '');
    } else if (actionType === 'render_math') {
      preview = String(act.title || act.latex || '');
    } else if (actionType === 'draw_table') {
      preview = String(act.title || '');
    } else if (actionType === 'quran_ayah') {
      const sNum = act.surah ?? '?';
      const aNum = act.ayah ?? '?';
      const eNum = act.endAyah ?? aNum;
      preview = `QS.${sNum}:${aNum}-${eNum}`;
    } else if (actionType === 'show_choice_card') {
      const opts = Array.isArray(act.options)
        ? act.options
            .map((o) => (isRecord(o) && typeof o.label === 'string' ? o.label : ''))
            .filter(Boolean)
            .join(' | ')
        : '';
      preview = `${String(act.question || '')}${opts ? ` (${opts})` : ''}`;
    } else if (actionType === 'highlight_box') {
      preview = String(act.targetId || '');
    }

    const cleanPreview = preview.replace(/\s+/g, ' ').trim();
    return {
      actionType,
      narration,
      boardPreview:
        cleanPreview.length > 160 ? `${cleanPreview.slice(0, 157)}...` : cleanPreview,
    };
  });
}

async function buildTajwidGroundTruthBlock(searchText: string): Promise<string> {
  const refs = extractQuranRefsFromText(searchText);
  if (refs.length === 0) return '';

  const blocks: string[] = [];
  for (const ref of refs) {
    try {
      const range = await fetchQuranAyahRange({
        surah: ref.surah,
        ayah: ref.ayah,
        endAyah: ref.endAyah,
      });
      const allRules = range.ayahs.flatMap((ay) => analyzeAyahTajwid(ay.number, ay.arabic));
      blocks.push(
        formatVerifiedTajwidGroundTruth(
          range.surahNameLatin,
          range.surahNumber,
          range.ayahs,
          allRules
        )
      );
    } catch {
      // Non-fatal: continue without grounding if EQuran.id is temporarily unreachable
    }
  }
  return blocks.join('\n\n');
}

async function enforceVerifiedTajwidOnSteps(steps: unknown[]): Promise<void> {
  for (const step of steps) {
    if (!isRecord(step)) continue;
    const action = isRecord(step.action) ? step.action : null;
    if (!action) continue;

    // Also enforce Socratic narration === exact card question on cached lessons loaded from disk!
    if (action.type === 'socratic_prompt' && typeof action.question === 'string' && action.question.trim()) {
      const currentNar = typeof step.narration === 'string' ? step.narration : '';
      step.narration = syncSocraticStepNarration(currentNar, action.question.trim());
      continue;
    }

    if (action.type !== 'quran_ayah') continue;
    const surah = Number(action.surah);
    const ayah = Number(action.ayah);
    const endAyah = action.endAyah !== undefined ? Number(action.endAyah) : undefined;
    if (!Number.isFinite(surah) || !Number.isFinite(ayah)) continue;

    try {
      const range = await fetchQuranAyahRange({
        surah,
        ayah,
        endAyah: Number.isFinite(endAyah) ? endAyah : undefined,
      });
      const allRules = range.ayahs.flatMap((ay) => analyzeAyahTajwid(ay.number, ay.arabic));
      const verifiedHighlights = selectBalancedTajwidHighlights(allRules, 6);
      if (verifiedHighlights.length > 0) {
        action.tajwidHighlights = verifiedHighlights;
      } else {
        delete action.tajwidHighlights;
      }
    } catch {
      // If EQuran.id fetch fails, keep sanitized highlights as fallback
    }
  }
}

app.post('/api/generate-lesson', async (req: Request, res: Response) => {
  const t0 = Date.now();
  const apiKey = getPrimaryApiKey();
  if (!apiKey) {
    res.status(500).json({ error: 'GEMINI_API_KEY belum diatur di server/.env.' });
    return;
  }

  const body = isRecord(req.body) ? req.body : {};
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  const startY = typeof body.startY === 'number' && Number.isFinite(body.startY) ? body.startY : 60;
  const teachingStyle = body.teachingStyle === 'direct' ? 'direct' : 'socratic';
  const forceRefresh = body.forceRefresh === true;
  const isContinuation = body.isContinuation === true || startY > 80;
  const previousTopics = Array.isArray(body.previousTopics)
    ? body.previousTopics.filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
    : [];
  const sessionContext = sanitizeSessionContext(body.sessionContext);
  const sessionId = typeof body.sessionId === 'string' && body.sessionId.trim() ? body.sessionId.trim() : undefined;
  const moduleSlug = typeof body.moduleSlug === 'string' && body.moduleSlug.trim() ? body.moduleSlug.trim() : undefined;
  const lessonId =
    typeof body.lessonId === 'number' || typeof body.lessonId === 'string'
      ? Number(body.lessonId) || undefined
      : undefined;
  const cardId = typeof body.cardId === 'string' && body.cardId.trim() ? body.cardId.trim() : undefined;
  const hintsUsed =
    typeof body.hintsUsed === 'number' && Number.isFinite(body.hintsUsed)
      ? Math.max(0, Math.floor(body.hintsUsed))
      : 0;
  const authUser = authenticateRequest(req);

  if (!prompt) {
    res.status(400).json({ error: 'Field "prompt" wajib diisi.' });
    return;
  }

  // Lesson Module Cache is OFF by default so Kak Arin always crafts fresh, adaptive lessons
  // tailored to the student's exact phrasing & latest prompts (set ENABLE_LESSON_CACHE=true to re-enable).
  // Quran, Diagram+Vision Bounding Box, and TTS Audio caches remain 100% active!
  const lessonCacheEnabled = process.env.ENABLE_LESSON_CACHE === 'true';
  const hasRichSessionAdaptation =
    Boolean(sessionContext?.conversationHistory.length) ||
    Boolean(sessionContext?.studentProfile?.showsCriticalThinking);
  if (lessonCacheEnabled && !forceRefresh && !isContinuation && !hasRichSessionAdaptation) {
    const cached = await findCachedLesson(apiKey, prompt, teachingStyle);
    if (cached) {
      await enforceVerifiedTajwidOnSteps(cached.steps);
      console.log(
        `[Lesson:CACHE HIT] module="${cached.moduleId}" archetype=${cached.archetype} (${cached.steps.length} steps)`
      );
      recordLearningLog({
        sessionId,
        type: 'lesson_generated',
        topic: cached.topicTitle,
        studentInput: prompt,
        aiResponse: `${cached.topicTitle} (${cached.steps.length} langkah, archetype=${cached.archetype})`,
        modelUsed: cached.modelUsed,
        fromCache: true,
        durationMs: Date.now() - t0,
        meta: {
          teachingStyle,
          isContinuation,
          archetype: cached.archetype,
          stepsCount: cached.steps.length,
          stepsSummary: summarizeStepsForLog(cached.steps),
        },
      });
      res.json({
        moduleId: cached.moduleId,
        topicTitle: cached.topicTitle,
        archetype: cached.archetype,
        keywords: cached.keywords,
        steps: cached.steps,
        modelUsed: cached.modelUsed,
        fromCache: true,
      });
      return;
    }
  }

  const candidates = buildModelCandidates(GEMINI_LESSON_MODELS, process.env.GEMINI_LESSON_MODEL);

  const contextLines =
    previousTopics.length > 0
      ? `\nKonteks materi yang sudah dibahas sebelumnya di kanvas: ${previousTopics.join(' → ')}.\nLanjutkan penempatan elemen baru mulai dari koordinat y = ${startY} ke bawah agar tidak menumpuk di atas materi lama. Karena ini LANJUTAN OBROLAN, buat narasi langkah pertama langsung menyambung hangat ke pertanyaan siswa TANPA kalimat klise "Kita mulai dari judul besarnya dulu ya di papan tulis"!`
      : `\nIni adalah topik baru di kanvas bersih. Mulai judul dari y = ${startY} dengan sapaan hangat yang langsung mengalir ke inti topik (tanpa kalimat kaku "Kita mulai dari judul besarnya dulu").`;

  const styleDirective =
    teachingStyle === 'socratic'
      ? 'Evaluasi archetype materi terlebih dahulu! Terapkan GUIDED SOCRATIC: berikan minimal 2–3 langkah pondasi tertulis (Judul + Definisi Dasar + Dalil/Diagram awal) SEBELUM kartu socratic_prompt pertama (reasoning berbasis bekal, BUKAN tebakan buta!), batasi maksimal 1–2 kartu socratic_prompt dengan transisi ramah, dan akhiri dengan show_choice_card.'
      : 'Evaluasi archetype materi terlebih dahulu! Jelaskan materi secara LANGSUNG & tuntas tanpa jeda prediksi Socratic di awal/tengah, pilih hanya elemen visual yang paling cocok, lalu tutup dengan TEPAT 1 evaluasi pemahaman (socratic_prompt tipe reasoning/feynman) dan show_choice_card.';

  const sessionContextBlock = formatSessionContextForPrompt(sessionContext);
  const adaptationNote = sessionContextBlock
    ? '\nGunakan MEMORI SESI KELAS di atas agar materi ini langsung menyambung, tidak mengulang dasar yang sudah dikuasai siswa, dan langsung menjawab nuansa atau perdebatan/pertanyaan spesifik siswa secara mendalam!'
    : '';

  const verifiedTajwidBlock = await buildTajwidGroundTruthBlock(
    `${prompt} ${previousTopics.join(' ')} ${sessionContext?.boardSummary ?? ''}`
  );
  const tajwidGroundTruthSection = verifiedTajwidBlock
    ? `\n\n${verifiedTajwidBlock}\n(ATURAN KETAT: Semua penjelasan tajwid di narasi, tabel, catatan papan, dan pertanyaan Socratic WAJIB 100% merujuk pada daftar terverifikasi di atas — DILARANG mengarang hukum/huruf yang tidak ada!)`
    : '';

  const userPrompt = `Permintaan siswa: "${prompt}"${contextLines}${sessionContextBlock}${adaptationNote}${tajwidGroundTruthSection}\n\n${LESSON_JSON_CONTRACT}\n\n${styleDirective}`;

  const baseSystemInstruction =
    teachingStyle === 'socratic' ? SOCRATIC_TUTOR_PROMPT : GUIDED_TUTOR_PROMPT;
  const systemInstruction = `${baseSystemInstruction}${getActiveLearnedRulesPromptBlock('tutor')}`;

  try {
    const { value: parsed, modelUsed, keyId } = await runWithGeminiPool(
      candidates,
      'Lesson',
      async (client, model) => {
        const thinkingConfig = getThinkingConfigForModel(model, 'minimal');
        const response = await client.models.generateContent({
          model,
          contents: userPrompt,
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            ...(thinkingConfig ? { thinkingConfig } : {}),
            temperature: 0.4,
            abortSignal: AbortSignal.timeout(18000),
          },
        });

        const rawText = response.text?.trim();
        if (!rawText) {
          throw new Error(`Model ${model} mengembalikan JSON kosong.`);
        }

        const data = JSON.parse(rawText) as {
          topicTitle?: unknown;
          archetype?: unknown;
          keywords?: unknown;
          steps?: unknown;
        };
        if (!Array.isArray(data.steps) || data.steps.length === 0) {
          throw new Error(`Model ${model} tidak mengembalikan steps[] yang valid.`);
        }
        return data;
      },
      { fallbackApiKey: apiKey }
    );

    const topicTitle =
      typeof parsed.topicTitle === 'string' && parsed.topicTitle.trim()
        ? parsed.topicTitle.trim()
        : prompt;
    const archetype = normalizeArchetype(parsed.archetype);
    const keywords = Array.isArray(parsed.keywords)
      ? parsed.keywords
          .filter((k): k is string => typeof k === 'string' && k.trim().length > 0)
          .slice(0, 8)
      : [];

    const cleanSteps = sanitizeLessonSteps(parsed.steps as unknown[], startY, topicTitle);
    if (cleanSteps.length === 0) {
      throw new Error('Tidak ada langkah pelajaran valid yang dihasilkan.');
    }

    // Replace LLM-guessed tajwidHighlights on every quran_ayah card with 100% deterministic verified rules
    await enforceVerifiedTajwidOnSteps(cleanSteps);

    let moduleId: string | undefined;
    if (lessonCacheEnabled && !isContinuation) {
      const saved = await saveCachedLesson({
        prompt,
        topicTitle,
        archetype,
        keywords,
        teachingStyle,
        steps: cleanSteps,
        modelUsed,
      });
      moduleId = saved.moduleId;
    }

    console.log(
      `[Lesson] Ready via ${modelUsed} (${keyId}, archetype=${archetype}, ${cleanSteps.length} steps, cached=${Boolean(moduleId)})`
    );
    recordLearningLog({
      sessionId,
      type: 'lesson_generated',
      topic: topicTitle,
      studentInput: prompt,
      aiResponse: `${topicTitle} (${cleanSteps.length} langkah, archetype=${archetype})`,
      modelUsed,
      fromCache: false,
      durationMs: Date.now() - t0,
      meta: {
        teachingStyle,
        isContinuation,
        archetype,
        stepsCount: cleanSteps.length,
        stepsSummary: summarizeStepsForLog(cleanSteps),
      },
    });
    res.json({
      moduleId,
      topicTitle,
      archetype,
      keywords,
      steps: cleanSteps,
      modelUsed,
      fromCache: false,
    });
  } catch (err) {
    const finalMsg =
      err instanceof Error ? err.message : 'Gagal menyusun rencana pelajaran.';
    res.status(500).json({ error: finalMsg });
  }
});

app.post('/api/generate-image', async (req: Request, res: Response) => {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    res.status(500).json({ error: 'GEMINI_API_KEY belum diatur di server/.env.' });
    return;
  }

  const body = isRecord(req.body) ? req.body : {};
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  const searchQuery = typeof body.searchQuery === 'string' ? body.searchQuery.trim() : undefined;
  const caption = typeof body.caption === 'string' ? body.caption.trim() : undefined;
  const highlightLabels = Array.isArray(body.highlightLabels)
    ? body.highlightLabels
        .filter((l): l is string => typeof l === 'string' && l.trim().length > 0)
        .map((l) => l.trim())
        .slice(0, 8)
    : undefined;
  const forceRefresh = body.forceRefresh === true;
  const width = typeof body.width === 'number' && Number.isFinite(body.width) ? body.width : 440;
  const height = typeof body.height === 'number' && Number.isFinite(body.height) ? body.height : 340;

  if (!prompt && !searchQuery) {
    res.status(400).json({ error: 'Field "prompt" atau "searchQuery" wajib diisi.' });
    return;
  }

  const t0 = Date.now();
  try {
    const resolved = await resolveEducationalDiagram(apiKey, {
      prompt: prompt || searchQuery || '',
      searchQuery,
      caption,
      highlightLabels,
      width,
      height,
      forceRefresh,
    });
    console.log(
      `[Image] Resolved via ${resolved.sourceTier} (${resolved.modelUsed}, cache=${resolved.fromCache})`
    );
    recordLearningLog({
      type: 'diagram_resolved',
      studentInput: prompt || searchQuery || '',
      aiResponse: resolved.sourceLabel || resolved.sourceTier,
      modelUsed: resolved.modelUsed,
      fromCache: resolved.fromCache,
      durationMs: Date.now() - t0,
      meta: {
        caption,
        sourceTier: resolved.sourceTier,
      },
    });
    res.json({
      dataUrl: resolved.dataUrl,
      width: resolved.width,
      height: resolved.height,
      sourceTier: resolved.sourceTier,
      sourceLabel: resolved.sourceLabel,
      modelUsed: resolved.modelUsed,
      partAnchors: resolved.partAnchors,
      fromCache: resolved.fromCache,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal membuat gambar diagram.';
    console.error('[Image] Error:', message);
    res.status(500).json({ error: message });
  }
});

app.get('/api/tts/status', (_req: Request, res: Response) => {
  res.json(getTtsQuotaStatus());
});

app.post('/api/tts/reset-quota', (_req: Request, res: Response) => {
  const result = resetTtsQuotaStateToday();
  res.json({ ok: true, ...result });
});

app.post('/api/tts', async (req: Request, res: Response) => {
  const body = isRecord(req.body) ? req.body : {};
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  const voiceName =
    typeof body.voiceName === 'string' && body.voiceName.trim() ? body.voiceName.trim() : 'auto';
  const apiKey = getPrimaryApiKey();

  if (!text) {
    res.status(400).json({ error: 'Field "text" wajib diisi.' });
    return;
  }

  try {
    const audio = await synthesizeCheerfulSpeech(apiKey, { text, voiceName });
    res.json({
      dataUrl: audio.dataUrl,
      mimeType: audio.mimeType,
      modelUsed: audio.modelUsed,
      voiceName: audio.voiceName,
      fromCache: audio.fromCache,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal menghasilkan audio TTS.';
    console.error('[TTS] Error:', message);
    res.status(500).json({ error: message });
  }
});

app.post('/api/evaluate-thinking', async (req: Request, res: Response) => {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    res.status(500).json({ error: 'GEMINI_API_KEY belum diatur di server/.env.' });
    return;
  }

  const body = isRecord(req.body) ? req.body : {};
  const topicTitle = typeof body.topicTitle === 'string' ? body.topicTitle.trim() : '';
  const promptType =
    body.promptType === 'prediction' ||
    body.promptType === 'reasoning' ||
    body.promptType === 'what_if' ||
    body.promptType === 'feynman'
      ? body.promptType
      : undefined;
  const question = typeof body.question === 'string' ? body.question.trim() : '';
  const targetConcept = typeof body.targetConcept === 'string' ? body.targetConcept.trim() : '';
  const studentAnswer = typeof body.studentAnswer === 'string' ? body.studentAnswer.trim() : '';
  const revealSummary = typeof body.revealSummary === 'string' ? body.revealSummary.trim() : undefined;
  const attemptCount =
    typeof body.attemptCount === 'number' && Number.isFinite(body.attemptCount)
      ? body.attemptCount
      : 1;
  const previousTurns = Array.isArray(body.previousTurns)
    ? body.previousTurns
        .filter((t): t is Record<string, unknown> => isRecord(t) && typeof t.studentAnswer === 'string')
        .map((t) => ({
          studentAnswer: String(t.studentAnswer).trim(),
          probingQuestion: typeof t.probingQuestion === 'string' ? t.probingQuestion.trim() : undefined,
          feedback: typeof t.feedback === 'string' ? t.feedback.trim() : undefined,
          verdict: typeof t.verdict === 'string' ? t.verdict.trim() : undefined,
        }))
    : undefined;
  const sessionContext = sanitizeSessionContext(body.sessionContext);
  const sessionId = typeof body.sessionId === 'string' && body.sessionId.trim() ? body.sessionId.trim() : undefined;
  const moduleSlug = typeof body.moduleSlug === 'string' && body.moduleSlug.trim() ? body.moduleSlug.trim() : undefined;
  const lessonId =
    typeof body.lessonId === 'number' || typeof body.lessonId === 'string'
      ? Number(body.lessonId) || undefined
      : undefined;
  const cardId = typeof body.cardId === 'string' && body.cardId.trim() ? body.cardId.trim() : undefined;
  const hintsUsed =
    typeof body.hintsUsed === 'number' && Number.isFinite(body.hintsUsed)
      ? Math.max(0, Math.floor(body.hintsUsed))
      : 0;
  const authUser = authenticateRequest(req);

  if (!question || !studentAnswer) {
    res.status(400).json({ error: 'Field "question" dan "studentAnswer" wajib diisi.' });
    return;
  }

  const t0 = Date.now();
  try {
    console.log(
      `[Socratic] Evaluating attempt #${attemptCount} (${promptType ?? 'reasoning'}) for "${question.slice(0, 50)}"...`
    );
    const verifiedTajwidContext = await buildTajwidGroundTruthBlock(
      `${topicTitle} ${question} ${targetConcept} ${studentAnswer} ${sessionContext?.boardSummary ?? ''}`
    );
    const evaluation = await evaluateStudentThinking(apiKey, {
      topicTitle: topicTitle || 'Pelajaran',
      promptType,
      question,
      targetConcept: targetConcept || question,
      studentAnswer,
      attemptCount,
      revealSummary,
      previousTurns,
      sessionContext,
      verifiedTajwidContext: verifiedTajwidContext || undefined,
    });
    console.log(
      `[Socratic] Intent=${evaluation.studentIntent} Verdict=${evaluation.verdict} mastery=${evaluation.masteryStatus} continue=${evaluation.shouldContinueTimeline} via ${evaluation.modelUsed}`
    );
    recordLearningLog({
      sessionId: typeof body.sessionId === 'string' && body.sessionId.trim() ? body.sessionId.trim() : undefined,
      type: 'socratic_evaluation',
      topic: topicTitle || 'Pelajaran',
      studentInput: studentAnswer,
      aiResponse: evaluation.probingQuestion
        ? `${evaluation.feedbackNarration} | Pancingan: ${evaluation.probingQuestion}`
        : evaluation.feedbackNarration,
      modelUsed: evaluation.modelUsed,
      durationMs: Date.now() - t0,
      meta: {
        studentIntent: evaluation.studentIntent,
        promptType: promptType ?? 'reasoning',
        question,
        targetConcept: targetConcept || question,
        attemptCount,
        previousTurnsCount: previousTurns?.length ?? 0,
        verdict: evaluation.verdict,
        masteryStatus: evaluation.masteryStatus,
        isRepeatRequest: Boolean(evaluation.isRepeatRequest),
        shouldContinueTimeline: evaluation.shouldContinueTimeline,
        boardTakeaway: evaluation.boardTakeaway,
        boardNote: evaluation.boardNote,
        highlightPartLabel: evaluation.highlightPartLabel,
        newTopicPrompt: evaluation.newTopicPrompt,
      },
    });
    if (authUser && moduleSlug) {
      const cardStatus = evaluation.shouldContinueTimeline
        ? evaluation.masteryStatus === 'needs_review'
          ? 'needs_review'
          : 'mastered'
        : 'in_progress';
      void emitLmsWebhookEvent({
        eventType: 'socratic.evaluated',
        studentId: authUser.id,
        studentKey: authUser.studentKey,
        moduleSlug,
        lessonId: lessonId ?? null,
        ngajarinSessionId: sessionId ?? null,
        payload: {
          card_id: cardId || `socratic-${lessonId ?? 'card'}`,
          student_question: studentAnswer,
          tutor_answer: evaluation.feedbackNarration,
          verdict: evaluation.verdict,
          status: cardStatus,
          attempt_count: attemptCount,
          hints_used: hintsUsed,
          revealed: cardStatus === 'needs_review',
          takeaway: evaluation.boardTakeaway || revealSummary,
        },
      });
    }
    res.json(evaluation);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal mengevaluasi jawaban.';
    console.error('[Socratic] Error:', message);
    res.status(500).json({ error: message });
  }
});

app.post('/api/voice-chat-reply', async (req: Request, res: Response) => {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    res.status(500).json({ error: 'GEMINI_API_KEY belum diatur di server/.env.' });
    return;
  }

  const body = isRecord(req.body) ? req.body : {};
  const spokenText = typeof body.spokenText === 'string' ? body.spokenText.trim() : '';
  const currentTopic = typeof body.currentTopic === 'string' ? body.currentTopic.trim() : '';
  const currentSubtitle = typeof body.currentSubtitle === 'string' ? body.currentSubtitle.trim() : '';
  const isAiSpeaking = body.isAiSpeaking === true;
  const sessionContext = sanitizeSessionContext(body.sessionContext);
  const sessionId = typeof body.sessionId === 'string' && body.sessionId.trim() ? body.sessionId.trim() : undefined;
  const moduleSlug = typeof body.moduleSlug === 'string' && body.moduleSlug.trim() ? body.moduleSlug.trim() : undefined;
  const lessonId =
    typeof body.lessonId === 'number' || typeof body.lessonId === 'string'
      ? Number(body.lessonId) || undefined
      : undefined;
  const cardId = typeof body.cardId === 'string' && body.cardId.trim() ? body.cardId.trim() : undefined;
  const hintsUsed =
    typeof body.hintsUsed === 'number' && Number.isFinite(body.hintsUsed)
      ? Math.max(0, Math.floor(body.hintsUsed))
      : 0;
  const authUser = authenticateRequest(req);

  if (!spokenText) {
    res.json({ isClearAndRelevant: false, intent: 'ignore_noise', reason: 'Teks kosong.' });
    return;
  }

  const t0 = Date.now();
  try {
    const result = await evaluateVoiceChatUtterance(apiKey, {
      spokenText,
      currentTopic,
      currentSubtitle,
      isAiSpeaking,
      sessionContext,
    });
    console.log(
      `[VoiceRouter] "${spokenText.slice(0, 50)}" -> clear=${result.isClearAndRelevant} intent=${result.intent} choiceIdx=${result.selectedChoiceIndex ?? '-'} via ${result.modelUsed}`
    );
    recordLearningLog({
      sessionId: typeof body.sessionId === 'string' && body.sessionId.trim() ? body.sessionId.trim() : undefined,
      type: 'voice_or_followup_chat',
      topic: currentTopic || undefined,
      studentInput: spokenText,
      aiResponse: result.replyNarration || result.newTopicPrompt || '',
      modelUsed: result.modelUsed,
      durationMs: Date.now() - t0,
      meta: {
        isAiSpeaking,
        isClearAndRelevant: result.isClearAndRelevant,
        intent: result.intent,
        selectedChoiceIndex: result.selectedChoiceIndex,
        boardNote: result.boardNote,
        reason: result.reason,
      },
    });
    res.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal memproses interaksi suara.';
    console.error('[VoiceGuard] Error:', message);
    res.status(500).json({ error: message });
  }
});

const ALLOWED_CLIENT_LOG_TYPES = new Set<LearningEventType>([
  'socratic_hint_opened',
  'socratic_revealed',
  'socratic_repeat_requested',
  'socratic_retried',
  'choice_selected',
  'student_feedback',
  'student_step_skipped',
  'student_step_replayed',
  'student_abandoned_lesson',
  'voice_dropped_or_cancelled',
]);

app.get('/api/learning-logs', async (req: Request, res: Response) => {
  try {
    const date = typeof req.query.date === 'string' ? req.query.date.trim() : undefined;
    const type = typeof req.query.type === 'string' ? req.query.type.trim() : undefined;
    const limitRaw = req.query.limit !== undefined ? Number(req.query.limit) : undefined;
    const result = await readLearningLogs({
      date,
      type,
      limit: limitRaw !== undefined && Number.isFinite(limitRaw) ? limitRaw : undefined,
    });
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal membaca log pembelajaran.';
    res.status(500).json({ error: msg });
  }
});

app.get('/api/learning-logs/readable', async (req: Request, res: Response) => {
  try {
    const date = typeof req.query.date === 'string' ? req.query.date.trim() : undefined;
    const type = typeof req.query.type === 'string' ? req.query.type.trim() : undefined;
    const limitRaw = req.query.limit !== undefined ? Number(req.query.limit) : undefined;
    const result = await readLearningLogs({
      date,
      type,
      limit: limitRaw !== undefined && Number.isFinite(limitRaw) ? limitRaw : undefined,
    });
    res.type('text/plain; charset=utf-8').send(formatLearningLogsReadable(result));
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal membaca log pembelajaran.';
    res.status(500).type('text/plain; charset=utf-8').send(msg);
  }
});

app.get('/api/learning-logs/issues', async (req: Request, res: Response) => {
  try {
    const date = typeof req.query.date === 'string' ? req.query.date.trim() : undefined;
    const limitRaw = req.query.limit !== undefined ? Number(req.query.limit) : undefined;
    const format = typeof req.query.format === 'string' ? req.query.format.trim() : 'json';
    const result = await readLearningIssues({
      date,
      limit: limitRaw !== undefined && Number.isFinite(limitRaw) ? limitRaw : undefined,
    });
    if (format === 'readable') {
      res.type('text/plain; charset=utf-8').send(
        formatLearningLogsReadable({
          date: result.date,
          logFile: result.feedbackArchiveFile,
          availableDates: [result.date],
          summary: result.summary,
          events: result.issues,
        })
      );
      return;
    }
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal membaca daftar isu log.';
    res.status(500).json({ error: msg });
  }
});

app.post('/api/learning-logs/feedback', (req: Request, res: Response) => {
  const body = isRecord(req.body) ? req.body : {};
  const rating = body.rating === 'up' || body.rating === 'down' ? body.rating : null;
  if (!rating) {
    res.status(400).json({ error: 'Field "rating" harus "up" atau "down".' });
    return;
  }

  const category = typeof body.category === 'string' && body.category.trim() ? body.category.trim() : undefined;
  const comment = typeof body.comment === 'string' && body.comment.trim() ? body.comment.trim() : undefined;
  const topic = typeof body.topic === 'string' && body.topic.trim() ? body.topic.trim() : undefined;
  const lastStudentInput =
    typeof body.lastStudentInput === 'string' && body.lastStudentInput.trim()
      ? body.lastStudentInput.trim()
      : undefined;
  const lastAiResponse =
    typeof body.lastAiResponse === 'string' && body.lastAiResponse.trim()
      ? body.lastAiResponse.trim()
      : undefined;
  const sessionId =
    typeof body.sessionId === 'string' && body.sessionId.trim() ? body.sessionId.trim() : undefined;

  const summaryText =
    rating === 'up'
      ? `👍 Respon AI membantu${comment ? `: ${comment}` : ''}`
      : `👎 Koreksi siswa${category ? ` [${category}]` : ''}${comment ? `: ${comment}` : ''}`;

  const entry = recordLearningLog({
    sessionId,
    type: 'student_feedback',
    topic,
    studentInput: summaryText,
    aiResponse: lastAiResponse,
    meta: {
      rating,
      category,
      comment,
      lastStudentInput,
      stepNumber: typeof body.stepNumber === 'number' ? body.stepNumber : undefined,
      totalSteps: typeof body.totalSteps === 'number' ? body.totalSteps : undefined,
    },
  });

  console.log(`[Feedback] ${summaryText} (topic="${topic || '-'}")`);
  res.json({ ok: true, id: entry.id });
});

app.post('/api/learning-logs/event', (req: Request, res: Response) => {
  const body = isRecord(req.body) ? req.body : {};
  const rawType = typeof body.type === 'string' ? body.type.trim() : '';
  if (!ALLOWED_CLIENT_LOG_TYPES.has(rawType as LearningEventType)) {
    res.status(400).json({ error: 'Tipe event log tidak valid.' });
    return;
  }

  const entry = recordLearningLog({
    sessionId:
      typeof body.sessionId === 'string' && body.sessionId.trim() ? body.sessionId.trim() : undefined,
    type: rawType as LearningEventType,
    topic: typeof body.topic === 'string' && body.topic.trim() ? body.topic.trim() : undefined,
    studentInput:
      typeof body.studentInput === 'string' && body.studentInput.trim()
        ? body.studentInput.trim()
        : undefined,
    aiResponse:
      typeof body.aiResponse === 'string' && body.aiResponse.trim()
        ? body.aiResponse.trim()
        : undefined,
    meta: isRecord(body.meta) ? body.meta : undefined,
  });

  res.json({ ok: true, id: entry.id });
});

app.get('/api/learning-logs/dashboard', (_req: Request, res: Response) => {
  res.type('text/html; charset=utf-8').send(renderLearningDashboardHtml());
});

app.post('/api/learning-logs/reflect', async (req: Request, res: Response) => {
  const apiKey = getPrimaryApiKey();
  if (!apiKey) {
    res.status(500).json({ error: 'GEMINI_API_KEY belum diatur di server/.env.' });
    return;
  }
  const body = isRecord(req.body) ? req.body : {};
  const date = typeof body.date === 'string' && body.date.trim() ? body.date.trim() : undefined;
  try {
    const result = await runAiLogReflection(apiKey, { date });
    console.log(
      `[Reflection] date=${result.date} addedRules=${result.addedRules.length} healedCache=${result.invalidatedCacheModules.length} via ${result.modelUsed}`
    );
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal menjalankan refleksi log AI.';
    console.error('[Reflection] Error:', msg);
    res.status(500).json({ error: msg });
  }
});

app.get('/api/learned-rules', async (_req: Request, res: Response) => {
  try {
    const rules = await getAllLearnedRules();
    res.json({ rules });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal membaca aturan belajar AI.';
    res.status(500).json({ error: msg });
  }
});

app.post('/api/learned-rules', async (req: Request, res: Response) => {
  const body = isRecord(req.body) ? req.body : {};
  const target =
    body.target === 'router' || body.target === 'tutor' || body.target === 'socratic'
      ? (body.target as LearnedRuleTarget)
      : null;
  const rule = typeof body.rule === 'string' ? body.rule.trim() : '';
  const evidence = typeof body.evidence === 'string' && body.evidence.trim() ? body.evidence.trim() : 'Aturan manual guru/admin';
  const status: LearnedRuleStatus =
    body.status === 'draft' || body.status === 'disabled' ? body.status : 'active';

  if (!target || !rule) {
    res.status(400).json({ error: 'Field "target" (router|tutor|socratic) dan "rule" wajib diisi.' });
    return;
  }

  try {
    const added = await addLearnedRules([{ target, rule, evidence, status, source: 'manual' }]);
    res.json({ ok: true, added });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal menyimpan aturan baru.';
    res.status(500).json({ error: msg });
  }
});

app.patch('/api/learned-rules/:id', async (req: Request, res: Response) => {
  const id = String(req.params.id || '').trim();
  const body = isRecord(req.body) ? req.body : {};
  const status =
    body.status === 'draft' || body.status === 'active' || body.status === 'disabled'
      ? (body.status as LearnedRuleStatus)
      : null;
  if (!id || !status) {
    res.status(400).json({ error: 'Parameter id dan status (draft|active|disabled) wajib valid.' });
    return;
  }

  try {
    const updated = await updateLearnedRuleStatus(id, status);
    if (!updated) {
      res.status(404).json({ error: 'Aturan tidak ditemukan.' });
      return;
    }
    res.json({ ok: true, rule: updated });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal memperbarui status aturan.';
    res.status(500).json({ error: msg });
  }
});

app.delete('/api/learned-rules/:id', async (req: Request, res: Response) => {
  const id = String(req.params.id || '').trim();
  if (!id) {
    res.status(400).json({ error: 'Parameter id wajib diisi.' });
    return;
  }
  try {
    const removed = await deleteLearnedRule(id);
    if (!removed) {
      res.status(404).json({ error: 'Aturan tidak ditemukan.' });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal menghapus aturan.';
    res.status(500).json({ error: msg });
  }
});

// =====================================================================
// LMS SSO Authentication (Laravel JWT HS256) & Student Chat History API
// =====================================================================

app.post('/api/auth/lms-exchange', async (req: Request, res: Response) => {
  const body = isRecord(req.body) ? req.body : {};
  const token = typeof body.token === 'string' ? body.token.trim() : '';
  if (!token) {
    res.status(400).json({ error: 'Token SSO LMS wajib disertakan.' });
    return;
  }

  const verified = verifyLmsSsoToken(token);
  if (!verified) {
    res.status(401).json({ error: 'Token SSO LMS tidak valid atau sudah kedaluwarsa.' });
    return;
  }

  upsertUser(verified.user);
  rememberTrustedLmsOrigin(verified.lmsOrigin);
  const { sessionToken, expiresAt } = issueSessionToken(verified.user);

  const launchMode: LmsLaunchMode = verified.launchMode ?? (verified.moduleSlug ? 'module_guided' : 'free_tutor');
  let moduleContext = null;
  let activeSession = null;

  if (verified.moduleSlug) {
    const brief = await fetchLmsModuleBrief(verified.moduleSlug, {
      studentKey: verified.user.studentKey,
      lessonId: verified.lessonId,
      includeDraft: verified.user.role === 'teacher' || verified.user.role === 'admin',
      forceRefresh: true,
    });
    if (brief) {
      moduleContext = buildClientModuleSummary(brief, launchMode);
      const existing = findLatestSessionForModule(verified.user.id, brief.module.slug);
      if (existing) {
        updateSessionForUser(existing.id, verified.user.id, {
          lmsLessonId: brief.active_lesson ? String(brief.active_lesson.id) : verified.lessonId ?? null,
          launchMode,
          teachingStyle: verified.defaultMode ?? brief.module.default_mode,
        });
        dedupeEmptyModuleSessions(verified.user.id, brief.module.slug, existing.id);
        activeSession = getSessionDetailForUser(existing.id, verified.user.id) ?? existing;
      } else {
        activeSession = createSession(verified.user.id, {
          title: brief.module.title,
          subjectTag: brief.module.elements[0] ?? 'PAI',
          lmsModuleId: String(brief.module.id),
          lmsModuleSlug: brief.module.slug,
          lmsLessonId: brief.active_lesson ? String(brief.active_lesson.id) : verified.lessonId,
          launchMode,
          teachingStyle: verified.defaultMode ?? brief.module.default_mode,
        });
        dedupeEmptyModuleSessions(verified.user.id, brief.module.slug, activeSession.id);
      }
    }
  }

  res.json({
    user: verified.user,
    sessionToken,
    expiresAt,
    courseId: verified.courseId,
    topicTitle: verified.topicTitle,
    launchMode,
    moduleId: verified.moduleId,
    moduleSlug: verified.moduleSlug,
    lessonId: verified.lessonId,
    defaultMode: verified.defaultMode ?? moduleContext?.defaultMode,
    embed: verified.embed ?? false,
    allowedParentOrigins: Array.from(
      new Set([
        ...getAllowedLmsOrigins(),
        ...(verified.lmsOrigin ? [verified.lmsOrigin] : []),
      ])
    ),
    moduleContext,
    activeSession,
  });
});

app.get('/api/auth/dev-accounts', (_req: Request, res: Response) => {
  const enabled = isDevLmsLoginEnabled();
  const explicitPublic = (process.env.LMS_PUBLIC_URL || '').trim().replace(/\/+$/, '');
  const allowedList = (process.env.LMS_ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  const preferredOrigin =
    explicitPublic ||
    allowedList.find((o) => !/localhost|127\.0\.0\.1/i.test(o)) ||
    allowedList[0] ||
    'https://millatuna.jagattech.my.id';
  const lmsLoginUrl = preferredOrigin.endsWith('/login')
    ? preferredOrigin
    : `${preferredOrigin}/login`;

  res.json({
    enabled,
    accounts: enabled ? DEV_DEMO_STUDENTS : [],
    lmsLoginUrl,
  });
});

app.post('/api/auth/dev-login', (req: Request, res: Response) => {
  if (!isDevLmsLoginEnabled()) {
    res.status(403).json({ error: 'Mode login dev dinonaktifkan. Masuk melalui LMS resmi.' });
    return;
  }

  const body = isRecord(req.body) ? req.body : {};
  const requestedId = typeof body.studentId === 'string' ? body.studentId.trim() : '';
  const preset = DEV_DEMO_STUDENTS.find((s) => s.id === requestedId);

  const user: AuthenticatedStudentUser = preset
    ? preset
    : {
        id:
          requestedId ||
          `lms-dev-${(typeof body.name === 'string' ? body.name : 'siswa')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .slice(0, 28)}`,
        name:
          typeof body.name === 'string' && body.name.trim()
            ? body.name.trim().slice(0, 100)
            : DEV_DEMO_STUDENTS[0]!.name,
        className:
          typeof body.className === 'string' && body.className.trim()
            ? body.className.trim().slice(0, 60)
            : DEV_DEMO_STUDENTS[0]!.className,
        role: 'student',
        schoolId: 'dev-lms',
        authSource: 'dev',
      };

  upsertUser(user);
  const { sessionToken, expiresAt } = issueSessionToken(user);
  res.json({ user, sessionToken, expiresAt });
});

app.get('/api/auth/me', (req: Request, res: Response) => {
  const user = authenticateRequest(req);
  if (!user) {
    res.status(401).json({ error: 'Sesi belum terautentikasi. Silakan masuk melalui LMS.' });
    return;
  }
  res.json({ user });
});

app.get('/api/sessions', (req: Request, res: Response) => {
  const user = authenticateRequest(req);
  if (!user) {
    res.status(401).json({ error: 'Autentikasi diperlukan untuk melihat riwayat belajar.' });
    return;
  }
  const limit = Number(req.query.limit) || 50;
  res.json({ sessions: listSessionsForUser(user.id, limit) });
});

app.post('/api/sessions', (req: Request, res: Response) => {
  const user = authenticateRequest(req);
  if (!user) {
    res.status(401).json({ error: 'Autentikasi diperlukan untuk membuat sesi belajar.' });
    return;
  }
  const body = isRecord(req.body) ? req.body : {};
  const title = typeof body.title === 'string' ? body.title : undefined;
  const subjectTag = typeof body.subjectTag === 'string' ? body.subjectTag : undefined;
  const lmsModuleId = typeof body.lmsModuleId === 'string' ? body.lmsModuleId : undefined;
  const lmsModuleSlug = typeof body.lmsModuleSlug === 'string' ? body.lmsModuleSlug : undefined;
  const lmsLessonId = typeof body.lmsLessonId === 'string' ? body.lmsLessonId : undefined;
  const launchMode: LmsLaunchMode | undefined =
    body.launchMode === 'module_guided' ||
    body.launchMode === 'lesson_qa' ||
    body.launchMode === 'free_tutor'
      ? body.launchMode
      : undefined;
  const teachingStyle: LiveTeachingStyle = body.teachingStyle === 'direct' ? 'direct' : 'socratic';

  const forceNew = body.forceNew === true;

  upsertUser(user);
  if (lmsModuleSlug && !forceNew) {
    const existing = findLatestSessionForModule(user.id, lmsModuleSlug);
    if (existing) {
      updateSessionForUser(existing.id, user.id, {
        lmsLessonId: lmsLessonId ?? existing.lmsLessonId ?? null,
        launchMode: launchMode ?? existing.launchMode,
        teachingStyle,
      });
      dedupeEmptyModuleSessions(user.id, lmsModuleSlug, existing.id);
      const refreshed = getSessionDetailForUser(existing.id, user.id) ?? existing;
      res.json({ session: refreshed, reused: true });
      return;
    }
  }

  const session = createSession(user.id, {
    title,
    subjectTag,
    lmsModuleId,
    lmsModuleSlug,
    lmsLessonId,
    launchMode,
    teachingStyle,
  });
  res.status(201).json({ session });
});

app.get('/api/sessions/:id', (req: Request, res: Response) => {
  const user = authenticateRequest(req);
  if (!user) {
    res.status(401).json({ error: 'Autentikasi diperlukan.' });
    return;
  }
  const sessionId = String(req.params.id || '').trim();
  const detail = getSessionDetailForUser(sessionId, user.id);
  if (!detail) {
    res.status(404).json({ error: 'Sesi riwayat tidak ditemukan atau bukan milik akun ini.' });
    return;
  }
  res.json({ session: detail });
});

app.patch('/api/sessions/:id', (req: Request, res: Response) => {
  const user = authenticateRequest(req);
  if (!user) {
    res.status(401).json({ error: 'Autentikasi diperlukan.' });
    return;
  }
  const sessionId = String(req.params.id || '').trim();
  const body = isRecord(req.body) ? req.body : {};

  let layoutState: StoredLayoutState | undefined;
  if (isRecord(body.layoutState)) {
    const rawProgress = isRecord(body.layoutState.compiledProgress)
      ? body.layoutState.compiledProgress
      : undefined;
    let compiledProgress: StoredLayoutState['compiledProgress'];
    if (rawProgress) {
      compiledProgress = {};
      for (const [k, v] of Object.entries(rawProgress).slice(0, 60)) {
        if (!isRecord(v)) continue;
        const stepIdx = Number(v.lastStepIndex);
        const pkgVer = Number(v.packageVersion);
        if (!Number.isFinite(stepIdx) || stepIdx < 0) continue;
        compiledProgress[String(k).slice(0, 32)] = {
          packageVersion: Number.isFinite(pkgVer) && pkgVer > 0 ? Math.floor(pkgVer) : 1,
          lastStepIndex: Math.floor(stepIdx),
          completed: Boolean(v.completed),
          updatedAt: typeof v.updatedAt === 'string' ? v.updatedAt.slice(0, 40) : undefined,
        };
      }
    }
    layoutState = {
      leftY: typeof body.layoutState.leftY === 'number' ? body.layoutState.leftY : 64,
      rightY: typeof body.layoutState.rightY === 'number' ? body.layoutState.rightY : 118,
      lastFocusedItemId:
        typeof body.layoutState.lastFocusedItemId === 'string'
          ? body.layoutState.lastFocusedItemId
          : null,
      ...(compiledProgress ? { compiledProgress } : {}),
    };
  }

  const updated = updateSessionForUser(sessionId, user.id, {
    title: typeof body.title === 'string' ? body.title : undefined,
    subjectTag:
      typeof body.subjectTag === 'string'
        ? body.subjectTag
        : body.subjectTag === null
          ? null
          : undefined,
    teachingStyle:
      body.teachingStyle === 'socratic' || body.teachingStyle === 'direct'
        ? body.teachingStyle
        : undefined,
    boardItems: Array.isArray(body.boardItems) ? body.boardItems : undefined,
    layoutState,
    summaryContext: typeof body.summaryContext === 'string' ? body.summaryContext : undefined,
    masteredCount: typeof body.masteredCount === 'number' ? body.masteredCount : undefined,
  });

  if (!updated) {
    res.status(404).json({ error: 'Sesi riwayat tidak ditemukan atau bukan milik akun ini.' });
    return;
  }
  res.json({ session: updated });
});

app.post('/api/sessions/:id/messages', (req: Request, res: Response) => {
  const user = authenticateRequest(req);
  if (!user) {
    res.status(401).json({ error: 'Autentikasi diperlukan.' });
    return;
  }
  const sessionId = String(req.params.id || '').trim();
  const body = isRecord(req.body) ? req.body : {};
  const role: 'student' | 'tutor' | 'system' =
    body.role === 'student' || body.role === 'tutor' || body.role === 'system'
      ? body.role
      : 'tutor';
  const kind: 'voice' | 'text' | 'board_action' | 'socratic_eval' =
    body.kind === 'voice' ||
    body.kind === 'text' ||
    body.kind === 'board_action' ||
    body.kind === 'socratic_eval'
      ? body.kind
      : 'text';
  const content = typeof body.content === 'string' ? body.content.trim() : '';
  if (!content) {
    res.status(400).json({ error: 'Isi pesan tidak boleh kosong.' });
    return;
  }
  const msg = appendSessionMessage(sessionId, user.id, {
    role,
    kind,
    content,
    meta: isRecord(body.meta) ? body.meta : undefined,
  });
  if (!msg) {
    res.status(404).json({ error: 'Sesi riwayat tidak ditemukan atau bukan milik akun ini.' });
    return;
  }
  res.status(201).json({ message: msg });
});

app.delete('/api/sessions/:id', (req: Request, res: Response) => {
  const user = authenticateRequest(req);
  if (!user) {
    res.status(401).json({ error: 'Autentikasi diperlukan.' });
    return;
  }
  const sessionId = String(req.params.id || '').trim();
  const ok = deleteSessionForUser(sessionId, user.id);
  if (!ok) {
    res.status(404).json({ error: 'Sesi riwayat tidak ditemukan atau bukan milik akun ini.' });
    return;
  }
  res.json({ ok: true });
});

// Authenticated client endpoint to fetch/switch LMS module context without re-issuing JWT
app.get('/api/lms/modules/:slug/context', async (req: Request, res: Response) => {
  const user = authenticateRequest(req);
  if (!user) {
    res.status(401).json({ error: 'Autentikasi diperlukan untuk memuat konteks modul LMS.' });
    return;
  }
  const slug = String(req.params.slug || '').trim();
  const lessonId = typeof req.query.lessonId === 'string' ? req.query.lessonId.trim() : undefined;
  const launchMode: LmsLaunchMode =
    req.query.launchMode === 'lesson_qa'
      ? 'lesson_qa'
      : req.query.launchMode === 'free_tutor'
        ? 'free_tutor'
        : 'module_guided';

  const brief = await fetchLmsModuleBrief(slug, {
    studentKey: user.studentKey,
    lessonId,
    includeDraft: user.role === 'teacher' || user.role === 'admin',
    forceRefresh: req.query.refresh === '1',
  });
  if (!brief) {
    res.status(404).json({ error: 'Konteks modul LMS tidak ditemukan atau server LMS belum aktif.' });
    return;
  }

  res.json({
    moduleContext: buildClientModuleSummary(brief, launchMode),
  });
});

// Authenticated client endpoint to manually mark a module lesson completed and sync back to LMS
app.post('/api/lms/modules/:slug/lessons/:lessonId/complete', async (req: Request, res: Response) => {
  const user = authenticateRequest(req);
  if (!user) {
    res.status(401).json({ error: 'Autentikasi diperlukan.' });
    return;
  }
  const slug = String(req.params.slug || '').trim();
  const lessonId = Math.round(Number(req.params.lessonId));
  if (!slug || !Number.isFinite(lessonId) || lessonId <= 0) {
    res.status(400).json({ error: 'slug dan lessonId wajib valid.' });
    return;
  }

  const brief = await fetchLmsModuleBrief(slug, {
    studentKey: user.studentKey,
    lessonId,
  });
  const body = isRecord(req.body) ? req.body : {};
  const sessionId = typeof body.sessionId === 'string' ? body.sessionId : null;
  const masterySummary =
    typeof body.masterySummary === 'string' && body.masterySummary.trim()
      ? body.masterySummary.trim()
      : 'Diselesaikan oleh siswa dari ruang AI Tutor.';

  const webhookRes = await emitLmsWebhookEvent({
    eventType: 'lesson.mastered',
    studentId: user.id,
    studentKey: user.studentKey,
    moduleId: brief?.module.id ?? null,
    moduleSlug: slug,
    lessonId,
    ngajarinSessionId: sessionId,
    payload: {
      mastery_summary: masterySummary,
      mastery_score: 100,
    },
  });

  invalidateModuleBriefCache(slug, user.studentKey);
  const refreshed = await fetchLmsModuleBrief(slug, {
    studentKey: user.studentKey,
    lessonId,
    forceRefresh: true,
  });

  res.json({
    ok: webhookRes.ok,
    progressPercent: webhookRes.progressPercent ?? refreshed?.student_context.progress_percent ?? 0,
    completedLessonIds:
      webhookRes.completedLessonIds ?? refreshed?.student_context.completed_lesson_ids ?? [],
    moduleContext: refreshed ? buildClientModuleSummary(refreshed, 'module_guided') : null,
  });
});

// Static pre-baked audio serving for 1x teacher-compiled LMS module lessons (immutable cache)
app.get('/api/compiled-audio/:file', (req: Request, res: Response) => {
  const fileName = String(req.params.file || '').trim();
  const fullPath = resolveCompiledAudioFilePath(fileName);
  if (!fullPath) {
    res.status(400).json({ error: 'Nama file audio tidak valid.' });
    return;
  }
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.sendFile(fullPath, (err) => {
    if (err && !res.headersSent) {
      res.status(404).json({ error: 'Audio kompilasi tidak ditemukan.' });
    }
  });
});

// Server-to-server endpoint called by Laravel LMS when teacher clicks "Generate Paket AI (1x)"
app.post('/api/lms/compile-lesson', async (req: Request, res: Response) => {
  if (!verifyLmsApiKey(req)) {
    res.status(401).json({ error: 'X-LMS-API-Key tidak valid.' });
    return;
  }
  const body = isRecord(req.body) ? req.body : {};
  const teachingStyle: LiveTeachingStyle = body.teachingStyle === 'direct' ? 'direct' : 'socratic';

  let brief: LmsModuleBrief | null = null;
  if (isRecord(body.brief) && isRecord(body.brief.module) && isRecord(body.brief.active_lesson)) {
    brief = body.brief as unknown as LmsModuleBrief;
  } else if (typeof body.moduleSlug === 'string' && body.moduleSlug.trim()) {
    brief = await fetchLmsModuleBrief(body.moduleSlug.trim(), {
      lessonId: typeof body.lessonId === 'number' || typeof body.lessonId === 'string' ? body.lessonId : undefined,
      forceRefresh: true,
    });
  }

  if (!brief || !brief.active_lesson) {
    res.status(400).json({ error: 'Data brief modul/sub-bab tidak lengkap untuk dikompilasi.' });
    return;
  }

  try {
    console.log(
      `[LMS Compile] Compiling 1x lesson "${brief.active_lesson.title}" (module=${brief.module.slug}, style=${teachingStyle})...`
    );
    const compiled = await compileLmsModuleLesson(brief, teachingStyle);
    invalidateModuleBriefCache(brief.module.slug);
    console.log(
      `[LMS Compile] Done "${compiled.lessonTitle}" -> ${compiled.stepsCount} steps (~${compiled.estimatedDurationSec}s)`
    );
    res.json({ compiled });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal menyusun paket pelajaran AI.';
    console.error('[LMS Compile] Error:', msg);
    res.status(500).json({ error: msg });
  }
});

// Async start endpoint so Laravel LMS never hits PHP 60s timeout & can show real-time progress!
app.post('/api/lms/compile-lesson-async', async (req: Request, res: Response) => {
  if (!verifyLmsApiKey(req)) {
    res.status(401).json({ error: 'X-LMS-API-Key tidak valid.' });
    return;
  }
  const body = isRecord(req.body) ? req.body : {};
  const teachingStyle: LiveTeachingStyle = body.teachingStyle === 'direct' ? 'direct' : 'socratic';

  let brief: LmsModuleBrief | null = null;
  if (isRecord(body.brief) && isRecord(body.brief.module) && isRecord(body.brief.active_lesson)) {
    brief = body.brief as unknown as LmsModuleBrief;
  } else if (typeof body.moduleSlug === 'string' && body.moduleSlug.trim()) {
    brief = await fetchLmsModuleBrief(body.moduleSlug.trim(), {
      lessonId:
        typeof body.lessonId === 'number' || typeof body.lessonId === 'string'
          ? body.lessonId
          : undefined,
      forceRefresh: true,
    });
  }

  if (!brief || !brief.active_lesson) {
    res.status(400).json({ error: 'Data brief modul/sub-bab tidak lengkap untuk dikompilasi.' });
    return;
  }

  const job = startCompileLessonJob(brief, teachingStyle);
  invalidateModuleBriefCache(brief.module.slug);
  console.log(
    `[LMS Compile:Async] Started ${job.jobId} for "${job.lessonTitle}" (module=${job.moduleSlug}, style=${teachingStyle})`
  );
  res.status(202).json({
    jobId: job.jobId,
    status: job.status,
    stage: job.stage,
    percent: job.percent,
    stageLabel: job.stageLabel,
    completedSteps: job.completedSteps,
    totalSteps: job.totalSteps,
  });
});

// Poll real-time compile progress (returns compiled payload once status === 'completed')
app.get('/api/lms/compile-jobs/:jobId', (req: Request, res: Response) => {
  if (!verifyLmsApiKey(req)) {
    res.status(401).json({ error: 'X-LMS-API-Key tidak valid.' });
    return;
  }
  const jobId = String(req.params.jobId || '').trim();
  const job = getCompileLessonJob(jobId);
  if (!job) {
    res.status(404).json({ error: 'Job kompilasi tidak ditemukan atau sudah kedaluwarsa.' });
    return;
  }
  res.json({
    jobId: job.jobId,
    status: job.status,
    stage: job.stage,
    percent: job.percent,
    stageLabel: job.stageLabel,
    completedSteps: job.completedSteps,
    totalSteps: job.totalSteps,
    elapsedSec: Math.max(0, Math.round((Date.now() - job.startedAt) / 1000)),
    compiled: job.status === 'completed' ? job.compiled : undefined,
    error: job.status === 'failed' ? job.error : undefined,
  });
});

// Server-to-server endpoint to re-synthesize audio for a single teacher-edited step
app.post('/api/lms/resynthesize-step-audio', async (req: Request, res: Response) => {
  if (!verifyLmsApiKey(req)) {
    res.status(401).json({ error: 'X-LMS-API-Key tidak valid.' });
    return;
  }
  const body = isRecord(req.body) ? req.body : {};
  const narration = typeof body.narration === 'string' ? body.narration.trim() : '';
  if (!narration) {
    res.status(400).json({ error: 'Field "narration" wajib diisi.' });
    return;
  }
  try {
    const audio = await resynthesizeSingleStepAudio(narration);
    if (!audio) {
      res.status(502).json({ error: 'Gagal menghasilkan audio TTS untuk langkah ini.' });
      return;
    }
    res.json({ audio });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal menghasilkan audio TTS.';
    res.status(500).json({ error: msg });
  }
});

// Server-to-server endpoint to delete orphan compiled audio files when modules/lessons are deleted or regenerated
app.post('/api/lms/cleanup-compiled-audio', async (req: Request, res: Response) => {
  if (!verifyLmsApiKey(req)) {
    res.status(401).json({ error: 'X-LMS-API-Key tidak valid.' });
    return;
  }
  const body = isRecord(req.body) ? req.body : {};
  const audioFiles = Array.isArray(body.audioFiles)
    ? body.audioFiles.filter((f): f is string => typeof f === 'string' && f.trim().length > 0)
    : [];
  if (audioFiles.length === 0) {
    res.json({ ok: true, deletedCount: 0, deleted: [] });
    return;
  }
  try {
    const result = await deleteCompiledAudioFiles(audioFiles);
    console.log(`[LMS:Cleanup] Deleted ${result.deleted.length} orphan compiled audio file(s).`);
    res.json({ ok: true, deletedCount: result.deleted.length, deleted: result.deleted });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal membersihkan file audio.';
    res.status(500).json({ error: msg });
  }
});

// Server-to-server endpoint: parse free-form teacher PDF/DOCX into structured LMS module draft (supports scanned PDF via Gemini Multimodal)
app.post('/api/lms/parse-module-document', async (req: Request, res: Response) => {
  if (!verifyLmsApiKey(req)) {
    res.status(401).json({ error: 'X-LMS-API-Key tidak valid.' });
    return;
  }
  const body = isRecord(req.body) ? req.body : {};
  const filename =
    typeof body.filename === 'string' && body.filename.trim() ? body.filename.trim() : 'materi.pdf';
  const extractedText = typeof body.extractedText === 'string' ? body.extractedText : undefined;
  const pdfBase64 = typeof body.pdfBase64 === 'string' ? body.pdfBase64 : undefined;
  const gradeLevelHint = typeof body.gradeLevelHint === 'string' ? body.gradeLevelHint : undefined;
  const semesterHint = typeof body.semesterHint === 'string' ? body.semesterHint : undefined;
  const aiDefaultModeHint =
    typeof body.aiDefaultModeHint === 'string' ? body.aiDefaultModeHint : undefined;
  const availableElements = Array.isArray(body.availableElements)
    ? body.availableElements
        .filter((e): e is { slug: string; name: string } => isRecord(e) && typeof e.slug === 'string')
        .map((e) => ({ slug: e.slug, name: typeof e.name === 'string' ? e.name : e.slug }))
    : undefined;

  try {
    const draft = await parseModuleDocumentWithAi({
      filename,
      extractedText,
      pdfBase64,
      gradeLevelHint,
      semesterHint,
      aiDefaultModeHint,
      availableElements,
    });
    console.log(
      `[LMS:DocParse] Parsed "${filename}" -> "${draft.title}" (${draft.lessons.length} sub-bab, multimodal=${draft.usedMultimodalPdf}, model=${draft.modelUsed})`
    );
    res.json({ ok: true, draft });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal memproses dokumen dengan AI.';
    console.error('[LMS:DocParse] Error:', msg);
    res.status(500).json({ error: msg });
  }
});

// Authenticated endpoint to record when student clicks "Buka Penjelasan" on a Socratic card
app.post('/api/lms/socratic-revealed', (req: Request, res: Response) => {
  const user = authenticateRequest(req);
  if (!user) {
    res.status(401).json({ error: 'Autentikasi diperlukan.' });
    return;
  }
  const body = isRecord(req.body) ? req.body : {};
  const moduleSlug = typeof body.moduleSlug === 'string' ? body.moduleSlug.trim() : '';
  const lessonId =
    typeof body.lessonId === 'number' || typeof body.lessonId === 'string'
      ? Number(body.lessonId) || null
      : null;
  const cardId = typeof body.cardId === 'string' && body.cardId.trim() ? body.cardId.trim() : 'socratic-card';
  const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : null;
  const hintsUsed =
    typeof body.hintsUsed === 'number' && Number.isFinite(body.hintsUsed)
      ? Math.max(0, Math.floor(body.hintsUsed))
      : 0;
  const attemptCount =
    typeof body.attemptCount === 'number' && Number.isFinite(body.attemptCount)
      ? Math.max(1, Math.floor(body.attemptCount))
      : 1;
  const revealSummary =
    typeof body.revealSummary === 'string' ? body.revealSummary.trim().slice(0, 500) : undefined;

  if (moduleSlug) {
    void emitLmsWebhookEvent({
      eventType: 'socratic.evaluated',
      studentId: user.id,
      studentKey: user.studentKey,
      moduleSlug,
      lessonId,
      ngajarinSessionId: sessionId,
      payload: {
        card_id: cardId,
        verdict: 'stuck',
        status: 'needs_review',
        attempt_count: attemptCount,
        hints_used: hintsUsed,
        revealed: true,
        takeaway: revealSummary,
      },
    });
  }
  res.json({ ok: true });
});

// Authenticated student endpoint for fast contextual Q&A / interruption during Compiled Module playback
app.post('/api/lms/module-detour', async (req: Request, res: Response) => {
  const user = authenticateRequest(req);
  if (!user) {
    res.status(401).json({ error: 'Autentikasi diperlukan.' });
    return;
  }
  const body = isRecord(req.body) ? req.body : {};
  const moduleSlug = typeof body.moduleSlug === 'string' ? body.moduleSlug.trim() : '';
  const lessonId =
    typeof body.lessonId === 'number' || typeof body.lessonId === 'string'
      ? body.lessonId
      : undefined;
  const studentMessage = typeof body.studentMessage === 'string' ? body.studentMessage.trim() : '';
  const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : null;
  const currentStepIndex =
    typeof body.currentStepIndex === 'number' && Number.isFinite(body.currentStepIndex)
      ? Math.max(0, Math.floor(body.currentStepIndex))
      : 0;
  const totalSteps =
    typeof body.totalSteps === 'number' && Number.isFinite(body.totalSteps)
      ? Math.max(1, Math.floor(body.totalSteps))
      : 1;
  const stepsSummarySoFar = Array.isArray(body.stepsSummarySoFar)
    ? body.stepsSummarySoFar.filter((s): s is string => typeof s === 'string').slice(-12)
    : [];
  const currentStepNarration =
    typeof body.currentStepNarration === 'string' ? body.currentStepNarration.trim() : undefined;

  if (!moduleSlug || !studentMessage) {
    res.status(400).json({ error: 'moduleSlug dan studentMessage wajib diisi.' });
    return;
  }

  const brief = await fetchLmsModuleBrief(moduleSlug, {
    studentKey: user.studentKey,
    lessonId,
  });
  if (!brief) {
    res.status(404).json({ error: 'Konteks modul LMS tidak ditemukan.' });
    return;
  }

  const boardSelection = isRecord(body.boardSelection)
    ? {
        itemId: typeof body.boardSelection.itemId === 'string' ? body.boardSelection.itemId : undefined,
        label: typeof body.boardSelection.label === 'string' ? body.boardSelection.label : undefined,
        detailText:
          typeof body.boardSelection.detailText === 'string' ? body.boardSelection.detailText : undefined,
        action:
          body.boardSelection.action === 'repeat' || body.boardSelection.action === 'point'
            ? (body.boardSelection.action as 'repeat' | 'point')
            : ('explain' as const),
      }
    : undefined;

  const recentDetourTurns = Array.isArray(body.recentDetourTurns)
    ? body.recentDetourTurns
        .filter(
          (t): t is { role: 'student' | 'tutor'; text: string } =>
            isRecord(t) &&
            (t.role === 'student' || t.role === 'tutor') &&
            typeof t.text === 'string' &&
            t.text.trim().length > 0
        )
        .slice(-6)
    : [];

  try {
    const result = await evaluateModuleDetour({
      brief,
      studentMessage,
      currentStepIndex,
      totalSteps,
      stepsSummarySoFar,
      currentStepNarration,
      boardSelection,
      recentDetourTurns,
    });

    if (sessionId) {
      appendSessionMessage(sessionId, user.id, {
        role: 'student',
        kind: 'text',
        content: studentMessage,
        meta: { detourStepIndex: currentStepIndex },
      });
      appendSessionMessage(sessionId, user.id, {
        role: 'tutor',
        kind: 'text',
        content: result.replyNarration,
        meta: { detourIntent: result.intent },
      });
    }

    if (result.shouldLogStruggle) {
      void emitLmsWebhookEvent({
        eventType: 'student.interruption',
        studentId: user.id,
        studentKey: user.studentKey,
        moduleId: brief.module.id,
        moduleSlug: brief.module.slug,
        lessonId: brief.active_lesson?.id ?? (lessonId ? Number(lessonId) : null),
        ngajarinSessionId: sessionId,
        payload: {
          topic: result.struggleTopic || boardSelection?.label || 'Pertanyaan Selaan Siswa',
          student_question: studentMessage,
          tutor_answer: result.replyNarration,
          matched_misconception: result.matchedMisconception,
        },
      });
    }

    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal memproses pertanyaan selaan.';
    console.error('[ModuleDetour] Error:', msg);
    res.status(500).json({ error: msg });
  }
});

// Server-to-server endpoint for Laravel LMS teacher dashboard
app.get('/api/lms/students/:studentId/summary', (req: Request, res: Response) => {
  if (!verifyLmsApiKey(req)) {
    res.status(401).json({ error: 'X-LMS-API-Key tidak valid.' });
    return;
  }
  const studentId = String(req.params.studentId || '').trim();
  if (!studentId) {
    res.status(400).json({ error: 'studentId wajib diisi.' });
    return;
  }
  res.json(getStudentProgressSummary(studentId));
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server });
wss.on('error', (err) => {
  console.error('[WSS] Server error:', err.message);
});

function sendToClient(ws: WebSocket, payload: ServerToClientMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sanitizeLiveTranscriptText(raw: string): string {
  return raw
    .replace(/(?:call|response):[a-z_]+\{[^}]*\}\s*/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseClientMessage(raw: RawData): ClientToServerMessage | null {
  try {
    const text = typeof raw === 'string' ? raw : raw.toString('utf8');
    const parsed: unknown = JSON.parse(text);
    if (!isRecord(parsed) || typeof parsed.type !== 'string') {
      return null;
    }

    switch (parsed.type) {
      case 'setup':
        return {
          type: 'setup',
          config: isRecord(parsed.config) ? (parsed.config as SetupConfigPayload) : undefined,
        };
      case 'audio':
        if (typeof parsed.data !== 'string') return null;
        return {
          type: 'audio',
          data: parsed.data,
          mimeType: typeof parsed.mimeType === 'string' ? parsed.mimeType : undefined,
        };
      case 'audio_stream_end':
        return { type: 'audio_stream_end' };
      case 'text':
        if (typeof parsed.text !== 'string') return null;
        return { type: 'text', text: parsed.text };
      case 'image':
        if (typeof parsed.data !== 'string' || typeof parsed.mimeType !== 'string') return null;
        return {
          type: 'image',
          data: parsed.data,
          mimeType: parsed.mimeType,
          prompt: typeof parsed.prompt === 'string' ? parsed.prompt : undefined,
          imageId: typeof parsed.imageId === 'string' ? parsed.imageId : undefined,
        };
      case 'tool_response':
        if (!Array.isArray(parsed.functionResponses)) return null;
        return {
          type: 'tool_response',
          functionResponses: parsed.functionResponses.filter(
            (item): item is ToolResponseItemPayload =>
              isRecord(item) &&
              typeof item.id === 'string' &&
              typeof item.name === 'string' &&
              isRecord(item.response)
          ),
        };
      case 'end_session':
        return { type: 'end_session' };
      default:
        return null;
    }
  } catch {
    return null;
  }
}

wss.on('connection', (ws: WebSocket) => {
  console.log('[WS] Client connected');

  let liveSession: Session | null = null;
  let isSessionClosing = false;
  let readySent = false;
  let activeModel = DEFAULT_LIVE_MODEL;
  let activeVoice = DEFAULT_VOICE_NAME;

  let isNgajarinLivePreset = false;
  let liveSessionApiKey = '';
  let liveUserTranscriptBuf = '';
  let liveAiTranscriptBuf = '';
  let pendingToolExecutions = 0;
  let authenticatedLiveUser: AuthenticatedStudentUser | null = null;
  let activeChatSessionId: string | null = null;
  let activeModuleBrief: LmsModuleBrief | null = null;
  let activeLaunchMode: LmsLaunchMode = 'free_tutor';
  let activeTeachingStyle: LiveTeachingStyle = 'socratic';
  let sessionStartedWebhookSent = false;
  let lastSavedTextTurnAt = 0;
  let hadBoardToolInCurrentTurn = false;
  let hadSocraticToolInCurrentTurn = false;
  let hasActiveSocraticCard = false;
  let socraticTurnsWithoutCard = 0;

  const closeLiveSession = (notifyClient = false, reason?: string): void => {
    if (sessionStartedWebhookSent && authenticatedLiveUser) {
      sessionStartedWebhookSent = false;
      void emitLmsWebhookEvent({
        eventType: 'session.ended',
        studentId: authenticatedLiveUser.id,
        studentKey: authenticatedLiveUser.studentKey,
        moduleId: activeModuleBrief?.module.id ?? null,
        moduleSlug: activeModuleBrief?.module.slug ?? null,
        lessonId: activeModuleBrief?.active_lesson?.id ?? null,
        ngajarinSessionId: activeChatSessionId,
        payload: {
          reason: reason || 'closed',
          teaching_style: activeTeachingStyle,
          launch_mode: activeLaunchMode,
        },
      });
    }
    if (liveSession) {
      isSessionClosing = true;
      try {
        liveSession.close();
      } catch (err) {
        console.warn('[Gemini] Error while closing session:', err);
      }
      liveSession = null;
    }
    readySent = false;
    if (notifyClient) {
      sendToClient(ws, { type: 'session_closed', reason });
    }
  };

  const handleGeminiMessage = (message: LiveServerMessage): void => {
    if (message.setupComplete) {
      if (!readySent) {
        readySent = true;
        sendToClient(ws, {
          type: 'ready',
          model: activeModel,
          voiceName: activeVoice,
          sessionId: message.setupComplete.sessionId,
        });
      }
      return;
    }

    if (message.toolCall?.functionCalls && message.toolCall.functionCalls.length > 0) {
      const functionCalls: OutgoingToolCallItem[] = message.toolCall.functionCalls.map((call) => ({
        id: call.id ?? `call-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        name: call.name ?? 'unknown_tool',
        args: isRecord(call.args) ? call.args : {},
      }));
      if (
        functionCalls.some((c) =>
          [
            'write_board_note',
            'show_quran_ayah',
            'show_dalil_card',
            'draw_schema',
            'draw_chart',
            'draw_table',
            'render_math',
            'show_diagram',
            'highlight_board_item',
            'show_socratic_card',
            'update_socratic_card',
          ].includes(c.name)
        )
      ) {
        hadBoardToolInCurrentTurn = true;
      }
      for (const c of functionCalls) {
        if (c.name === 'show_socratic_card') {
          hadSocraticToolInCurrentTurn = true;
          hasActiveSocraticCard = true;
          socraticTurnsWithoutCard = 0;
        } else if (c.name === 'update_socratic_card') {
          hadSocraticToolInCurrentTurn = true;
          const st = typeof c.args.status === 'string' ? c.args.status : '';
          if (st === 'mastered' || st === 'needs_review') {
            hasActiveSocraticCard = false;
            socraticTurnsWithoutCard = 0;
          }
        } else if (c.name === 'clear_board') {
          hasActiveSocraticCard = false;
          socraticTurnsWithoutCard = 0;
        }
      }
      console.log(
        '[Gemini -> Server/Client] Tool calls:',
        functionCalls.map((c) => `${c.name}(${c.id})`).join(', ')
      );

      if (isNgajarinLivePreset) {
        // Execute verified deterministic whiteboard tools directly on the server!
        // Pause forwarding incoming mic PCM chunks while tool responses are pending
        // to prevent Gemini Live 1007 / CONTENT_TYPE_AUDIO protocol collisions.
        pendingToolExecutions += 1;
        void (async () => {
          try {
            const functionResponses: FunctionResponse[] = [];
            for (const call of functionCalls) {
              const result = await executeLiveBoardTool(
                liveSessionApiKey || getPrimaryApiKey(),
                call.name,
                call.args,
                {
                  user: authenticatedLiveUser,
                  sessionId: activeChatSessionId,
                  moduleBrief: activeModuleBrief,
                  launchMode: activeLaunchMode,
                  onModuleBriefUpdated: (nextBrief) => {
                    activeModuleBrief = nextBrief;
                    if (authenticatedLiveUser && activeChatSessionId && nextBrief.active_lesson) {
                      updateSessionForUser(activeChatSessionId, authenticatedLiveUser.id, {
                        lmsLessonId: String(nextBrief.active_lesson.id),
                      });
                    }
                  },
                }
              );
              if (result.boardAction) {
                sendToClient(ws, { type: 'board_action', action: result.boardAction });
                if (result.boardAction.kind === 'update_socratic_card') {
                  recordLearningLog({
                    type: 'socratic_evaluation',
                    topic: activeModuleBrief?.module.title || 'Mode Live Guided Socratic',
                    studentInput: result.boardAction.studentAnswer,
                    aiResponse: `${result.boardAction.feedback}${
                      result.boardAction.probingQuestion ? ` | ${result.boardAction.probingQuestion}` : ''
                    }`,
                    modelUsed: activeModel,
                    meta: {
                      mode: 'live_duplex',
                      cardId: result.boardAction.cardId,
                      verdict: result.boardAction.verdict,
                      status: result.boardAction.status,
                    },
                  });
                  if (authenticatedLiveUser) {
                    void emitLmsWebhookEvent({
                      eventType: 'socratic.evaluated',
                      studentId: authenticatedLiveUser.id,
                      studentKey: authenticatedLiveUser.studentKey,
                      moduleId: activeModuleBrief?.module.id ?? null,
                      moduleSlug: activeModuleBrief?.module.slug ?? null,
                      lessonId: activeModuleBrief?.active_lesson?.id ?? null,
                      ngajarinSessionId: activeChatSessionId,
                      payload: {
                        card_id: result.boardAction.cardId,
                        student_question: result.boardAction.studentAnswer,
                        tutor_answer: result.boardAction.feedback,
                        verdict: result.boardAction.verdict,
                        status: result.boardAction.status,
                        takeaway: result.boardAction.takeaway,
                      },
                    });
                  }
                  if (authenticatedLiveUser && activeChatSessionId) {
                    appendSessionMessage(activeChatSessionId, authenticatedLiveUser.id, {
                      role: 'tutor',
                      kind: 'socratic_eval',
                      content: `[Uji Logika: ${result.boardAction.status}] ${result.boardAction.feedback}`,
                      meta: {
                        cardId: result.boardAction.cardId,
                        verdict: result.boardAction.verdict,
                        status: result.boardAction.status,
                      },
                    });
                  }
                } else if (
                  result.boardAction.kind === 'write_board_note' &&
                  result.boardAction.style === 'title' &&
                  authenticatedLiveUser &&
                  activeChatSessionId
                ) {
                  appendSessionMessage(activeChatSessionId, authenticatedLiveUser.id, {
                    role: 'system',
                    kind: 'board_action',
                    content: result.boardAction.text,
                    meta: { style: 'title', id: result.boardAction.id },
                  });
                }
              }
              functionResponses.push({
                id: call.id,
                name: call.name,
                response: result.toolResponse,
              });
            }
            if (liveSession && functionResponses.length > 0) {
              try {
                liveSession.sendToolResponse({ functionResponses });
              } catch (err) {
                console.error('[Live] Failed to send server tool responses:', err);
              }
            }
          } finally {
            pendingToolExecutions = Math.max(0, pendingToolExecutions - 1);
          }
        })();
      } else {
        sendToClient(ws, { type: 'tool_call', functionCalls });
      }
    }

    if (message.toolCallCancellation?.ids && message.toolCallCancellation.ids.length > 0) {
      pendingToolExecutions = 0;
      sendToClient(ws, {
        type: 'tool_call_cancellation',
        ids: message.toolCallCancellation.ids,
      });
    }

    const content = message.serverContent;
    if (!content) return;

    if (content.interrupted) {
      sendToClient(ws, { type: 'interrupted' });
    }

    if (content.inputTranscription?.text) {
      liveUserTranscriptBuf += content.inputTranscription.text;
      sendToClient(ws, {
        type: 'transcript',
        role: 'user',
        text: content.inputTranscription.text,
        finished: content.inputTranscription.finished,
      });
    }

    if (content.outputTranscription?.text) {
      liveAiTranscriptBuf += content.outputTranscription.text;
      sendToClient(ws, {
        type: 'transcript',
        role: 'assistant',
        text: content.outputTranscription.text,
        finished: content.outputTranscription.finished,
      });
    }

    if (content.modelTurn?.parts) {
      for (const part of content.modelTurn.parts) {
        if (part.inlineData?.data) {
          const mimeType = part.inlineData.mimeType ?? 'audio/pcm;rate=24000';
          if (mimeType.startsWith('audio/')) {
            sendToClient(ws, {
              type: 'audio',
              data: part.inlineData.data,
              mimeType,
            });
          }
        } else if (part.text && !part.thought) {
          sendToClient(ws, {
            type: 'transcript',
            role: 'assistant',
            text: part.text,
          });
        }
      }
    }

    if (content.turnComplete) {
      const cleanUser = sanitizeLiveTranscriptText(liveUserTranscriptBuf);
      const cleanAi = sanitizeLiveTranscriptText(liveAiTranscriptBuf);
      if (isNgajarinLivePreset && (cleanUser || cleanAi)) {
        recordLearningLog({
          type: 'voice_or_followup_chat',
          topic: 'Mode Live Kak Arin',
          studentInput: cleanUser || undefined,
          aiResponse: cleanAi || undefined,
          modelUsed: activeModel,
          meta: {
            mode: 'live_duplex',
            userId: authenticatedLiveUser?.id,
            sessionId: activeChatSessionId ?? undefined,
          },
        });
        if (authenticatedLiveUser && activeChatSessionId) {
          // Avoid duplicating if student just sent an explicit text message < 3s ago
          if (cleanUser && Date.now() - lastSavedTextTurnAt > 3000) {
            appendSessionMessage(activeChatSessionId, authenticatedLiveUser.id, {
              role: 'student',
              kind: 'voice',
              content: cleanUser,
            });
          }
          if (cleanAi) {
            appendSessionMessage(activeChatSessionId, authenticatedLiveUser.id, {
              role: 'tutor',
              kind: 'voice',
              content: cleanAi,
            });
          }
          const refreshed = getSessionDetailForUser(activeChatSessionId, authenticatedLiveUser.id);
          if (refreshed) {
            sendToClient(ws, {
              type: 'session_synced',
              sessionId: refreshed.id,
              title: refreshed.title,
            });
          }
        }
        // Silent Auto-Nudge: if Kak Arin spoke a substantive explanation (>130 chars) without
      // calling ANY whiteboard tool, inject a silent turnComplete:false reminder so the very
      // next turn (whether triggered by voice or text) writes/highlights on the board!
      if (
        isNgajarinLivePreset &&
        liveSession &&
        !hadBoardToolInCurrentTurn &&
        cleanAi.length >= 130
      ) {
        try {
          liveSession.sendClientContent({
            turns: [
              {
                role: 'user',
                parts: [
                  {
                    text: '[PENGINGAT_PAPAN_SENYAP] Giliran penjelasan barusan hanya suara tanpa menulis atau menyorot di papan tulis. Pada giliran penjelasan/pendalaman berikutnya, WAJIB panggil minimal 1 tool papan tulis (write_board_note / draw_schema / draw_chart / draw_table / show_dalil_card / show_quran_ayah / highlight_board_item) sebelum atau sambil berbicara agar siswa tetap mendapat catatan visual!',
                  },
                ],
              },
            ],
            turnComplete: false,
          });
        } catch {
          // Non-fatal
        }
      }

      // Silent Socratic Auto-Nudge: in Socratic mode, if Kak Arin has explained material for
      // >= 2 substantive turns without showing a Socratic card (and none is currently active),
      // inject a silent turnComplete:false reminder so the next turn triggers show_socratic_card!
      if (
        isNgajarinLivePreset &&
        liveSession &&
        activeTeachingStyle === 'socratic' &&
        !hasActiveSocraticCard &&
        !hadSocraticToolInCurrentTurn &&
        cleanAi.length >= 110
      ) {
        socraticTurnsWithoutCard += 1;
        if (socraticTurnsWithoutCard >= 2) {
          socraticTurnsWithoutCard = 0;
          try {
            liveSession.sendClientContent({
              turns: [
                {
                  role: 'user',
                  parts: [
                    {
                      text: '[PENGINGAT_SOCRATIC_SENYAP] Kamu sedang berada di MODE GUIDED SOCRATIC dan sudah menjelaskan materi selama 2 giliran tanpa memunculkan Kartu Uji Logika. Pada giliran berikutnya, WAJIB panggil tool show_socratic_card untuk menguji pemahaman/penalaran siswa di papan tulis (JANGAN hanya bertanya lewat suara tanpa kartu)!',
                    },
                  ],
                },
              ],
              turnComplete: false,
            });
          } catch {
            // Non-fatal
          }
        }
      }
      hadBoardToolInCurrentTurn = false;
      hadSocraticToolInCurrentTurn = false;
      liveUserTranscriptBuf = '';
        liveAiTranscriptBuf = '';
      }
      sendToClient(ws, { type: 'turn_complete' });
    }
  };

  const startGeminiSession = async (configPayload?: SetupConfigPayload): Promise<void> => {
    const slots = getGeminiKeySlots();
    if (slots.length === 0) {
      sendToClient(ws, {
        type: 'error',
        message:
          'GEMINI_API_KEY belum diatur di server/.env. Salin server/.env.example menjadi server/.env lalu isi API key Anda.',
      });
      return;
    }

    closeLiveSession(false);
    isSessionClosing = false;
    liveUserTranscriptBuf = '';
    liveAiTranscriptBuf = '';
    pendingToolExecutions = 0;
    hadBoardToolInCurrentTurn = false;
    hadSocraticToolInCurrentTurn = false;
    hasActiveSocraticCard = false;
    socraticTurnsWithoutCard = 0;

    isNgajarinLivePreset = configPayload?.preset === 'ngajarin_live';
    const liveTeachingStyle: LiveTeachingStyle =
      configPayload?.teachingStyle === 'direct' ? 'direct' : 'socratic';
    activeTeachingStyle = liveTeachingStyle;

    // Authenticate student & load existing chat session context for seamless Live resumption!
    authenticatedLiveUser = verifySessionToken(configPayload?.sessionToken);
    activeChatSessionId = null;
    activeModuleBrief = null;
    activeLaunchMode =
      configPayload?.launchMode === 'module_guided' || configPayload?.launchMode === 'lesson_qa'
        ? configPayload.launchMode
        : 'free_tutor';

    let resumedSessionDetail = null;
    if (authenticatedLiveUser) {
      upsertUser(authenticatedLiveUser);
      const requestedSid = configPayload?.sessionId?.trim();
      if (requestedSid) {
        const owned = getSessionDetailForUser(requestedSid, authenticatedLiveUser.id);
        if (owned) {
          activeChatSessionId = owned.id;
          resumedSessionDetail = owned;
        }
      }
    }

    const effectiveModuleSlug =
      configPayload?.moduleSlug?.trim() || resumedSessionDetail?.lmsModuleSlug || '';
    const effectiveLessonId =
      configPayload?.lessonId?.trim() || resumedSessionDetail?.lmsLessonId || undefined;
    if (effectiveModuleSlug && activeLaunchMode === 'free_tutor') {
      activeLaunchMode =
        resumedSessionDetail?.launchMode && resumedSessionDetail.launchMode !== 'free_tutor'
          ? resumedSessionDetail.launchMode
          : 'module_guided';
    }

    if (isNgajarinLivePreset && effectiveModuleSlug) {
      activeModuleBrief = await fetchLmsModuleBrief(effectiveModuleSlug, {
        studentKey: authenticatedLiveUser?.studentKey,
        lessonId: effectiveLessonId,
      });
    }

    const modulePromptBlock =
      isNgajarinLivePreset && activeModuleBrief
        ? buildModuleCurriculumPromptBlock(activeModuleBrief, activeLaunchMode)
        : '';

    const resumePromptBlock = isNgajarinLivePreset
      ? buildLiveResumePromptBlock(
          authenticatedLiveUser,
          resumedSessionDetail,
          configPayload?.resumeSnapshot
        )
      : '';

    activeVoice = isNgajarinLivePreset
      ? LIVE_TUTOR_VOICE_NAME
      : configPayload?.voiceName?.trim() || DEFAULT_VOICE_NAME;
    const systemInstructionText = isNgajarinLivePreset
      ? `${buildLiveTutorSystemPrompt(liveTeachingStyle)}${getActiveLearnedRulesPromptBlock('tutor')}${modulePromptBlock}${resumePromptBlock}`
      : configPayload?.systemInstruction?.trim() || TUTOR_SYSTEM_PROMPT;
    const toolsToAttach = isNgajarinLivePreset
      ? activeModuleBrief
        ? [...LIVE_WHITEBOARD_TOOLS, ...LIVE_LMS_MODULE_TOOLS]
        : LIVE_WHITEBOARD_TOOLS
      : configPayload?.tools;

    if (isNgajarinLivePreset && authenticatedLiveUser && activeModuleBrief) {
      sessionStartedWebhookSent = true;
      void emitLmsWebhookEvent({
        eventType: 'session.started',
        studentId: authenticatedLiveUser.id,
        studentKey: authenticatedLiveUser.studentKey,
        moduleId: activeModuleBrief.module.id,
        moduleSlug: activeModuleBrief.module.slug,
        lessonId: activeModuleBrief.active_lesson?.id ?? null,
        ngajarinSessionId: activeChatSessionId,
        payload: {
          module_title: activeModuleBrief.module.title,
          lesson_title: activeModuleBrief.active_lesson?.title,
          launch_mode: activeLaunchMode,
          teaching_style: liveTeachingStyle,
        },
      });
    }

    const liveConfig: LiveConnectConfig = {
      responseModalities: [Modality.AUDIO],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: {
            voiceName: activeVoice,
          },
        },
      },
      systemInstruction: {
        parts: [{ text: systemInstructionText }],
      },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
    };

    if (toolsToAttach && toolsToAttach.length > 0) {
      liveConfig.tools = [{ functionDeclarations: toolsToAttach }];
    }

    // Try preferred Live models across configured API key pool.
    // Prioritize gemini-3.1-flash-live-preview (handles concurrent audio + multi-tool calls reliably
    // without 2.5-preview's 1007 CONTENT_TYPE_AUDIO collision).
    const candidateModels = configPayload?.model?.trim()
      ? [configPayload.model.trim()]
      : [
          'gemini-3.1-flash-live-preview',
          'gemini-2.5-flash-native-audio-preview-12-2025',
          'gemini-2.5-flash-native-audio-latest',
        ];

    let lastErr = 'Gagal terhubung ke Gemini Live API.';
    for (const modelName of candidateModels) {
      for (const slot of slots) {
        try {
          activeModel = modelName;
          liveSessionApiKey = slot.apiKey;
          console.log(
            `[Gemini Live] Connecting (${slot.id}, model=${activeModel}, voice=${activeVoice}, preset=${isNgajarinLivePreset ? `ngajarin_live:${liveTeachingStyle}` : 'custom'})`
          );

          const session = await slot.client.live.connect({
            model: activeModel,
            config: liveConfig,
            callbacks: {
              onopen: () => {
                console.log(`[Gemini Live] Transport opened (${slot.id}, ${activeModel})`);
              },
              onmessage: (message: LiveServerMessage) => {
                handleGeminiMessage(message);
              },
              onerror: (event: ErrorEvent) => {
                const errorMessage =
                  event.message || 'Terjadi kesalahan pada koneksi Gemini Live API.';
                console.error('[Gemini Live] Session error:', errorMessage);
                sendToClient(ws, { type: 'error', message: errorMessage });
              },
              onclose: (event: CloseEvent) => {
                const reason = event.reason || `code ${event.code}`;
                console.log(`[Gemini Live] Session closed (${reason})`);
                liveSession = null;
                readySent = false;
                if (!isSessionClosing) {
                  sendToClient(ws, { type: 'session_closed', reason });
                }
              },
            },
          });

          liveSession = session;

          // Fallback ready signal in case the upstream already completed setup silently
          setTimeout(() => {
            if (liveSession === session && !readySent && ws.readyState === WebSocket.OPEN) {
              readySent = true;
              sendToClient(ws, {
                type: 'ready',
                model: activeModel,
                voiceName: activeVoice,
              });
            }
          }, 1500);
          return;
        } catch (err) {
          lastErr = err instanceof Error ? err.message : String(err);
          console.warn(`[Gemini Live] Connect failed (${slot.id}, ${modelName}): ${lastErr.slice(0, 120)}`);
        }
      }
    }

    sendToClient(ws, { type: 'error', message: lastErr });
  };

  ws.on('message', (raw: RawData) => {
    const msg = parseClientMessage(raw);
    if (!msg) {
      sendToClient(ws, { type: 'error', message: 'Format pesan WebSocket tidak valid.' });
      return;
    }

    switch (msg.type) {
      case 'setup':
        void startGeminiSession(msg.config);
        break;

      case 'audio':
        if (!liveSession || !readySent || pendingToolExecutions > 0) return;
        try {
          liveSession.sendRealtimeInput({
            audio: {
              data: msg.data,
              mimeType: 'audio/pcm;rate=16000',
            },
          });
        } catch (err) {
          console.error('[Gemini] Failed to send audio chunk:', err);
        }
        break;

      case 'audio_stream_end':
        if (!liveSession) return;
        try {
          liveSession.sendRealtimeInput({ audioStreamEnd: true });
        } catch (err) {
          console.error('[Gemini] Failed to send audioStreamEnd:', err);
        }
        break;

      case 'text':
        if (!liveSession || !msg.text.trim()) return;
        try {
          const textClean = msg.text.trim();
          if (textClean.startsWith('[SISTEM_GAYA_MENGAJAR]')) {
            if (/MODE LANGSUNG/i.test(textClean)) {
              activeTeachingStyle = 'direct';
              socraticTurnsWithoutCard = 0;
            } else if (/MODE GUIDED SOCRATIC/i.test(textClean)) {
              activeTeachingStyle = 'socratic';
              socraticTurnsWithoutCard = 0;
            }
          }
          if (textClean.startsWith('[SISWA_BUKA_PENJELASAN]')) {
            hasActiveSocraticCard = false;
            socraticTurnsWithoutCard = 0;
          } else if (textClean.startsWith('[SISWA_ULANG_SOAL]')) {
            hasActiveSocraticCard = true;
            socraticTurnsWithoutCard = 0;
          }
          if (
            authenticatedLiveUser &&
            activeChatSessionId &&
            !textClean.startsWith('[SISTEM_GAYA_MENGAJAR]') &&
            !textClean.startsWith('[MURATTAL_SELESAI]')
          ) {
            lastSavedTextTurnAt = Date.now();
            appendSessionMessage(activeChatSessionId, authenticatedLiveUser.id, {
              role: 'student',
              kind: 'text',
              content: textClean,
            });
          }
          liveSession.sendClientContent({
            turns: [
              {
                role: 'user',
                parts: [{ text: textClean }],
              },
            ],
            turnComplete: true,
          });
        } catch (err) {
          console.error('[Gemini] Failed to send text turn:', err);
          sendToClient(ws, {
            type: 'error',
            message: 'Gagal mengirim pesan teks ke Gemini Live.',
          });
        }
        break;

      case 'image': {
        if (!liveSession) return;
        const caption =
          msg.prompt?.trim() ||
          `Siswa baru saja mengunggah gambar ke papan tulis dengan imageId="${msg.imageId ?? 'uploaded-img'}". Amati gambar ini dan jelaskan bagian-bagiannya dengan menggunakan annotate_part dan draw_sketch.`;
        try {
          liveSession.sendClientContent({
            turns: [
              {
                role: 'user',
                parts: [
                  {
                    inlineData: {
                      mimeType: msg.mimeType,
                      data: msg.data,
                    },
                  },
                  { text: caption },
                ],
              },
            ],
            turnComplete: true,
          });
        } catch (err) {
          console.error('[Gemini] Failed to send image turn:', err);
          sendToClient(ws, {
            type: 'error',
            message: 'Gagal mengirim gambar ke Gemini Live.',
          });
        }
        break;
      }

      case 'tool_response': {
        if (!liveSession || msg.functionResponses.length === 0) return;
        const functionResponses: FunctionResponse[] = msg.functionResponses.map((item) => ({
          id: item.id,
          name: item.name,
          response: item.response,
        }));
        console.log(
          '[Client -> Gemini] Tool responses:',
          functionResponses.map((r) => `${r.name}(${r.id})`).join(', ')
        );
        try {
          liveSession.sendToolResponse({ functionResponses });
        } catch (err) {
          console.error('[Gemini] Failed to send toolResponse:', err);
          sendToClient(ws, {
            type: 'error',
            message: 'Gagal mengirimkan hasil tool papan tulis ke Gemini Live.',
          });
        }
        break;
      }

      case 'end_session':
        closeLiveSession(true, 'Sesi diakhiri oleh pengguna.');
        break;
    }
  });

  ws.on('close', () => {
    console.log('[WS] Client disconnected');
    closeLiveSession(false);
  });

  ws.on('error', (err) => {
    console.error('[WS] Socket error:', err.message);
    closeLiveSession(false);
  });
});

server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    console.error(
      `[Server] Port ${PORT} sudah dipakai aplikasi lain. Ubah PORT di server/.env dan VITE_WS_URL di client/.env.`
    );
    process.exit(1);
  }
  console.error('[Server] Fatal HTTP server error:', err);
  process.exit(1);
});

server.listen(PORT, () => {
  const poolStats = getGeminiPoolStats();
  console.log(`NgajarIn - Whiteboard AI Tutor server running on http://localhost:${PORT}`);
  console.log(`WebSocket endpoint ready at ws://localhost:${PORT}`);
  console.log(`Gemini API key pool loaded: ${poolStats.totalKeys} key(s)`);
});
