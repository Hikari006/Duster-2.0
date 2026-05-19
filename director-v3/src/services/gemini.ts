import { GoogleGenAI } from '@google/genai';
import type { VideoAsset, EditSequence, AlignedSegment, EditClip } from '../types';
import { recordGeminiCall } from './costTracker';

const getApiKey = (): string =>
  localStorage.getItem('gemini_api_key') || import.meta.env.VITE_GEMINI_API_KEY || '';

const getClient = () => new GoogleGenAI({ apiKey: getApiKey() });

// ── Models ───────────────────────────────────────────────────────────────────

const FLASH_MODELS = ['gemini-2.0-flash-preview-04-17', 'gemini-2.0-flash', 'gemini-1.5-flash-latest'];
const PRO_MODELS   = ['gemini-2.0-flash-preview-04-17', 'gemini-2.5-pro', 'gemini-1.5-pro', 'gemini-2.0-flash'];

const OVERLAY_CATEGORIES = new Set<VideoAsset['category']>(['question', 'cushion', 'scorecard']);

function isMainFootageAsset(asset: VideoAsset): boolean {
  return asset.category !== 'voiceover'
    && asset.category !== 'reference'
    && !OVERLAY_CATEGORIES.has(asset.category);
}

// ── Retry helper (exponential back-off on 429 / 5xx) ─────────────────────────

async function withRetry<T>(fn: () => Promise<T>, retries = 2, delayMs = 1500): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err: unknown) {
      lastErr = err;
      const msg = String(err);
      const isRetryable = /429|500|503|quota|overload|unavailable/i.test(msg);
      if (!isRetryable || attempt === retries) throw err;
      await new Promise((r) => setTimeout(r, delayMs * (attempt + 1)));
    }
  }
  throw lastErr;
}

// ── Frame analysis ────────────────────────────────────────────────────────────

export async function analyzeVideoFrames(
  frames: string[],
  assetName: string
): Promise<{ analysis: string; isTalkingHead: boolean }> {
  const apiKey = getApiKey();
  if (!apiKey) return { analysis: 'No Gemini API key configured', isTalkingHead: false };

  // Use at most 3 frames — fewer bytes, same signal quality
  const usedFrames = frames.slice(0, 3);
  if (usedFrames.length === 0) return { analysis: 'No frames available', isTalkingHead: false };

  const imageParts = usedFrames.map((frame) => ({
    inlineData: {
      data: frame.replace(/^data:image\/\w+;base64,/, ''),
      mimeType: 'image/jpeg' as const,
    },
  }));

  const prompt = `Analyze these video frames from a clip named "${assetName}".
Return ONLY valid JSON in exactly this shape (no markdown, no explanation):
{
  "analysis": "<1-3 sentence description of: what is shown, mood/tone, camera style, whether it demonstrates a specific product feature or concept>",
  "isTalkingHead": <true if a person is the main subject facing camera like a presenter/testimonial/talking-head clip, even if the sampled frame catches them between words; false for product screen recordings, b-roll, scorecards, question cards, or UI-only footage>,
  "keywords": ["<keyword1>", "<keyword2>", "<keyword3>"]
}`;

  const ai = getClient();

  for (const model of FLASH_MODELS) {
    try {
      const result = await withRetry(() =>
        ai.models.generateContent({
          model,
          contents: [{ role: 'user', parts: [{ text: prompt }, ...imageParts] }],
        })
      );

      const text = result.text ?? '';
      recordGeminiCall(
        model,
        'frame-analysis',
        result.usageMetadata?.promptTokenCount ?? Math.ceil(prompt.length / 4),
        result.usageMetadata?.candidatesTokenCount ?? Math.ceil(text.length / 4),
      );
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        return {
          analysis: parsed.analysis || text,
          isTalkingHead: Boolean(parsed.isTalkingHead),
        };
      }
      return { analysis: text, isTalkingHead: false };
    } catch {
      // try next model in fallback list
    }
  }

  return { analysis: `Analysis unavailable for "${assetName}"`, isTalkingHead: false };
}

