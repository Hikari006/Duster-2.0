import { Loader2, Sparkles, RotateCcw, Check } from 'lucide-react';
import type { ForceAlignmentResult, EditSequence, VideoAsset } from '../types';
import VoiceoverProcessor from './VoiceoverProcessor';
import type { ProcessVoiceoverOptions } from '../services/audioProcessor';

export type GenerationStep = 'idle' | 'processing' | 'aligning' | 'analyzing' | 'generating' | 'cushioning';

interface GeneratePanelProps {
  // Script
  script: string;
  onScriptChange: (s: string) => void;
  // Creative intent
  creativeIntent: string;
  onCreativeIntentChange: (s: string) => void;
  // Pipeline
  onGenerate: () => void;
  generationStep: GenerationStep;
  // State after pipeline runs
  alignmentResult: ForceAlignmentResult | null;
  onResetAlignment: () => void;
  sequence: EditSequence | null;
  assets: VideoAsset[];
  hasVoiceover: boolean;
  // VO processing
  isProcessingVoiceover: boolean;
  processingVoMessage: string;
  onProcessVoiceover: (options: ProcessVoiceoverOptions) => void;
}

const STEPS: { key: GenerationStep; label: string; sub: string }[] = [
  { key: 'analyzing',   label: 'Hook TH detection',        sub: 'Gemini 2.0 Flash'         },
  { key: 'processing',  label: 'Cleansing voiceover',      sub: 'FFmpeg WASM'               },
  { key: 'aligning',    label: 'Timestamping voiceover',   sub: '11Labs Force Align'        },
  { key: 'generating',  label: 'EDL mapping',              sub: 'Gemini 2.0 Flash (agent)'  },
  { key: 'cushioning',  label: 'Placing overlays',         sub: 'Question + scorecard'      },
];

const STEP_ORDER: GenerationStep[] = ['analyzing', 'processing', 'aligning', 'generating', 'cushioning'];

const StepIndicator: React.FC<{ step: typeof STEPS[number]; currentStep: GenerationStep }> = ({
  step,
  currentStep,
}) => {
  const currentIdx = STEP_ORDER.indexOf(currentStep);
  const thisIdx    = STEP_ORDER.indexOf(step.key);

  const isDone    = currentStep !== 'idle' && thisIdx < currentIdx;
  const isActive  = currentStep === step.key;
  const isPending = currentStep === 'idle' || thisIdx > currentIdx;

  return (
    <div className="flex items-center gap-3 py-2">
      {/* Icon */}
      <div
        className={`w-6 h-6 rounded-full flex items-center justify-center flex-shrink-0 text-[9px] font-mono transition-all
          ${isDone   ? 'bg-green-500/20 border border-green-500/50' : ''}
          ${isActive ? 'bg-indigo-500/20 border border-indigo-500 animate-pulse' : ''}
          ${isPending ? 'bg-[#1a1a1a] border border-[#2a2a2a]' : ''}
        `}
      >
        {isDone   && <Check size={10} className="text-green-400" />}
        {isActive && <Loader2 size={10} className="text-indigo-400 animate-spin" />}
        {isPending && <span className="text-[#444]">{STEP_ORDER.indexOf(step.key) + 1}</span>}
      </div>
      {/* Text */}
      <div className="min-w-0">
        <div className={`text-[10px] font-mono uppercase tracking-wider truncate
          ${isDone   ? 'text-green-400' : ''}
          ${isActive ? 'text-indigo-300' : ''}
          ${isPending ? 'text-[#444]' : ''}
        `}>
          {step.label}
        </div>
        <div className="text-[9px] font-mono text-[#333] truncate">{step.sub}</div>
      </div>
    </div>
  );
};

