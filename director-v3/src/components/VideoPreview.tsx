import { useEffect, useMemo, useRef } from 'react';
import type { RefObject } from 'react';
import {
  Camera, Play, Pause, SkipBack, SkipForward,
} from 'lucide-react';
import type { EditSequence, VideoAsset, EditClip, OverlayClip, Caption, CaptionStyle } from '../types';

interface VideoPreviewProps {
  sequence: EditSequence | null;
  assets: VideoAsset[];
  currentTime: number;
  isPlaying: boolean;
  onPlayPause: () => void;
  onSeek: (time: number) => void;
  onTimeUpdate: (time: number) => void;
  videoRef: RefObject<HTMLVideoElement | null>;
  captions?: Caption[];
  captionStyle?: CaptionStyle;
}

const formatTimecode = (s: number) =>
  [Math.floor(s / 3600), Math.floor((s % 3600) / 60), Math.floor(s % 60)]
    .map((v) => String(v).padStart(2, '0')).join(':');

const clipDuration = (clip: EditClip) =>
  (clip.endTime - clip.startTime) / (clip.playbackRate || 1);

const toLocalTime = (globalT: number, clip: EditClip) =>
  clip.startTime + (globalT - (clip.globalStart ?? 0)) * (clip.playbackRate || 1);

function clampToAsset(pos: number, assetDur: number): number {
  if (assetDur <= 0) return Math.max(0, pos);
  return Math.max(0, Math.min(pos, Math.max(0, assetDur - 0.05)));
}

const isImageAsset = (asset: VideoAsset) => asset.file.type.startsWith('image/');

