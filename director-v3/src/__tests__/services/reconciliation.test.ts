import { describe, it, expect } from 'vitest';
import { reconcileFootageDuration } from '../../services/reconciliation';
import type { EditSequence, VideoAsset, AlignedSegment } from '../../types';

const makeClip = (
  id: string,
  assetId: string,
  start: number,
  end: number,
  order: number,
  label?: 'Hook' | 'Product' | 'CTA'
) => ({
  id,
  assetId,
  startTime: start,
  endTime: end,
  playbackRate: 1.0,
  order,
  muteAudio: false,
  globalStart: 0,
  segmentLabel: label,
});

const makeAsset = (id: string, category: VideoAsset['category'], duration: number, analysis?: string): VideoAsset => ({
  id,
  name: id,
  url: 'blob:mock',
  file: new File([], `${id}.mp4`),
  category,
  duration,
  analysis,
});

const makeSegment = (label: 'Hook' | 'Product' | 'CTA', start: number, end: number): AlignedSegment => ({
  label,
  startTime: start,
  endTime: end,
  words: [],
  assetCategory: label === 'Hook' ? 'hook' : label === 'Product' ? 'product' : 'cta',
});

describe('reconcileFootageDuration', () => {
  it('returns sequence unchanged when no aligned segments', () => {
    const sequence: EditSequence = {
      clips: [makeClip('c1', 'a1', 0, 5, 0, 'Hook')],
      totalDuration: 5,
    };
    const result = reconcileFootageDuration(sequence, [], []);
    expect(result.clips).toHaveLength(1);
    expect(result.totalDuration).toBe(5);
  });

  it('returns sequence unchanged when footage covers segment', () => {
    const clips = [makeClip('c1', 'a1', 0, 5, 0, 'Hook')];
    const sequence: EditSequence = { clips, totalDuration: 5 };
    const assets = [makeAsset('a1', 'hook', 10)];
    const segments = [makeSegment('Hook', 0, 4)];

    const result = reconcileFootageDuration(sequence, segments, assets);
    // Clip covers 5s, segment needs 4s — no changes needed
    expect(result.clips[0].playbackRate).toBe(1.0);
    expect(result.clips.some((c) => c.isBrollFallback)).toBe(false);
  });

  it('reduces playback rate when footage is short', () => {
    // Clip duration = 2s, segment needs 4s → must slow to 0.5x (2s / 0.5x = 4s)
    const clips = [makeClip('c1', 'a1', 0, 2, 0, 'Hook')];
    const sequence: EditSequence = { clips, totalDuration: 2 };
    const assets = [makeAsset('a1', 'hook', 10)];
    const segments = [makeSegment('Hook', 0, 4)];

    const result = reconcileFootageDuration(sequence, segments, assets);
    const c = result.clips[0];
    expect(c.playbackRate).toBeLessThanOrEqual(0.5001); // at or near 0.5x
    expect(c.playbackRate).toBeGreaterThanOrEqual(0.5);
  });

  it('inserts b-roll fallback when slowing down is insufficient', () => {
    // Clip at 0.5x still only gives 4s, segment needs 8s
    const clips = [makeClip('c1', 'a1', 0, 2, 0, 'Hook')];
    const sequence: EditSequence = { clips, totalDuration: 2 };
    const assets = [
      makeAsset('a1', 'hook', 2),
      makeAsset('broll1', 'broll', 10, 'great b-roll footage'),
    ];
    const segments = [makeSegment('Hook', 0, 8)];

    const result = reconcileFootageDuration(sequence, segments, assets);
    const fallbacks = result.clips.filter((c) => c.isBrollFallback && c.assetId === 'broll1');
    expect(fallbacks.length).toBeGreaterThan(0);
    expect(fallbacks[0].muteAudio).toBe(true);
  });

  it('recomputes globalStart after reconciliation', () => {
    const clips = [
      makeClip('c1', 'a1', 0, 3, 0, 'Hook'),
      makeClip('c2', 'a2', 0, 5, 1, 'Product'),
    ];
    const sequence: EditSequence = { clips, totalDuration: 8 };
    const assets = [makeAsset('a1', 'hook', 3), makeAsset('a2', 'product', 5)];
    const segments = [makeSegment('Hook', 0, 3), makeSegment('Product', 3, 8)];

    const result = reconcileFootageDuration(sequence, segments, assets);
    expect(result.clips[0].globalStart).toBe(0);
    expect(result.clips[1].globalStart).toBe(3);
  });

  it('flags clips with warning (isBrollFallback) when no b-roll is available', () => {
    // Only 1s clip for a 5s segment, no b-roll
    const clips = [makeClip('c1', 'a1', 0, 1, 0, 'Hook')];
    const sequence: EditSequence = { clips, totalDuration: 1 };
    const assets = [makeAsset('a1', 'hook', 1)]; // no broll assets
    const segments = [makeSegment('Hook', 0, 5)];

    const result = reconcileFootageDuration(sequence, segments, assets);
    // Clip itself should be flagged as warning
    expect(result.clips.some((c) => c.isBrollFallback)).toBe(true);
  });
});
