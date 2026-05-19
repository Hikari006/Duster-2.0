import { FFmpeg } from '@ffmpeg/ffmpeg';
import { fetchFile } from '@ffmpeg/util';
import { loadWasmURLs } from './ffmpegRender';

export interface ProcessVoiceoverOptions {
  removeGaps: boolean;
  speed: number;           // 1.0 = no change, 1.15 = 15% faster
  pitchSemitones: number;  // 0 = no change, -1 = one semitone lower
}

function fileExt(filename: string) {
  return filename.match(/\.[^.]+$/)?.[0]?.toLowerCase() ?? '.aac';
}

// Chain atempo filters to handle speeds outside 0.5–2.0 range
function atempoChain(speed: number): string {
  if (speed >= 0.5 && speed <= 2.0) return `atempo=${speed.toFixed(5)}`;
  // Decompose into two chained filters
  const step = Math.sqrt(speed);
  return `atempo=${step.toFixed(5)},atempo=${step.toFixed(5)}`;
}

export async function processVoiceover(
  file: File,
  options: ProcessVoiceoverOptions,
  onProgress?: (msg: string) => void,
): Promise<Blob> {
  const log = (m: string) => { console.debug('[audioProcessor]', m); onProgress?.(m); };

  const ff = new FFmpeg();
  ff.on('log', ({ message }) => log(message));

  try {
    log('Loading FFmpeg WASM…');
    const { coreURL, wasmURL } = await loadWasmURLs();
    await ff.load({ coreURL, wasmURL });
    log('FFmpeg ready');

    const ext    = fileExt(file.name);
    const inName = `vo_in${ext}`;
    await ff.writeFile(inName, await fetchFile(file));
    log('Input written');

    const filters: string[] = [];

    // 1. Remove silences
    if (options.removeGaps) {
      filters.push(
        'silenceremove=start_periods=1:start_silence=0.5:start_threshold=-45dB' +
        ':stop_periods=-1:stop_duration=0.4:stop_threshold=-45dB',
      );
      log('Gap removal enabled');
    }

    // 2. Speed up (WSOLA — pitch-preserving)
    const speed = options.speed;
    if (speed !== 1.0) {
      filters.push(atempoChain(speed));
      log(`Speed: ${speed}x`);
    }

    // 3. Pitch shift without affecting tempo
    // Approach: asetrate reinterprets sample rate metadata → changes pitch;
    // aresample converts back to 44100; compensating atempo restores duration.
    // For pitch DOWN by N semitones: raise sample rate by 2^(N/12), then resample down.
    const semitones = options.pitchSemitones;
    if (semitones !== 0) {
      const SR     = 44100;
      const factor = Math.pow(2, -semitones / 12); // >1 for pitch down (negative semitones)
      const newRate = Math.round(SR * factor);
      const compensate = (1 / factor).toFixed(6);
      filters.push(`asetrate=${newRate},aresample=${SR},atempo=${compensate}`);
      log(`Pitch shift: ${semitones} semitones (factor ${factor.toFixed(4)})`);
    }

    const filterStr = filters.length > 0 ? filters.join(',') : 'acopy';
    log(`Filter chain: ${filterStr}`);

    await ff.exec([
      '-i', inName,
      '-af', filterStr,
      '-c:a', 'aac',
      '-b:a', '192k',
      '-y', 'vo_out.aac',
    ]);

    log('Processing done, reading output…');
    const data = (await ff.readFile('vo_out.aac')) as Uint8Array;
    log(`Output: ${data.byteLength} bytes`);
    return new Blob([data as unknown as BlobPart], { type: 'audio/aac' });
  } finally {
    try { ff.terminate(); } catch {}
  }
}
