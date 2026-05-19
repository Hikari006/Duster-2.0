import { useCallback, useState } from 'react';
import { Check, Loader2, Trash2, Wand2, Zap } from 'lucide-react';
import type { Caption, CaptionStyle, ForceAlignmentResult, OverlayClip } from '../types';
import VoiceoverProcessor from './VoiceoverProcessor';
import type { ProcessVoiceoverOptions } from '../services/audioProcessor';

interface EditPanelProps {
  captions: Caption[];
  captionStyle: CaptionStyle;
  alignmentResult: ForceAlignmentResult | null;
  onGenerateCaptions: () => void;
  isGeneratingCaptions?: boolean;
  captionGenMessage?: string;
  onUpdateCaption: (id: string, text: string) => void;
  onDeleteCaptions: (ids: string[]) => void;
  onStyleChange: (style: CaptionStyle) => void;
  hasVoiceover: boolean;
  isProcessingVoiceover: boolean;
  processingVoMessage: string;
  onProcessVoiceover: (options: ProcessVoiceoverOptions) => void;
  selectedOverlayClip?: OverlayClip | null;
  onToggleOverlayPop?: (id: string, enabled: boolean) => void;
}

const FONT_FAMILIES = [
  'Helvetica Neue',
  'Helvetica',
  'Arial',
  'Inter',
  'Montserrat',
  'Roboto',
  'Oswald',
  'Bebas Neue',
  'Impact',
];

const formatTime = (s: number) => {
  const m = Math.floor(s / 60);
  const sec = (s % 60).toFixed(1);
  return `${m}:${sec.padStart(4, '0')}`;
};

