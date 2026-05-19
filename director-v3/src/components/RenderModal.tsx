import { useEffect, useRef } from 'react';
import { Loader2, Check, AlertTriangle, Download, X, Film, Zap, Mic, DollarSign } from 'lucide-react';
import type { RenderProgress, RenderPhase } from '../services/ffmpegRender';
import type { CostSummary } from '../services/costTracker';

interface RenderModalProps {
  progress: RenderProgress;
  onClose: () => void;
  downloadBlob: Blob | null;
  downloadBlobCushion?: Blob | null;
  costSummary?: CostSummary | null;
}

const PHASES: { key: RenderPhase; label: string }[] = [
  { key: 'loading',  label: 'Load FFmpeg WASM'   },
  { key: 'trimming', label: 'Trim & encode clips' },
  { key: 'concat',   label: 'Concatenate'         },
  { key: 'overlay',  label: 'Composite overlays'  },
  { key: 'captions', label: 'Burn captions'        },
  { key: 'audio',    label: 'Mix voiceover'        },
  { key: 'done',     label: 'Done'                 },
];

const PHASE_ORDER: RenderPhase[] = ['loading', 'trimming', 'concat', 'overlay', 'captions', 'audio', 'done'];

function phaseIndex(p: RenderPhase): number {
  const normalized = p === 'writing' ? 'trimming' : p;
  return PHASE_ORDER.indexOf(normalized as RenderPhase);
}

