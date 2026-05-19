import { Loader2, Mic, Film, AlertTriangle, Check } from 'lucide-react';
import type { VideoAsset, EditSequence, ForceAlignmentResult } from '../types';
import type { GenerationStep } from './GeneratePanel';

interface VisionPanelProps {
  assets: VideoAsset[];
  alignmentResult: ForceAlignmentResult | null;
  sequence: EditSequence | null;
  generationStep: GenerationStep;
  isAnalyzing: boolean;
}

const CATEGORY_COLOR: Record<string, string> = {
  hook:      'text-indigo-400 bg-indigo-500/10 border-indigo-500/30',
  product:   'text-blue-400   bg-blue-500/10   border-blue-500/30',
  broll:     'text-[#777]     bg-[#1a1a1a]     border-[#2a2a2a]',
  cta:       'text-amber-400  bg-amber-500/10  border-amber-500/30',
  voiceover: 'text-green-400  bg-green-500/10  border-green-500/30',
  reference: 'text-purple-400 bg-purple-500/10 border-purple-500/30',
};

const SEGMENT_COLOR: Record<string, string> = {
  Hook:    'text-indigo-400',
  Product: 'text-blue-400',
  CTA:     'text-amber-400',
};

const SEGMENT_DOT: Record<string, string> = {
  Hook:    'bg-indigo-400',
  Product: 'bg-blue-400',
  CTA:     'bg-amber-400',
};

// ── Shot card ────────────────────────────────────────────────────────────────

const ShotCard: React.FC<{ asset: VideoAsset; isAnalyzingNow: boolean }> = ({
  asset,
  isAnalyzingNow,
}) => {
  const thumb = asset.frames?.[0]; // first extracted frame (base64)
  const colorCls = CATEGORY_COLOR[asset.category] || CATEGORY_COLOR.broll;

  return (
    <div className="flex gap-2 py-2.5 border-b border-[#181818] last:border-0">
      {/* Thumbnail */}
      <div className="w-[52px] h-[36px] rounded flex-shrink-0 overflow-hidden bg-[#111] border border-[#2a2a2a] flex items-center justify-center">
        {thumb ? (
          <img src={thumb} alt="" className="w-full h-full object-cover" />
        ) : (
          <Film size={12} className="text-[#333]" />
        )}
      </div>

      {/* Info */}
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5 flex-wrap mb-0.5">
          <span className="text-[10px] font-mono text-[#ccc] truncate max-w-[110px]">
            {asset.name}
          </span>
          <span className={`text-[8px] font-mono uppercase px-1 py-0.5 rounded border ${colorCls}`}>
            {asset.category}
          </span>
          {asset.isTalkingHead && (
            <span className="text-[8px] font-mono uppercase px-1 py-0.5 rounded border text-indigo-300 bg-indigo-500/10 border-indigo-500/20">
              TH
            </span>
          )}
        </div>

        {isAnalyzingNow ? (
          <div className="flex items-center gap-1 mt-0.5">
            <Loader2 size={8} className="text-indigo-400 animate-spin flex-shrink-0" />
            <span className="text-[9px] font-mono text-indigo-400">Analyzing…</span>
          </div>
        ) : asset.analysis ? (
          <p className="text-[9px] font-mono text-[#555] leading-relaxed line-clamp-2">
            {asset.analysis}
          </p>
        ) : (
          <span className="text-[9px] font-mono text-[#333]">Not analyzed</span>
        )}
      </div>

      {/* Analyzed indicator */}
      <div className="flex-shrink-0 pt-0.5">
        {asset.analysis && !isAnalyzingNow ? (
          <Check size={9} className="text-green-500" />
        ) : null}
      </div>
    </div>
  );
};

// ── Main component ────────────────────────────────────────────────────────────