export default function EditPanel({
  captions,
  captionStyle,
  alignmentResult,
  onGenerateCaptions,
  isGeneratingCaptions = false,
  captionGenMessage = '',
  onUpdateCaption,
  onDeleteCaptions,
  onStyleChange,
  hasVoiceover,
  isProcessingVoiceover,
  processingVoMessage,
  onProcessVoiceover,
  selectedOverlayClip,
  onToggleOverlayPop,
}: EditPanelProps) {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const updateStyle = useCallback((patch: Partial<CaptionStyle>) => {
    onStyleChange({ ...captionStyle, ...patch });
  }, [captionStyle, onStyleChange]);

  const toggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleSelectAll = useCallback(() => {
    setSelectedIds(selectedIds.size === captions.length
      ? new Set()
      : new Set(captions.map((c) => c.id)));
  }, [captions, selectedIds]);

  const handleDeleteSelected = useCallback(() => {
    onDeleteCaptions(Array.from(selectedIds));
    setSelectedIds(new Set());
  }, [onDeleteCaptions, selectedIds]);

  return (
    <div className="flex flex-col flex-1 min-h-0 overflow-y-auto overflow-x-hidden">
      <section className="border-b border-[#1a1a1a]">
        <div className="px-3 py-2 flex items-center justify-between">
          <span className="text-[10px] font-mono uppercase tracking-widest text-[#555]">
            Captions
          </span>
          <span className="text-[9px] font-mono text-[#333]">
            {captions.length}
          </span>
        </div>

        <div className="px-3 pb-2 flex items-center gap-2">
          <button
            onClick={onGenerateCaptions}
            disabled={isGeneratingCaptions}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded text-white text-[10px]
              font-mono uppercase tracking-widest transition-colors
              ${isGeneratingCaptions
                ? 'bg-indigo-800 cursor-not-allowed opacity-70'
                : 'bg-indigo-600 hover:bg-indigo-500'}`}
          >
            {isGeneratingCaptions
              ? <Loader2 size={11} className="animate-spin" />
              : <Wand2 size={11} />}
            {isGeneratingCaptions ? 'Aligning...' : 'Auto-generate'}
          </button>
          <span className="text-[9px] font-mono text-[#444] truncate">
            {isGeneratingCaptions
              ? captionGenMessage || 'reading voiceover...'
              : alignmentResult ? 'word-level sync' : 'from voiceover'}
          </span>
        </div>

        {captions.length > 0 && (
          <div className="px-3 pb-2 flex items-center gap-2">
            <button
              onClick={toggleSelectAll}
              className="px-2 py-1 rounded bg-[#151515] hover:bg-[#1d1d1d] border border-[#242424] text-[9px] font-mono uppercase tracking-widest text-[#666]"
            >
              {selectedIds.size === captions.length ? 'Clear' : 'Select all'}
            </button>
            <button
              onClick={handleDeleteSelected}
              disabled={selectedIds.size === 0}
              className="flex items-center gap-1 px-2 py-1 rounded bg-red-500/10 hover:bg-red-500/15 border border-red-500/20 text-[9px] font-mono uppercase tracking-widest text-red-400 disabled:opacity-40"
            >
              <Trash2 size={10} />
              Delete
            </button>
          </div>
        )}

        <div className="px-2 pb-2 space-y-1 max-h-56 overflow-y-auto">
          {captions.length === 0 ? (
            <div className="px-2 py-6 text-center text-[10px] font-mono text-[#333]">
              Generate captions from the hook audio and voiceover.
            </div>
          ) : captions.map((caption) => (
            <div
              key={caption.id}
              className="rounded border border-[#1f1f1f] bg-[#101010] p-2"
            >
              <div className="flex items-center gap-2 mb-1.5">
                <button
                  onClick={() => toggleSelect(caption.id)}
                  className={`w-3.5 h-3.5 rounded border flex items-center justify-center
                    ${selectedIds.has(caption.id)
                      ? 'bg-indigo-500 border-indigo-400 text-white'
                      : 'border-[#333] text-transparent'}`}
                >
                  <Check size={9} />
                </button>
                <span className="text-[9px] font-mono text-[#444]">
                  {formatTime(caption.startTime)} - {formatTime(caption.endTime)}
                </span>
              </div>
              <textarea
                value={caption.text}
                onChange={(e) => onUpdateCaption(caption.id, e.target.value)}
                className="w-full resize-none bg-[#0b0b0b] border border-[#222] rounded px-2 py-1.5 text-[11px] text-[#ddd] outline-none focus:border-indigo-500/50"
                rows={2}
              />
            </div>
          ))}
        </div>
      </section>

      <section className="border-b border-[#1a1a1a] px-3 py-3 space-y-3">
        <span className="block text-[10px] font-mono uppercase tracking-widest text-[#555]">
          Caption Style
        </span>

        <label className="block">
          <span className="block text-[9px] font-mono uppercase text-[#444] mb-1">Font</span>
          <select
            value={captionStyle.fontFamily}
            onChange={(e) => updateStyle({ fontFamily: e.target.value })}
            className="w-full bg-[#101010] border border-[#242424] rounded px-2 py-1.5 text-[11px] text-[#ccc] outline-none"
          >
            {FONT_FAMILIES.map((font) => <option key={font} value={font}>{font}</option>)}
          </select>
        </label>

        <div className="grid grid-cols-2 gap-2">
          <label>
            <span className="block text-[9px] font-mono uppercase text-[#444] mb-1">Size</span>
            <input
              type="number"
              value={captionStyle.fontSize}
              min={12}
              max={96}
              onChange={(e) => updateStyle({ fontSize: Number(e.target.value) || 30 })}
              className="w-full bg-[#101010] border border-[#242424] rounded px-2 py-1.5 text-[11px] text-[#ccc] outline-none"
            />
          </label>
          <label>
            <span className="block text-[9px] font-mono uppercase text-[#444] mb-1">Y Pos</span>
            <input
              type="number"
              value={captionStyle.captionY}
              min={0}
              max={100}
              onChange={(e) => updateStyle({ captionY: Number(e.target.value) || 82 })}
              className="w-full bg-[#101010] border border-[#242424] rounded px-2 py-1.5 text-[11px] text-[#ccc] outline-none"
            />
          </label>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <label>
            <span className="block text-[9px] font-mono uppercase text-[#444] mb-1">Text</span>
            <input
              type="color"
              value={captionStyle.color}
              onChange={(e) => updateStyle({ color: e.target.value })}
              className="w-full h-8 bg-[#101010] border border-[#242424] rounded"
            />
          </label>
          <label>
            <span className="block text-[9px] font-mono uppercase text-[#444] mb-1">Stroke</span>
            <input
              type="color"
              value={captionStyle.strokeColor}
              onChange={(e) => updateStyle({ strokeColor: e.target.value })}
              className="w-full h-8 bg-[#101010] border border-[#242424] rounded"
            />
          </label>
          <label>
            <span className="block text-[9px] font-mono uppercase text-[#444] mb-1">Width</span>
            <input
              type="number"
              value={captionStyle.strokeWidth}
              min={0}
              max={12}
              onChange={(e) => updateStyle({ strokeWidth: Number(e.target.value) || 0 })}
              className="w-full bg-[#101010] border border-[#242424] rounded px-2 py-1.5 text-[11px] text-[#ccc] outline-none"
            />
          </label>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <Toggle label="Bold" active={captionStyle.bold} onClick={() => updateStyle({ bold: !captionStyle.bold })} />
          <Toggle label="Italic" active={captionStyle.italic} onClick={() => updateStyle({ italic: !captionStyle.italic })} />
          <Toggle label="Stroke" active={captionStyle.strokeEnabled} onClick={() => updateStyle({ strokeEnabled: !captionStyle.strokeEnabled })} />
          <Toggle label="Background" active={captionStyle.bgEnabled} onClick={() => updateStyle({ bgEnabled: !captionStyle.bgEnabled })} />
        </div>
      </section>

      {selectedOverlayClip && onToggleOverlayPop && (
        <section className="border-b border-[#1a1a1a] px-3 py-3">
          <span className="block text-[10px] font-mono uppercase tracking-widest text-[#555] mb-2">
            Overlay
          </span>
          <button
            onClick={() => onToggleOverlayPop(selectedOverlayClip.id, !selectedOverlayClip.popEffect)}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded text-[10px] font-mono uppercase tracking-widest
              ${selectedOverlayClip.popEffect
                ? 'bg-violet-500/20 text-violet-300 border border-violet-500/30'
                : 'bg-[#151515] text-[#666] border border-[#242424]'}`}
          >
            <Zap size={11} />
            Pop effect
          </button>
        </section>
      )}

      <section className="px-3 py-3">
        {!hasVoiceover && (
          <div className="mb-2 px-2 py-1.5 rounded bg-amber-500/10 border border-amber-500/20 text-[9px] font-mono text-amber-400">
            Upload a voiceover to use the VO cleaner.
          </div>
        )}
        <VoiceoverProcessor
          isProcessing={isProcessingVoiceover}
          processingMessage={processingVoMessage}
          onProcess={onProcessVoiceover}
        />
      </section>
    </div>
  );
}

function Toggle({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={`px-2 py-1.5 rounded border text-[9px] font-mono uppercase tracking-widest transition-colors
        ${active
          ? 'bg-indigo-500/15 border-indigo-500/30 text-indigo-300'
          : 'bg-[#101010] border-[#242424] text-[#555] hover:text-[#888]'}`}
    >
      {label}
    </button>
  );
}
