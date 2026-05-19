import { AlertTriangle } from 'lucide-react';
import type { EditClip, VideoAsset } from '../types';

interface ClipInspectorProps {
  clip: EditClip | null;
  asset: VideoAsset | null;
  onUpdate: (clip: EditClip) => void;
}

const CATEGORY_COLORS: Record<string, string> = {
  hook: '#6366f1',
  product: '#3b82f6',
  broll: '#22c55e',
  reference: '#f59e0b',
  voiceover: '#ec4899',
  cta: '#f97316',
};

const ClipInspector: React.FC<ClipInspectorProps> = ({ clip, asset, onUpdate }) => {
  if (!clip || !asset) {
    return (
      <div className="border-t border-[#1a1a1a] px-3 py-4">
        <span className="text-[10px] font-mono uppercase tracking-widest text-[#333]">
          No Clip Selected
        </span>
      </div>
    );
  }

  const color = CATEGORY_COLORS[asset.category] || '#555';

  const handleUpdate = (updates: Partial<EditClip>) => {
    onUpdate({ ...clip, ...updates });
  };

  return (
    <div className="border-t border-[#1a1a1a] bg-[#0d0d0d]">
      {/* Header */}
      <div className="px-3 py-2 border-b border-[#1a1a1a] flex items-center justify-between">
        <span className="text-[10px] font-mono uppercase tracking-widest text-[#555]">
          Clip Inspector
        </span>
        {clip.segmentLabel && (
          <span
            className="text-[9px] font-mono uppercase px-2 py-0.5 rounded"
            style={{
              backgroundColor: `${color}22`,
              color: `${color}cc`,
              border: `1px solid ${color}33`,
            }}
          >
            {clip.segmentLabel}
          </span>
        )}
      </div>

      <div className="px-3 py-2 space-y-3">
        {/* Asset name + category */}
        <div>
          <div className="text-[11px] text-white font-medium truncate">{asset.name}</div>
          <div
            className="text-[9px] font-mono uppercase mt-0.5"
            style={{ color: `${color}aa` }}
          >
            {asset.category}
          </div>
        </div>

        {/* Broll fallback warning */}
        {clip.isBrollFallback && (
          <div className="flex items-center gap-2 px-2 py-1.5 rounded bg-amber-500/10 border border-amber-500/20">
            <AlertTriangle size={10} className="text-amber-400 flex-shrink-0" />
            <span className="text-[9px] font-mono text-amber-400">B-Roll Fallback</span>
          </div>
        )}

        {/* In / Out times */}
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-[9px] font-mono uppercase text-[#444] mb-1">In (s)</label>
            <input
              type="number"
              value={clip.startTime}
              step={0.1}
              min={0}
              max={clip.endTime}
              onChange={(e) => handleUpdate({ startTime: parseFloat(e.target.value) || 0 })}
              className="w-full bg-[#111] border border-[#2a2a2a] rounded px-2 py-1 text-[11px] font-mono text-[#ccc] outline-none focus:border-indigo-500/50"
            />
          </div>
          <div>
            <label className="block text-[9px] font-mono uppercase text-[#444] mb-1">Out (s)</label>
            <input
              type="number"
              value={clip.endTime}
              step={0.1}
              min={clip.startTime}
              onChange={(e) => handleUpdate({ endTime: parseFloat(e.target.value) || 0 })}
              className="w-full bg-[#111] border border-[#2a2a2a] rounded px-2 py-1 text-[11px] font-mono text-[#ccc] outline-none focus:border-indigo-500/50"
            />
          </div>
        </div>

        {/* Playback rate */}
        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-[9px] font-mono uppercase text-[#444]">Playback Rate</label>
            <span className="text-[10px] font-mono text-[#666]">{clip.playbackRate.toFixed(1)}x</span>
          </div>
          <input
            type="range"
            min={0.5}
            max={3.0}
            step={0.1}
            value={clip.playbackRate}
            onChange={(e) => handleUpdate({ playbackRate: parseFloat(e.target.value) })}
            className="w-full h-1 accent-indigo-500"
          />
          <div className="flex justify-between text-[8px] font-mono text-[#333] mt-0.5">
            <span>0.5x</span>
            <span>1.0x</span>
            <span>3.0x</span>
          </div>
        </div>

        {/* Mute toggle */}
        <div className="flex items-center justify-between">
          <label className="text-[9px] font-mono uppercase text-[#444]">Mute Audio</label>
          <button
            onClick={() => handleUpdate({ muteAudio: !clip.muteAudio })}
            className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${
              clip.muteAudio ? 'bg-red-500/60' : 'bg-[#2a2a2a]'
            }`}
          >
            <span
              className={`inline-block h-3 w-3 transform rounded-full bg-white transition-transform ${
                clip.muteAudio ? 'translate-x-3.5' : 'translate-x-0.5'
              }`}
            />
          </button>
        </div>
      </div>
    </div>
  );
};

export default ClipInspector;
