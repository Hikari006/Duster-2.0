import { useState } from 'react';
import { useDropzone } from 'react-dropzone';
import { Folder, ScanLine, Plus, X, ChevronDown, ChevronRight, Mic, Video } from 'lucide-react';
import type { VideoAsset, AssetCategory } from '../types';

interface MediaLibraryProps {
  assets: VideoAsset[];
  onAddAssets: (files: File[], category: AssetCategory) => void;
  onDeleteAsset: (id: string) => void;
  onAnalyzeAll: () => void;
  isAnalyzing: boolean;
  onAddToTimeline?: (assetId: string) => void;
}

const CATEGORIES: { key: AssetCategory; label: string; accept: Record<string, string[]> }[] = [
  { key: 'hook',      label: 'HOOK (VIDEO / AUDIO)',  accept: { 'video/*': [], 'audio/*': [] } },
  { key: 'product',   label: 'PRODUCT SHOTS',         accept: { 'video/*': [] } },
  { key: 'broll',     label: 'MISC / B-ROLL',         accept: { 'video/*': [] } },
  { key: 'reference', label: 'REFERENCE VIDEO',       accept: { 'video/*': [] } },
  { key: 'voiceover', label: 'VOICEOVER AUDIO',       accept: { 'audio/*': [] } },
  { key: 'question',  label: 'QUESTION FRAME (HOOK)',  accept: { 'video/*': [], 'image/*': [] } },
  { key: 'scorecard', label: 'SCORECARD FRAME (HOOK)', accept: { 'video/*': [], 'image/*': [] } },
  { key: 'cta',       label: 'CTA (END)',               accept: { 'video/*': [], 'audio/*': [] } },
];

// Categories whose assets can be placed on the VIDEO track in the timeline
const VIDEO_TRACK_CATEGORIES: AssetCategory[] = ['hook', 'product', 'broll', 'reference', 'cta'];

const TAG_STYLE: React.CSSProperties = {
  fontSize: 7, fontFamily: 'monospace', borderRadius: 3,
  padding: '1px 4px', letterSpacing: '0.05em', flexShrink: 0,
  border: '1px solid', whiteSpace: 'nowrap',
};

function AssetTags({ asset }: { asset: VideoAsset }) {
  if (asset.category === 'voiceover') {
    return <span style={{ ...TAG_STYLE, backgroundColor: '#ec489920', color: '#ec4899', borderColor: '#ec489940' }}>VO</span>;
  }
  if (asset.category === 'hook') {
    if (asset.isTalkingHead === true) {
      return <span title="Talking-head confirmed — hook audio will be included" style={{ ...TAG_STYLE, backgroundColor: '#22c55e20', color: '#22c55e', borderColor: '#22c55e40' }}>TH</span>;
    }
    if (asset.isTalkingHead === false) {
      return <span title="Visual-only hook — no speech detected" style={{ ...TAG_STYLE, backgroundColor: '#6b728020', color: '#9ca3af', borderColor: '#6b728040' }}>VIS</span>;
    }
    // isTalkingHead is undefined — not yet determined
    return <span title="Not yet analyzed — click Analyze All" style={{ ...TAG_STYLE, backgroundColor: '#f59e0b20', color: '#f59e0b', borderColor: '#f59e0b40' }}>?</span>;
  }
  return null;
}

