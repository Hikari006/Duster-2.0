import { FFmpeg } from '@ffmpeg/ffmpeg';
import { fetchFile } from '@ffmpeg/util';
import { loadWasmURLs } from './ffmpegRender';
import { transcribeAudio } from './elevenlabs';
import type { AlignedWord, Caption, EditSequence, VideoAsset } from '../types';

const generateId = () => Math.random().toString(36).slice(2, 10);

function extOf(filename: string): string {
  return filename.match(/\.[^.]+$/)?.[0]?.toLowerCase() ?? '.mp4';
}

// ── Main entry point: extract timeline audio, transcribe, return captions ─────
//
// After EDL mapping is done, this extracts audio from every non-muted clip
// and the voiceover, mixes them at their exact timeline positions (using
// adelay so timestamps are already in global coordinates), then sends the
// combined audio to ElevenLabs Scribe. No timestamp mapping, no
// hallucination — the transcription timestamps ARE the timeline positions.
//
export async function generateCaptionsFromTimeline(
  sequence: EditSequence,
  assets: VideoAsset[],
  onStatus: (msg: string) => void,
): Promise<Caption[]> {
  onStatus('Loading audio engine…');
  const { coreURL, wasmURL } = await loadWasmURLs();
  const ff = new FFmpeg();
  await ff.load({ coreURL, wasmURL });

  // Collect all audio sources ordered by globalStart
  interface AudioSrc {
    url: string;
    fileName: string;
    clipStart: number;
    clipEnd: number;
    globalStart: number;
  }
  const sources: AudioSrc[] = [];

  const videoClips = sequence.clips
    .filter((c) => {
      if (c.muteAudio) return false;
      const a = assets.find((x) => x.id === c.assetId);
      return !!a && a.category !== 'voiceover';
    })
    .sort((a, b) => (a.globalStart ?? 0) - (b.globalStart ?? 0));

  for (const clip of videoClips) {
    const asset = assets.find((a) => a.id === clip.assetId);
    if (!asset) continue;
    sources.push({
      url: asset.url,
      fileName: asset.file.name,
      clipStart: clip.startTime,
      clipEnd: clip.endTime,
      globalStart: clip.globalStart ?? 0,
    });
  }

  const voAsset = assets.find((a) => a.category === 'voiceover');
  const voOffset = sequence.voiceoverOffset ?? 0;
  if (voAsset) {
    sources.push({
      url: voAsset.url,
      fileName: voAsset.file.name,
      clipStart: 0,
      clipEnd: voAsset.duration,
      globalStart: voOffset,
    });
  }

  if (sources.length === 0) {
    throw new Error('No audio sources found. Add a voiceover or hook video first.');
  }

  // Extract each audio segment
  const audioFiles: string[] = [];
  const delays: number[] = [];

  for (let i = 0; i < sources.length; i++) {
    const src = sources[i];
    const rawName = `capraw_${i}${extOf(src.fileName)}`;
    const audName = `capaud_${i}.aac`;
    onStatus(`Extracting audio ${i + 1} / ${sources.length}…`);
    await ff.writeFile(rawName, await fetchFile(src.url));
    const dur = Math.max(0.1, src.clipEnd - src.clipStart);
    await ff.exec([
      '-ss', String(src.clipStart), '-t', String(dur),
      '-i', rawName,
      '-vn', '-c:a', 'aac', '-b:a', '128k', '-ar', '44100',
      '-y', audName,
    ]);
    await ff.deleteFile(rawName).catch(() => {});
    audioFiles.push(audName);
    delays.push(Math.round(src.globalStart * 1000));
  }

  // Mix all streams at their timeline positions
  onStatus('Mixing audio for transcription…');
  let combinedFile: string;

  if (audioFiles.length === 1) {
    const delayMs = delays[0];
    if (delayMs > 0) {
      combinedFile = 'cap_combined.aac';
      await ff.exec([
        '-i', audioFiles[0],
        '-af', `adelay=${delayMs}|${delayMs}`,
        '-c:a', 'aac', '-b:a', '128k', '-y', combinedFile,
      ]);
      await ff.deleteFile(audioFiles[0]).catch(() => {});
    } else {
      combinedFile = audioFiles[0];
    }
  } else {
    combinedFile = 'cap_combined.aac';
    const inputArgs = audioFiles.flatMap((f) => ['-i', f]);
    const filterParts: string[] = [];
    for (let i = 0; i < audioFiles.length; i++) {
      filterParts.push(`[${i}:a]adelay=${delays[i]}|${delays[i]}[a${i}]`);
    }
    const mixInputs = audioFiles.map((_, i) => `[a${i}]`).join('');
    filterParts.push(
      `${mixInputs}amix=inputs=${audioFiles.length}:duration=longest:normalize=0[out]`,
    );
    await ff.exec([
      ...inputArgs,
      '-filter_complex', filterParts.join(';'),
      '-map', '[out]',
      '-c:a', 'aac', '-b:a', '128k',
      '-y', combinedFile,
    ]);
    for (const f of audioFiles) await ff.deleteFile(f).catch(() => {});
  }

  // Export and transcribe
  onStatus('Transcribing — this may take a moment…');
  const audioData = await ff.readFile(combinedFile) as Uint8Array;
  const audioFile = new File([audioData as unknown as BlobPart], 'timeline_audio.aac', { type: 'audio/aac' });
  await ff.deleteFile(combinedFile).catch(() => {});

  const words = await transcribeAudio(audioFile, sequence.totalDuration);
  if (words.length === 0) {
    throw new Error('No speech detected. Make sure clips have audio and are not muted.');
  }

  // Scribe timestamps are already global timeline positions — no offset needed
  return generateCaptionsFromAlignment(words, 0);
}

