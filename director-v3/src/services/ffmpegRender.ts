import { FFmpeg } from '@ffmpeg/ffmpeg';
import { fetchFile, toBlobURL } from '@ffmpeg/util';
import type { EditSequence, VideoAsset, Caption, CaptionStyle } from '../types';

// ── Types ─────────────────────────────────────────────────────────────────────

export type RenderPhase =
  | 'idle' | 'loading' | 'writing' | 'trimming'
  | 'concat' | 'overlay' | 'captions' | 'audio' | 'done' | 'error';

export interface RenderProgress {
  phase: RenderPhase;
  message: string;
  percent: number;
  clipIndex?: number;
  clipTotal?: number;
  error?: string;
}

// ── WASM blob URL cache ───────────────────────────────────────────────────────

let _coreURL: string | null = null;
let _wasmURL: string | null = null;
let _wasmReady = false;

export function isFFmpegLoaded(): boolean { return _wasmReady; }

export async function loadWasmURLs(): Promise<{ coreURL: string; wasmURL: string }> {
  if (_coreURL && _wasmURL) return { coreURL: _coreURL, wasmURL: _wasmURL };

  const base = 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.6/dist/esm';
  [_coreURL, _wasmURL] = await Promise.all([
    toBlobURL(`${base}/ffmpeg-core.js`,   'text/javascript'),
    toBlobURL(`${base}/ffmpeg-core.wasm`, 'application/wasm'),
  ]);
  _wasmReady = true;
  return { coreURL: _coreURL!, wasmURL: _wasmURL! };
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function ext(filename: string) {
  return filename.match(/\.[^.]+$/)?.[0]?.toLowerCase() ?? '.mp4';
}

async function safeDelete(ff: FFmpeg, path: string) {
  return ff.deleteFile(path).catch(() => {});
}

// ── Caption bbox renderer ─────────────────────────────────────────────────────
const CAPTION_SCALE = 4;
interface CaptionBbox { data: Uint8Array; x: number; y: number; }

async function buildCaptionBboxPNGs(
  captions: Caption[],
  style: CaptionStyle,
): Promise<Map<string, CaptionBbox>> {
  const FW = 1080, FH = 1920;
  const scale    = CAPTION_SCALE;
  const fontSize = Math.round(style.fontSize * scale);
  const strokeW  = style.strokeEnabled ? style.strokeWidth * scale : 0;
  const weight   = style.bold ? '700' : '400';
  const fontStr  = `${style.italic ? 'italic' : 'normal'} ${weight} ${fontSize}px "${style.fontFamily}", Helvetica, Arial, sans-serif`;

  try { await document.fonts.load(`${weight} ${fontSize}px "${style.fontFamily}"`); } catch {}

  const maxTextW = FW * 0.90;
  const bleed    = strokeW + (style.shadowEnabled
    ? style.shadowBlur * scale + Math.abs(style.shadowOffsetX * scale) + Math.abs(style.shadowOffsetY * scale)
    : 0) + 6;
  const bgPadX   = style.bgEnabled ? style.bgPadding * scale : 0;
  const bgPadY   = style.bgEnabled ? style.bgPadding * scale * 0.5 : 0;
  const padX     = bgPadX + bleed;
  const padY     = bgPadY + bleed;
  const lineH    = fontSize * 1.35;

  const mc = document.createElement('canvas');
  mc.width = FW; mc.height = 10;
  const mCtx = mc.getContext('2d')!;
  mCtx.font = fontStr;

  const results = new Map<string, CaptionBbox>();

  for (const cap of captions) {
    const tw    = Math.min(mCtx.measureText(cap.text).width, maxTextW);
    const bboxW = Math.ceil(tw + padX * 2) + 2;
    const bboxH = Math.ceil(lineH + padY * 2) + 2;
    const bboxX = Math.max(0, Math.round(FW / 2 - bboxW / 2));
    const bboxY = Math.max(0, Math.round((style.captionY / 100) * FH - bboxH / 2));

    const canvas = document.createElement('canvas');
    canvas.width = bboxW; canvas.height = bboxH;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, bboxW, bboxH);
    ctx.font = fontStr; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const dx = bboxW / 2, dy = bboxH / 2;

    if (style.bgEnabled) {
      ctx.fillStyle = style.bgColor;
      ctx.beginPath();
      (ctx as any).roundRect(bleed, bleed, bboxW - bleed * 2, bboxH - bleed * 2, 8 * scale);
      ctx.fill();
    }
    if (style.strokeEnabled && strokeW > 0) {
      ctx.lineWidth = strokeW * 2; ctx.lineJoin = 'round';
      ctx.strokeStyle = style.strokeColor;
      ctx.strokeText(cap.text, dx, dy, maxTextW);
    }
    if (style.shadowEnabled) {
      ctx.shadowColor = style.shadowColor;
      ctx.shadowBlur = style.shadowBlur * scale;
      ctx.shadowOffsetX = style.shadowOffsetX * scale;
      ctx.shadowOffsetY = style.shadowOffsetY * scale;
    }
    ctx.fillStyle = style.color;
    ctx.fillText(cap.text, dx, dy, maxTextW);
    ctx.shadowColor = 'transparent';

    const blob = await new Promise<Blob>((res) => canvas.toBlob((b) => res(b!), 'image/png'));
    results.set(cap.id, { data: new Uint8Array(await blob.arrayBuffer()), x: bboxX, y: bboxY });
  }

  return results;
}