const CategorySection: React.FC<{
  category: (typeof CATEGORIES)[number];
  assets: VideoAsset[];
  onAddAssets: (files: File[], category: AssetCategory) => void;
  onDeleteAsset: (id: string) => void;
  onAddToTimeline?: (assetId: string) => void;
}> = ({ category, assets, onAddAssets, onDeleteAsset, onAddToTimeline }) => {
  const [open, setOpen] = useState(true);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    accept: category.accept,
    onDrop: (files) => onAddAssets(files, category.key),
    noClick: false,
  });

  const formatDuration = (s: number) => {
    if (!isFinite(s) || s <= 0) return '--:--';
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return `${m}:${sec.toString().padStart(2, '0')}`;
  };

  return (
    <div className="border-b border-[#1a1a1a]">
      <button
        className="flex items-center justify-between w-full px-3 py-2 hover:bg-[#161616] transition-colors"
        onClick={() => setOpen((v) => !v)}
      >
        <div className="flex items-center gap-2">
          {open ? (
            <ChevronDown size={10} className="text-[#555]" />
          ) : (
            <ChevronRight size={10} className="text-[#555]" />
          )}
          <span className="text-[10px] font-mono uppercase tracking-widest text-[#777]">
            {category.label}
          </span>
        </div>
        {assets.length > 0 && (
          <span className="text-[9px] font-mono bg-[#222] text-[#555] px-1.5 py-0.5 rounded">
            {assets.length}
          </span>
        )}
      </button>

      {open && (
        <div className="px-2 pb-2 space-y-1">
          {/* Asset list */}
          {assets.map((asset) => (
            <div
              key={asset.id}
              className="flex items-center gap-2 px-2 py-1.5 rounded bg-[#0f0f0f] border border-[#1e1e1e] group hover:border-[#2a2a2a] transition-colors"
            >
              <div className="w-8 h-6 rounded bg-[#1a1a1a] flex items-center justify-center flex-shrink-0 overflow-hidden">
                {asset.frames && asset.frames[0] ? (
                  <img src={asset.frames[0]} alt="" className="w-full h-full object-cover" />
                ) : asset.category === 'voiceover' ? (
                  <Mic size={10} className="text-[#555]" />
                ) : (
                  <Video size={10} className="text-[#555]" />
                )}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1 min-w-0">
                  <span className="text-[10px] text-[#ccc] truncate">{asset.name}</span>
                  <AssetTags asset={asset} />
                </div>
                <div className="text-[9px] font-mono text-[#444]">{formatDuration(asset.duration)}</div>
              </div>
              {onAddToTimeline && VIDEO_TRACK_CATEGORIES.includes(asset.category) && (
                <button
                  onClick={() => onAddToTimeline(asset.id)}
                  title="Add to timeline"
                  className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-indigo-900/40 text-[#555] hover:text-indigo-400 transition-all"
                >
                  <Plus size={10} />
                </button>
              )}
              <button
                onClick={() => onDeleteAsset(asset.id)}
                className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-red-900/30 text-[#555] hover:text-red-400 transition-all"
              >
                <X size={10} />
              </button>
            </div>
          ))}

          {/* Dropzone */}
          <div
            {...getRootProps()}
            className={`flex items-center justify-center gap-1.5 p-2 rounded border border-dashed cursor-pointer transition-colors
              ${isDragActive ? 'border-indigo-500 bg-indigo-500/5' : 'border-[#2a2a2a] hover:border-[#3a3a3a] hover:bg-[#0f0f0f]'}`}
          >
            <input {...getInputProps()} />
            <Plus size={10} className="text-[#444]" />
            <span className="text-[10px] font-mono text-[#444] uppercase">Add Asset</span>
          </div>
        </div>
      )}
    </div>
  );
};

const MediaLibrary: React.FC<MediaLibraryProps> = ({
  assets,
  onAddAssets,
  onDeleteAsset,
  onAnalyzeAll,
  isAnalyzing,
  onAddToTimeline,
}) => {
  const getAssetsForCategory = (cat: AssetCategory) =>
    assets.filter((a) => a.category === cat);

  return (
    <div className="w-[260px] flex-shrink-0 border-r border-[#222] bg-[#0d0d0d] flex flex-col overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2.5 border-b border-[#1a1a1a]">
        <span className="text-[10px] font-mono uppercase tracking-widest text-[#666]">
          Media Library
        </span>
        <button className="p-1 rounded hover:bg-[#1a1a1a] text-[#444] hover:text-[#888] transition-colors">
          <Folder size={12} />
        </button>
      </div>

      {/* Analyze All button */}
      <div className="px-2 py-2 border-b border-[#1a1a1a]">
        <button
          onClick={onAnalyzeAll}
          disabled={isAnalyzing || assets.length === 0}
          className="flex items-center justify-center gap-2 w-full py-1.5 rounded bg-[#161616] hover:bg-[#1e1e1e] border border-[#2a2a2a] hover:border-[#333] text-[10px] font-mono uppercase tracking-widest text-[#666] hover:text-[#aaa] disabled:opacity-40 disabled:cursor-not-allowed transition-all"
        >
          <ScanLine size={11} className={isAnalyzing ? 'animate-spin' : ''} />
          {isAnalyzing ? 'Analyzing...' : 'Analyze All'}
        </button>
      </div>

      {/* Category sections */}
      <div className="flex-1 overflow-y-auto">
        {CATEGORIES.map((cat) => (
          <CategorySection
            key={cat.key}
            category={cat}
            assets={getAssetsForCategory(cat.key)}
            onAddAssets={onAddAssets}
            onDeleteAsset={onDeleteAsset}
            onAddToTimeline={onAddToTimeline}
          />
        ))}
      </div>
    </div>
  );
};

export default MediaLibrary;