// ── Script section extractor (inline — avoids cross-service import) ───────────

function extractScriptSections(script: string): Record<string, string> {
  const sections: Record<string, string> = {};
  const labelRe = /^(Hook|Product|CTA)\s*:/i;
  let current: string | null = null;
  const buf: string[] = [];

  for (const line of script.split('\n')) {
    const m = line.match(labelRe);
    if (m) {
      if (current && buf.length) sections[current] = buf.join(' ').trim();
      current = m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase();
      if (current.toUpperCase() === 'CTA') current = 'CTA';
      buf.length = 0;
      const rest = line.slice(m[0].length).trim();
      if (rest) buf.push(rest);
    } else if (current) {
      const t = line.trim();
      if (t) buf.push(t);
    }
  }
  if (current && buf.length) sections[current] = buf.join(' ').trim();
  return sections;
}

// ── EDL generation ────────────────────────────────────────────────────────────

export async function generateEDL(
  assets: VideoAsset[],
  script: string,
  creativeIntent: string,
  alignedSegments?: AlignedSegment[]
): Promise<EditSequence> {
  const apiKey = getApiKey();
  if (!apiKey) return buildFallbackSequence(assets);

  // Separate voiceover, reference (art direction), and footage
  const voiceoverAsset  = assets.find((a) => a.category === 'voiceover');
  const referenceAssets = assets.filter((a) => a.category === 'reference');
  const footageAssets   = assets.filter(isMainFootageAsset);

  // Extract per-segment voiceover text from script and/or alignment
  const scriptSections  = extractScriptSections(script);

  // Build enriched segment info: timing from alignment + text from words/script
  const segmentsWithText = alignedSegments?.map((seg) => ({
    label:        seg.label,
    startTime:    seg.startTime,
    endTime:      seg.endTime,
    durationSec:  +(seg.endTime - seg.startTime).toFixed(2),
    voiceoverText: seg.words.length > 0
      ? seg.words.map((w) => w.word).join(' ')
      : (scriptSections[seg.label] ?? ''),
  })) ?? [];

  // Text-only segments (no timing) used when alignment didn't run
  const textOnlySegments = Object.entries(scriptSections).map(([label, text]) => ({
    label,
    voiceoverText: text,
  }));

  const hasAlignment   = segmentsWithText.length > 0;
  const targetDuration = voiceoverAsset?.duration
    ?? (hasAlignment ? segmentsWithText[segmentsWithText.length - 1]?.endTime : null);

  // Asset summaries with full analysis descriptions
  const assetSummaries = footageAssets.map((a) => ({
    id:           a.id,
    name:         a.name,
    category:     a.category,
    durationSec:  +a.duration.toFixed(2),
    analysis:     a.analysis || 'Not yet analyzed — use category and name to infer content',
    isTalkingHead: a.isTalkingHead ?? false,
  }));

  // ── Build the core semantic-mapping prompt ────────────────────────────────

  const voiceSyncBlock = hasAlignment
    ? `
═══════════════════════════════════════════════════════════════════════
VOICEOVER SEGMENTS — timing is LOCKED, clips must fill each window
═══════════════════════════════════════════════════════════════════════
${segmentsWithText.map((s) => `
▸ ${s.label.toUpperCase()} | ${s.startTime.toFixed(2)}s – ${s.endTime.toFixed(2)}s (${s.durationSec}s window)
  SPOKEN TEXT: "${s.voiceoverText}"
  → Select clips whose visual content ILLUSTRATES or SUPPORTS what is being said above.`).join('\n')}
`
    : textOnlySegments.length > 0
    ? `
═══════════════════════════════════════════════════════════════════════
SCRIPT SECTIONS (no alignment timing — match semantically)
═══════════════════════════════════════════════════════════════════════
${textOnlySegments.map((s) => `
▸ ${s.label.toUpperCase()}
  SPOKEN TEXT: "${s.voiceoverText}"
  → Select clips whose visual content ILLUSTRATES or SUPPORTS what is being said above.`).join('\n')}
`
    : '';

  // Art direction block from reference assets
  const artDirectionBlock = referenceAssets.length > 0
    ? `
═══════════════════════════════════════════════════════════════════════
ART DIRECTION REFERENCES — visual style and tone guides
═══════════════════════════════════════════════════════════════════════
The editor has provided reference clips to define the visual style and mood.
Use these to inform pacing, visual energy, and clip selection decisions:
${referenceAssets.map((a) => `• ${a.name}: ${a.analysis || 'Reference clip — use its visual style as a guide'}`).join('\n')}
`
    : '';

  const prompt = `You are a professional video editor and semantic content matcher.

YOUR TASK: Build an Edit Decision List (EDL) that maps video footage clips to a voiceover track.
The voiceover audio plays continuously — your job is to select and time the right VISUAL clips.

CREATIVE INTENT: ${creativeIntent || 'Engaging, professional product advertisement'}
${artDirectionBlock}
${voiceSyncBlock}

${voiceoverAsset
  ? `VOICEOVER: "${voiceoverAsset.name}" — ${voiceoverAsset.duration.toFixed(2)}s continuous audio track.
  • The voiceover MUST NOT be cut, trimmed, or placed in the clips array.
  • Total video duration MUST equal exactly ${voiceoverAsset.duration.toFixed(2)}s.
  • All video clips must fill this entire timeline with NO gaps.`
  : `Produce a compelling 15–60 second video.`}

AVAILABLE FOOTAGE CLIPS (do NOT include voiceover in clips array):
${JSON.stringify(assetSummaries, null, 2)}

Question frames and scorecard frames are overlay graphics handled separately. Do not place them as normal timeline footage.

═══════════════════════════════════════════════════════════════════════
SEMANTIC MATCHING RULES — follow these to achieve correct results:
═══════════════════════════════════════════════════════════════════════
1. READ the voiceover text for each segment carefully.
2. READ each clip's analysis description.
3. MATCH clips to segments where the visual content ILLUSTRATES what is being spoken:
   • Voiceover mentions "practice questions" → assign clip showing questions/screens
   • Voiceover mentions "feedback" → assign clip showing results/feedback UI
   • Voiceover mentions "buy now / get started" → assign CTA clip
   • Voiceover is an intro / talking-head hook → assign talking-head clip or hook clip
4. Category is a fallback hint, NOT a rule. Semantic relevance wins:
   • A broll clip visually relevant to the product section beats a product clip that is irrelevant.
5. Use the FULL duration of each segment window — fill it completely with one or more clips.
6. If a single clip is too short for its window, repeat it or add b-roll that supports the same topic.
7. Set "muteAudio": true on ALL video clips (voiceover is the sole audio).
8. Do NOT include globalStart — it is computed automatically.

OUTPUT — respond with ONLY valid JSON, no markdown, no explanation:
{
  "clips": [
    {
      "id": "clip_1",
      "assetId": "<id from AVAILABLE FOOTAGE CLIPS>",
      "startTime": 0,
      "endTime": <seconds — use the full clip duration unless window is shorter>,
      "playbackRate": 1.0,
      "order": 0,
      "muteAudio": true,
      "segmentLabel": "Hook" | "Product" | "CTA" | null
    }
  ],
  "totalDuration": ${targetDuration ? targetDuration.toFixed(2) : '<sum of clip durations / playbackRate>'},
  "voiceoverAssetId": ${voiceoverAsset ? `"${voiceoverAsset.id}"` : 'null'}
}`;

  const ai = getClient();

  // Include up to 2 frames from each reference asset so Gemini can SEE the style
  const refImageParts = referenceAssets.flatMap((a) =>
    (a.frames ?? []).slice(0, 2).map((frame) => ({
      inlineData: {
        data: frame.replace(/^data:image\/\w+;base64,/, ''),
        mimeType: 'image/jpeg' as const,
      },
    }))
  );

  for (const model of PRO_MODELS) {
    try {
      const result = await withRetry(() =>
        ai.models.generateContent({
          model,
          contents: [{ role: 'user', parts: [{ text: prompt }, ...refImageParts] }],
        })
      );

      const text      = result.text ?? '';
      recordGeminiCall(
        model,
        'edl-generation',
        result.usageMetadata?.promptTokenCount ?? Math.ceil(prompt.length / 4),
        result.usageMetadata?.candidatesTokenCount ?? Math.ceil(text.length / 4),
      );
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        if (parsed.clips && Array.isArray(parsed.clips)) {
          return attachGlobalStartAndOffset(parsed, assets);
        }
      }
      break; // Bad response shape — fall through to fallback
    } catch {
      // Try next model
    }
  }

  return buildFallbackSequence(assets);
}

