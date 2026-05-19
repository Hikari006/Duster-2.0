/**
 * sequencer.ts
 *
 * Architecture rules:
 *   • Hook section   → hook-category clips only.
 *   • Product section → product-category clips only.
 *   • CTA section    → cta-category clips only.
 *   • B-roll fills any remaining time after a section's category clips are exhausted,
 *     and fills the tail of the video after all sections are placed.
 *   • Every asset is used at most once.
 *   • No clip is ever rushed/cut short to fit a word-count window.
 *
 * MANUAL TIMESTAMP SUPPORT in script:
 *   Add [mm:ss] markers to create precise cut points. One clip per marker.
 *
 *   Hook: [0:00] Opening hook text
 *   Product: [0:05] Video lessons
 *   [0:10] Mock tests
 *   [0:18] Score cards
 *   CTA: [0:24] Get started today
 *
 *   Without [mm:ss] markers, clips play at full natural duration in section order
 *   (hook clips → product clips → CTA clips → b-roll filler).
 *
 * buildSequence(assets, script, alignedSegments?)
 *   Pure fallback — category order, no AI.
 *
 * buildSequenceFromGemini(geminiClips, assets, script, alignedSegments?)
 *   Hybrid — Gemini picks WHICH clip goes in each section (semantic match).
 *   We enforce category constraints and control all timing.
 */

import { parseScript } from './elevenlabs';
import type {
  VideoAsset, EditClip, EditSequence,
  AlignedSegment, SegmentLabel, AssetCategory,
} from '../types';

// ── helpers ───────────────────────────────────────────────────────────────────

const generateId = () => Math.random().toString(36).slice(2, 10);

function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

const LABEL_TO_CATEGORY: Record<SegmentLabel, AssetCategory> = {
  Hook:    'hook',
  Product: 'product',
  CTA:     'cta',
};

const OVERLAY_CATEGORIES = new Set<AssetCategory>(['question', 'cushion', 'scorecard']);

function isMainVideoAsset(asset: VideoAsset): boolean {
  return asset.category !== 'voiceover'
    && asset.category !== 'reference'
    && !OVERLAY_CATEGORIES.has(asset.category);
}

function isTalkingHeadHookAsset(asset: VideoAsset): boolean {
  if (asset.category !== 'hook') return false;
  // Only trust false when speech probe explicitly confirmed no speech
  if (asset.isTalkingHead === false) return false;
  // Confirmed TH
  if (asset.isTalkingHead === true) return true;
  if (asset.transcript?.trim()) return true;
  // isTalkingHead undefined → default TH. Hook slot = presenter video.
  return true;
}

// ── section timing ────────────────────────────────────────────────────────────

export interface Section {
  label:  SegmentLabel;
  startT: number;
  endT:   number;
}

export function sectionsFromAlignment(segments: AlignedSegment[]): Section[] {
  return segments.map((s) => ({
    label:  s.label,
    startT: s.startTime,
    endT:   s.endTime,
  }));
}

export function sectionsFromScript(script: string, totalDuration: number): Section[] {
  const parsed = parseScript(script);
  if (parsed.length === 0 || totalDuration <= 0) return [];

  const counts = parsed.map((s) => wordCount(s.text));
  const total  = counts.reduce((a, b) => a + b, 0) || 1;

  const sections: Section[] = [];
  let t = 0;
  parsed.forEach((seg, i) => {
    const dur = (counts[i] / total) * totalDuration;
    sections.push({ label: seg.label as SegmentLabel, startT: t, endT: t + dur });
    t += dur;
  });
  return sections;
}

/**
 * Parse [mm:ss] timestamp markers from the script.
 * Returns null if no timestamps are found.
 * Each marker creates a cut point — one clip slot per marker.
 *
 * Format:
 *   Hook: [0:00] Text
 *   Product: [0:05] Text
 *   [0:10] Text         ← inherits Product label from above
 *   CTA: [0:22] Text
 */