const VisionPanel: React.FC<VisionPanelProps> = ({
  assets,
  alignmentResult,
  sequence,
  generationStep,
  isAnalyzing,
}) => {
  const footageAssets = assets.filter((a) => a.category !== 'voiceover' && a.category !== 'reference');
  const voiceoverAsset = assets.find((a) => a.category === 'voiceover');
  const analyzedCount = footageAssets.filter((a) => a.analysis).length;
  const isAnalyzingStep = generationStep === 'analyzing' || isAnalyzing;

  // Which asset is currently being analyzed (first one without analysis during analyzing step)
  const analyzingAssetId = isAnalyzingStep
    ? footageAssets.find((a) => !a.analysis)?.id ?? null
    : null;

  return (
    <div className="flex flex-col flex-1 overflow-y-auto overflow-x-hidden">

      {/* ── SHOT ANALYSIS ─────────────────────────────────────────── */}
      <div className="px-3 pt-3">
        <div className="flex items-center justify-between mb-2">
          <span className="text-[10px] font-mono uppercase tracking-widest text-[#555]">
            Shot Analysis
          </span>
          <span className="text-[9px] font-mono text-[#444]">
            {analyzedCount} / {footageAssets.length} analyzed
          </span>
        </div>

        {footageAssets.length === 0 ? (
          <div className="rounded-lg border border-[#1e1e1e] bg-[#0a0a0a] px-3 py-4 text-center">
            <Film size={14} className="text-[#333] mx-auto mb-1" />
            <span className="text-[9px] font-mono text-[#333]">No footage uploaded yet</span>
          </div>
        ) : (
          <div className="rounded-lg border border-[#1e1e1e] bg-[#0a0a0a] px-3 divide-y divide-[#181818]">
            {footageAssets.map((asset) => (
              <ShotCard
                key={asset.id}
                asset={asset}
                isAnalyzingNow={analyzingAssetId === asset.id}
              />
            ))}
          </div>
        )}

        {/* Voiceover row */}
        {voiceoverAsset && (
          <div className="mt-2 rounded-lg border border-green-500/20 bg-green-500/5 px-3 py-2 flex items-center gap-2">
            <Mic size={10} className="text-green-400 flex-shrink-0" />
            <span className="text-[10px] font-mono text-green-400 truncate flex-1">
              {voiceoverAsset.name}
            </span>
            <span className="text-[9px] font-mono text-green-500/60">
              {voiceoverAsset.duration.toFixed(1)}s
            </span>
            {alignmentResult ? (
              <Check size={9} className="text-green-400 flex-shrink-0" />
            ) : generationStep === 'aligning' ? (
              <Loader2 size={9} className="text-green-400 animate-spin flex-shrink-0" />
            ) : null}
          </div>
        )}
      </div>

      {/* ── VOICE TIMESTAMPS ──────────────────────────────────────── */}
      <div className="px-3 pt-4">
        <div className="flex items-center justify-between mb-2">
          <span className="text-[10px] font-mono uppercase tracking-widest text-[#555]">
            Voice Timestamps
          </span>
          {generationStep === 'aligning' ? (
            <div className="flex items-center gap-1">
              <Loader2 size={8} className="text-indigo-400 animate-spin" />
              <span className="text-[9px] font-mono text-indigo-400">Aligning…</span>
            </div>
          ) : alignmentResult ? (
            <span className="flex items-center gap-1 text-[9px] font-mono text-green-400">
              <span className="w-1.5 h-1.5 rounded-full bg-green-400 inline-block" />
              Aligned
            </span>
          ) : (
            <span className="text-[9px] font-mono text-[#333]">No alignment yet</span>
          )}
        </div>

        {alignmentResult?.segments?.length ? (
          <div className="rounded-lg border border-[#1e1e1e] bg-[#0a0a0a] divide-y divide-[#181818]">
            {alignmentResult.segments.map((seg) => {
              const colorCls = SEGMENT_COLOR[seg.label] || 'text-[#777]';
              const dotCls   = SEGMENT_DOT[seg.label]  || 'bg-[#555]';
              // Show up to 18 words then "…+N more"
              const words    = seg.words;
              const shown    = words.slice(0, 18);
              const extra    = words.length - shown.length;

              return (
                <div key={seg.label} className="px-3 py-2.5">
                  {/* Segment header */}
                  <div className="flex items-center justify-between mb-1.5">
                    <div className="flex items-center gap-2">
                      <span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${dotCls}`} />
                      <span className={`text-[10px] font-mono uppercase tracking-wider ${colorCls}`}>
                        {seg.label}
                      </span>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-[9px] font-mono text-[#444]">{words.length}w</span>
                      <span className="text-[9px] font-mono text-[#555]">
                        {seg.startTime.toFixed(2)}s – {seg.endTime.toFixed(2)}s
                      </span>
                    </div>
                  </div>

                  {/* Word pills */}
                  {shown.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {shown.map((w, i) => (
                        <span
                          key={i}
                          className="text-[8px] font-mono px-1 py-0.5 rounded bg-[#151515] border border-[#222] text-[#555]"
                          title={`${w.start.toFixed(2)}s – ${w.end.toFixed(2)}s`}
                        >
                          {w.word}
                        </span>
                      ))}
                      {extra > 0 && (
                        <span className="text-[8px] font-mono text-[#444] self-center">
                          +{extra} more
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="rounded-lg border border-[#1e1e1e] bg-[#0a0a0a] px-3 py-4 text-center">
            <Mic size={14} className="text-[#333] mx-auto mb-1" />
            <span className="text-[9px] font-mono text-[#333]">
              {voiceoverAsset
                ? 'Hit Generate to timestamp the voiceover'
                : 'Upload a voiceover to enable timestamping'}
            </span>
          </div>
        )}
      </div>

      {/* ── EDL MAP ────────────────────────────────────────────────── */}
      <div className="px-3 pt-4 pb-3">
        <div className="flex items-center justify-between mb-2">
          <span className="text-[10px] font-mono uppercase tracking-widest text-[#555]">
            EDL Map
          </span>
          {generationStep === 'generating' ? (
            <div className="flex items-center gap-1">
              <Loader2 size={8} className="text-indigo-400 animate-spin" />
              <span className="text-[9px] font-mono text-indigo-400">Stitching…</span>
            </div>
          ) : sequence ? (
            <span className="text-[9px] font-mono text-[#444]">
              {sequence.clips.length} clips · {sequence.totalDuration.toFixed(1)}s
            </span>
          ) : null}
        </div>

        {sequence ? (
          <div className="rounded-lg border border-[#1e1e1e] bg-[#0a0a0a] divide-y divide-[#181818]">
            {sequence.clips.map((clip) => {
              const asset = assets.find((a) => a.id === clip.assetId);
              const clipDur = (clip.endTime - clip.startTime) / (clip.playbackRate || 1);
              const colorCls = SEGMENT_COLOR[clip.segmentLabel ?? ''] || 'text-[#555]';
              const dotCls   = SEGMENT_DOT[clip.segmentLabel ?? '']  || 'bg-[#444]';

              return (
                <div key={clip.id} className="flex items-center gap-2 px-3 py-1.5">
                  {/* Timeline position */}
                  <span className="text-[9px] font-mono text-[#333] w-8 flex-shrink-0 text-right">
                    {(clip.globalStart ?? 0).toFixed(1)}s
                  </span>

                  {/* Segment dot */}
                  <span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${dotCls}`} />

                  {/* Asset name */}
                  <span className="text-[9px] font-mono text-[#888] truncate flex-1">
                    {asset?.name ?? clip.assetId}
                  </span>

                  {/* Duration */}
                  <span className="text-[9px] font-mono text-[#555] flex-shrink-0">
                    {clipDur.toFixed(1)}s
                  </span>

                  {/* Segment label */}
                  {clip.segmentLabel && (
                    <span className={`text-[8px] font-mono uppercase flex-shrink-0 ${colorCls}`}>
                      {clip.segmentLabel}
                    </span>
                  )}

                  {/* B-roll fallback warning */}
                  {clip.isBrollFallback && (
                    <AlertTriangle size={9} className="text-amber-500 flex-shrink-0" />
                  )}

                  {/* Playback rate badge */}
                  {clip.playbackRate !== 1 && (
                    <span className="text-[8px] font-mono text-blue-400 flex-shrink-0">
                      {clip.playbackRate.toFixed(2)}x
                    </span>
                  )}
                </div>
              );
            })}

            {/* Footer summary */}
            <div className="px-3 py-2 flex items-center justify-between bg-[#070707]">
              <span className="text-[9px] font-mono text-[#333]">Total</span>
              <span className="text-[9px] font-mono text-[#555]">
                {sequence.totalDuration.toFixed(2)}s
              </span>
            </div>
          </div>
        ) : (
          <div className="rounded-lg border border-[#1e1e1e] bg-[#0a0a0a] px-3 py-4 text-center">
            <Film size={14} className="text-[#333] mx-auto mb-1" />
            <span className="text-[9px] font-mono text-[#333]">
              Generate a sequence to see the EDL map
            </span>
          </div>
        )}
      </div>
    </div>
  );
};

export default VisionPanel;