// ── Post-processing ───────────────────────────────────────────────────────────

function attachGlobalStartAndOffset(
  parsed: { clips: EditClip[]; voiceoverAssetId?: string | null },
  assets: VideoAsset[]
): EditSequence {
  const voiceoverAsset = assets.find((a) => a.category === 'voiceover');

  // Remove any voiceover clip Gemini accidentally included
  const footageClips = parsed.clips.filter((c) => {
    const a = assets.find((x) => x.id === c.assetId);
    return a?.category !== 'voiceover';
  });

  let gStart = 0;
  const clips: EditClip[] = footageClips.map((clip) => {
    const c: EditClip = {
      ...clip,
      globalStart: gStart,
      muteAudio: voiceoverAsset ? true : (clip.muteAudio ?? false),
    };
    gStart += (clip.endTime - clip.startTime) / (clip.playbackRate || 1);
    return c;
  });

  // Relational sync: if first hook is talking-head, offset voiceover past it
  let voiceoverOffset = 0;
  const hookClip = clips.find(
    (c) => c.segmentLabel === 'Hook' || assets.find((a) => a.id === c.assetId)?.category === 'hook'
  );
  if (hookClip) {
    const hookAsset = assets.find((a) => a.id === hookClip.assetId);
    if (hookAsset?.isTalkingHead) {
      voiceoverOffset = (hookClip.endTime - hookClip.startTime) / (hookClip.playbackRate || 1);
    }
  }

  return {
    clips,
    totalDuration: voiceoverAsset?.duration ?? gStart,
    voiceoverAssetId: voiceoverAsset?.id ?? parsed.voiceoverAssetId ?? undefined,
    voiceoverOffset,
  };
}

