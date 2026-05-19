import { useState, useEffect, useRef } from 'react';
import { Wand2, Loader2, Check } from 'lucide-react';
import type { ProcessVoiceoverOptions } from '../services/audioProcessor';

interface VoiceoverProcessorProps {
  isProcessing: boolean;
  processingMessage: string;
  onProcess: (options: ProcessVoiceoverOptions) => void;
}

const VoiceoverProcessor: React.FC<VoiceoverProcessorProps> = ({
  isProcessing,
  processingMessage,
  onProcess,
}) => {
  const [removeGaps,     setRemoveGaps]     = useState(true);
  const [speed,          setSpeed]          = useState(1.10);
  const [pitchSemitones, setPitchSemitones] = useState(-1);
  const [applied,        setApplied]        = useState(false);
  const prevProcessing = useRef(false);

  useEffect(() => {
    if (prevProcessing.current && !isProcessing && processingMessage === 'done') {
      setApplied(true);
    }
    prevProcessing.current = isProcessing;
  }, [isProcessing, processingMessage]);

  const handleProcess = () => {
    setApplied(false);
    onProcess({ removeGaps, speed, pitchSemitones });
  };

  return (
    <div className="mx-3 mt-3 mb-1 rounded-lg border border-[#1e1e1e] bg-[#0d0d0d] overflow-hidden">
      <div className="flex items-center gap-2 px-3 py-2 border-b border-[#1a1a1a]">
        <Wand2 size={10} className="text-violet-400" />
        <span className="text-[10px] font-mono uppercase tracking-widest text-violet-400">VO Cleaner</span>
        <span className="ml-auto text-[9px] font-mono text-[#333]">Premiere-style</span>
      </div>

      <div className="px-3 py-2 space-y-3">
        {/* Remove gaps */}
        <label className="flex items-center justify-between cursor-pointer select-none">
          <span className="text-[10px] font-mono text-[#777]">Remove silences</span>
          <button
            type="button"
            onClick={() => setRemoveGaps((v) => !v)}
            className={`w-8 h-4 rounded-full transition-colors relative flex-shrink-0
              ${removeGaps ? 'bg-violet-600' : 'bg-[#2a2a2a]'}`}
          >
            <span
              className={`absolute top-0.5 w-3 h-3 rounded-full bg-white transition-transform
                ${removeGaps ? 'translate-x-4' : 'translate-x-0.5'}`}
            />
          </button>
        </label>

        {/* Speed */}
        <div>
          <div className="flex items-center justify-between mb-1">
            <span className="text-[10px] font-mono text-[#777]">Speed</span>
            <span className="text-[10px] font-mono text-violet-300">{speed.toFixed(2)}x</span>
          </div>
          <input
            type="range"
            min="1.00"
            max="1.50"
            step="0.01"
            value={speed}
            onChange={(e) => setSpeed(parseFloat(e.target.value))}
            className="w-full h-1 accent-violet-500"
          />
          <div className="flex justify-between mt-0.5">
            <span className="text-[8px] font-mono text-[#333]">1.00x</span>
            <span className="text-[8px] font-mono text-[#333]">1.50x</span>
          </div>
        </div>

        {/* Pitch correction */}
        <div>
          <div className="flex items-center justify-between mb-1">
            <span className="text-[10px] font-mono text-[#777]">Pitch shift</span>
            <span className="text-[10px] font-mono text-violet-300">{pitchSemitones > 0 ? '+' : ''}{pitchSemitones} st</span>
          </div>
          <input
            type="range"
            min="-4"
            max="0"
            step="0.5"
            value={pitchSemitones}
            onChange={(e) => setPitchSemitones(parseFloat(e.target.value))}
            className="w-full h-1 accent-violet-500"
          />
          <div className="flex justify-between mt-0.5">
            <span className="text-[8px] font-mono text-[#333]">−4 st</span>
            <span className="text-[8px] font-mono text-[#333]">0 st</span>
          </div>
        </div>

        {/* Tip */}
        <p className="text-[8px] font-mono text-[#333] leading-relaxed">
          Speed up + pitch down → natural-sounding fast VO (like Premiere pitch shifter)
        </p>

        {/* Progress message */}
        {isProcessing && processingMessage && (
          <div className="text-[9px] font-mono text-[#555] truncate">{processingMessage}</div>
        )}

        {/* Apply button */}
        <button
          onClick={handleProcess}
          disabled={isProcessing}
          className="w-full flex items-center justify-center gap-2 py-2 rounded-md font-mono text-[10px] uppercase tracking-widest transition-all disabled:opacity-40 disabled:cursor-not-allowed
            bg-violet-600/20 hover:bg-violet-600/30 border border-violet-600/40 text-violet-300"
        >
          {isProcessing ? (
            <><Loader2 size={10} className="animate-spin" /> Processing…</>
          ) : applied ? (
            <><Check size={10} /> Applied — regenerate to re-align</>
          ) : (
            <><Wand2 size={10} /> Process VO</>
          )}
        </button>
      </div>
    </div>
  );
};

export default VoiceoverProcessor;