export function sectionsFromTimestamps(script: string, totalDuration: number): Section[] | null {
  const TIME_RE = /\[(\d+):(\d+(?:\.\d+)?)\]/;
  const LABEL_RE = /^(Hook|Product|CTA)\s*:/i;

  const lines = script.split('\n').map((l) => l.trim()).filter(Boolean);
  if (!lines.some((l) => TIME_RE.test(l))) return null;

  const cuts: { label: SegmentLabel; startT: number }[] = [];
  let currentLabel: SegmentLabel = 'Product';

  for (const line of lines) {
    const lm = line.match(LABEL_RE);
    if (lm) {
      const raw = lm[1];
      currentLabel = raw.toUpperCase() === 'CTA'
        ? 'CTA'
        : (raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase()) as SegmentLabel;
    }
    const tm = line.match(TIME_RE);
    if (tm) {
      cuts.push({ label: currentLabel, startT: parseInt(tm[1]) * 60 + parseFloat(tm[2]) });
    }
  }

  if (cuts.length === 0) return null;

  cuts.sort((a, b) => a.startT - b.startT);

  return cuts.map((cut, i) => ({
    label:  cut.label,
    startT: cut.startT,
    endT:   i + 1 < cuts.length
      ? cuts[i + 1].startT
      : (totalDuration > cut.startT ? totalDuration : cut.startT + 5),
  }));
}

// ── pool builder ──────────────────────────────────────────────────────────────

/**
 * Build the asset pool for a section:
 *   1. Gemini's semantic picks for this section (correct category, unused)
 *   2. Any remaining unused assets of the matching category
 *   3. Unused b-roll as filler — AFTER category clips, never before
 */
function buildPool(
  label:        SegmentLabel,
  assets:       VideoAsset[],
  usedIds:      Set<string>,
  geminiOrder?: VideoAsset[],
): VideoAsset[] {
  const cat = LABEL_TO_CATEGORY[label];

  const geminiPicks = (geminiOrder ?? []).filter(
    (a) => a.category === cat && !usedIds.has(a.id),
  );
  const geminiPickIds = new Set(geminiPicks.map((a) => a.id));

  const categoryRest = assets.filter(
    (a) => a.category === cat && a.duration > 0 && !usedIds.has(a.id) && !geminiPickIds.has(a.id),
  );

  const broll = assets.filter(
    (a) => a.category === 'broll' && a.duration > 0 && !usedIds.has(a.id),
  );

  return [...geminiPicks, ...categoryRest, ...broll];
}

// ── clip placement ────────────────────────────────────────────────────────────

/**
 * Place clips from pool into the timeline.
 *
 * windowDur: if > 0, clips are clamped to fill this exact window (used with
 *            manual timestamps and alignment). If 0, clips play at full
 *            natural duration and the window is ignored.
 * maxEnd:    hard cap — clip will not extend past this global time.
 */
function placeClips(
  pool:      VideoAsset[],
  label:     SegmentLabel,
  gStart:    number,
  order:     number,
  muteAudio: boolean,
  windowDur: number,
  maxEnd:    number,
): EditClip[] {
  const clips: EditClip[] = [];
  let remaining = windowDur > 0 ? windowDur : Infinity;

  for (const asset of pool) {
    if (remaining <= 0.05) break;
    if (maxEnd > 0 && gStart >= maxEnd) break;
    if (!asset || asset.duration <= 0) continue;

    // Clip duration: natural asset duration, capped by remaining window AND maxEnd
    let clipDur = asset.duration;
    if (windowDur > 0) clipDur = Math.min(clipDur, remaining);
    if (maxEnd > 0)    clipDur = Math.min(clipDur, maxEnd - gStart);
    if (clipDur < 0.05) break;

    clips.push({
      id:           generateId(),
      assetId:      asset.id,
      startTime:    0,
      endTime:      clipDur,
      playbackRate: 1,
      order:        order + clips.length,
      muteAudio,
      segmentLabel: label,
      globalStart:  gStart,
    });

    gStart    += clipDur;
    remaining -= clipDur;
  }

  return clips;
}

// ── talking-head audio post-pass ─────────────────────────────────────────────

/**
 * After all clips are placed, apply hook audio rules:
 *
 *   • Talking-head hook format:
 *       - VO starts AFTER the hook section (voiceoverOffset = hook playback duration).
 *   • Non-talking-head hook format:
 *       - VO starts at 0 and carries the entire stitched edit, including hook visuals.
 *
 *   • If hook has a talking-head clip:
 *       - Talking-head hook clips → muteAudio: false  (person's voice plays during hook)
 *       - Non-TH clips in hook    → muteAudio: true
 *   • If hook has no talking-head clip:
 *       - All hook clips          → muteAudio: true   (silent; VO starts after hook)
 *
 *   • All non-hook clips always → muteAudio: true  (VO carries the audio)
 *   • If no hook clips exist, voiceoverOffset = 0 (VO starts from the beginning).
 */