const formatBytes = (bytes: number): string => {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const fmt$ = (n: number): string => {
  if (n < 0.000001) return '$0.000000';
  if (n < 0.001)    return `$${n.toFixed(6)}`;
  if (n < 0.01)     return `$${n.toFixed(5)}`;
  return `$${n.toFixed(4)}`;
};

const fmtTokens = (n: number): string => n.toLocaleString();

// ── Cost breakdown component ─────────────────────────────────────────────────

const CostReport: React.FC<{ summary: CostSummary }> = ({ summary }) => {
  const { gemini, elevenLabs, grandTotalUsd } = summary;
  const hasEL = elevenLabs.calls > 0;

  return (
    <div className="mx-5 mb-4 rounded-lg border border-amber-500/20 bg-amber-500/5 overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-amber-500/15">
        <div className="flex items-center gap-2">
          <DollarSign size={11} className="text-amber-400" />
          <span className="text-[10px] font-mono uppercase tracking-widest text-amber-300">
            API Cost Report
          </span>
        </div>
        <div className="flex items-center gap-1.5 px-2 py-0.5 rounded bg-amber-400/15 border border-amber-400/30">
          <span className="text-[9px] font-mono text-amber-300">TOTAL</span>
          <span className="text-[13px] font-mono font-bold text-amber-300">{fmt$(grandTotalUsd)}</span>
        </div>
      </div>

      {/* Gemini section */}
      {gemini.calls > 0 && (
        <div className="px-3 py-2 border-b border-[#1a1a1a]">
          <div className="flex items-center gap-1.5 mb-2">
            <Zap size={9} className="text-indigo-400" />
            <span className="text-[9px] font-mono uppercase tracking-widest text-indigo-400">
              Gemini  ·  {gemini.calls} call{gemini.calls !== 1 ? 's' : ''}
            </span>
            <span className="ml-auto text-[10px] font-mono text-indigo-300 font-semibold">
              {fmt$(gemini.totalCostUsd)}
            </span>
          </div>

          {/* Frame analysis row */}
          {gemini.byPurpose['frame-analysis'].calls > 0 && (
            <div className="mb-1.5">
              <div className="flex justify-between items-center mb-0.5">
                <span className="text-[8px] font-mono text-[#555] uppercase tracking-wider">
                  Frame Analysis ({gemini.byPurpose['frame-analysis'].calls} calls)
                </span>
                <span className="text-[9px] font-mono text-[#777]">
                  {fmt$(gemini.byPurpose['frame-analysis'].costUsd)}
                </span>
              </div>
              <div className="flex gap-3 pl-2">
                <span className="text-[8px] font-mono text-[#444]">
                  in: <span className="text-[#666]">{fmtTokens(gemini.byPurpose['frame-analysis'].inputTokens)} tok</span>
                </span>
                <span className="text-[8px] font-mono text-[#444]">
                  out: <span className="text-[#666]">{fmtTokens(gemini.byPurpose['frame-analysis'].outputTokens)} tok</span>
                </span>
              </div>
            </div>
          )}

          {/* EDL generation row */}
          {gemini.byPurpose['edl-generation'].calls > 0 && (
            <div>
              <div className="flex justify-between items-center mb-0.5">
                <span className="text-[8px] font-mono text-[#555] uppercase tracking-wider">
                  EDL Generation ({gemini.byPurpose['edl-generation'].calls} call{gemini.byPurpose['edl-generation'].calls !== 1 ? 's' : ''})
                </span>
                <span className="text-[9px] font-mono text-[#777]">
                  {fmt$(gemini.byPurpose['edl-generation'].costUsd)}
                </span>
              </div>
              <div className="flex gap-3 pl-2">
                <span className="text-[8px] font-mono text-[#444]">
                  in: <span className="text-[#666]">{fmtTokens(gemini.byPurpose['edl-generation'].inputTokens)} tok</span>
                </span>
                <span className="text-[9px] font-mono text-[#444]">
                  out: <span className="text-[#666]">{fmtTokens(gemini.byPurpose['edl-generation'].outputTokens)} tok</span>
                </span>
              </div>
            </div>
          )}

          {/* Token totals */}
          <div className="mt-2 pt-1.5 border-t border-[#1a1a1a] flex gap-4">
            <span className="text-[8px] font-mono text-[#444]">
              total in: <span className="text-[#666]">{fmtTokens(gemini.totalInputTokens)}</span>
            </span>
            <span className="text-[8px] font-mono text-[#444]">
              total out: <span className="text-[#666]">{fmtTokens(gemini.totalOutputTokens)}</span>
            </span>
            <span className="text-[8px] font-mono text-[#444] ml-auto">
              sum: <span className="text-[#666]">{fmtTokens(gemini.totalInputTokens + gemini.totalOutputTokens)}</span>
            </span>
          </div>
        </div>
      )}

      {/* ElevenLabs section */}
      {hasEL && (
        <div className="px-3 py-2 border-b border-[#1a1a1a]">
          <div className="flex items-center gap-1.5 mb-2">
            <Mic size={9} className="text-green-400" />
            <span className="text-[9px] font-mono uppercase tracking-widest text-green-400">
              ElevenLabs  ·  {elevenLabs.calls} call{elevenLabs.calls !== 1 ? 's' : ''}
            </span>
            <span className="ml-auto text-[10px] font-mono text-green-300 font-semibold">
              ~{fmt$(elevenLabs.estimatedCostUsd)}
            </span>
          </div>
          <div className="flex gap-4 pl-2">
            <span className="text-[8px] font-mono text-[#444]">
              audio: <span className="text-[#666]">{elevenLabs.totalAudioSeconds.toFixed(1)}s</span>
            </span>
            <span className="text-[8px] font-mono text-[#444]">
              chars: <span className="text-[#666]">{fmtTokens(elevenLabs.totalCharacters)}</span>
            </span>
          </div>
          <div className="mt-1.5 pl-2">
            <span className="text-[7px] font-mono text-[#333] italic">
              est. $0.001/s — ElevenLabs alignment pricing not publicly documented
            </span>
          </div>
        </div>
      )}

      {/* Grand total row */}
      <div className="px-3 py-2 flex items-center justify-between">
        <span className="text-[9px] font-mono uppercase tracking-widest text-[#555]">
          Grand Total
        </span>
        <span className="text-[14px] font-mono font-bold text-amber-300">
          {fmt$(grandTotalUsd)}
        </span>
      </div>

      {/* Pricing footnote */}
      <div className="px-3 pb-2">
        <span className="text-[7px] font-mono text-[#333] leading-relaxed block">
          Gemini: $0.10/1M in · $0.40/1M out (2.0-flash) · $1.25/$5.00 per 1M (1.5-pro) · ai.google.dev/pricing
        </span>
      </div>
    </div>
  );
};

// ── Main modal ────────────────────────────────────────────────────────────────

const RenderModal: React.FC<RenderModalProps> = ({ progress, onClose, downloadBlob, downloadBlobCushion, costSummary }) => {
  const isDone  = progress.phase === 'done'  && progress.percent === 100;
  const isError = progress.phase === 'error';
  const currentPhaseIdx = phaseIndex(progress.phase);
  const downloadLinkRef = useRef<HTMLAnchorElement>(null);

  // Auto-trigger download when blob is ready (standard export only)
  useEffect(() => {
    if (downloadBlob && !downloadBlobCushion && isDone && downloadLinkRef.current) {
      downloadLinkRef.current.click();
    }
  }, [downloadBlob, downloadBlobCushion, isDone]);

  const handleManualDownload = () => {
    if (!downloadBlob) return;
    const url = URL.createObjectURL(downloadBlob);
    const a   = document.createElement('a');
    a.href     = url;
    a.download = 'director-v3-export.mp4';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70">
      <div className="w-[460px] max-h-[90vh] rounded-xl border border-[#2a2a2a] bg-[#0d0d0d] shadow-2xl overflow-y-auto">

        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#1a1a1a] sticky top-0 bg-[#0d0d0d] z-10">
          <div className="flex items-center gap-2">
            <Film size={14} className="text-indigo-400" />
            <span className="text-[11px] font-mono uppercase tracking-widest text-white">
              Rendering MP4
            </span>
          </div>
          {(isDone || isError) && (
            <button
              onClick={onClose}
              className="p-1 rounded hover:bg-[#1a1a1a] text-[#555] hover:text-white transition-colors"
            >
              <X size={13} />
            </button>
          )}
        </div>

        {/* Progress bar */}
        <div className="px-5 pt-4">
          <div className="h-1.5 w-full rounded-full bg-[#1a1a1a] overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                isError ? 'bg-red-500' : isDone ? 'bg-green-500' : 'bg-indigo-500'
              }`}
              style={{ width: `${progress.percent}%` }}
            />
          </div>
          <div className="flex justify-between mt-1">
            <span className="text-[9px] font-mono text-[#555]">{progress.percent}%</span>
            {downloadBlob && isDone && (
              <span className="text-[9px] font-mono text-[#555]">
                {formatBytes(downloadBlob.size)}
              </span>
            )}
          </div>
        </div>

        {/* Current message */}
        <div className="px-5 pt-3 pb-2">
          <div className="flex items-center gap-2">
            {isError ? (
              <AlertTriangle size={12} className="text-red-400 flex-shrink-0" />
            ) : isDone ? (
              <Check size={12} className="text-green-400 flex-shrink-0" />
            ) : (
              <Loader2 size={12} className="text-indigo-400 animate-spin flex-shrink-0" />
            )}
            <span className={`text-[11px] font-mono truncate ${
              isError ? 'text-red-400' : isDone ? 'text-green-400' : 'text-[#aaa]'
            }`}>
              {progress.message}
            </span>
          </div>
          {progress.clipIndex !== undefined && progress.clipTotal !== undefined && (
            <div className="mt-1.5 ml-5">
              <div className="h-0.5 bg-[#1a1a1a] rounded-full overflow-hidden">
                <div
                  className="h-full bg-indigo-500/50 transition-all duration-200"
                  style={{ width: `${((progress.clipIndex + 1) / progress.clipTotal) * 100}%` }}
                />
              </div>
              <span className="text-[8px] font-mono text-[#444] mt-0.5 block">
                Clip {progress.clipIndex + 1} of {progress.clipTotal}
              </span>
            </div>
          )}
        </div>

        {/* Phase checklist */}
        <div className="mx-5 mt-1 mb-4 rounded-lg border border-[#1a1a1a] bg-[#080808] divide-y divide-[#141414]">
          {PHASES.map((phase, i) => {
            const done    = currentPhaseIdx > i || isDone;
            const active  = currentPhaseIdx === i && !isDone && !isError;
            const pending = currentPhaseIdx < i && !isDone;

            return (
              <div key={phase.key} className="flex items-center gap-3 px-3 py-2">
                <div className={`w-4 h-4 rounded-full flex items-center justify-center flex-shrink-0 ${
                  done   ? 'bg-green-500/20 border border-green-500/50' :
                  active ? 'bg-indigo-500/20 border border-indigo-500 animate-pulse' :
                           'bg-[#111] border border-[#222]'
                }`}>
                  {done   && <Check    size={8} className="text-green-400" />}
                  {active && <Loader2  size={8} className="text-indigo-400 animate-spin" />}
                  {pending && <span className="text-[7px] font-mono text-[#333]">{i + 1}</span>}
                </div>
                <span className={`text-[10px] font-mono uppercase tracking-wider ${
                  done   ? 'text-green-400' :
                  active ? 'text-indigo-300' :
                           'text-[#333]'
                }`}>
                  {phase.label}
                </span>
              </div>
            );
          })}
        </div>

        {/* Cost report — shown on successful completion */}
        {isDone && costSummary && costSummary.gemini.calls > 0 && (
          <CostReport summary={costSummary} />
        )}

        {/* Footer */}
        <div className="px-5 pb-5 flex flex-col gap-2">
          {isDone && (downloadBlob || downloadBlobCushion) ? (
            <>
              {/* Hidden auto-download anchor for standard export */}
              {downloadBlob && (
                <a
                  ref={downloadLinkRef}
                  href={URL.createObjectURL(downloadBlob)}
                  download="director-v3-export.mp4"
                  className="hidden"
                />
              )}
              {downloadBlob && (
                <button
                  onClick={handleManualDownload}
                  className="flex items-center justify-center gap-2 w-full py-3 rounded-lg bg-green-600 hover:bg-green-500 text-white font-mono text-[12px] uppercase tracking-widest transition-colors"
                >
                  <Download size={14} />
                  Download MP4
                </button>
              )}
              {downloadBlobCushion && (
                <button
                  onClick={() => {
                    const url = URL.createObjectURL(downloadBlobCushion);
                    const a = document.createElement('a');
                    a.href = url; a.download = 'director-v3-export-overlays.mp4'; a.click();
                    URL.revokeObjectURL(url);
                  }}
                  className="flex items-center justify-center gap-2 w-full py-3 rounded-lg bg-violet-700 hover:bg-violet-600 text-white font-mono text-[12px] uppercase tracking-widest transition-colors"
                >
                  <Download size={14} />
                  {downloadBlob ? 'Download MP4 + Cushion' : 'Download MP4 (Cushion)'}
                </button>
              )}
            </>
          ) : isError ? (
            <div className="rounded-lg border border-red-500/20 bg-red-500/5 px-3 py-2">
              <p className="text-[10px] font-mono text-red-400 leading-relaxed">
                {progress.error}
              </p>
              <button
                onClick={onClose}
                className="mt-2 text-[9px] font-mono text-[#555] hover:text-white transition-colors"
              >
                Close
              </button>
            </div>
          ) : (
            <p className="text-[9px] font-mono text-[#333] text-center">
              Rendering in browser — do not close this tab
            </p>
          )}
        </div>
      </div>
    </div>
  );
};

export default RenderModal;
