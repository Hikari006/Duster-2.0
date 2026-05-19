import { Zap, Settings, Download, Film, Loader2, Layers } from 'lucide-react';
import type { AlignmentStatus } from '../types';

interface TopBarProps {
  alignmentStatus: AlignmentStatus;
  assetCount: number;
  clipCount: number;
  onSettings: () => void;
  onExportMp4: () => void;
  onExportMp4Cushion?: () => void;
  onExportPremiere: () => void;
  hasCushion?: boolean;
  isRendering?: boolean;
}

const AlignmentPill: React.FC<{ status: AlignmentStatus }> = ({ status }) => {
  if (status === 'none') {
    return (
      <div className="flex items-center gap-2 px-3 py-1 rounded-full border border-[#333] bg-[#111]">
        <span className="w-2 h-2 rounded-full bg-[#444]" />
        <span className="text-[10px] font-mono uppercase text-[#666] tracking-widest">
          No Alignment
        </span>
      </div>
    );
  }
  if (status === 'aligning') {
    return (
      <div className="flex items-center gap-2 px-3 py-1 rounded-full border border-indigo-500/40 bg-indigo-500/10 animate-pulse">
        <span className="w-2 h-2 rounded-full bg-indigo-400" />
        <span className="text-[10px] font-mono uppercase text-indigo-300 tracking-widest">
          Aligning...
        </span>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-2 px-3 py-1 rounded-full border border-green-500/40 bg-green-500/10">
      <span className="w-2 h-2 rounded-full bg-green-400" />
      <span className="text-[10px] font-mono uppercase text-green-300 tracking-widest">
        Aligned
      </span>
    </div>
  );
};

const TopBar: React.FC<TopBarProps> = ({
  alignmentStatus,
  assetCount,
  clipCount,
  onSettings,
  onExportMp4,
  onExportMp4Cushion = () => {},
  onExportPremiere,
  hasCushion = false,
  isRendering = false,
}) => {
  return (
    <div className="flex-shrink-0 border-b border-[#222]">
      {/* Main bar */}
      <div className="flex items-center justify-between px-4 h-12 bg-[#111]">
        {/* Left: Logo */}
        <div className="flex items-center gap-2">
          <Zap size={16} className="text-indigo-400" />
          <span className="font-bold text-white text-sm tracking-wide">DIRECTOR</span>
          <span className="text-[10px] font-mono text-[#555] ml-1">V3.1</span>
        </div>

        {/* Center: Alignment status */}
        <AlignmentPill status={alignmentStatus} />

        {/* Right: Actions */}
        <div className="flex items-center gap-2">
          <button
            onClick={onSettings}
            className="p-2 rounded text-[#555] hover:text-white hover:bg-[#1a1a1a] transition-colors"
            title="Settings"
          >
            <Settings size={15} />
          </button>
          <button
            onClick={onExportMp4}
            disabled={isRendering}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 disabled:cursor-not-allowed text-white text-xs font-medium transition-colors"
          >
            {isRendering
              ? <Loader2 size={12} className="animate-spin" />
              : <Download size={12} />
            }
            {isRendering ? 'RENDERING…' : 'EXPORT MP4'}
          </button>
          {hasCushion && (
            <button
              onClick={onExportMp4Cushion}
              disabled={isRendering}
              title="Export with question and scorecard overlays"
              className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-violet-700 hover:bg-violet-600 disabled:opacity-60 disabled:cursor-not-allowed text-white text-xs font-medium transition-colors"
            >
              <Layers size={12} />
              + OVERLAYS
            </button>
          )}
          <button
            onClick={onExportPremiere}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#1a1a1a] hover:bg-[#222] border border-[#333] text-[#aaa] hover:text-white text-xs font-medium transition-colors"
          >
            <Film size={12} />
            PREMIERE
          </button>
        </div>
      </div>

      {/* Status bar */}
      <div className="flex items-center justify-between px-4 h-7 bg-[#0d0d0d] border-t border-[#1a1a1a]">
        <div className="flex items-center gap-4">
          <span className="text-[10px] font-mono text-[#444]">
            <span className="text-green-500 mr-1">●</span>
            Vision: gemini-2.0-flash
          </span>
          <span className="text-[10px] font-mono text-[#444]">
            <span className="text-blue-500 mr-1">●</span>
            EDL: gemini-1.5-pro
          </span>
        </div>
        <div className="flex items-center gap-3 text-[10px] font-mono text-[#444]">
          <span>{assetCount} Assets Loaded</span>
          <span className="text-[#333]">•</span>
          <span>{clipCount} Clips in Timeline</span>
        </div>
      </div>
    </div>
  );
};

export default TopBar;
