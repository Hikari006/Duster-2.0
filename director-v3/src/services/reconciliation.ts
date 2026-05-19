import type { EditSequence, EditClip, VideoAsset, AlignedSegment } from '../types';

/**
 * Arch §4.4 — Footage Duration Reconciliation.
 *
 * For each aligned segment, validates that the total footage duration of the
 * assigned clips covers the segment window. If it falls short:
 *   Step 1 — Reduce clip playback rates toward 0.5x minimum.
 *   Step 2 — Insert b-roll fallback clips (isBrollFallback = true) to fill the gap.
 *   Step 3 — If gap remains with no b-roll left, set isBrollFallback = true as a
 *             "needs more footage" warning flag visible in the Clip Inspector.
 *
 * Returns a new EditSequence with recomputed globalStart on every clip.
 */
export function reconcileFootageDuration(
  sequence: EditSequence,
  alignedSegments: AlignedSegment[],
  assets: VideoAsset[]
): EditSequence {
  if (!alignedSegments.length) return sequence;

  let clips = sequence.clips.map((c) => ({ ...c }));

  for (const seg of alignedSegments) {
    const segDuration = seg.endTime - seg.startTime;
    const segClips = clips.filter((c) => c.segmentLabel === seg.label);
    if (!segClips.length) continue;

    const calcFootage = (cs: EditClip[]) =>
      cs.reduce((sum, c) => sum + (c.endTime - c.startTime) / (c.playbackRate || 1), 0);

    let footageDuration = calcFootage(segClips);
    if (footageDuration >= segDuration) continue;

    // ── Step 1: Slow down clips toward 0.5x ──────────────────────────────────
    for (const clip of segClips) {
      if (footageDuration >= segDuration) break;
      const rate = clip.playbackRate || 1;
      if (rate <= 0.5) continue;

      const rawDur = clip.endTime - clip.startTime;
      const currentContrib = rawDur / rate;
      const needed = segDuration - footageDuration + currentContrib;
      const newRate = Math.max(0.5, rawDur / needed);
      const newContrib = rawDur / newRate;

      const idx = clips.findIndex((c) => c.id === clip.id);
      clips[idx] = { ...clips[idx], playbackRate: newRate };
      footageDuration += newContrib - currentContrib;
    }

    if (footageDuration >= segDuration) continue;

    // ── Step 2: Insert b-roll fallback clips ──────────────────────────────────
    // Rank b-roll: prefer assets with an analysis string, then by duration desc
    const usedIds = new Set(clips.map((c) => c.assetId));
    const brollPool = assets
      .filter((a) => a.category === 'broll' && !usedIds.has(a.id))
      .sort((a, b) => {
        const aScore = a.analysis ? 1 : 0;
        const bScore = b.analysis ? 1 : 0;
        if (bScore !== aScore) return bScore - aScore;
        return b.duration - a.duration;
      });

    const lastSegClip = segClips[segClips.length - 1];
    let insertOrder = (lastSegClip.order ?? 0) + 0.5;

    for (const brollAsset of brollPool) {
      if (footageDuration >= segDuration) break;

      const needed = segDuration - footageDuration;
      const clipDur = Math.min(brollAsset.duration, needed);

      const fallback: EditClip = {
        id: `broll_fallback_${Date.now()}_${brollAsset.id}`,
        assetId: brollAsset.id,
        startTime: 0,
        endTime: clipDur,
        playbackRate: 1.0,
        order: insertOrder,
        muteAudio: true,
        segmentLabel: seg.label,
        isBrollFallback: true,
        globalStart: 0, // recalculated below
      };

      clips.push(fallback);
      footageDuration += clipDur;
      insertOrder += 0.1;
    }

    // ── Step 3: Flag remaining shortage as a warning ──────────────────────────
    if (footageDuration < segDuration) {
      for (const clip of segClips) {
        const idx = clips.findIndex((c) => c.id === clip.id);
        if (idx >= 0) clips[idx] = { ...clips[idx], isBrollFallback: true };
      }
    }
  }

  // Re-sort and recompute globalStart for all clips
  clips.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  let gStart = 0;
  clips = clips.map((clip) => {
    const c = { ...clip, globalStart: gStart };
    gStart += (clip.endTime - clip.startTime) / (clip.playbackRate || 1);
    return c;
  });

  return { ...sequence, clips, totalDuration: gStart };
}