const GeneratePanel: React.FC<GeneratePanelProps> = ({
  script,
  onScriptChange,
  creativeIntent,
  onCreativeIntentChange,
  onGenerate,
  generationStep,
  alignmentResult,
  onResetAlignment,
  sequence,
  assets,
  hasVoiceover,
  isProcessingVoiceover,
  processingVoMessage,
  onProcessVoiceover,
}) => {
  const isRunning = generationStep !== 'idle';
  const canGenerate = assets.length > 0 && !isRunning;

  const renderScript = () => {
    const lines = script.split('\n');
    return lines.map((line, i) => {
      let cls = 'text-[#ccc]';
      if (/^Hook\s*:/i.test(line))    cls = 'text-indigo-400';
      if (/^Product\s*:/i.test(line)) cls = 'text-blue-400';
      if (/^CTA\s*:/i.test(line))     cls = 'text-amber-400';
      return (
        <div key={i} className={`${cls} leading-relaxed`}>{line || ' '}</div>
      );
    });
  };

  return (
    <div className="flex flex-col flex-1 overflow-y-auto overflow-x-hidden">

      {/* ── SCRIPT ────────────────────────────────────────────────── */}
      <div className="px-3 pt-3">
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-[10px] font-mono uppercase tracking-widest text-[#555]">Script</span>
          <span className="text-[9px] font-mono text-[#333]">{script.length} chars</span>
        </div>

        <div className="relative" style={{ minHeight: 120 }}>
          {/* Always-editable textarea (invisible but interactive) */}
          <textarea
            value={script}
            onChange={(e) => onScriptChange(e.target.value)}
            disabled={isRunning}
            placeholder={'Hook: [intro text]\nProduct: [product description]\nCTA: [call to action]'}
            className="absolute inset-0 w-full h-full resize-none bg-transparent border border-[#222] hover:border-[#2a2a2a] focus:border-indigo-500/50 rounded-lg p-3 font-mono text-[12px] text-transparent caret-indigo-400 placeholder-[#2a2a2a] outline-none transition-colors leading-relaxed z-10 disabled:cursor-not-allowed"
            spellCheck={false}
            style={{ caretColor: '#818cf8' }}
          />
          {/* Colour-highlighted overlay */}
          <div
            aria-hidden
            className="w-full bg-[#0d0d0d] border border-transparent rounded-lg p-3 font-mono text-[12px] leading-relaxed pointer-events-none whitespace-pre-wrap"
            style={{ minHeight: 120 }}
          >
            {script ? renderScript() : null}
          </div>
        </div>

        {/* Label legend */}
        <div className="flex items-center gap-3 mt-1.5">
          {[
            { label: 'Hook:',    color: 'text-indigo-400' },
            { label: 'Product:', color: 'text-blue-400'   },
            { label: 'CTA:',     color: 'text-amber-400'  },
          ].map(({ label, color }) => (
            <span key={label} className={`text-[9px] font-mono ${color}`}>{label}</span>
          ))}
        </div>
      </div>

      {/* ── CREATIVE INTENT ───────────────────────────────────────── */}
      <div className="px-3 pt-4">
        <span className="block text-[10px] font-mono uppercase tracking-widest text-[#555] mb-1.5">
          Creative Intent
        </span>
        <textarea
          value={creativeIntent}
          onChange={(e) => onCreativeIntentChange(e.target.value)}
          disabled={isRunning}
          placeholder={'Describe the mood and pacing…\n• Fast-paced product launch\n• Cinematic brand story\n• Talking-head testimonial ad'}
          className="w-full resize-none bg-[#0d0d0d] border border-[#222] hover:border-[#2a2a2a] focus:border-indigo-500/50 rounded-lg p-3 font-sans text-[12px] text-[#ccc] placeholder-[#2a2a2a] outline-none transition-colors leading-relaxed disabled:opacity-50 disabled:cursor-not-allowed"
          rows={4}
        />
      </div>

      {/* ── GENERATE BUTTON ───────────────────────────────────────── */}
      <div className="px-3 pt-4">
        {!hasVoiceover && !isRunning && (
          <div className="mb-2 px-2 py-1.5 rounded bg-amber-500/10 border border-amber-500/20 text-[9px] font-mono text-amber-400">
            Upload a voiceover to enable voice-sync. Generating without one will skip alignment.
          </div>
        )}

        <button
          onClick={onGenerate}
          disabled={!canGenerate}
          className="relative flex items-center justify-center gap-2 w-full py-3 rounded-lg overflow-hidden font-mono text-[12px] uppercase tracking-widest font-medium disabled:opacity-40 disabled:cursor-not-allowed transition-all group"
          style={{
            background: isRunning
              ? 'linear-gradient(135deg, #4338ca, #3730a3)'
              : 'linear-gradient(135deg, #6366f1, #4f46e5)',
          }}
        >
          {isRunning ? (
            <><Loader2 size={14} className="animate-spin" /><span className="text-white">Running pipeline…</span></>
          ) : (
            <><Sparkles size={14} className="text-white" /><span className="text-white">Generate</span></>
          )}
          {!isRunning && (
            <div className="absolute inset-0 opacity-0 group-hover:opacity-20 transition-opacity bg-white" />
          )}
        </button>
      </div>

      {/* ── PIPELINE STEPS (shown while running, or while last run visible) ── */}
      {isRunning && (
        <div className="mx-3 mt-3 rounded-lg border border-[#1e1e1e] bg-[#0a0a0a] px-3 divide-y divide-[#181818]">
          {STEPS.map((s) => (
            <StepIndicator key={s.key} step={s} currentStep={generationStep} />
          ))}
        </div>
      )}

      {/* ── ALIGNMENT RESULT STATS ────────────────────────────────── */}
      {alignmentResult && !isRunning && (
        <div className="mx-3 mt-3 rounded-lg border border-[#1e1e1e] bg-[#0d0d0d] overflow-hidden">
          <div className="flex items-center justify-between px-3 py-2 border-b border-[#1a1a1a]">
            <div className="flex items-center gap-2">
              <span className="w-1.5 h-1.5 rounded-full bg-green-400" />
              <span className="text-[10px] font-mono uppercase tracking-widest text-green-400">Voice Aligned</span>
            </div>
            <button
              onClick={onResetAlignment}
              className="flex items-center gap-1 text-[9px] font-mono text-[#444] hover:text-red-400 transition-colors"
            >
              <RotateCcw size={9} />
              Reset
            </button>
          </div>
          {alignmentResult.segments.map((seg) => (
            <div key={seg.label} className="flex items-center justify-between px-3 py-1.5 border-b border-[#181818] last:border-0">
              <span className={`text-[10px] font-mono
                ${seg.label === 'Hook'    ? 'text-indigo-400' : ''}
                ${seg.label === 'Product' ? 'text-blue-400'   : ''}
                ${seg.label === 'CTA'     ? 'text-amber-400'  : ''}
              `}>{seg.label}</span>
              <div className="flex items-center gap-3">
                <span className="text-[9px] font-mono text-[#555]">{seg.words.length}w</span>
                <span className="text-[9px] font-mono text-[#444]">
                  {seg.startTime.toFixed(1)}s–{seg.endTime.toFixed(1)}s
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ── VO CLEANER (shown after alignment, before re-generate) ── */}
      {alignmentResult && hasVoiceover && !isRunning && (
        <VoiceoverProcessor
          isProcessing={isProcessingVoiceover}
          processingMessage={processingVoMessage}
          onProcess={onProcessVoiceover}
        />
      )}

      {/* ── EDL SUMMARY ───────────────────────────────────────────── */}
      {sequence && !isRunning && (
        <div className="mx-3 mt-3 mb-3 rounded-lg border border-[#1e1e1e] bg-[#0d0d0d] overflow-hidden">
          <div className="px-3 py-2 border-b border-[#1a1a1a]">
            <span className="text-[10px] font-mono uppercase tracking-widest text-[#555]">EDL Summary</span>
          </div>
          <div className="divide-y divide-[#181818]">
            <div className="flex items-center justify-between px-3 py-1.5">
              <span className="text-[10px] font-mono text-[#444]">Clips</span>
              <span className="text-[10px] font-mono text-[#777]">{sequence.clips.length}</span>
            </div>
            <div className="flex items-center justify-between px-3 py-1.5">
              <span className="text-[10px] font-mono text-[#444]">Duration</span>
              <span className="text-[10px] font-mono text-[#777]">{sequence.totalDuration.toFixed(1)}s</span>
            </div>
            {sequence.voiceoverAssetId && (
              <div className="flex items-center justify-between px-3 py-1.5">
                <span className="text-[10px] font-mono text-[#444]">VO offset</span>
                <span className="text-[10px] font-mono text-[#777]">
                  {(sequence.voiceoverOffset ?? 0).toFixed(1)}s
                </span>
              </div>
            )}
            {sequence.clips.some(c => c.isBrollFallback) && (
              <div className="flex items-center justify-between px-3 py-1.5">
                <span className="text-[10px] font-mono text-amber-500/70">B-Roll fallbacks</span>
                <span className="text-[10px] font-mono text-amber-500/70">
                  {sequence.clips.filter(c => c.isBrollFallback).length}
                </span>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default GeneratePanel;
