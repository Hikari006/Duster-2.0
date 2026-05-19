// ── Pricing (all $/1M tokens unless noted) ───────────────────────────────────
// Sources: ai.google.dev/pricing (verified May 2026), ElevenLabs est.

export type GeminiPurpose = 'frame-analysis' | 'edl-generation' | 'overlay-timing';

interface ModelPrice { input: number; output: number; note?: string }

const GEMINI_PRICING: Record<string, ModelPrice> = {
  'gemini-2.0-flash':        { input: 0.10,  output: 0.40  },
  'gemini-1.5-flash':        { input: 0.075, output: 0.30,  note: 'legacy' },
  'gemini-1.5-flash-latest': { input: 0.075, output: 0.30,  note: 'legacy' },
  'gemini-1.5-pro':          { input: 1.25,  output: 5.00,  note: 'legacy ≤128k' },
};
// $ per audio second — ElevenLabs force alignment is ~$0.001/s (estimated; not publicly documented)
const ELEVENLABS_USD_PER_AUDIO_SECOND = 0.001;

// ── Types ─────────────────────────────────────────────────────────────────────

export interface GeminiCallLog {
  id: string;
  ts: number;
  model: string;
  purpose: GeminiPurpose;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export interface ElevenLabsCallLog {
  id: string;
  ts: number;
  audioDurationSeconds: number;
  transcriptCharacters: number;
  estimatedCostUsd: number;
}

export interface CostRun {
  runId: string;
  startedAt: number;
  endedAt?: number;
  geminiCalls: GeminiCallLog[];
  elevenLabsCalls: ElevenLabsCallLog[];
}

export interface CostSummary {
  runId: string;
  gemini: {
    calls: number;
    totalInputTokens: number;
    totalOutputTokens: number;
    totalCostUsd: number;
    byPurpose: Record<GeminiPurpose, { calls: number; inputTokens: number; outputTokens: number; costUsd: number }>;
    callLog: GeminiCallLog[];
  };
  elevenLabs: {
    calls: number;
    totalAudioSeconds: number;
    totalCharacters: number;
    estimatedCostUsd: number;
    isEstimated: boolean;
    callLog: ElevenLabsCallLog[];
  };
  grandTotalUsd: number;
}

// ── Internal state ────────────────────────────────────────────────────────────

let _currentRun: CostRun | null = null;
const LS_KEY = 'director_cost_logs';

function uid(): string {
  return Math.random().toString(36).slice(2, 10);
}

function geminiCost(model: string, inputTokens: number, outputTokens: number): number {
  const price = GEMINI_PRICING[model];
  if (!price) return 0;
  return (inputTokens * price.input + outputTokens * price.output) / 1_000_000;
}

// ── Public API ────────────────────────────────────────────────────────────────

export function startRun(): string {
  const runId = uid();
  _currentRun = { runId, startedAt: Date.now(), geminiCalls: [], elevenLabsCalls: [] };
  console.group(`[CostTracker] New run started — ${runId}`);
  console.log('Timestamp:', new Date().toISOString());
  console.groupEnd();
  return runId;
}

export function recordGeminiCall(
  model: string,
  purpose: GeminiPurpose,
  inputTokens: number,
  outputTokens: number,
): void {
  if (!_currentRun) return;

  const cost = geminiCost(model, inputTokens, outputTokens);
  const entry: GeminiCallLog = {
    id: uid(),
    ts: Date.now(),
    model,
    purpose,
    inputTokens,
    outputTokens,
    costUsd: cost,
  };
  _currentRun.geminiCalls.push(entry);

  console.group(`[CostTracker] Gemini — ${purpose} — ${model}`);
  console.table([{
    Model: model,
    Purpose: purpose,
    'Input tokens': inputTokens,
    'Output tokens': outputTokens,
    'Cost USD': `$${cost.toFixed(6)}`,
  }]);
  console.groupEnd();

  _persistRun();
}

export function recordElevenLabsCall(
  audioDurationSeconds: number,
  transcriptCharacters: number,
): void {
  if (!_currentRun) return;

  const estimatedCostUsd = audioDurationSeconds * ELEVENLABS_USD_PER_AUDIO_SECOND;
  const entry: ElevenLabsCallLog = {
    id: uid(),
    ts: Date.now(),
    audioDurationSeconds,
    transcriptCharacters,
    estimatedCostUsd,
  };
  _currentRun.elevenLabsCalls.push(entry);

  console.group(`[CostTracker] ElevenLabs — force-alignment`);
  console.table([{
    'Audio duration (s)': audioDurationSeconds.toFixed(2),
    'Transcript chars': transcriptCharacters,
    'Est. cost USD': `~$${estimatedCostUsd.toFixed(4)}`,
    Note: 'ElevenLabs alignment pricing is not publicly documented; this is an estimate',
  }]);
  console.groupEnd();

  _persistRun();
}

export function getCurrentRunSummary(): CostSummary | null {
  if (!_currentRun) return null;
  return _buildSummary(_currentRun);
}

export function endRun(): CostSummary | null {
  if (!_currentRun) return null;
  _currentRun.endedAt = Date.now();
  const summary = _buildSummary(_currentRun);

  console.group(`[CostTracker] ═══ RUN COMPLETE — ${_currentRun.runId} ═══`);
  console.log(`Gemini calls  : ${summary.gemini.calls}`);
  console.log(`  Input tokens : ${summary.gemini.totalInputTokens.toLocaleString()}`);
  console.log(`  Output tokens: ${summary.gemini.totalOutputTokens.toLocaleString()}`);
  console.log(`  Cost         : $${summary.gemini.totalCostUsd.toFixed(6)}`);
  if (summary.elevenLabs.calls > 0) {
    console.log(`ElevenLabs calls: ${summary.elevenLabs.calls}`);
    console.log(`  Audio total   : ${summary.elevenLabs.totalAudioSeconds.toFixed(2)}s`);
    console.log(`  Est. cost     : ~$${summary.elevenLabs.estimatedCostUsd.toFixed(4)}`);
  }
  console.log(`▶ GRAND TOTAL  : $${summary.grandTotalUsd.toFixed(6)}`);
  console.groupEnd();

  _persistRun();
  return summary;
}

// ── Private helpers ───────────────────────────────────────────────────────────

function _buildSummary(run: CostRun): CostSummary {
  const byPurpose: CostSummary['gemini']['byPurpose'] = {
    'frame-analysis': { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 },
    'edl-generation': { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 },
    'overlay-timing': { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 },
  };

  let totalInput = 0, totalOutput = 0, totalGeminiCost = 0;
  for (const c of run.geminiCalls) {
    byPurpose[c.purpose].calls++;
    byPurpose[c.purpose].inputTokens  += c.inputTokens;
    byPurpose[c.purpose].outputTokens += c.outputTokens;
    byPurpose[c.purpose].costUsd      += c.costUsd;
    totalInput      += c.inputTokens;
    totalOutput     += c.outputTokens;
    totalGeminiCost += c.costUsd;
  }

  let totalAudioSec = 0, totalChars = 0, totalElevenCost = 0;
  for (const c of run.elevenLabsCalls) {
    totalAudioSec  += c.audioDurationSeconds;
    totalChars     += c.transcriptCharacters;
    totalElevenCost += c.estimatedCostUsd;
  }

  return {
    runId: run.runId,
    gemini: {
      calls: run.geminiCalls.length,
      totalInputTokens: totalInput,
      totalOutputTokens: totalOutput,
      totalCostUsd: totalGeminiCost,
      byPurpose,
      callLog: run.geminiCalls,
    },
    elevenLabs: {
      calls: run.elevenLabsCalls.length,
      totalAudioSeconds: totalAudioSec,
      totalCharacters: totalChars,
      estimatedCostUsd: totalElevenCost,
      isEstimated: true,
      callLog: run.elevenLabsCalls,
    },
    grandTotalUsd: totalGeminiCost + totalElevenCost,
  };
}

function _persistRun(): void {
  if (!_currentRun) return;
  try {
    const existing: CostRun[] = JSON.parse(localStorage.getItem(LS_KEY) || '[]');
    const idx = existing.findIndex((r) => r.runId === _currentRun!.runId);
    if (idx >= 0) existing[idx] = _currentRun;
    else existing.push(_currentRun);
    // Keep last 20 runs
    localStorage.setItem(LS_KEY, JSON.stringify(existing.slice(-20)));
  } catch {
    // localStorage unavailable or quota exceeded — ignore
  }
}