function applyTalkingHeadAudio(
  clips:        EditClip[],
  assets:       VideoAsset[],
  hasVoiceover: boolean,
): { clips: EditClip[]; voiceoverOffset: number } {
  if (!hasVoiceover) return { clips, voiceoverOffset: 0 };

  const hookClips = clips.filter((c) => c.segmentLabel === 'Hook');

  const hookHasTalkingHead = hookClips.some((c) => {
    const a = assets.find((x) => x.id === c.assetId);
    return a ? isTalkingHeadHookAsset(a) : false;
  });

  const voiceoverOffset = hookHasTalkingHead
    ? hookClips.reduce(
        (sum, c) => sum + (c.endTime - c.startTime) / (c.playbackRate || 1),
        0,
      )
    : 0;

  const updated = clips.map((c) => {
    if (c.segmentLabel !== 'Hook') return { ...c, muteAudio: true };
    if (!hookHasTalkingHead) return { ...c, muteAudio: true };
    const a = assets.find((x) => x.id === c.assetId);
    return { ...c, muteAudio: !(a && isTalkingHeadHookAsset(a)) };
  });

  return { clips: updated, voiceoverOffset };
}

// ── CTA-last enforcement ──────────────────────────────────────────────────────

/**
 * Guarantees CTA-labelled clips always appear after all non-CTA clips.
 * Re-flows globalStart and order (sequentially, no duplicates) across the full
 * clip list.  Call this BEFORE applyTalkingHeadAudio so hook detection works.
 */
function enforceCTALast(clips: EditClip[]): EditClip[] {
  const nonCta = clips.filter((c) => c.segmentLabel !== 'CTA');
  const cta    = clips.filter((c) => c.segmentLabel === 'CTA');
  if (cta.length === 0) return clips;

  let t = 0;
  let order = 0;

  const reflowedNonCta = nonCta.map((c) => {
    const dur = c.endTime - c.startTime;
    const out = { ...c, order: order++, globalStart: t };
    t += dur;
    return out;
  });
  const reflowedCta = cta.map((c) => {
    const dur = c.endTime - c.startTime;
    const out = { ...c, order: order++, globalStart: t };
    t += dur;
    return out;
  });
  return [...reflowedNonCta, ...reflowedCta];
}

// ── gap filler ────────────────────────────────────────────────────────────────

/**
 * Fill from gStart to target with unused footage first.
 * If unused footage is exhausted before the gap is covered, loop b-roll
 * (or any footage) until the full target is reached.
 * This guarantees the video track always covers the full voiceover duration.
 */
function fillGap(
  assets:    VideoAsset[],
  usedIds:   Set<string>,
  gStart:    number,
  target:    number,
  order:     number,
  muteAudio: boolean,
  lastLabel: SegmentLabel,
): EditClip[] {
  if (target <= 0 || gStart >= target - 0.05) return [];

  const needed = target - gStart;

  // Prefer unused b-roll, then any unused footage
  const unusedPool = [
    ...assets.filter((a) => a.category === 'broll' && !usedIds.has(a.id) && a.duration > 0),
    ...assets.filter((a) =>
      isMainVideoAsset(a) && a.category !== 'broll' &&
      !usedIds.has(a.id) && a.duration > 0,
    ),
  ];

  const unusedCovers = unusedPool.reduce((s, a) => s + a.duration, 0) >= needed - 0.05;
  if (unusedCovers) {
    return placeClips(unusedPool, lastLabel, gStart, order, muteAudio, needed, target);
  }

  // Unused footage not enough — allow reuse. Build a looped pool until we have enough.
  const loopSource = [
    ...assets.filter((a) => a.category === 'broll' && a.duration > 0),
    ...assets.filter((a) =>
      isMainVideoAsset(a) && a.category !== 'broll' &&
      a.duration > 0,
    ),
  ];
  if (loopSource.length === 0) return unusedPool.length > 0
    ? placeClips(unusedPool, lastLabel, gStart, order, muteAudio, needed, target)
    : [];

  const expandedPool = [...unusedPool];
  while (expandedPool.reduce((s, a) => s + a.duration, 0) < needed + 0.1) {
    expandedPool.push(...loopSource);
  }

  return placeClips(expandedPool, lastLabel, gStart, order, muteAudio, needed, target);
}