// Extract the text content of a named section from a labelled script.
// Returns empty string if the section isn't found.
export function extractSectionText(script: string, section: 'hook' | 'product' | 'cta'): string {
  const target = new RegExp(`^${section}\\s*:`, 'i');
  const anySection = /^(hook|product|cta)\s*:/i;
  const lines = script.split('\n');
  let inSection = false;
  const result: string[] = [];
  for (const line of lines) {
    if (target.test(line))    { inSection = true;  continue; }
    if (anySection.test(line)){ inSection = false; continue; }
    if (inSection) result.push(line.trim());
  }
  return result.filter(Boolean).join(' ');
}

// Extract all non-Hook text (product + CTA), stripping section labels.
export function extractVoiceoverText(script: string): string {
  const anySection = /^(hook|product|cta)\s*:/i;
  const lines = script.split('\n');
  let inHook = false;
  const result: string[] = [];
  for (const line of lines) {
    if (/^hook\s*:/i.test(line))              { inHook = true;  continue; }
    if (/^(product|cta)\s*:/i.test(line))     { inHook = false; continue; }
    if (anySection.test(line))                continue;
    if (!inHook) result.push(line.trim());
  }
  return result.filter(Boolean).join(' ');
}

// Precise captions from 11Labs force-alignment word timestamps
export function generateCaptionsFromAlignment(
  alignedWords: AlignedWord[] | undefined | null,
  voiceoverOffset = 0,
  wordsPerCaption = 4,
): Caption[] {
  if (!alignedWords || alignedWords.length === 0) return [];
  const captions: Caption[] = [];
  let i = 0;
  while (i < alignedWords.length) {
    const group: AlignedWord[] = [alignedWords[i]];
    while (group.length < wordsPerCaption && i + group.length < alignedWords.length) {
      const next = alignedWords[i + group.length];
      const prev = group[group.length - 1];
      if (next.start - prev.end > 0.5) break;
      group.push(next);
    }
    captions.push({
      id: generateId(),
      text: group.map(w => w.word).join(' '),
      startTime: group[0].start + voiceoverOffset,
      endTime: group[group.length - 1].end + voiceoverOffset,
    });
    i += group.length;
  }
  return captions;
}

// Estimated captions from script text + known voiceover duration.
// Used when alignment isn't available — distributes words evenly over the VO duration.
export function generateCaptionsFromScript(
  scriptText: string,
  voiceDuration: number,
  voiceoverOffset = 0,
  wordsPerCaption = 4,
): Caption[] {
  // Strip section labels (Hook:, Product:, CTA:) and collapse whitespace
  const clean = scriptText
    .replace(/^(Hook|Product|CTA)\s*:/gim, '')
    .replace(/\s+/g, ' ')
    .trim();
  const words = clean.split(' ').filter(Boolean);
  if (words.length === 0 || voiceDuration <= 0) return [];

  const secPerWord = voiceDuration / words.length;
  const captions: Caption[] = [];

  for (let i = 0; i < words.length; i += wordsPerCaption) {
    const group = words.slice(i, i + wordsPerCaption);
    const startTime = i * secPerWord + voiceoverOffset;
    const endTime   = Math.min((i + group.length) * secPerWord + voiceoverOffset, voiceoverOffset + voiceDuration);
    captions.push({ id: generateId(), text: group.join(' '), startTime, endTime });
  }
  return captions;
}