const VideoPreview: React.FC<VideoPreviewProps> = ({
  sequence,
  assets,
  currentTime,
  isPlaying,
  onPlayPause,
  onSeek,
  onTimeUpdate,
  videoRef,
  captions = [],
  captionStyle,
}) => {
  const voiceoverRef = useRef<HTMLAudioElement>(null);
  const totalDuration = sequence?.totalDuration || 0;

  const voiceoverAsset = sequence?.voiceoverAssetId
    ? assets.find((a) => a.id === sequence.voiceoverAssetId) ?? null
    : null;
  const voiceoverOffset = sequence?.voiceoverOffset ?? 0;

  const orderedClips = useMemo(() => (
    [...(sequence?.clips ?? [])].sort((a, b) => (a.globalStart ?? 0) - (b.globalStart ?? 0))
  ), [sequence?.clips]);

  const activeClip = orderedClips.find((clip) => {
    const start = clip.globalStart ?? 0;
    const end = start + clipDuration(clip);
    return currentTime >= start && currentTime < end;
  }) ?? null;

  const activeAsset = activeClip
    ? assets.find((a) => a.id === activeClip.assetId) ?? null
    : null;

  const activeOverlays = (sequence?.overlayClips ?? []).filter((clip) =>
    currentTime >= clip.globalStart && currentTime < clip.globalStart + clip.duration,
  );

  const activeCaption = captions.find((caption) =>
    currentTime >= caption.startTime && currentTime < caption.endTime,
  );

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !activeClip || !activeAsset || isImageAsset(activeAsset)) return;

    const localTime = clampToAsset(toLocalTime(currentTime, activeClip), activeAsset.duration);
    if (Math.abs(video.currentTime - localTime) > 0.12) video.currentTime = localTime;
    video.playbackRate = activeClip.playbackRate || 1;

    if (isPlaying) {
      video.play().catch(() => {});
    } else {
      video.pause();
    }
  }, [activeAsset, activeClip, currentTime, isPlaying, videoRef]);

  useEffect(() => {
    const audio = voiceoverRef.current;
    if (!audio || !voiceoverAsset) return;

    const localTime = currentTime - voiceoverOffset;
    const shouldPlay = isPlaying && localTime >= 0 && localTime <= voiceoverAsset.duration;
    if (localTime >= 0 && Math.abs(audio.currentTime - localTime) > 0.12) {
      audio.currentTime = clampToAsset(localTime, voiceoverAsset.duration);
    }

    if (shouldPlay) {
      audio.play().catch(() => {});
    } else {
      audio.pause();
    }
  }, [currentTime, isPlaying, voiceoverAsset, voiceoverOffset]);

  const seekBy = (delta: number) => {
    onSeek(Math.max(0, Math.min(totalDuration, currentTime + delta)));
  };

  const progress = totalDuration > 0 ? (currentTime / totalDuration) * 100 : 0;

  return (
    <section className="flex-1 min-h-0 bg-[#050505] border-b border-[#1a1a1a] flex flex-col items-center justify-center px-4 py-3">
      <div className="relative h-full max-h-full w-full flex items-center justify-center">
        <div className="relative h-full max-h-full bg-black overflow-hidden shadow-2xl" style={{ aspectRatio: '9/16' }}>
          {activeClip && activeAsset ? (
            isImageAsset(activeAsset) ? (
              <img
                src={activeAsset.url}
                alt=""
                className="absolute inset-0 w-full h-full object-contain bg-black"
              />
            ) : (
              <video
                key={activeClip.id}
                ref={videoRef}
                src={activeAsset.url}
                muted={activeClip.muteAudio !== false}
                playsInline
                className="absolute inset-0 w-full h-full object-contain bg-black"
                onTimeUpdate={(e) => {
                  const local = e.currentTarget.currentTime;
                  const global = (activeClip.globalStart ?? 0)
                    + ((local - activeClip.startTime) / (activeClip.playbackRate || 1));
                  onTimeUpdate(Math.max(0, Math.min(totalDuration, global)));
                }}
              />
            )
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-[#333]">
              <Camera size={38} />
              <span className="text-[10px] font-mono uppercase tracking-widest">No clip at playhead</span>
            </div>
          )}

          {activeOverlays.map((overlay) => (
            <OverlayPreview key={overlay.id} overlay={overlay} assets={assets} />
          ))}

          {activeCaption && captionStyle && (
            <div
              className="absolute left-0 right-0 flex justify-center px-[5%] pointer-events-none"
              style={{
                top: `${captionStyle.captionY}%`,
                transform: 'translateY(-50%)',
              }}
            >
              <span
                style={{
                  fontFamily: `"${captionStyle.fontFamily}", Helvetica, Arial, sans-serif`,
                  fontSize: `${captionStyle.fontSize}px`,
                  fontWeight: captionStyle.bold ? 700 : 400,
                  fontStyle: captionStyle.italic ? 'italic' : 'normal',
                  color: captionStyle.color,
                  WebkitTextStroke: captionStyle.strokeEnabled
                    ? `${captionStyle.strokeWidth}px ${captionStyle.strokeColor}`
                    : '0 transparent',
                  paintOrder: 'stroke fill',
                  textShadow: captionStyle.shadowEnabled
                    ? `${captionStyle.shadowOffsetX}px ${captionStyle.shadowOffsetY}px ${captionStyle.shadowBlur}px ${captionStyle.shadowColor}`
                    : 'none',
                  background: captionStyle.bgEnabled ? captionStyle.bgColor : 'transparent',
                  padding: captionStyle.bgEnabled ? `${captionStyle.bgPadding * 0.5}px ${captionStyle.bgPadding}px` : 0,
                  borderRadius: captionStyle.bgEnabled ? 6 : 0,
                  lineHeight: 1.15,
                  textAlign: 'center',
                  maxWidth: '92%',
                }}
              >
                {activeCaption.text}
              </span>
            </div>
          )}
        </div>
      </div>

      {voiceoverAsset && <audio ref={voiceoverRef} src={voiceoverAsset.url} preload="auto" />}

      <div className="w-full max-w-xl flex-shrink-0 pt-3">
        <div className="h-1 rounded bg-[#1a1a1a] overflow-hidden cursor-pointer" onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const pct = (e.clientX - rect.left) / rect.width;
          onSeek(Math.max(0, Math.min(totalDuration, pct * totalDuration)));
        }}>
          <div className="h-full bg-indigo-500" style={{ width: `${progress}%` }} />
        </div>
        <div className="flex items-center justify-center gap-3 mt-2">
          <button onClick={() => seekBy(-1)} className="p-1.5 text-[#555] hover:text-white">
            <SkipBack size={15} />
          </button>
          <button
            onClick={onPlayPause}
            className="w-8 h-8 rounded-full bg-white text-black flex items-center justify-center hover:bg-indigo-100"
          >
            {isPlaying ? <Pause size={15} /> : <Play size={15} className="ml-0.5" />}
          </button>
          <button onClick={() => seekBy(1)} className="p-1.5 text-[#555] hover:text-white">
            <SkipForward size={15} />
          </button>
        </div>
        <div className="mt-1 text-center text-[10px] font-mono text-[#555]">
          {formatTimecode(currentTime)} / {formatTimecode(totalDuration)}
        </div>
      </div>
    </section>
  );
};

const OverlayPreview: React.FC<{ overlay: OverlayClip; assets: VideoAsset[] }> = ({ overlay, assets }) => {
  const asset = assets.find((a) => a.id === overlay.assetId);
  if (!asset) return null;

  const className = `absolute inset-0 w-full h-full object-contain pointer-events-none ${
    overlay.popEffect ? 'animate-[overlayPop_260ms_ease-out]' : ''
  }`;

  if (isImageAsset(asset)) {
    return <img src={asset.url} alt="" className={className} />;
  }
  return <video src={asset.url} muted playsInline autoPlay loop className={className} />;
};

export default VideoPreview;