// ── Main render ───────────────────────────────────────────────────────────────

export async function renderSequenceToMP4(
  sequence: EditSequence,
  assets: VideoAsset[],
  onProgress: (p: RenderProgress) => void,
  applyOverlays = false,
  captions?: Caption[],
  captionStyle?: CaptionStyle,
): Promise<Blob> {
  const logs: string[] = [];
  const log = (m: string) => { logs.push(m); console.debug('[ffmpeg]', m); };

  const ff = new FFmpeg();
  ff.on('log', ({ message }) => log(message));

  try {
    // ── 1. Load ──────────────────────────────────────────────────
    onProgress({ phase: 'loading', message: 'Loading FFmpeg WASM…', percent: 0 });
    const { coreURL, wasmURL } = await loadWasmURLs();
    await ff.load({ coreURL, wasmURL });
    onProgress({ phase: 'loading', message: 'FFmpeg ready', percent: 6 });

    // Compute the true content end: VO offset + VO duration when a VO exists.
    // This trims any b-roll tail the sequencer appended beyond the VO end.
    const voAssetForDur = sequence.voiceoverAssetId
      ? assets.find((a) => a.id === sequence.voiceoverAssetId)
      : null;
    const contentEnd = voAssetForDur
      ? (sequence.voiceoverOffset ?? 0) + voAssetForDur.duration
      : (sequence.totalDuration ?? 0);

    const clips = [...sequence.clips]
      .sort((a, b) => (a.globalStart ?? a.order ?? 0) - (b.globalStart ?? b.order ?? 0))
      .filter((c) => {
        const a = assets.find((x) => x.id === c.assetId);
        if (!a || a.category === 'voiceover') return false;
        // Drop clips that start at or after the content end
        const gs = c.globalStart ?? c.order ?? 0;
        return gs < contentEnd - 0.05;
      });

    if (clips.length === 0) throw new Error('No renderable clips in sequence.');

    // Track encoded clip info for gap-filling
    const encodedClips: Array<{ name: string; globalStart: number; duration: number }> = [];

    // ── 2. Trim + encode each clip ────────────────────────────────
    for (let i = 0; i < clips.length; i++) {
      const clip  = clips[i];
      const asset = assets.find((a) => a.id === clip.assetId)!;

      const clipGlobalStart = clip.globalStart ?? 0;
      // Cap the clip so it doesn't extend past the content end
      const maxClipDur = Math.max(0.1, contentEnd - clipGlobalStart);
      const safeEnd = Math.min(clip.endTime, asset.duration > 0 ? asset.duration : clip.endTime);
      const safeDur = Math.max(0.1, Math.min(safeEnd - clip.startTime, maxClipDur));

      onProgress({
        phase: 'writing',
        message: `Writing ${asset.name} (${i + 1}/${clips.length})…`,
        percent: Math.round(6 + (i / clips.length) * 25),
        clipIndex: i,
        clipTotal: clips.length,
      });

      const inName  = `in_${i}${ext(asset.file.name)}`;
      const outName = `clip_${i}.mp4`;

      await ff.writeFile(inName, await fetchFile(asset.url));

      onProgress({
        phase: 'trimming',
        message: `Encoding ${asset.name} (${i + 1}/${clips.length})…`,
        percent: Math.round(6 + (i / clips.length) * 50),
        clipIndex: i,
        clipTotal: clips.length,
      });

      const rate = clip.playbackRate || 1;
      const actualDur = safeDur / rate;
      const scaleFilter = 'scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2:black';
      // For speed != 1, setpts changes output timestamps. The seek/duration must be
      // INPUT options (before -i) so they apply to the source file, not the sped-up output.
      const vFilter = rate !== 1
        ? `setpts=${(1/rate).toFixed(6)}*PTS,fps=30,${scaleFilter}`
        : scaleFilter;
      await ff.exec([
        '-ss', String(clip.startTime), '-t', String(safeDur),
        '-i', inName,
        '-vf', vFilter, '-an', '-c:v', 'libx264', '-preset', 'ultrafast',
        '-crf', '23', '-pix_fmt', 'yuv420p', '-r', '30', '-y', outName,
      ]);

      encodedClips.push({ name: outName, globalStart: clipGlobalStart, duration: actualDur });
      await safeDelete(ff, inName);
    }

    // ── 3. Build concat list with gap-filling black segments ───────
    onProgress({ phase: 'concat', message: `Assembling timeline with gaps…`, percent: 58 });

    const concatList: string[] = [];
    const blackFiles: string[] = [];
    let gapCount = 0;

    const addBlackSegment = async (duration: number, label: string) => {
      if (duration < 0.05) return; // skip tiny gaps
      const name = `black_${label}.mp4`;
      await ff.exec([
        '-f', 'lavfi', '-i', `color=c=black:s=1080x1920:r=30`,
        '-t', duration.toFixed(3),
        '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '23',
        '-pix_fmt', 'yuv420p', '-an', '-y', name,
      ]);
      blackFiles.push(name);
      concatList.push(name);
    };

    // Fill leading gap before first clip
    const firstGlobalStart = encodedClips[0]?.globalStart ?? 0;
    if (firstGlobalStart > 0.05) {
      await addBlackSegment(firstGlobalStart, `lead`);
      gapCount++;
    }

    // Interleave clips with gap segments
    for (let i = 0; i < encodedClips.length; i++) {
      concatList.push(encodedClips[i].name);
      if (i < encodedClips.length - 1) {
        const currentEnd = encodedClips[i].globalStart + encodedClips[i].duration;
        const nextStart  = encodedClips[i + 1].globalStart;
        const gap = nextStart - currentEnd;
        if (gap > 0.05) {
          await addBlackSegment(gap, `gap${gapCount++}`);
        }
      }
    }

    // Fill trailing gap to match content end (VO end), not sequence.totalDuration
    const lastClip = encodedClips[encodedClips.length - 1];
    const timelineEnd = lastClip ? lastClip.globalStart + lastClip.duration : 0;
    const totalDur = contentEnd > 0 ? contentEnd : (sequence.totalDuration ?? timelineEnd);
    const trailingGap = totalDur - timelineEnd;
    if (trailingGap > 0.05) {
      await addBlackSegment(trailingGap, `trail`);
      gapCount++;
    }

    onProgress({ phase: 'concat', message: `Concatenating ${concatList.length} segments…`, percent: 64 });

    if (concatList.length === 1) {
      await ff.exec(['-i', concatList[0], '-c', 'copy', '-y', 'silent.mp4']);
    } else {
      const listContent = concatList.map((f) => `file '${f}'`).join('\n');
      await ff.writeFile('concat_list.txt', new TextEncoder().encode(listContent));
      await ff.exec([
        '-f', 'concat', '-safe', '0',
        '-i', 'concat_list.txt',
        '-c', 'copy',
        '-y', 'silent.mp4',
      ]);
      await safeDelete(ff, 'concat_list.txt');
    }

    for (const c of encodedClips) await safeDelete(ff, c.name);
    for (const f of blackFiles) await safeDelete(ff, f);

    // ── 3.5. Composite overlay clips ─────────────────────────────
    const imageExts = new Set(['.jpg', '.jpeg', '.png', '.webp', '.bmp', '.gif']);
    const overlayClips = applyOverlays ? (sequence.overlayClips ?? []) : [];
    let videoFile = 'silent.mp4';

    if (overlayClips.length > 0) {
      onProgress({ phase: 'overlay', message: `Compositing ${overlayClips.length} overlay(s)…`, percent: 68 });

      const ovlInputArgs: string[] = ['-i', 'silent.mp4'];
      const ovlFiles: string[] = [];

      for (let i = 0; i < overlayClips.length; i++) {
        const ovl   = overlayClips[i];
        const asset = assets.find((a) => a.id === ovl.assetId);
        if (!asset) continue;
        const isImg = imageExts.has(ext(asset.file.name));
        const name  = `ovl_${i}${ext(asset.file.name)}`;
        await ff.writeFile(name, await fetchFile(asset.url));
        ovlFiles.push(name);
        if (isImg) {
          ovlInputArgs.push('-loop', '1', '-framerate', '30', '-i', name);
        } else {
          ovlInputArgs.push('-stream_loop', '-1', '-i', name);
        }
      }

      const filterParts: string[] = [];
      let prevLabel = '0:v';
      for (let i = 0; i < overlayClips.length; i++) {
        const ovl      = overlayClips[i];
        const inputIdx = i + 1;
        const scaled   = `ovls${i}`;
        const out      = i === overlayClips.length - 1 ? 'vout' : `vtmp${i}`;
        const s        = ovl.globalStart.toFixed(3);
        const e        = (ovl.globalStart + ovl.duration).toFixed(3);
        filterParts.push(`[${inputIdx}:v]scale=1080:1920:force_original_aspect_ratio=decrease[${scaled}]`);
        filterParts.push(`[${prevLabel}][${scaled}]overlay=(W-w)/2:(H-h)/2:format=auto:enable='between(t,${s},${e})'[${out}]`);
        prevLabel = out;
      }

      await ff.exec([
        ...ovlInputArgs,
        '-filter_complex', filterParts.join(';'),
        '-map', '[vout]', '-c:v', 'libx264', '-preset', 'ultrafast',
        '-crf', '23', '-pix_fmt', 'yuv420p', '-r', '30',
        '-t', String(totalDur), '-y', 'overlaid.mp4',
      ]);

      for (const f of ovlFiles) await safeDelete(ff, f);
      await safeDelete(ff, 'silent.mp4');
      videoFile = 'overlaid.mp4';
    }

    // ── 3.7. Burn captions ───────────────────────────────────────
    if (captions && captions.length > 0 && captionStyle) {
      onProgress({ phase: 'captions', message: `Rendering ${captions.length} captions…`, percent: 72 });

      const bboxMap   = await buildCaptionBboxPNGs(captions, captionStyle);
      const validCaps = captions.filter((c) => bboxMap.has(c.id));

      if (validCaps.length > 0) {
        onProgress({ phase: 'captions', message: `Compositing captions…`, percent: 75 });

        const capInputArgs: string[] = ['-i', videoFile];
        const capFiles: string[] = [];

        for (let i = 0; i < validCaps.length; i++) {
          const name = `cap_${i}.png`;
          await ff.writeFile(name, bboxMap.get(validCaps[i].id)!.data);
          capFiles.push(name);
          capInputArgs.push('-loop', '1', '-framerate', '30', '-i', name);
        }

        const filterParts: string[] = [];
        let prevLabel = '0:v';
        for (let i = 0; i < validCaps.length; i++) {
          const cap = validCaps[i];
          const pos = bboxMap.get(cap.id)!;
          const out = i === validCaps.length - 1 ? 'vcap' : `vct${i}`;
          const s   = cap.startTime.toFixed(3);
          const e   = cap.endTime.toFixed(3);
          filterParts.push(
            `[${prevLabel}][${i + 1}:v]overlay=${pos.x}:${pos.y}:enable='between(t,${s},${e})'[${out}]`,
          );
          prevLabel = out;
        }

        await ff.exec([
          ...capInputArgs,
          '-filter_complex', filterParts.join(';'),
          '-map', '[vcap]', '-c:v', 'libx264', '-preset', 'ultrafast',
          '-crf', '23', '-pix_fmt', 'yuv420p', '-r', '30',
          '-t', String(totalDur), '-y', 'captioned.mp4',
        ]);

        for (const f of capFiles) await safeDelete(ff, f);
        await safeDelete(ff, videoFile);
        videoFile = 'captioned.mp4';
      }
    }

    // ── 4. Mix audio ──────────────────────────────────────────────
    // Hook/talking-head clips contribute their original audio (0 → voiceoverOffset).
    // Voiceover is adelay'd to voiceoverOffset then amix'd with hook audio.
    const voAsset = sequence.voiceoverAssetId
      ? assets.find((a) => a.id === sequence.voiceoverAssetId)
      : null;

    // Extract and concat only explicit unmuted hook/talking-head audio.
    const hookClipsForAudio = clips.filter((c) => {
      const a = assets.find((x) => x.id === c.assetId);
      return c.muteAudio === false && (c.segmentLabel === 'Hook' || a?.category === 'hook');
    });

    let hookAudioFile: string | null = null;
    if (hookClipsForAudio.length > 0) {
      onProgress({ phase: 'audio', message: 'Extracting hook audio…', percent: 78 });
      const hookParts: string[] = [];

      for (let i = 0; i < hookClipsForAudio.length; i++) {
        const clip    = hookClipsForAudio[i];
        const asset   = assets.find((a) => a.id === clip.assetId)!;
        const safeEnd = Math.min(clip.endTime, asset.duration > 0 ? asset.duration : clip.endTime);
        const safeDur = Math.max(0.1, safeEnd - clip.startTime);
        const rate    = clip.playbackRate || 1;
        const inName  = `hookraw_${i}${ext(asset.file.name)}`;
        const outName = `hookaud_${i}.aac`;
        await ff.writeFile(inName, await fetchFile(asset.url));

        // atempo only supports 0.5–2.0x per stage; chain for higher rates
        let aFilter = '';
        if (rate !== 1) {
          const stages: string[] = [];
          let r = rate;
          while (r > 2.0)  { stages.push('atempo=2.0'); r /= 2.0; }
          while (r < 0.5)  { stages.push('atempo=0.5'); r /= 0.5; }
          stages.push(`atempo=${r.toFixed(6)}`);
          aFilter = stages.join(',');
        }

        await ff.exec([
          '-ss', String(clip.startTime), '-t', String(safeDur), '-i', inName,
          '-vn',
          ...(aFilter ? ['-af', aFilter] : []),
          '-c:a', 'aac', '-b:a', '192k', '-ar', '44100', '-y', outName,
        ]);
        await safeDelete(ff, inName);
        hookParts.push(outName);
      }

      if (hookParts.length === 1) {
        hookAudioFile = hookParts[0];
      } else {
        const listContent = hookParts.map((f) => `file '${f}'`).join('\n');
        await ff.writeFile('hookaud_list.txt', new TextEncoder().encode(listContent));
        await ff.exec([
          '-f', 'concat', '-safe', '0', '-i', 'hookaud_list.txt',
          '-c:a', 'aac', '-b:a', '192k', '-ar', '44100', '-y', 'hookaud.aac',
        ]);
        await safeDelete(ff, 'hookaud_list.txt');
        for (const p of hookParts) await safeDelete(ff, p);
        hookAudioFile = 'hookaud.aac';
      }
    }

    if (voAsset) {
      const voOffset       = sequence.voiceoverOffset ?? 0;
      const voName         = `vo${ext(voAsset.file.name)}`;
      const voDelayMs      = Math.round(voOffset * 1000);
      const outputDuration = Math.max(totalDur, voOffset + voAsset.duration);
      const padDur         = outputDuration.toFixed(3);

      onProgress({ phase: 'audio', message: 'Mixing audio…', percent: 80 });
      await ff.writeFile(voName, await fetchFile(voAsset.url));

      if (hookAudioFile) {
        // Hook audio (0→hookDur) + delayed VO (hookDur→end), padded to full video length
        await ff.exec([
          '-i', videoFile, '-i', hookAudioFile, '-i', voName,
          '-filter_complex',
          `[2:a]adelay=${voDelayMs}|${voDelayMs}[vo_d];[1:a][vo_d]amix=inputs=2:duration=longest:normalize=0,apad=whole_dur=${padDur}[aout]`,
          '-map', '0:v', '-map', '[aout]',
          '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k',
          '-t', String(outputDuration), '-y', 'output.mp4',
        ]);
        await safeDelete(ff, hookAudioFile);
      } else {
        // VO only — adelay + apad ensures audio covers the full video track
        await ff.exec([
          '-i', videoFile, '-i', voName,
          '-filter_complex',
          `[1:a]adelay=${voDelayMs}|${voDelayMs},apad=whole_dur=${padDur}[aout]`,
          '-map', '0:v', '-map', '[aout]',
          '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k',
          '-t', String(outputDuration), '-y', 'output.mp4',
        ]);
      }

      await safeDelete(ff, voName);
      await safeDelete(ff, videoFile);
    } else {
      onProgress({ phase: 'audio', message: 'Finalizing…', percent: 80 });
      if (hookAudioFile) {
        // Hook audio only — pad to full video length
        await ff.exec([
          '-i', videoFile, '-i', hookAudioFile,
          '-filter_complex',
          `[1:a]apad=whole_dur=${totalDur.toFixed(3)}[aout]`,
          '-map', '0:v', '-map', '[aout]',
          '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k',
          '-t', String(totalDur), '-y', 'output.mp4',
        ]);
        await safeDelete(ff, hookAudioFile);
      } else {
        await ff.exec(['-i', videoFile, '-c', 'copy', '-y', 'output.mp4']);
      }
      await safeDelete(ff, videoFile);
    }

    // ── 5. Read output ────────────────────────────────────────────
    onProgress({ phase: 'done', message: 'Reading output…', percent: 95 });
    const data = (await ff.readFile('output.mp4')) as Uint8Array;
    onProgress({ phase: 'done', message: 'Render complete!', percent: 100 });
    return new Blob([data as unknown as BlobPart], { type: 'video/mp4' });

  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[ffmpegRender] FAILED:', msg, '\nLogs:', logs.join('\n'));
    onProgress({ phase: 'error', message: msg, percent: 0, error: msg });
    throw err;
  } finally {
    try { ff.terminate(); } catch {}
  }
}