// ── Fallback: fills voiceover duration without Gemini ────────────────────────

function buildFallbackSequence(assets: VideoAsset[]): EditSequence {
  const voiceover     = assets.find((a) => a.category === 'voiceover');
  const targetDuration = voiceover?.duration ?? 30;

  const order: VideoAsset['category'][] = ['hook', 'product', 'broll', 'cta'];
  const footage = [...assets]
    .filter(isMainFootageAsset)
    .sort((a, b) => {
      const ai = order.indexOf(a.category);
      const bi = order.indexOf(b.category);
      return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
    });

  const clips: EditClip[] = [];
  let globalStart = 0;
  let remaining   = targetDuration;

  for (let i = 0; i < footage.length && remaining > 0; i++) {
    const asset   = footage[i];
    const clipDur = Math.min(asset.duration, remaining);
    clips.push({ id: `clip_${i + 1}`, assetId: asset.id, startTime: 0, endTime: clipDur, playbackRate: 1.0, order: i, muteAudio: !!voiceover, globalStart });
    globalStart += clipDur;
    remaining   -= clipDur;
  }

  // Loop footage if there's remaining voiceover time to fill
  let loopIdx = 0;
  while (remaining > 0.05 && footage.length > 0 && loopIdx < 100) {
    const asset   = footage[loopIdx % footage.length];
    const clipDur = Math.min(asset.duration, remaining);
    clips.push({ id: `clip_loop_${loopIdx}`, assetId: asset.id, startTime: 0, endTime: clipDur, playbackRate: 1.0, order: clips.length, muteAudio: !!voiceover, globalStart, isBrollFallback: true });
    globalStart += clipDur;
    remaining   -= clipDur;
    loopIdx++;
  }

  // Relational sync
  let voiceoverOffset = 0;
  const hookClip = clips.find((c) => {
    const a = assets.find((x) => x.id === c.assetId);
    return a?.category === 'hook' && a.isTalkingHead;
  });
  if (hookClip) voiceoverOffset = (hookClip.endTime - hookClip.startTime) / (hookClip.playbackRate || 1);

  return { clips, totalDuration: globalStart, voiceoverAssetId: voiceover?.id, voiceoverOffset };
}

