import { useState, useRef, useEffect, useCallback } from 'react';
import TopBar from './components/TopBar';
import MediaLibrary from './components/MediaLibrary';
import VideoPreview from './components/VideoPreview';
import Timeline from './components/Timeline';
import GeneratePanel, { type GenerationStep } from './components/GeneratePanel';
import VisionPanel from './components/VisionPanel';
import EditPanel from './components/EditPanel';
import ClipInspector from './components/ClipInspector';
import SettingsModal from './components/SettingsModal';
import RenderModal from './components/RenderModal';
import type {
  VideoAsset,
  EditSequence,
  EditClip,
  AlignmentStatus,
  ForceAlignmentResult,
  AssetCategory,
  Caption,
  CaptionStyle,
} from './types';
import { defaultCaptionStyle } from './types';
import { analyzeVideoFrames, generateEDL, analyzeOverlayTimings } from './services/gemini';
import { forceAlign, parseScript, resolveSegments, hashScript, transcribeAudio } from './services/elevenlabs';
import { startRun, endRun, type CostSummary } from './services/costTracker';
import { extractFrames } from './services/frameExtractor';
import { exportPremiereXML } from './services/exportService';
import { renderSequenceToMP4, type RenderProgress } from './services/ffmpegRender';
import { processVoiceover } from './services/audioProcessor';
import type { ProcessVoiceoverOptions } from './services/audioProcessor';
import { buildSequenceFromGemini, buildSequence } from './services/sequencer';
import { generateCaptionsFromTimeline } from './services/captionGenerator';

// ---------------------------------------------------------------------------
const generateId = () => Math.random().toString(36).slice(2, 10);

// Returns true when creative intent mentions pop/bounce for overlay clips.
function hasPopIntent(creativeIntent: string): boolean {
  return /\bpop\b|pop[\s-]?in|pop[\s-]?up|bounce[\s-]?in|\bspring\b/.test(
    creativeIntent.toLowerCase(),
  );
}

