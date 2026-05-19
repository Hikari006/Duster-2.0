import type { EditSequence, VideoAsset, ForceAlignmentResult } from '../types';

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Arch §6.1 — Pre-export alignment validation.
 * Checks that no clip's global position violates its segment's timestamp window
 * (within ±50 ms tolerance). Returns a list of violation messages, or [] if clean.
 */
export function validateAlignmentBoundaries(
  sequence: EditSequence,
  alignmentResult: ForceAlignmentResult
): string[] {
  const TOLERANCE = 0.05; // 50 ms
  const violations: string[] = [];

  for (const seg of alignmentResult.segments) {
    const segClips = sequence.clips.filter((c) => c.segmentLabel === seg.label);
    for (const clip of segClips) {
      const clipStart = clip.globalStart ?? 0;
      const clipEnd = clipStart + (clip.endTime - clip.startTime) / (clip.playbackRate || 1);

      if (clipStart < seg.startTime - TOLERANCE) {
        violations.push(
          `Clip "${clip.id}" (${seg.label}) starts at ${clipStart.toFixed(2)}s — before segment boundary ${seg.startTime.toFixed(2)}s`
        );
      }
      if (clipEnd > seg.endTime + TOLERANCE) {
        violations.push(
          `Clip "${clip.id}" (${seg.label}) ends at ${clipEnd.toFixed(2)}s — after segment boundary ${seg.endTime.toFixed(2)}s`
        );
      }
    }
  }

  return violations;
}

export function exportWebM(
  sequence: EditSequence,
  assets: VideoAsset[],
  alignmentResult?: ForceAlignmentResult | null
): void {
  // Arch §6.1 — alignment boundary check before export
  if (alignmentResult?.segments?.length) {
    const violations = validateAlignmentBoundaries(sequence, alignmentResult);
    if (violations.length > 0) {
      const proceed = window.confirm(
        `⚠️ Alignment boundary mismatch detected in ${violations.length} clip(s):\n\n` +
          violations.slice(0, 5).join('\n') +
          (violations.length > 5 ? `\n…and ${violations.length - 5} more.` : '') +
          '\n\nExport anyway?'
      );
      if (!proceed) return;
    }
  }

  const manifest = {
    version: '3.1',
    exportedAt: new Date().toISOString(),
    totalDuration: sequence.totalDuration,
    clips: sequence.clips.map((clip) => {
      const asset = assets.find((a) => a.id === clip.assetId);
      return {
        clipId: clip.id,
        assetName: asset?.name || 'Unknown',
        assetCategory: asset?.category || 'broll',
        startTime: clip.startTime,
        endTime: clip.endTime,
        playbackRate: clip.playbackRate,
        order: clip.order,
        muteAudio: clip.muteAudio || false,
        segmentLabel: clip.segmentLabel || null,
        isBrollFallback: clip.isBrollFallback || false,
        globalStart: clip.globalStart || 0,
      };
    }),
    voiceoverAssetId: sequence.voiceoverAssetId || null,
    voiceoverOffset: sequence.voiceoverOffset ?? 0,
  };

  const json = JSON.stringify(manifest, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  downloadBlob(blob, 'director-v3-sequence.json');

  alert(
    'WebM export requires a server-side rendering engine (e.g., FFmpeg).\n\n' +
      'A JSON sequence manifest has been downloaded instead.\n' +
      'You can use this manifest with FFmpeg or a rendering service to produce the final video.'
  );
}

export function exportPremiereXML(
  sequence: EditSequence,
  assets: VideoAsset[],
  alignmentResult?: ForceAlignmentResult | null
): void {
  // Arch §6.1 — alignment boundary check before export
  if (alignmentResult?.segments?.length) {
    const violations = validateAlignmentBoundaries(sequence, alignmentResult);
    if (violations.length > 0) {
      const proceed = window.confirm(
        `⚠️ Alignment boundary mismatch detected in ${violations.length} clip(s):\n\n` +
          violations.slice(0, 5).join('\n') +
          (violations.length > 5 ? `\n…and ${violations.length - 5} more.` : '') +
          '\n\nExport to Premiere XML anyway?'
      );
      if (!proceed) return;
    }
  }

  const fps = 30;
  const toFrames = (seconds: number) => Math.round(seconds * fps);

  const clipItems = sequence.clips
    .map((clip) => {
      const asset = assets.find((a) => a.id === clip.assetId);
      if (!asset) return '';

      const inFrames = toFrames(clip.startTime);
      const outFrames = toFrames(clip.endTime);
      const duration = outFrames - inFrames;
      const globalStart = toFrames(clip.globalStart || 0);

      return `      <clipitem id="${clip.id}">
        <name>${asset.name}</name>
        <duration>${duration}</duration>
        <rate>
          <timebase>${fps}</timebase>
          <ntsc>FALSE</ntsc>
        </rate>
        <start>${globalStart}</start>
        <end>${globalStart + duration}</end>
        <in>${inFrames}</in>
        <out>${outFrames}</out>
        <speed>
          <rate>${clip.playbackRate}</rate>
        </speed>
        <file id="file_${clip.assetId}">
          <name>${asset.name}</name>
          <pathurl>file://localhost${asset.url}</pathurl>
          <rate>
            <timebase>${fps}</timebase>
            <ntsc>FALSE</ntsc>
          </rate>
        </file>
        ${clip.segmentLabel ? `<labels><label2>${clip.segmentLabel}</label2></labels>` : ''}
        ${clip.isBrollFallback ? `<comment>isBrollFallback=true</comment>` : ''}
      </clipitem>`;
    })
    .filter(Boolean)
    .join('\n');

  const totalFrames = toFrames(sequence.totalDuration);

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE xmeml>
<xmeml version="4">
  <sequence>
    <name>Director v3.1 Export</name>
    <duration>${totalFrames}</duration>
    <rate>
      <timebase>${fps}</timebase>
      <ntsc>FALSE</ntsc>
    </rate>
    <media>
      <video>
        <track>
${clipItems}
        </track>
      </video>
      ${
        sequence.voiceoverAssetId
          ? `<audio>
        <track>
          <clipitem id="vo_clip">
            <name>Voiceover</name>
            <start>${toFrames(sequence.voiceoverOffset ?? 0)}</start>
            <end>${totalFrames}</end>
            <in>0</in>
            <out>${totalFrames - toFrames(sequence.voiceoverOffset ?? 0)}</out>
          </clipitem>
        </track>
      </audio>`
          : ''
      }
    </media>
  </sequence>
</xmeml>`;

  const blob = new Blob([xml], { type: 'application/xml' });
  downloadBlob(blob, 'director-v3-sequence.xml');
}