export async function transcribeAudio(_file: File): Promise<string> {
  return '[Server-side transcription required — use Gemini Files API for accurate transcription.]';
}

// ── Cushion overlay timing ────────────────────────────────────────────────────
// Sends the cushion asset image + hook context to Gemini Flash.
// Returns the moment (absolute seconds in the hook section of the timeline)
// when the overlay should appear and for how long.

export async function analyzeCushionTiming(
  cushionAsset: VideoAsset,
  hookAssets: VideoAsset[],
  hookScriptText: string,
  hookTotalDuration: number,
): Promise<{ globalStart: number; duration: number }> {
  const apiKey = getApiKey();
  if (!apiKey) throw new Error('No Gemini API key — cannot determine cushion timing');

  // Cushion: use first available frame (image assets only have one)
  const cushionFrames = (cushionAsset.frames ?? []).slice(0, 1);
  if (cushionFrames.length === 0) {
    // No frame extracted — default to showing it at t=2s for 3s
    return { globalStart: 2, duration: 3 };
  }

  // Hook: up to 2 frames per clip for visual context
  const hookFrames = hookAssets.flatMap((a) => (a.frames ?? []).slice(0, 2));

  const toInline = (f: string) => ({
    inlineData: {
      data: f.replace(/^data:image\/\w+;base64,/, ''),
      mimeType: 'image/jpeg' as const,
    },
  });

  const prompt = `You are a video editor deciding when to display a graphic overlay on a talking-head hook video.

HOOK DURATION: ${hookTotalDuration.toFixed(1)} seconds
HOOK SCRIPT:
"${hookScriptText}"

${hookFrames.length > 0 ? 'Hook video frames are attached first, then the overlay graphic.' : 'Overlay graphic is attached below.'}

The overlay graphic (last image) is a visual element — it could be a question card, text graphic, product image, or decorative frame.

Your job: identify the exact moment in the hook where showing this overlay makes the most sense. This is typically when the speaker is referencing the content shown in the graphic (e.g., saying a question aloud while the question card appears on screen).

Rules:
- overlayStart must be ≥ 0 and < ${hookTotalDuration.toFixed(1)}
- overlayDuration must be between 1.5 and ${Math.min(hookTotalDuration - 0.5, 6).toFixed(1)} seconds
- overlayStart + overlayDuration must not exceed ${hookTotalDuration.toFixed(1)}
- If the graphic is a question, show it when the speaker is asking that question
- If uncertain, show it at the midpoint of the hook for 3 seconds

Return ONLY valid JSON, no markdown:
{"overlayStart": <float>, "overlayDuration": <float>}`;

  const imageParts = [
    ...hookFrames.map(toInline),
    ...cushionFrames.map(toInline),
  ];

  const ai = getClient();

  for (const model of FLASH_MODELS) {
    try {
      const result = await withRetry(() =>
        ai.models.generateContent({
          model,
          contents: [{ role: 'user', parts: [{ text: prompt }, ...imageParts] }],
          config: { temperature: 0.1, maxOutputTokens: 128 },
        })
      );

      const text = result.text ?? '';
      recordGeminiCall(
        model,
        'frame-analysis',
        result.usageMetadata?.promptTokenCount ?? Math.ceil(prompt.length / 4),
        result.usageMetadata?.candidatesTokenCount ?? Math.ceil(text.length / 4),
      );

      const jsonMatch = text.match(/\{[\s\S]*?\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        const overlayStart    = Math.max(0, Math.min(hookTotalDuration - 1.5, Number(parsed.overlayStart) || 0));
        const overlayDuration = Math.max(1.5, Math.min(hookTotalDuration - overlayStart, Number(parsed.overlayDuration) || 3));
        return { globalStart: overlayStart, duration: overlayDuration };
      }
    } catch {
      // try next model
    }
  }

  // Fallback: show at midpoint for 3s
  const mid = Math.max(0, hookTotalDuration / 2 - 1.5);
  return { globalStart: mid, duration: Math.min(3, hookTotalDuration - mid) };
}

// ── Overlay timing: question → scorecard cycling ──────────────────────────────

export interface OverlayEvent {
  assetId: string;
  globalStart: number;
  duration: number;
}

/**
 * Two-step overlay placement:
 *   Step 1 — Gemini (or fallback) finds the QUESTION windows from the script.
 *   Step 2 — Programmatically fill every GAP between question windows with the
 *             SCORECARD frame. No AI needed for scorecard placement; gaps are
 *             computed deterministically from the question timings.
 *
 * This guarantees scorecard events are always created regardless of whether
 * the scorecard asset has extracted frames (PNGs don't go through frame extraction).
 */
export async function analyzeOverlayTimings(
  questionAsset:  VideoAsset | null,
  scorecardAsset: VideoAsset | null,
  hookAssets:     VideoAsset[],
  hookScriptText: string,
  hookTotalDuration: number,
): Promise<OverlayEvent[]> {
  const apiKey = getApiKey();

  const toInline = (f: string) => ({
    inlineData: {
      data: f.replace(/^data:image\/\w+;base64,/, ''),
      mimeType: 'image/jpeg' as const,
    },
  });

  const questionFrame  = (questionAsset?.frames ?? []).slice(0, 1);
  const scorecardFrame = (scorecardAsset?.frames ?? []).slice(0, 1);
  const hookFrames     = hookAssets.flatMap((a) => (a.frames ?? []).slice(0, 2));
  const scriptWords    = hookScriptText.trim().split(/\s+/).filter(Boolean);

  const clampWindow = (start: number, duration: number) => {
    const safeDuration = Math.max(1.2, Math.min(4.5, duration));
    const safeStart = Math.max(0, Math.min(Math.max(0, hookTotalDuration - safeDuration), start));
    return { start: safeStart, dur: Math.min(safeDuration, hookTotalDuration - safeStart) };
  };

  const estimateWindowFromMatch = (patterns: RegExp[], fallbackStart: number, fallbackDur = 2.5) => {
    for (const pattern of patterns) {
      const match = hookScriptText.match(pattern);
      if (!match || match.index == null) continue;
      const beforeWords = hookScriptText.slice(0, match.index).trim().split(/\s+/).filter(Boolean).length;
      const phraseWords = match[0].trim().split(/\s+/).filter(Boolean).length || 2;
      const start = scriptWords.length > 0 ? (beforeWords / scriptWords.length) * hookTotalDuration : fallbackStart;
      const dur = scriptWords.length > 0
        ? Math.max(1.8, (phraseWords / scriptWords.length) * hookTotalDuration + 0.8)
        : fallbackDur;
      return clampWindow(start, dur);
    }
    return clampWindow(fallbackStart, fallbackDur);
  };

  const fallbackQuestions = (): Array<{ start: number; dur: number }> => {
    if (!questionAsset) return [];
    return [estimateWindowFromMatch(
      [/\bielts\s+question\b/i, /\bfaced\s+(an?\s+)?ielts\s+question\b/i, /\bquestion\b/i, /\basked\b/i],
      hookTotalDuration * 0.18,
      Math.min(3.0, hookTotalDuration * 0.28),
    )];
  };

  const fallbackScorecards = (): Array<{ start: number; dur: number }> => {
    if (!scorecardAsset) return [];
    const lastQuestionEnd = questionWindows.reduce((max, q) => Math.max(max, q.start + q.dur), 0);
    return [estimateWindowFromMatch(
      [
        /\bi\s+absolutely\s+nailed\s+it\b/i,
        /\babsolutely\s+nailed\s+it\b/i,
        /\bnailed\s+it\b/i,
        /\bscore\s*card\b/i,
        /\bscorecard\b/i,
        /\bresults?\b/i,
        /\bband\s+score\b/i,
      ],
      Math.max(lastQuestionEnd + 0.3, hookTotalDuration * 0.62),
      2.5,
    )];
  };

  let questionWindows: Array<{ start: number; dur: number }> = fallbackQuestions();
  let scorecardWindows: Array<{ start: number; dur: number }> = fallbackScorecards();

  if (apiKey && (questionFrame.length > 0 || scorecardFrame.length > 0)) {
    const prompt = `You are a video editor timing hook overlays for an IELTS ad.

HOOK DURATION: ${hookTotalDuration.toFixed(1)} seconds
HOOK SCRIPT:
"${hookScriptText}"

Attached images after the hook frames:
${questionAsset ? `- QUESTION FRAME: "${questionAsset.name}" — show while the woman mentions or asks the IELTS question.` : '- No question frame provided.'}
${scorecardAsset ? `- SCORECARD FRAME: "${scorecardAsset.name}" — show exactly when she mentions the result, especially phrases like "I absolutely nailed it".` : '- No scorecard frame provided.'}

Find:
1. question windows: moments where the IELTS question/problem is being said.
2. scorecard windows: moments where the score/result is being said, especially "I absolutely nailed it".

Rules:
- start ≥ 0, start + duration ≤ ${hookTotalDuration.toFixed(1)}
- duration: typically 1.5 – 4.0 seconds per question
- Maximum 3 question windows and 2 scorecard windows
- If no clear match for an asset, return an empty array for that asset

Return ONLY valid JSON:
{"questions": [{"start": <float>, "duration": <float>}], "scorecards": [{"start": <float>, "duration": <float>}]}`;

    const imageParts = [
      ...hookFrames.map(toInline),
      ...questionFrame.map(toInline),
      ...scorecardFrame.map(toInline),
    ];
    const ai = getClient();

    for (const model of FLASH_MODELS) {
      try {
        const result = await withRetry(() =>
          ai.models.generateContent({
            model,
            contents: [{ role: 'user', parts: [{ text: prompt }, ...imageParts] }],
            config: { temperature: 0.1, maxOutputTokens: 200 },
          }),
        );
        const text = result.text ?? '';
        recordGeminiCall(
          model, 'overlay-timing',
          result.usageMetadata?.promptTokenCount ?? Math.ceil(prompt.length / 4),
          result.usageMetadata?.candidatesTokenCount ?? Math.ceil(text.length / 4),
        );
        const jsonMatch = text.match(/\{[\s\S]*\}/);
        if (!jsonMatch) continue;
        const parsed = JSON.parse(jsonMatch[0]);
        const rawQuestions: Array<{ start: number; duration: number }> =
          Array.isArray(parsed.questions) ? parsed.questions : [];
        const rawScorecards: Array<{ start: number; duration: number }> =
          Array.isArray(parsed.scorecards) ? parsed.scorecards : [];

        if (questionAsset && rawQuestions.length > 0) {
          questionWindows = rawQuestions
            .map((q) => clampWindow(Number(q.start) || 0, Number(q.duration) || 2.5))
            .filter((q) => q.dur > 0.1)
            .slice(0, 3);
        }
        if (scorecardAsset && rawScorecards.length > 0) {
          scorecardWindows = rawScorecards
            .map((q) => clampWindow(Number(q.start) || 0, Number(q.duration) || 2.5))
            .filter((q) => q.dur > 0.1)
            .slice(0, 2);
        }
        break;
      } catch { /* try next model */ }
    }
  }

  // ── Step 2: create overlay events ──────────────────────────────────────────

  const events: OverlayEvent[] = [];

  if (questionAsset) {
    for (const q of questionWindows) {
      events.push({ assetId: questionAsset.id, globalStart: q.start, duration: q.dur });
    }
  }

  if (scorecardAsset) {
    for (const s of scorecardWindows) {
      events.push({ assetId: scorecardAsset.id, globalStart: s.start, duration: s.dur });
    }
  }

  return events.sort((a, b) => a.globalStart - b.globalStart);
}