// Determines how the voiceover should be processed based on creative intent.
//   'skip'      — user said don't touch the VO at all (no gap removal, no speed, no pitch)
//   'gaps-only' — remove silent gaps only; do not change speed or pitch
//   'full'      — remove gaps + speed up (1.15×) + pitch-correct (-1 semitone)
//
// Detection priority: skip > full > gaps-only (default)
function getVOProcessingMode(creativeIntent: string): 'skip' | 'gaps-only' | 'full' {
  const ci = creativeIntent.toLowerCase();

  // "don't change anything in the voiceover" → skip all processing
  const skipPatterns = [
    /don[''']?t\s+(change|touch|alter|modify|process|edit)\s+(anything|the\s+vo|the\s+voiceover|vo|audio)/,
    /no\s+(changes?|processing|modification|alteration)\s+(in|to|on)?\s*(the\s+)?(vo|voiceover|audio)/,
    /leave\s+(the\s+)?(vo|voiceover|audio)\s+(as[\s-]is|alone|unchanged|untouched)/,
    /keep\s+(the\s+)?(vo|voiceover|audio)\s+(as[\s-]is|original|unchanged|untouched)/,
    /don[''']?t\s+do\s+anything\s+(to|with)\s+(the\s+)?(vo|voiceover|audio)/,
    /no\s+vo\s+changes?/,
    /don[''']?t\s+change\s+anything/,
  ];
  if (skipPatterns.some((p) => p.test(ci))) return 'skip';

  // "make the voiceover fast" / "speed up" → full processing
  const fullPatterns = [
    /make\s+(the\s+)?(vo|voiceover|audio)\s+(fast|faster|quick|quicker|speed)/,
    /speed\s+up\s+(the\s+)?(vo|voiceover|audio)/,
    /faster\s+(vo|voiceover|audio)/,
    /\bfast\s+vo\b/,
    /\bfast\s+voiceover\b/,
  ];
  if (fullPatterns.some((p) => p.test(ci))) return 'full';

  // "don't make it fast" / "not fast" → gaps-only (also the default)
  return 'gaps-only';
}

const getMediaDuration = (file: File): Promise<number> =>
  new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const el = file.type.startsWith('audio')
      ? document.createElement('audio')
      : document.createElement('video');
    el.preload = 'metadata';
    el.onloadedmetadata = () => { URL.revokeObjectURL(url); resolve(isFinite(el.duration) ? el.duration : 0); };
    el.onerror = () => { URL.revokeObjectURL(url); resolve(0); };
    el.src = url;
  });

const readImageAsDataURL = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

const isQuestionAsset = (asset: VideoAsset) =>
  asset.category === 'question' || asset.category === 'cushion';

const isTalkingHeadHookAsset = (asset: VideoAsset) => {
  if (asset.category !== 'hook') return false;
  // Explicitly confirmed NOT TH — speech probe ran and found no speech
  if (asset.isTalkingHead === false) return false;
  // Confirmed TH or transcript exists
  if (asset.isTalkingHead === true) return true;
  if (asset.transcript?.trim()) return true;
  // isTalkingHead is undefined (inconclusive) — default to TH.
  // Hook slot = presenter video. If we can't prove otherwise, treat as talking head.
  return true;
};

async function classifyAssetForTimeline(asset: VideoAsset): Promise<Partial<VideoAsset>> {
  let result: Partial<VideoAsset> = {};

  if (asset.frames?.length) {
    const vision = await analyzeVideoFrames(asset.frames, asset.name);
    result = { ...result, analysis: vision.analysis, isTalkingHead: vision.isTalkingHead };
  }

  // Run speech probe for ALL hook videos where talking-head isn't confirmed yet.
  // This is the ground truth: real audio doesn't lie.
  const canProbeSpeech = asset.category === 'hook'
    && asset.duration > 0
    && (asset.file.type.startsWith('video/') || asset.file.type.startsWith('audio/'));

  if (canProbeSpeech && result.isTalkingHead !== true) {
    try {
      const words = await transcribeAudio(asset.file, asset.duration);
      const speechWords = words.filter((w) => w.word.trim().length > 1);
      if (speechWords.length >= 2) {
        const transcript = speechWords.map((w) => w.word).join(' ');
        result = {
          ...result,
          isTalkingHead: true,
          transcript,
          analysis: `${result.analysis ?? asset.analysis ?? 'Hook clip'} Speech detected — treated as talking-head.`,
        };
      } else {
        // Confirmed: no speech → honour Gemini's false, or set false now
        if (result.isTalkingHead !== true) result.isTalkingHead = false;
      }
    } catch (err) {
      console.warn(`[pipeline] hook speech probe failed for ${asset.name}:`, err);
      // Probe failed — don't trust Gemini's default false; leave isTalkingHead
      // as undefined so sequencer can fall back to heuristics
      if (result.isTalkingHead === false) {
        const { isTalkingHead: _drop, ...rest } = result as typeof result & { isTalkingHead: unknown };
        result = rest;
      }
    }
  }

  return result;
}

const LS_SCRIPT    = 'director_v3_script';
const LS_INTENT    = 'director_v3_intent';
const LS_ALIGNMENT = 'director_v3_alignment';

function App() {
  const [assets, setAssets]           = useState<VideoAsset[]>([]);
  const [sequence, setSequence]       = useState<EditSequence | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying]     = useState(false);

  const [script, setScript]           = useState<string>(() => localStorage.getItem(LS_SCRIPT)  || '');
  const [creativeIntent, setCreativeIntent] = useState<string>(() => localStorage.getItem(LS_INTENT) || '');

  const [alignmentStatus, setAlignmentStatus] = useState<AlignmentStatus>('none');
  const [alignmentResult, setAlignmentResult] = useState<ForceAlignmentResult | null>(() => {
    try { const s = localStorage.getItem(LS_ALIGNMENT); return s ? JSON.parse(s) : null; }
    catch { return null; }
  });

  // Unified pipeline step replaces the old isGenerating + isAnalyzing flags
  const [generationStep, setGenerationStep] = useState<GenerationStep>('idle');

  const [selectedClipId,     setSelectedClipId]     = useState<string | null>(null);
  const [selectedOverlayId,  setSelectedOverlayId]  = useState<string | null>(null);
  const [isAnalyzing,     setIsAnalyzing]     = useState(false);
  const [zoomLevel,       setZoomLevel]       = useState(8);
  const [rightTab,        setRightTab]        = useState<'generate' | 'vision' | 'edit'>('generate');
  const [captions,     setCaptions]     = useState<Caption[]>([]);
  const [captionStyle, setCaptionStyle] = useState<CaptionStyle>(defaultCaptionStyle);
  const [selectedCaptionId,    setSelectedCaptionId]    = useState<string | null>(null);
  const [isGeneratingCaptions, setIsGeneratingCaptions] = useState(false);
  const [captionGenMessage,    setCaptionGenMessage]    = useState('');

  const [renderProgress,      setRenderProgress]      = useState<RenderProgress | null>(null);
  const [renderBlob,          setRenderBlob]          = useState<Blob | null>(null);
  const [renderBlobCushion,   setRenderBlobCushion]   = useState<Blob | null>(null);
  const [costSummary,         setCostSummary]         = useState<CostSummary | null>(null);
  const [isSettingsOpen,        setIsSettingsOpen]        = useState(false);
  const [isProcessingVoiceover, setIsProcessingVoiceover] = useState(false);
  const [processingVoMessage,   setProcessingVoMessage]   = useState('');

  const videoRef             = useRef<HTMLVideoElement>(null);
  const playbackIntervalRef  = useRef<ReturnType<typeof setInterval> | null>(null);

  // Restore alignment pill on first mount
  useEffect(() => {
    if (alignmentResult) setAlignmentStatus('aligned');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist
  useEffect(() => { localStorage.setItem(LS_SCRIPT,  script);        }, [script]);
  useEffect(() => { localStorage.setItem(LS_INTENT,  creativeIntent); }, [creativeIntent]);
  useEffect(() => {
    if (alignmentResult) localStorage.setItem(LS_ALIGNMENT, JSON.stringify(alignmentResult));
    else                 localStorage.removeItem(LS_ALIGNMENT);
  }, [alignmentResult]);

  // Playback clock
  useEffect(() => {
    if (isPlaying) {
      playbackIntervalRef.current = setInterval(() => {
        setCurrentTime((t) => {
          const max = sequence?.totalDuration || 0;
          if (t >= max) { setIsPlaying(false); return max; }
          return t + 0.1;
        });
      }, 100);
    } else {
      if (playbackIntervalRef.current) { clearInterval(playbackIntervalRef.current); playbackIntervalRef.current = null; }
    }
    return () => { if (playbackIntervalRef.current) clearInterval(playbackIntervalRef.current); };
  }, [isPlaying, sequence]);

  // ---------------------------------------------------------------------------
  // Asset handlers
  // ---------------------------------------------------------------------------

  const handleAddAssets = useCallback(async (files: File[], category: AssetCategory) => {
    const newAssets: VideoAsset[] = [];
    for (const file of files) {
      const id  = generateId();
      const url = URL.createObjectURL(file);
      const duration = await getMediaDuration(file);
      let frames: string[] = [];
      if (file.type.startsWith('image')) {
        try { frames = [await readImageAsDataURL(file)]; } catch { frames = []; }
      } else if (file.type.startsWith('video')) {
        try { frames = await extractFrames(file, 4); } catch { frames = []; }
      }
      newAssets.push({ id, name: file.name.replace(/\.[^.]+$/, ''), url, file, category, duration, frames });
    }
    setAssets((prev) => [...prev, ...newAssets]);
  }, []);

  const handleDeleteAsset = useCallback((id: string) => {
    setAssets((prev) => { const a = prev.find((x) => x.id === id); if (a) URL.revokeObjectURL(a.url); return prev.filter((x) => x.id !== id); });
    setSequence((prev) => { if (!prev) return prev; return { ...prev, clips: prev.clips.filter((c) => c.assetId !== id) }; });
  }, []);

  const handleAnalyzeAll = useCallback(async () => {
    if (isAnalyzing) return;
    const visualNeeds = assets.filter((a) => !a.analysis && a.frames && a.frames.length > 0);
    const hookNeeds   = assets.filter((a) => a.category === 'hook' && a.isTalkingHead !== true && !a.transcript);
    const voNeedsTag  = assets.filter((a) => a.category === 'voiceover' && a.isTalkingHead == null && a.duration > 0);
    if (!visualNeeds.length && !hookNeeds.length && !voNeedsTag.length) return;
    setIsAnalyzing(true);
    try {
      for (const asset of [...visualNeeds, ...hookNeeds.filter((a) => !visualNeeds.find((v) => v.id === a.id))]) {
        const result = await classifyAssetForTimeline(asset);
        setAssets((prev) => prev.map((a) => a.id === asset.id ? { ...a, ...result } : a));
      }
      for (const asset of voNeedsTag) {
        try {
          const words = await transcribeAudio(asset.file, asset.duration);
          if (words.length >= 2) {
            setAssets((prev) => prev.map((a) => a.id === asset.id
              ? { ...a, isTalkingHead: true, transcript: words.map((w) => w.word).join(' ') }
              : a));
          }
        } catch { /* non-fatal */ }
      }
    } finally { setIsAnalyzing(false); }
  }, [assets, isAnalyzing]);

  // ---------------------------------------------------------------------------
  // Unified generation pipeline: align → analyze → EDL
  // ---------------------------------------------------------------------------

  const handleGenerateSequence = useCallback(async () => {
    if (generationStep !== 'idle' || assets.length === 0) return;

    startRun();

    // Work with a mutable local copy so step 3 sees step 2's analysis updates
    let workingAssets = [...assets];
    let currentAlignment = alignmentResult;

    try {
      // ── Step 1: Quick hook TH pre-check (Gemini frames only) ──────────────
      // We need TH status before aligning the VO so we filter the right script
      // sections. This is lightweight — frames only, no speech probe yet.
      setGenerationStep('analyzing');

      for (const asset of workingAssets.filter(
        (a) => a.category === 'hook' && a.isTalkingHead == null && a.frames?.length,
      )) {
        const vision  = await analyzeVideoFrames(asset.frames!, asset.name);
        const updated = { ...asset, analysis: vision.analysis, isTalkingHead: vision.isTalkingHead };
        workingAssets = workingAssets.map((a) => (a.id === asset.id ? updated : a));
        setAssets((prev) => prev.map((a) => (a.id === asset.id ? updated : a)));
      }

      // ── Step 2: Cleanse voiceover ─────────────────────────────────────────
      const rawVoiceover = workingAssets.find((a) => a.category === 'voiceover');
      if (rawVoiceover && script.trim()) {
        const voMode = getVOProcessingMode(creativeIntent);
        if (voMode !== 'skip') {
          setGenerationStep('processing');
          try {
            const processed = await processVoiceover(rawVoiceover.file, {
              removeGaps: true,
              speed:          voMode === 'full' ? 1.15 : 1.0,
              pitchSemitones: voMode === 'full' ? -1   : 0,
            });
            const newFile     = new File([processed], rawVoiceover.file.name, { type: 'audio/aac' });
            const newUrl      = URL.createObjectURL(processed);
            const newDuration = await getMediaDuration(newFile);
            URL.revokeObjectURL(rawVoiceover.url);
            const cleanedVo = { ...rawVoiceover, file: newFile, url: newUrl, duration: newDuration };
            workingAssets = workingAssets.map((a) => a.id === rawVoiceover.id ? cleanedVo : a);
            setAssets((prev) => prev.map((a) => a.id === rawVoiceover.id ? cleanedVo : a));
          } catch (err) {
            console.warn('[pipeline] VO processing failed — using original:', err);
          }
        }
      }

      // ── Step 3: Timestamp voiceover (force-alignment) ────────────────────
      // Use pre-check TH status to filter the right script sections for alignment.
      // If hook is TH, its speech comes from the hook video; VO covers Product+CTA only.
      const voiceover = workingAssets.find((a) => a.category === 'voiceover');
      const hasTalkingHeadHook = workingAssets.some(isTalkingHeadHookAsset);
      if (voiceover && script.trim()) {
        setGenerationStep('aligning');
        setAlignmentStatus('aligning');
        try {
          const parsedSegments    = parseScript(script);
          const voiceoverSegments = hasTalkingHeadHook
            ? parsedSegments.filter((s) => s.label !== 'Hook')
            : parsedSegments;
          const strippedTranscript = voiceoverSegments.map((s) => s.text).join(' ').trim();

          if (strippedTranscript) {
            const alignedWords = await forceAlign(voiceover.file, strippedTranscript, voiceover.duration);
            const segments     = resolveSegments(voiceoverSegments, alignedWords);
            const scriptHash   = await hashScript(script);
            currentAlignment = {
              audioAssetId: voiceover.id,
              scriptHash, alignedWords, segments,
              alignedAt: Date.now(), isLocked: true,
            };
            setAlignmentResult(currentAlignment);
            setAlignmentStatus('aligned');
          } else {
            setAlignmentResult(null);
            setAlignmentStatus('none');
          }
        } catch (err) {
          console.error('[pipeline] Alignment failed — continuing without timestamps:', err);
          setAlignmentStatus('none');
        }
      }

      // ── Step 4: Full clip analysis ────────────────────────────────────────
      // Gemini vision + speech probe for all assets (non-hook and hook re-check).
      // Speech probe overrides Gemini's TH guess with ground-truth audio evidence.
      setGenerationStep('analyzing');

      // 4a: Gemini vision for all assets not yet analyzed
      for (const asset of workingAssets.filter((a) => !a.analysis && a.frames?.length)) {
        const result  = await classifyAssetForTimeline(asset);
        const updated = { ...asset, ...result };
        workingAssets = workingAssets.map((a) => (a.id === asset.id ? updated : a));
        setAssets((prev) => prev.map((a) => (a.id === asset.id ? updated : a)));
      }

      // 4b: Speech probe for hooks not yet confirmed TH
      for (const asset of workingAssets.filter(
        (a) => a.category === 'hook' && a.isTalkingHead !== true && !a.transcript,
      )) {
        const result  = await classifyAssetForTimeline(asset);
        const updated = { ...asset, ...result };
        workingAssets = workingAssets.map((a) => (a.id === asset.id ? updated : a));
        setAssets((prev) => prev.map((a) => (a.id === asset.id ? updated : a)));
      }

      // 4c: Tag the VO asset for badge display
      const voForTag = workingAssets.find(
        (a) => a.category === 'voiceover' && a.isTalkingHead == null && a.duration > 0,
      );
      if (voForTag) {
        try {
          const words = await transcribeAudio(voForTag.file, voForTag.duration);
          if (words.length >= 2) {
            const updated = { ...voForTag, isTalkingHead: true as const, transcript: words.map((w) => w.word).join(' ') };
            workingAssets = workingAssets.map((a) => (a.id === voForTag.id ? updated : a));
            setAssets((prev) => prev.map((a) => (a.id === voForTag.id ? updated : a)));
          }
        } catch { /* non-fatal */ }
      }

      // ── Step 5: EDL mapping (Gemini agent) ───────────────────────────────
      setGenerationStep('generating');
      let result;
      try {
        const geminiResult = await generateEDL(workingAssets, script, creativeIntent, currentAlignment?.segments);
        result = buildSequenceFromGemini(geminiResult.clips, workingAssets, script, currentAlignment?.segments);
      } catch (edlErr) {
        console.warn('[pipeline] Gemini EDL failed — using fallback sequencer:', edlErr);
        result = buildSequence(workingAssets, script, currentAlignment?.segments);
      }

      setSequence(result);
      setCurrentTime(0);
      setIsPlaying(false);

      // ── Step 6: Overlay timing — question → scorecard ──────────────────────
      const questionAsset  = workingAssets.find(isQuestionAsset);
      const scorecardAsset = workingAssets.find((a) => a.category === 'scorecard') ?? null;
      if (questionAsset || scorecardAsset) {
        setGenerationStep('cushioning');
        try {
          const hookAssets = workingAssets.filter((a) => a.category === 'hook');
          const hookScriptText = script.split(/\n/).reduce<{ inHook: boolean; lines: string[] }>(
            (acc, line) => {
              if (/^hook\s*:/i.test(line))           { acc.inHook = true;  return acc; }
              if (/^(product|cta)\s*:/i.test(line))  { acc.inHook = false; return acc; }
              if (acc.inHook) acc.lines.push(line.trim());
              return acc;
            },
            { inHook: false, lines: [] },
          ).lines.filter(Boolean).join(' ');

          // Hook total duration = sum of all Hook-labelled clip durations
          const hookDuration = result.clips
            .filter((c) => c.segmentLabel === 'Hook')
            .reduce((s, c) => s + (c.endTime - c.startTime) / (c.playbackRate || 1), 0);

          if (hookDuration > 0) {
            const events = await analyzeOverlayTimings(
              questionAsset ?? null,
              scorecardAsset,
              hookAssets,
              hookScriptText,
              hookDuration,
            );

            const popEnabled = hasPopIntent(creativeIntent);
            const overlayClips = events.map((ev, i) => ({
              id:          `ovl_${Date.now()}_${i}`,
              assetId:     ev.assetId,
              globalStart: ev.globalStart,
              duration:    ev.duration,
              popEffect:   popEnabled,
            }));

            console.log('[overlay] cycling events:', overlayClips.length, overlayClips);

            setSequence((prev) => prev ? { ...prev, overlayClips } : prev);
          }
        } catch (err) {
          console.warn('[overlay] timing analysis failed:', err);
        }
      }

    } catch (error) {
      console.error('Generation pipeline failed:', error);
      alert(`Generation failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setGenerationStep('idle');
    }
  }, [generationStep, assets, script, creativeIntent, alignmentResult]);

  // ---------------------------------------------------------------------------

  const handleResetAlignment = useCallback(() => {
    setAlignmentResult(null);
    setAlignmentStatus('none');
  }, []);

  const handleGenerateCaptions = useCallback(async () => {
    if (isGeneratingCaptions || !sequence) return;
    setIsGeneratingCaptions(true);
    setCaptionGenMessage('Starting…');
    try {
      const newCaptions = await generateCaptionsFromTimeline(
        sequence,
        assets,
        (msg) => setCaptionGenMessage(msg),
      );
      setCaptions(newCaptions);
      setCaptionGenMessage(`✓ ${newCaptions.length} captions generated`);
      setTimeout(() => setCaptionGenMessage(''), 3000);
    } catch (err) {
      alert(`Caption generation failed: ${err instanceof Error ? err.message : String(err)}`);
      setCaptionGenMessage('');
    } finally {
      setIsGeneratingCaptions(false);
    }
  }, [isGeneratingCaptions, sequence, assets]);

  const handleUpdateCaption = useCallback((id: string, text: string) => {
    setCaptions((prev) => prev.map((c) => (c.id === id ? { ...c, text } : c)));
  }, []);

  const handleDeleteCaptions = useCallback((ids: string[]) => {
    const idSet = new Set(ids);
    setCaptions((prev) => prev.filter((c) => !idSet.has(c.id)));
  }, []);

  const handleCaptionMove = useCallback((id: string, newStartTime: number) => {
    setCaptions((prev) => prev.map((c) => {
      if (c.id !== id) return c;
      const dur = c.endTime - c.startTime;
      return { ...c, startTime: newStartTime, endTime: newStartTime + dur };
    }));
  }, []);

  const handleCaptionResize = useCallback((id: string, newStartTime: number, newEndTime: number) => {
    setCaptions((prev) => prev.map((c) =>
      c.id !== id ? c : { ...c, startTime: newStartTime, endTime: newEndTime },
    ));
  }, []);

  const handleCaptionDelete = useCallback((id: string) => {
    setCaptions((prev) => prev.filter((c) => c.id !== id));
    setSelectedCaptionId(null);
  }, []);

  const handleProcessVoiceover = useCallback(async (options: ProcessVoiceoverOptions) => {
    const voAsset = assets.find((a) => a.category === 'voiceover');
    if (!voAsset) return;
    setIsProcessingVoiceover(true);
    setProcessingVoMessage('Starting…');
    try {
      const blob = await processVoiceover(voAsset.file, options, (msg) => setProcessingVoMessage(msg));
      // Replace asset in-place with processed audio
      const newFile = new File([blob], voAsset.file.name.replace(/\.[^.]+$/, '_processed.aac'), { type: 'audio/aac' });
      const newUrl  = URL.createObjectURL(blob);
      const newDuration = await getMediaDuration(newFile);
      URL.revokeObjectURL(voAsset.url);
      setAssets((prev) => prev.map((a) =>
        a.id === voAsset.id ? { ...a, file: newFile, url: newUrl, duration: newDuration } : a,
      ));
      // Reset alignment — timing has changed; user must re-generate
      setAlignmentResult(null);
      setAlignmentStatus('none');
      setProcessingVoMessage('done');
    } catch (err) {
      console.error('[processVoiceover]', err);
      setProcessingVoMessage(`Error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsProcessingVoiceover(false);
    }
  }, [assets]);

  const handleExportMp4 = useCallback(async () => {
    if (!sequence) { alert('Generate a sequence first'); return; }
    setRenderBlob(null);
    setRenderBlobCushion(null);
    setCostSummary(null);
    setRenderProgress({ phase: 'loading', message: 'Starting…', percent: 0 });
    try {
      const blob = await renderSequenceToMP4(sequence, assets, (p) => setRenderProgress(p), false, captions, captionStyle);
      setRenderBlob(blob);
      setCostSummary(endRun());
    } catch {
      // error is already reflected in renderProgress by the service
    }
  }, [sequence, assets, captions, captionStyle]);

  const handleExportMp4Cushion = useCallback(async () => {
    if (!sequence) { alert('Generate a sequence first'); return; }
    setRenderBlob(null);
    setRenderBlobCushion(null);
    setCostSummary(null);
    setRenderProgress({ phase: 'loading', message: 'Starting overlay render…', percent: 0 });
    try {
      const blob = await renderSequenceToMP4(sequence, assets, (p) => setRenderProgress(p), true, captions, captionStyle);
      setRenderBlobCushion(blob);
      setCostSummary(endRun());
    } catch {
      // error is already reflected in renderProgress by the service
    }
  }, [sequence, assets, captions, captionStyle]);

  const handleExportPremiere = useCallback(() => {
    if (!sequence) { alert('No sequence to export'); return; }
    exportPremiereXML(sequence, assets, alignmentResult);
  }, [sequence, assets, alignmentResult]);

  const handlePlayPause = useCallback(() => setIsPlaying((v) => !v), []);

  const handleSeek = useCallback((time: number) => {
    setCurrentTime(time);
    setIsPlaying(false);
  }, []);

  const handleClipUpdate = useCallback((updated: EditClip) => {
    setSequence((prev) => {
      if (!prev) return prev;
      // Replace clip, then reflow globalStarts — speed/trim changes affect all subsequent clips
      const sorted = prev.clips
        .slice()
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
        .map((c) => (c.id === updated.id ? updated : c));
      let gStart = 0;
      const reflowed = sorted.map((c) => {
        const dur = (c.endTime - c.startTime) / (c.playbackRate || 1);
        const clip = { ...c, globalStart: gStart };
        gStart += dur;
        return clip;
      });
      return { ...prev, clips: reflowed, totalDuration: Math.max(gStart, prev.voiceoverOffset ?? 0) };
    });
  }, []);

  const handleClipMove = useCallback((clipId: string, newGlobalStart: number) => {
    setSequence((prev) => {
      if (!prev) return prev;
      const moving = prev.clips.find((c) => c.id === clipId);
      if (!moving) return prev;

      const others = prev.clips
        .filter((c) => c.id !== clipId)
        .sort((a, b) => (a.globalStart ?? 0) - (b.globalStart ?? 0));

      let insertIdx = others.findIndex((c) => (c.globalStart ?? 0) > newGlobalStart);
      if (insertIdx === -1) insertIdx = others.length;

      const reordered = [...others.slice(0, insertIdx), moving, ...others.slice(insertIdx)];

      let gStart = 0;
      const updated = reordered.map((c, i) => {
        const dur = (c.endTime - c.startTime) / (c.playbackRate || 1);
        const clip = { ...c, order: i, globalStart: gStart };
        gStart += dur;
        return clip;
      });

      return { ...prev, clips: updated };
    });
  }, []);

  const handleClipTrim = useCallback((clipId: string, newStartTime: number, newEndTime: number) => {
    setSequence((prev) => {
      if (!prev) return prev;
      // Update the trimmed clip, then reflow globalStarts for all clips after it
      const sorted = prev.clips
        .slice()
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
        .map((c) => c.id === clipId ? { ...c, startTime: newStartTime, endTime: newEndTime } : c);

      let gStart = 0;
      const updated = sorted.map((c) => {
        const dur = (c.endTime - c.startTime) / (c.playbackRate || 1);
        const clip = { ...c, globalStart: gStart };
        gStart += dur;
        return clip;
      });

      return { ...prev, clips: updated };
    });
  }, []);

  const handleOverlaySelect = useCallback((id: string | null) => {
    setSelectedOverlayId(id);
    if (id) setSelectedClipId(null);
  }, []);

  const handleToggleOverlayPop = useCallback((clipId: string, enabled: boolean) => {
    setSequence((prev) => {
      if (!prev?.overlayClips) return prev;
      return {
        ...prev,
        overlayClips: prev.overlayClips.map((c) =>
          c.id === clipId ? { ...c, popEffect: enabled } : c,
        ),
      };
    });
  }, []);

  const handleClipDelete = useCallback((clipId: string) => {
    setSequence((prev) => {
      if (!prev) return prev;
      const remaining = prev.clips
        .filter((c) => c.id !== clipId)
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
      let gStart = 0;
      const updated = remaining.map((c, i) => {
        const dur = (c.endTime - c.startTime) / (c.playbackRate || 1);
        const clip = { ...c, order: i, globalStart: gStart };
        gStart += dur;
        return clip;
      });
      return { ...prev, clips: updated, totalDuration: Math.max(gStart, prev.totalDuration - 0) };
    });
  }, []);

  const handleAddClipToTimeline = useCallback((assetId: string) => {
    const asset = assets.find((a) => a.id === assetId);
    if (!asset || !asset.duration) return;

    const segmentLabel: EditClip['segmentLabel'] =
      asset.category === 'hook'    ? 'Hook' :
      asset.category === 'cta'     ? 'CTA'  : 'Product';

    setSequence((prev) => {
      const currentEnd = prev
        ? prev.clips.reduce((max, c) => {
            const end = (c.globalStart ?? 0) + (c.endTime - c.startTime) / (c.playbackRate || 1);
            return Math.max(max, end);
          }, 0)
        : 0;

      const newClip: EditClip = {
        id: generateId(),
        assetId: asset.id,
        startTime: 0,
        endTime: asset.duration,
        globalStart: currentEnd,
        order: prev ? prev.clips.length : 0,
        playbackRate: 1,
        muteAudio: true,
        segmentLabel,
      };

      if (!prev) {
        return { clips: [newClip], totalDuration: asset.duration };
      }
      return {
        ...prev,
        clips: [...prev.clips, newClip],
        totalDuration: Math.max(prev.totalDuration, currentEnd + asset.duration),
      };
    });
  }, [assets]);

  const handleOverlayClipDelete = useCallback((clipId: string) => {
    setSequence((prev) => {
      if (!prev?.overlayClips) return prev;
      return { ...prev, overlayClips: prev.overlayClips.filter((c) => c.id !== clipId) };
    });
  }, []);

  const handleOverlayClipMove = useCallback((clipId: string, newGlobalStart: number) => {
    setSequence((prev) => {
      if (!prev?.overlayClips) return prev;
      return {
        ...prev,
        overlayClips: prev.overlayClips.map((c) =>
          c.id === clipId ? { ...c, globalStart: Math.max(0, newGlobalStart) } : c,
        ),
      };
    });
  }, []);

  const handleOverlayClipTrim = useCallback((clipId: string, newGlobalStart: number, newDuration: number) => {
    setSequence((prev) => {
      if (!prev?.overlayClips) return prev;
      return {
        ...prev,
        overlayClips: prev.overlayClips.map((c) =>
          c.id === clipId ? { ...c, globalStart: Math.max(0, newGlobalStart), duration: Math.max(0.1, newDuration) } : c,
        ),
      };
    });
  }, []);

  // Derived
  const selectedClip        = sequence?.clips.find((c) => c.id === selectedClipId) || null;
  const selectedAsset       = selectedClip ? assets.find((a) => a.id === selectedClip.assetId) || null : null;
  const selectedOverlayClip = sequence?.overlayClips?.find((c) => c.id === selectedOverlayId) ?? null;
  const hasVoiceover        = assets.some((a) => a.category === 'voiceover');
  const hasCushion          = (sequence?.overlayClips?.length ?? 0) > 0;

  return (
    <div className="flex flex-col h-screen overflow-hidden bg-[#0a0a0a]">
      <TopBar
        alignmentStatus={alignmentStatus}
        assetCount={assets.length}
        clipCount={sequence?.clips.length || 0}
        onSettings={() => setIsSettingsOpen(true)}
        onExportMp4={handleExportMp4}
        onExportMp4Cushion={handleExportMp4Cushion}
        onExportPremiere={handleExportPremiere}
        hasCushion={hasCushion}
        isRendering={renderProgress !== null && renderProgress.phase !== 'done' && renderProgress.phase !== 'error'}
      />

      <div className="flex flex-1 overflow-hidden">
        {/* Left — Media Library */}
        <MediaLibrary
          assets={assets}
          onAddAssets={handleAddAssets}
          onDeleteAsset={handleDeleteAsset}
          onAnalyzeAll={handleAnalyzeAll}
          isAnalyzing={isAnalyzing}
          onAddToTimeline={handleAddClipToTimeline}
        />

        {/* Center — Preview + Timeline */}
        <main className="flex flex-1 flex-col overflow-hidden min-w-0">
          <VideoPreview
            sequence={sequence}
            assets={assets}
            currentTime={currentTime}
            isPlaying={isPlaying}
            onPlayPause={handlePlayPause}
            onSeek={handleSeek}
            onTimeUpdate={setCurrentTime}
            videoRef={videoRef}
            captions={captions}
            captionStyle={captionStyle}
          />
          <Timeline
            sequence={sequence}
            assets={assets}
            currentTime={currentTime}
            onSeek={handleSeek}
            alignmentResult={alignmentResult}
            isAligning={generationStep === 'aligning'}
            onClipSelect={setSelectedClipId}
            selectedClipId={selectedClipId}
            zoomLevel={zoomLevel}
            onZoomChange={setZoomLevel}
            onClipMove={handleClipMove}
            onClipTrim={handleClipTrim}
            onClipDelete={handleClipDelete}
            onOverlayMove={handleOverlayClipMove}
            onOverlayTrim={handleOverlayClipTrim}
            onOverlayDelete={handleOverlayClipDelete}
            onOverlaySelect={handleOverlaySelect}
            selectedOverlayId={selectedOverlayId}
            captions={captions}
            selectedCaptionId={selectedCaptionId}
            onCaptionSelect={setSelectedCaptionId}
            onCaptionMove={handleCaptionMove}
            onCaptionResize={handleCaptionResize}
            onCaptionDelete={handleCaptionDelete}
          />
        </main>

        {/* Right — Generate / Vision tabs + Clip Inspector */}
        <aside className="w-80 flex-shrink-0 border-l border-[#222] bg-[#0d0d0d] flex flex-col overflow-hidden">
          {/* Tab bar */}
          <div className="flex items-center border-b border-[#1a1a1a] flex-shrink-0 h-9">
            {(['generate', 'vision', 'edit'] as const).map((tab) => (
              <button
                key={tab}
                onClick={() => setRightTab(tab)}
                className={`flex-1 h-full text-[10px] font-mono uppercase tracking-widest transition-colors
                  ${rightTab === tab
                    ? 'text-white border-b border-indigo-500'
                    : 'text-[#444] hover:text-[#777]'
                  }`}
              >
                {tab}
              </button>
            ))}
          </div>

          {/* Panel body */}
          <div className="flex-1 overflow-hidden flex flex-col min-h-0">
            {rightTab === 'generate' ? (
              <GeneratePanel
                script={script}
                onScriptChange={setScript}
                creativeIntent={creativeIntent}
                onCreativeIntentChange={setCreativeIntent}
                onGenerate={handleGenerateSequence}
                generationStep={generationStep}
                alignmentResult={alignmentResult}
                onResetAlignment={handleResetAlignment}
                sequence={sequence}
                assets={assets}
                hasVoiceover={hasVoiceover}
                isProcessingVoiceover={isProcessingVoiceover}
                processingVoMessage={processingVoMessage}
                onProcessVoiceover={handleProcessVoiceover}
              />
            ) : rightTab === 'edit' ? (
              <EditPanel
                captions={captions}
                captionStyle={captionStyle}
                alignmentResult={alignmentResult}
                onGenerateCaptions={handleGenerateCaptions}
                isGeneratingCaptions={isGeneratingCaptions}
                captionGenMessage={captionGenMessage}
                onUpdateCaption={handleUpdateCaption}
                onDeleteCaptions={handleDeleteCaptions}
                onStyleChange={setCaptionStyle}
                hasVoiceover={hasVoiceover}
                isProcessingVoiceover={isProcessingVoiceover}
                processingVoMessage={processingVoMessage}
                onProcessVoiceover={handleProcessVoiceover}
                selectedOverlayClip={selectedOverlayClip}
                onToggleOverlayPop={handleToggleOverlayPop}
              />
            ) : (
              <VisionPanel
                assets={assets}
                alignmentResult={alignmentResult}
                sequence={sequence}
                generationStep={generationStep}
                isAnalyzing={isAnalyzing}
              />
            )}
          </div>

          {/* Clip inspector pinned to bottom */}
          <ClipInspector
            clip={selectedClip}
            asset={selectedAsset}
            onUpdate={handleClipUpdate}
          />
        </aside>
      </div>

      <SettingsModal isOpen={isSettingsOpen} onClose={() => setIsSettingsOpen(false)} />

      {renderProgress && (
        <RenderModal
          progress={renderProgress}
          downloadBlob={renderBlob}
          downloadBlobCushion={renderBlobCushion}
          costSummary={costSummary}
          onClose={() => { setRenderProgress(null); setRenderBlob(null); setRenderBlobCushion(null); setCostSummary(null); }}
        />
      )}
    </div>
  );
}

export default App;
