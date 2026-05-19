export type AssetCategory = 'hook' | 'product' | 'broll' | 'reference' | 'voiceover' | 'cta' | 'question' | 'cushion' | 'scorecard';
export type SegmentLabel = 'Hook' | 'Product' | 'CTA';

export interface AlignedWord {
  word: string;
  start: number;
  end: number;
}

export interface AlignedSegment {
  label: SegmentLabel;
  startTime: number;
  endTime: number;
  words: AlignedWord[];
  assetCategory: AssetCategory;
}

export interface ForceAlignmentResult {
  audioAssetId: string;
  scriptHash: string;
  alignedWords: AlignedWord[];
  segments: AlignedSegment[];
  alignedAt: number;
  isLocked: boolean;
}

export interface VideoAsset {
  id: string;
  name: string;
  url: string;
  file: File;
  category: AssetCategory;
  duration: number;
  analysis?: string;
  frames?: string[];
  transcript?: string;
  isTalkingHead?: boolean;
}

export interface EditClip {
  id: string;
  assetId: string;
  startTime: number;
  endTime: number;
  playbackRate: number;
  order: number;
  muteAudio?: boolean;
  segmentLabel?: SegmentLabel;
  isBrollFallback?: boolean;
  globalStart?: number;
}

export interface OverlayClip {
  id: string;
  assetId: string;      // references a question / scorecard overlay asset
  globalStart: number;  // seconds from timeline start
  duration: number;     // seconds visible
  popEffect?: boolean;  // scale-bounce animation on first frame
}

export interface EditSequence {
  clips: EditClip[];
  totalDuration: number;
  voiceoverAssetId?: string;
  voiceoverOffset?: number;
  alignmentResult?: ForceAlignmentResult;
  overlayClips?: OverlayClip[];
}

export interface Caption {
  id: string;
  text: string;
  startTime: number;
  endTime: number;
}

export interface CaptionStyle {
  fontFamily: string;
  fontSize: number;
  color: string;
  bold: boolean;
  italic: boolean;
  strokeEnabled: boolean;
  strokeWidth: number;
  strokeColor: string;
  shadowEnabled: boolean;
  shadowBlur: number;
  shadowColor: string;
  shadowOffsetX: number;
  shadowOffsetY: number;
  bgEnabled: boolean;
  bgColor: string;
  bgPadding: number;
  captionY: number; // 0 = top, 100 = bottom (% of frame height)
}

export const defaultCaptionStyle: CaptionStyle = {
  fontFamily: 'Helvetica Neue',
  fontSize: 30,
  color: '#ffffff',
  bold: true,
  italic: false,
  strokeEnabled: true,
  strokeWidth: 4,
  strokeColor: '#000000',
  shadowEnabled: false,
  shadowBlur: 6,
  shadowColor: '#000000',
  shadowOffsetX: 1,
  shadowOffsetY: 1,
  bgEnabled: false,
  bgColor: 'rgba(0,0,0,0.65)',
  bgPadding: 10,
  captionY: 82,
};

export type AlignmentStatus = 'none' | 'aligning' | 'aligned';
