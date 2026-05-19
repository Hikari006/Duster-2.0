import type { AlignedWord, AlignedSegment, SegmentLabel } from '../types';
import { recordElevenLabsCall } from './costTracker';

const getApiKey = (): string => {
  return localStorage.getItem('elevenlabs_api_key') || import.meta.env.VITE_ELEVENLABS_API_KEY || '';
};

const SEGMENT_TO_CATEGORY: Record<SegmentLabel, AlignedSegment['assetCategory']> = {
  Hook: 'hook',
  Product: 'product',
  CTA: 'cta',
};

export async function forceAlign(
  audioFile: File,
  transcript: string,
  audioDurationSeconds?: number,
): Promise<AlignedWord[]> {
  const apiKey = getApiKey();
  if (!apiKey) {
    throw new Error('ElevenLabs API key not configured');
  }

  const formData = new FormData();
  formData.append('audio', audioFile);
  formData.append('transcript', transcript);

  // Abort after 120 s — long voiceovers can take time but shouldn't hang forever
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 120_000);

  let response: Response;
  try {
    response = await fetch('https://api.elevenlabs.io/v1/audio/forced-alignment', {
      method: 'POST',
      headers: { 'xi-api-key': apiKey },
      body: formData,
      signal: controller.signal,
    });
  } catch (err: unknown) {
    clearTimeout(timeoutId);
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('ElevenLabs force alignment timed out after 120s. Continuing without voice timestamps.');
    }
    throw err;
  }
  clearTimeout(timeoutId);

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`ElevenLabs force alignment failed (${response.status}): ${errorText}`);
  }

  const data = await response.json();

  // Log cost after successful response
  recordElevenLabsCall(audioDurationSeconds ?? 0, transcript.length);

  // Normalize across response shapes returned by different API versions
  if (Array.isArray(data))                            return data as AlignedWord[];
  if (data.words     && Array.isArray(data.words))     return data.words as AlignedWord[];
  if (data.alignment && Array.isArray(data.alignment)) return data.alignment as AlignedWord[];
  if (data.characters && Array.isArray(data.character_start_times_seconds)) {
    // Some versions return character-level alignment — convert to word-level
    return (data.characters as string[]).reduce<AlignedWord[]>((acc, ch, i) => {
      if (ch === ' ' || ch === '') return acc;
      const prev = acc[acc.length - 1];
      if (prev && data.character_start_times_seconds[i] < (prev as AlignedWord & { _end: number })._end + 0.15) {
        (prev as AlignedWord).word += ch;
      } else {
        acc.push({
          word: ch,
          start: data.character_start_times_seconds[i],
          end: data.character_end_times_seconds?.[i] ?? data.character_start_times_seconds[i] + 0.1,
        } as AlignedWord);
      }
      return acc;
    }, []);
  }

  throw new Error('Unexpected response format from ElevenLabs force alignment');
}

export function parseScript(script: string): { label: SegmentLabel; text: string }[] {
  if (!script || script.trim() === '') return [];

  const segments: { label: SegmentLabel; text: string }[] = [];
  const lines = script.split('\n');
  let currentLabel: SegmentLabel | null = null;
  let currentText: string[] = [];

  const labelPattern = /^(Hook|Product|CTA)\s*:/i;

  for (const line of lines) {
    const match = line.match(labelPattern);
    if (match) {
      if (currentLabel && currentText.length > 0) {
        segments.push({ label: currentLabel, text: currentText.join(' ').trim() });
      }
      const rawLabel = match[1];
      currentLabel = (rawLabel.charAt(0).toUpperCase() + rawLabel.slice(1).toLowerCase()) as SegmentLabel;
      // Normalize CTA
      if (rawLabel.toUpperCase() === 'CTA') currentLabel = 'CTA';
      currentText = [line.slice(match[0].length).trim()];
    } else if (currentLabel) {
      const trimmed = line.trim();
      if (trimmed) currentText.push(trimmed);
    }
  }

  if (currentLabel && currentText.length > 0) {
    segments.push({ label: currentLabel, text: currentText.join(' ').trim() });
  }

  return segments;
}

export function resolveSegments(
  parsedSegments: { label: SegmentLabel; text: string }[],
  alignedWords: AlignedWord[]
): AlignedSegment[] {
  if (alignedWords.length === 0 || parsedSegments.length === 0) return [];

  const result: AlignedSegment[] = [];
  let wordIndex = 0;

  for (const seg of parsedSegments) {
    const segWords = seg.text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, '')
      .split(/\s+/)
      .filter(Boolean);

    if (segWords.length === 0) continue;

    const startWordIdx = wordIndex;
    const endWordIdx = Math.min(wordIndex + segWords.length - 1, alignedWords.length - 1);

    const segAlignedWords = alignedWords.slice(startWordIdx, endWordIdx + 1);

    if (segAlignedWords.length === 0) continue;

    result.push({
      label: seg.label,
      startTime: segAlignedWords[0].start,
      endTime: segAlignedWords[segAlignedWords.length - 1].end,
      words: segAlignedWords,
      assetCategory: SEGMENT_TO_CATEGORY[seg.label],
    });

    wordIndex = endWordIdx + 1;
  }

  return result;
}

export async function hashScript(script: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(script);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ── Speech-to-Text via ElevenLabs Scribe ─────────────────────────────────────
export async function transcribeAudio(
  audioFile: File,
  audioDurationSeconds?: number,
): Promise<AlignedWord[]> {
  const apiKey = getApiKey();
  if (!apiKey) throw new Error('ElevenLabs API key not configured');

  const formData = new FormData();
  formData.append('audio', audioFile);
  formData.append('model_id', 'scribe_v1');
  formData.append('timestamps_granularity', 'word');

  const controller = new AbortController();
  const timeoutId  = setTimeout(() => controller.abort(), 180_000);

  let response: Response;
  try {
    response = await fetch('https://api.elevenlabs.io/v1/speech-to-text', {
      method: 'POST',
      headers: { 'xi-api-key': apiKey },
      body: formData,
      signal: controller.signal,
    });
  } catch (err: unknown) {
    clearTimeout(timeoutId);
    if (err instanceof Error && err.name === 'AbortError')
      throw new Error('ElevenLabs transcription timed out after 3 min.');
    throw err;
  }
  clearTimeout(timeoutId);

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`ElevenLabs transcription failed (${response.status}): ${text}`);
  }

  const data = await response.json();
  recordElevenLabsCall(audioDurationSeconds ?? 0, 0);

  const rawWords: Array<{ text: string; type: string; start: number; end: number }> =
    data.words ?? [];

  return rawWords
    .filter((w) => w.type === 'word')
    .map((w) => ({ word: w.text, start: w.start, end: w.end }));
}