function placeTalkingHeadHookIntro(
  assets:      VideoAsset[],
  usedIds:     Set<string>,
  gStart:      number,
  order:       number,
  geminiOrder?: VideoAsset[],
): EditClip[] {
  const geminiHookPicks = (geminiOrder ?? []).filter(
    (a) => isTalkingHeadHookAsset(a) && !usedIds.has(a.id) && a.duration > 0,
  );
  const geminiIds = new Set(geminiHookPicks.map((a) => a.id));
  const remainingTalkingHooks = assets.filter(
    (a) => isTalkingHeadHookAsset(a) && !usedIds.has(a.id) && !geminiIds.has(a.id) && a.duration > 0,
  );
  return placeClips([...geminiHookPicks, ...remainingTalkingHooks], 'Hook', gStart, order, false, 0, 0);
}

// ── buildSequenceFromGemini ───────────────────────────────────────────────────

export function buildSequenceFromGemini(
  geminiClips:     EditClip[],
  assets:          VideoAsset[],
  script:          string,
  alignedSegments?: AlignedSegment[],
): EditSequence {
  const voiceover  = assets.find((a) => a.category === 'voiceover') ?? null;
  const totalVoDur = voiceover?.duration ?? 0;

  // Priority: manual timestamps > alignment > (no section windows — sequential)
  const timestampSections = sectionsFromTimestamps(script, totalVoDur);
  const hasTimestamps = (timestampSections?.length ?? 0) > 0;

  const alignmentSections: Section[] | null =
    !hasTimestamps && alignedSegments?.length
      ? sectionsFromAlignment(alignedSegments)
      : null;

  // Group Gemini's asset picks by section label (deduped, ordered)
  const geminiBySection = new Map<SegmentLabel, VideoAsset[]>();
  for (const clip of geminiClips) {
    const key   = (clip.segmentLabel ?? 'Product') as SegmentLabel;
    const asset = assets.find((a) => a.id === clip.assetId);
    if (!asset || asset.duration <= 0) continue;
    if (!geminiBySection.has(key)) geminiBySection.set(key, []);
    const existing = geminiBySection.get(key)!;
    if (!existing.find((a) => a.id === asset.id)) existing.push(asset);
  }

  const allClips: EditClip[] = [];
  const usedAssetIds = new Set<string>();
  let gStart = 0;
  let lastLabel: SegmentLabel = 'Product';

  if (hasTimestamps || alignmentSections) {
    // ── Windowed mode: timestamps or alignment provide exact time windows ──────
    // Each section gets its pool clamped to the window duration.
    const sections = (timestampSections ?? alignmentSections)!;

    if (!sections.some((s) => s.label === 'Hook') && assets.some(isTalkingHeadHookAsset)) {
      const intro = placeTalkingHeadHookIntro(
        assets,
        usedAssetIds,
        gStart,
        allClips.length,
        geminiBySection.get('Hook'),
      );
      for (const c of intro) usedAssetIds.add(c.assetId);
      allClips.push(...intro);
      gStart += intro.reduce((s, c) => s + (c.endTime - c.startTime), 0);
      if (intro.length > 0) lastLabel = 'Hook';
    }

    for (const section of sections) {
      const windowDur = Math.max(0, section.endT - section.startT);
      if (windowDur < 0.05) continue;

      const pool = buildPool(section.label, assets, usedAssetIds, geminiBySection.get(section.label));
      const filled = placeClips(pool, section.label, gStart, allClips.length, !!voiceover, windowDur, 0);

      for (const c of filled) usedAssetIds.add(c.assetId);
      allClips.push(...filled);
      gStart += filled.reduce((s, c) => s + (c.endTime - c.startTime), 0);
      lastLabel = section.label;
    }
  } else {
    // ── Sequential mode: no timestamps — Hook + Product play at full duration ──
    // CTA is handled separately below so it can never be skipped by an early break.
    for (const label of ['Hook', 'Product'] as SegmentLabel[]) {
      if (totalVoDur > 0 && gStart >= totalVoDur) break;
      const pool = buildPool(label, assets, usedAssetIds, geminiBySection.get(label));
      if (pool.length === 0) continue;

      const categoryOnly = pool.filter(
        (a) => a.category === LABEL_TO_CATEGORY[label],
      );
      const filled = placeClips(categoryOnly, label, gStart, allClips.length, !!voiceover, 0, totalVoDur);
      for (const c of filled) usedAssetIds.add(c.assetId);
      allClips.push(...filled);
      gStart += filled.reduce((s, c) => s + (c.endTime - c.startTime), 0);
      lastLabel = label;
    }
  }

  // Fill any remaining voiceover time with b-roll (allow reuse if needed)
  const gapFill = fillGap(assets, usedAssetIds, gStart, totalVoDur, allClips.length, !!voiceover, lastLabel);
  for (const c of gapFill) usedAssetIds.add(c.assetId);
  allClips.push(...gapFill);
  gStart += gapFill.reduce((s, c) => s + (c.endTime - c.startTime), 0);

  // ── CTA mandatory post-pass ────────────────────────────────────────────────
  // Guarantees at least one CTA clip is always present at the end of the
  // sequence.  In windowed/alignment mode CTA was placed in its section window;
  // in sequential mode (and windowed fallback) we append it here unconditionally.
  if (!allClips.some((c) => c.segmentLabel === 'CTA')) {
    const ctaPool = assets.filter(
      (a) => a.category === 'cta' && !usedAssetIds.has(a.id) && a.duration > 0,
    );
    if (ctaPool.length > 0) {
      // Use remaining VO window if available; otherwise play at full duration
      const remainingVO = totalVoDur > 0 ? Math.max(0, totalVoDur - gStart) : 0;
      const ctaFilled = placeClips(ctaPool, 'CTA', gStart, allClips.length, !!voiceover, remainingVO, 0);
      for (const c of ctaFilled) usedAssetIds.add(c.assetId);
      allClips.push(...ctaFilled);
      gStart += ctaFilled.reduce((s, c) => s + (c.endTime - c.startTime), 0);
      lastLabel = 'CTA';
    }
  }

  const orderedClips = enforceCTALast(allClips);
  const { clips: postPassClips, voiceoverOffset } = applyTalkingHeadAudio(orderedClips, assets, !!voiceover);

  // When voiceoverOffset > 0 the VO runs past the end of the current video track.
  // Extend with b-roll so the video covers voiceoverOffset + voiceover.duration.
  const extendedTotal = voiceoverOffset + totalVoDur;
  const extendFill = voiceover && voiceoverOffset > 0 && gStart < extendedTotal - 0.05
    ? fillGap(assets, usedAssetIds, gStart, extendedTotal, postPassClips.length, true, lastLabel)
    : [];
  const finalClips = [...postPassClips, ...extendFill];
  gStart += extendFill.reduce((s, c) => s + (c.endTime - c.startTime), 0);

  return {
    clips: finalClips,
    // Use whichever is longer: the VO-based total or the actual video track end
    totalDuration: Math.max(extendedTotal > 0 ? extendedTotal : 0, gStart),
    voiceoverAssetId: voiceover?.id,
    voiceoverOffset,
  };
}

