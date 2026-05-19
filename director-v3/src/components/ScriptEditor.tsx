import { Lock, Mic, RotateCcw } from 'lucide-react';
import type { AlignmentStatus, ForceAlignmentResult } from '../types';

interface ScriptEditorProps {
  script: string;
  onChange: (script: string) => void;
  alignmentStatus: AlignmentStatus;
  onAlign: () => void;
  hasVoiceover: boolean;
  alignmentResult: ForceAlignmentResult | null;
  onResetAlignment: () => void;
}

const ScriptEditor: React.FC<ScriptEditorProps> = ({
  script,
  onChange,
  alignmentStatus,
  onAlign,
  hasVoiceover,
  alignmentResult,
  onResetAlignment,
}) => {
  const isLocked = alignmentStatus === 'aligned' && alignmentResult?.isLocked;
  const charCount = script.length;

  // Compute word counts per segment
  const getSegmentWordCounts = () => {
    if (!alignmentResult) return null;
    return alignmentResult.segments.map((seg) => ({
      label: seg.label,
      wordCount: seg.words.length,
      duration: (seg.endTime - seg.startTime).toFixed(1),
    }));
  };

  const segmentStats = getSegmentWordCounts();

  // Render colored script lines
  const renderHighlightedScript = () => {
    const lines = script.split('\n');
    return lines.map((line, i) => {
      let labelClass = 'text-[#ccc]';
      if (/^Hook\s*:/i.test(line)) {
        labelClass = 'text-indigo-400';
      } else if (/^Product\s*:/i.test(line)) {
        labelClass = 'text-blue-400';
      } else if (/^CTA\s*:/i.test(line)) {
        labelClass = 'text-amber-400';
      }
      return (
        <div key={i} className={`${labelClass} leading-relaxed`}>
          {line || ' '}
        </div>
      );
    });
  };

  return (
    <div className="flex flex-col flex-1 overflow-hidden">
      <div className="px-3 py-2 border-b border-[#1a1a1a]">
        <span className="text-[10px] font-mono uppercase tracking-widest text-[#555]">
          Script Editor
        </span>
      </div>

      {/* Script textarea / highlighted overlay */}
      <div className="relative flex-1 mx-3 mt-3 min-h-0">
        {isLocked ? (
          <div className="relative h-full">
            <div className="absolute inset-0 bg-[#0d0d0d] border border-[#2a2a2a] rounded-lg p-3 overflow-y-auto font-mono text-[12px] leading-relaxed">
              {renderHighlightedScript()}
            </div>
            <div className="absolute top-2 right-2">
              <Lock size={12} className="text-green-400" />
            </div>
          </div>
        ) : (
          <textarea
            value={script}
            onChange={(e) => onChange(e.target.value)}
            placeholder={`Hook: [intro text]\nProduct: [product description]\nCTA: [call to action]`}
            className="w-full h-full resize-none bg-[#0d0d0d] border border-[#222] hover:border-[#2a2a2a] focus:border-indigo-500/50 rounded-lg p-3 font-mono text-[12px] text-[#ccc] placeholder-[#333] outline-none transition-colors leading-relaxed"
            spellCheck={false}
            style={{ minHeight: 120 }}
          />
        )}
      </div>

      {/* Char count */}
      <div className="px-3 py-1">
        <span className="text-[9px] font-mono text-[#444]">{charCount} characters</span>
      </div>

      {/* Segment stats after alignment */}
      {segmentStats && (
        <div className="mx-3 mb-2 rounded-lg border border-[#1e1e1e] bg-[#0d0d0d] divide-y divide-[#1a1a1a]">
          {segmentStats.map((s) => (
            <div key={s.label} className="flex items-center justify-between px-3 py-1.5">
              <span
                className={`text-[10px] font-mono uppercase
                  ${s.label === 'Hook' ? 'text-indigo-400' : ''}
                  ${s.label === 'Product' ? 'text-blue-400' : ''}
                  ${s.label === 'CTA' ? 'text-amber-400' : ''}
                `}
              >
                {s.label}
              </span>
              <div className="flex items-center gap-3">
                <span className="text-[10px] font-mono text-[#555]">{s.wordCount} words</span>
                <span className="text-[10px] font-mono text-[#444]">{s.duration}s</span>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Action buttons */}
      <div className="px-3 pb-3 flex flex-col gap-2">
        <button
          onClick={onAlign}
          disabled={!hasVoiceover || alignmentStatus === 'aligning' || isLocked}
          className="flex items-center justify-center gap-2 w-full py-2 rounded-lg bg-[#161616] hover:bg-[#1e1e1e] border border-[#2a2a2a] hover:border-indigo-500/30 text-[11px] font-mono uppercase tracking-widest text-[#777] hover:text-indigo-300 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
        >
          <Mic size={12} />
          {alignmentStatus === 'aligning'
            ? 'Aligning...'
            : isLocked
            ? 'Voiceover Aligned'
            : 'Align Voiceover'}
        </button>

        {isLocked && (
          <button
            onClick={onResetAlignment}
            className="flex items-center justify-center gap-2 w-full py-1.5 rounded-lg hover:bg-[#161616] border border-[#1a1a1a] hover:border-red-500/30 text-[10px] font-mono uppercase tracking-widest text-[#444] hover:text-red-400 transition-all"
          >
            <RotateCcw size={10} />
            Reset Alignment
          </button>
        )}
      </div>
    </div>
  );
};

export default ScriptEditor;
