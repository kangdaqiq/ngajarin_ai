export type InkColor = '#1e293b' | '#4f46e5' | '#dc2626' | '#059669';

export type TeachingStyle = 'socratic' | 'direct';

export type LessonArchetype =
  | 'visual_anatomy'
  | 'math_derivation'
  | 'comparison'
  | 'concept_process'
  | 'quick_qa';

export type ThinkingStage = 'idle' | 'predict' | 'explore' | 'discover' | 'mastery';

export type SocraticPromptType = 'prediction' | 'reasoning' | 'what_if' | 'feynman';

export type ThinkingVerdict = 'strong' | 'partial' | 'misconception' | 'stuck';

export type MasteryStatus = 'mastered' | 'needs_review' | 'in_progress';

export interface CameraFocus {
  x: number;
  y: number;
  zoom: number;
}

export interface WriteHandwritingAction {
  type: 'write_handwriting';
  id: string;
  text: string;
  x: number;
  y: number;
  fontSize: number;
  color: InkColor;
  isBold: boolean;
  underline: boolean;
}

export interface GenerateDiagramAction {
  type: 'generate_diagram';
  id: string;
  searchQuery?: string;
  prompt: string;
  caption: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RenderMathAction {
  type: 'render_math';
  id: string;
  title?: string;
  latex: string;
  caption?: string;
  x: number;
  y: number;
  color?: string;
}

export interface DrawTableAction {
  type: 'draw_table';
  id: string;
  title: string;
  headers: string[];
  rows: string[][];
  x: number;
  y: number;
}

export type TajwidCategory =
  | 'nun_tanwin'
  | 'mim'
  | 'qalqalah'
  | 'mad'
  | 'ghunnah'
  | 'lam'
  | 'waqaf';

export interface QuranTajwidHighlight {
  ayahNumber: number;
  arabicSnippet: string;
  ruleName: string;
  category: TajwidCategory;
  explanation: string;
}

export interface QuranMufrodatItem {
  arabic: string;
  latin?: string;
  meaning: string;
}

export interface QuranAyahAction {
  type: 'quran_ayah';
  id?: string;
  surah: number;
  ayah: number;
  endAyah?: number;
  qari?: string;
  highlightNote?: string;
  tajwidHighlights?: QuranTajwidHighlight[];
  mufrodat?: QuranMufrodatItem[];
  autoRecite?: boolean;
  x?: number;
  y?: number;
}

export type HighlightRegion = 'full' | 'top' | 'middle' | 'bottom';

export interface HighlightBoxAction {
  type: 'highlight_box';
  targetId?: string;
  region?: HighlightRegion;
  matchText?: string;
  targetX?: number;
  targetY?: number;
  width?: number;
  height?: number;
  label?: string;
}

export interface ChoiceOption {
  label: string;
  nextPrompt: string;
}

export interface ShowChoiceCardAction {
  type: 'show_choice_card';
  id?: string;
  x?: number;
  y?: number;
  question: string;
  options: ChoiceOption[];
}

export interface SocraticPromptAction {
  type: 'socratic_prompt';
  id?: string;
  x?: number;
  y?: number;
  promptType?: SocraticPromptType;
  question: string;
  targetConcept: string;
  hints?: string[];
  quickHypotheses?: string[];
  revealSummary?: string;
}

export type SchemaDiagramType = 'flowchart' | 'mindmap' | 'sequence' | 'timeline';

export interface DrawSchemaAction {
  type: 'draw_schema';
  id?: string;
  title: string;
  schemaType?: SchemaDiagramType;
  mermaidCode: string;
  caption?: string;
  x?: number;
  y?: number;
}

export type BoardChartType = 'donut' | 'bar';

export interface ChartDataEntry {
  label: string;
  value: number;
  note?: string;
  color?: string;
}

export interface DrawChartAction {
  type: 'draw_chart';
  id?: string;
  title: string;
  chartType?: BoardChartType;
  unit?: string;
  items: ChartDataEntry[];
  caption?: string;
  x?: number;
  y?: number;
}

export type DalilCardCategory = 'hadith' | 'ulama' | 'kaidah';

export interface ShowDalilCardAction {
  type: 'show_dalil_card';
  id?: string;
  category: DalilCardCategory;
  title: string;
  source: string;
  arabic?: string;
  latin?: string;
  translation: string;
  note?: string;
  x?: number;
  y?: number;
}

export type LessonAction =
  | WriteHandwritingAction
  | GenerateDiagramAction
  | RenderMathAction
  | DrawTableAction
  | DrawSchemaAction
  | DrawChartAction
  | QuranAyahAction
  | ShowDalilCardAction
  | HighlightBoxAction
  | SocraticPromptAction
  | ShowChoiceCardAction;

export interface LessonStep {
  stepId: string;
  narration: string;
  cameraFocus: CameraFocus;
  action: LessonAction;
}

export interface LessonPlan {
  moduleId?: string;
  topicTitle: string;
  archetype?: LessonArchetype;
  keywords?: string[];
  steps: LessonStep[];
  modelUsed?: string;
  fromCache?: boolean;
}

// Rendered canvas element states
export type HandwritingSyncState = 'waiting_audio' | 'typing' | 'done';

export interface HandwritingCanvasItem {
  kind: 'handwriting';
  id: string;
  text: string;
  x: number;
  y: number;
  fontSize: number;
  color: InkColor;
  isBold: boolean;
  underline: boolean;
  durationMs: number;
  syncState: HandwritingSyncState;
  syncNonce: number;
  isActiveStep: boolean;
  instantComplete: boolean;
}

export interface DiagramPartAnchor {
  label: string;
  /** Standard Gemini spatial bounding box [ymin, xmin, ymax, xmax] normalized 0..1000 */
  box2d: [number, number, number, number];
  confidence: number;
}

export interface DiagramCanvasItem {
  kind: 'diagram';
  id: string;
  prompt: string;
  caption: string;
  x: number;
  y: number;
  width: number;
  height: number;
  status: 'loading' | 'ready' | 'error';
  imageUrl?: string;
  sourceLabel?: string;
  partAnchors?: Record<string, DiagramPartAnchor>;
  errorMessage?: string;
}

export interface MathCardCanvasItem {
  kind: 'math_card';
  id: string;
  title?: string;
  latex: string;
  caption?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  status: 'loading' | 'ready' | 'error';
  imageUrl?: string;
  errorMessage?: string;
}

export interface TableCanvasItem {
  kind: 'table';
  id: string;
  title: string;
  headers: string[];
  rows: string[][];
  x: number;
  y: number;
}

export interface SchemaCanvasItem {
  kind: 'schema';
  id: string;
  title: string;
  schemaType: SchemaDiagramType;
  mermaidCode: string;
  caption?: string;
  x: number;
  y: number;
}

export interface ChartCanvasItem {
  kind: 'chart';
  id: string;
  title: string;
  chartType: BoardChartType;
  unit?: string;
  items: ChartDataEntry[];
  caption?: string;
  x: number;
  y: number;
}

export interface DalilCanvasItem {
  kind: 'dalil_card';
  id: string;
  category: DalilCardCategory;
  title: string;
  source: string;
  arabic?: string;
  latin?: string;
  translation: string;
  note?: string;
  x: number;
  y: number;
}

export interface QuranAyahEntry {
  number: number;
  arabic: string;
  latin: string;
  translation: string;
  audioUrl: string;
  audioByQari: Record<string, string>;
}

export interface QuranAyahCanvasItem {
  kind: 'quran_ayah';
  id: string;
  surahNumber: number;
  startAyah: number;
  endAyah: number;
  surahNameArabic?: string;
  surahNameLatin?: string;
  surahMeaning?: string;
  qariId: string;
  qariName?: string;
  highlightNote?: string;
  tajwidHighlights?: QuranTajwidHighlight[];
  mufrodat?: QuranMufrodatItem[];
  ayahs: QuranAyahEntry[];
  status: 'loading' | 'ready' | 'error';
  errorMessage?: string;
  x: number;
  y: number;
}

export interface ChoiceCardCanvasItem {
  kind: 'choice_card';
  id: string;
  question: string;
  options: ChoiceOption[];
  x: number;
  y: number;
  selectedOptionLabel?: string;
}

export interface SocraticDialogTurn {
  studentAnswer: string;
  verdict: ThinkingVerdict;
  feedback: string;
  probingQuestion?: string;
}

export type SocraticStudentIntent =
  | 'answer'
  | 'repeat_question'
  | 'repeat_explanation'
  | 'ask_hint'
  | 'reveal_explanation'
  | 'side_question_or_debate'
  | 'change_topic';

export interface ThinkingEvaluationResult {
  studentIntent?: SocraticStudentIntent;
  verdict: ThinkingVerdict;
  masteryStatus?: MasteryStatus;
  feedbackNarration: string;
  probingQuestion?: string;
  boardTakeaway?: string;
  boardNote?: string;
  highlightPartLabel?: string;
  switchToDirectMode?: boolean;
  newTopicPrompt?: string;
  isSubtopic?: boolean;
  shouldContinueTimeline: boolean;
  isRepeatRequest?: boolean;
  maxAttempts?: number;
  modelUsed?: string;
}

export interface SessionTurnEntry {
  role: 'student' | 'tutor';
  kind: 'lesson' | 'socratic' | 'qa' | 'choice';
  text: string;
}

export interface SessionContextPayload {
  boardSummary: string[];
  conversationHistory: SessionTurnEntry[];
  studentProfile?: {
    masteredConcepts: string[];
    weakConcepts: string[];
    showsCriticalThinking?: boolean;
  };
  activeChoiceOptions?: Array<{
    index: number;
    label: string;
    nextPrompt: string;
  }>;
}

export interface SocraticCardCanvasItem {
  kind: 'socratic_card';
  id: string;
  promptType: SocraticPromptType;
  question: string;
  targetConcept: string;
  hints: string[];
  quickHypotheses: string[];
  revealSummary: string;
  x: number;
  y: number;
  revealedHintsCount: number;
  attempts: SocraticDialogTurn[];
  maxAttempts: number;
  isEvaluating: boolean;
  isResolved: boolean;
  masteryStatus?: 'mastered' | 'needs_review';
  isRemedial?: boolean;
  takeaway?: string;
}

export type CanvasBoardItem =
  | HandwritingCanvasItem
  | DiagramCanvasItem
  | MathCardCanvasItem
  | TableCanvasItem
  | SchemaCanvasItem
  | ChartCanvasItem
  | QuranAyahCanvasItem
  | DalilCanvasItem
  | SocraticCardCanvasItem
  | ChoiceCardCanvasItem;

export interface ActiveHighlightBox {
  id: string;
  targetX: number;
  targetY: number;
  width: number;
  height: number;
  label?: string;
  matchText?: string;
  targetItemId?: string;
  matchedIndices?: number[];
  isNonContiguous?: boolean;
  variant?: 'tutor' | 'student';
}

export type StudentPointAction = 'explain' | 'repeat' | 'point';

export interface StudentBoardSelection {
  itemId: string;
  itemKind: CanvasBoardItem['kind'];
  label: string;
  detailText: string;
  rect: { x: number; y: number; width: number; height: number };
}

export type PlaybackSpeed = 1 | 1.25;