// ── buildSequence (pure fallback, no AI) ─────────────────────────────────────

export function buildSequence(
  assets:           VideoAsset[],
  script:           string,
  alignedSegments?: AlignedSegment[],
): EditSequence {
  const voiceover  = assets.find((a) => a.category === 'voiceover') ?? null;
  const totalVoDur = voiceover?.duration ?? 0;

  const timestampSections = sectionsFromTimestamps(script, totalVoDur);
  const hasTimestamps = (timestampSections?.length ?? 0) > 0;

  const allClips: EditClip[] = [];
  const usedAssetIds = new Set<string>();
  let gStart = 0;
  let lastLabel: SegmentLabel = 'Product';

  if (hasTimestamps) {
    const sections = timestampSections!;
    if (!sections.some((s) => s.label === 'Hook') && assets.some(isTalkingHeadHookAsset)) {
      const intro = placeTalkingHeadHookIntro(assets, usedAssetIds, gStart, allClips.length);
      for (const c of intro) usedAssetIds.add(c.assetId);
      allClips.push(...intro);
      gStart += intro.reduce((s, c) => s + (c.endTime - c.startTime), 0);
      if (intro.length > 0) lastLabel = 'Hook';
    }
    for (const section of sections) {
      const windowDur = Math.max(0, section.endT - section.startT);
      if (windowDur < 0.05) continue;
      const pool = buildPool(section.label, assets, usedAssetIds);
      const filled = placeClips(pool, section.label, gStart, allClips.length, !!voiceover, windowDur, 0);
      for (const c of filled) usedAssetIds.add(c.assetId);
      allClips.push(...filled);
      gStart += filled.reduce((s, c) => s + (c.endTime - c.startTime), 0);
      lastLabel = section.label;
    }
  } else if (alignedSegments?.length) {
    const sections = sectionsFromAlignment(alignedSegments);
    if (!sections.some((s) => s.label === 'Hook') && assets.some(isTalkingHeadHookAsset)) {
      const intro = placeTalkingHeadHookIntro(assets, usedAssetIds, gStart, allClips.length);
      for (const c of intro) usedAssetIds.add(c.assetId);
      allClips.push(...intro);
      gStart += intro.reduce((s, c) => s + (c.endTime - c.startTime), 0);
      if (intro.length > 0) lastLabel = 'Hook';
    }
    for (const section of sections) {
      const windowDur = Math.max(0, section.endT - section.startT);
      if (windowDur < 0.05) continue;
      const pool = buildPool(section.label, assets, usedAssetIds);
      const filled = placeClips(pool, section.label, gStart, allClips.length, !!voiceover, windowDur, 0);
      for (const c of filled) usedAssetIds.add(c.assetId);
      allClips.push(...filled);
      gStart += filled.reduce((s, c) => s + (c.endTime - c.startTime), 0);
      lastLabel = section.label;
    }
  } else {
    // Sequential: place Hook + Product clips at full natural duration.
    // CTA is handled by the mandatory post-pass below so it's never skipped.
    for (const label of ['Hook', 'Product'] as SegmentLabel[]) {
      if (totalVoDur > 0 && gStart >= totalVoDur) break;
      const pool = buildPool(label, assets, usedAssetIds).filter(
        (a) => a.category === LABEL_TO_CATEGORY[label],
      );
      if (pool.length === 0) continue;
      const filled = placeClips(pool, label, gStart, allClips.length, !!voiceover, 0, totalVoDur);
      for (const c of filled) usedAssetIds.add(c.assetId);
      allClips.push(...filled);
      gStart += filled.reduce((s, c) => s + (c.endTime - c.startTime), 0);
      lastLabel = label;
    }
  }

  // Fill remaining voiceover time with b-roll (allow reuse if needed)
  const gapFill = fillGap(assets, usedAssetIds, gStart, totalVoDur, allClips.length, !!voiceover, lastLabel);
  for (const c of gapFill) usedAssetIds.add(c.assetId);
  allClips.push(...gapFill);
  gStart += gapFill.reduce((s, c) => s + (c.endTime - c.startTime), 0);

  // ── CTA mandatory post-pass ────────────────────────────────────────────────
  if (!allClips.some((c) => c.segmentLabel === 'CTA')) {
    const ctaPool = assets.filter(
      (a) => a.category === 'cta' && !usedAssetIds.has(a.id) && a.duration > 0,
    );
    if (ctaPool.length > 0) {
      const remainingVO = totalVoDur > 0 ? Math.max(0, totalVoDur - gStart) : 0;
      const ctaFilled = placeClips(ctaPool, 'CTA', gStart, allClips.length, !!voiceover, remainingVO, 0);
      for (const c of ctaFilled) usedAssetIds.add(c.assetId);
      allClips.push(...ctaFilled);
      gStart += ctaFilled.reduce((s, c) => s + (c.endTime - c.startTime), 0);
      lastLabel = 'CTA';
    }
  }

  const orderedClips2 = enforceCTALast(allClips);
  const { clips: postPassClips, voiceoverOffset } = applyTalkingHeadAudio(orderedClips2, assets, !!voiceover);

  const extendedTotal = voiceoverOffset + totalVoDur;
  const extendFill = voiceover && voiceoverOffset > 0 && gStart < extendedTotal - 0.05
    ? fillGap(assets, usedAssetIds, gStart, extendedTotal, postPassClips.length, true, lastLabel)
    : [];
  const finalClips = [...postPassClips, ...extendFill];
  gStart += extendFill.reduce((s, c) => s + (c.endTime - c.startTime), 0);

  return {
    clips: finalClips,
    totalDuration: Math.max(extendedTotal > 0 ? extendedTotal : 0, gStart),
    voiceoverAssetId: voiceover?.id,
    voiceoverOffset,
  };
}
