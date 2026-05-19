import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import VisionPanel from '../../components/VisionPanel';
import type { VideoAsset, ForceAlignmentResult, EditSequence } from '../../types';

const baseProps = {
  assets: [] as VideoAsset[],
  alignmentResult: null as ForceAlignmentResult | null,
  sequence: null as EditSequence | null,
  generationStep: 'idle' as const,
  isAnalyzing: false,
};

const makeAsset = (overrides: Partial<VideoAsset>): VideoAsset => ({
  id: 'a1',
  name: 'clip',
  url: '',
  file: new File([], 'clip.mp4'),
  category: 'hook',
  duration: 5,
  ...overrides,
});

describe('VisionPanel', () => {
  it('renders Shot Analysis heading', () => {
    render(<VisionPanel {...baseProps} />);
    expect(screen.getByText('Shot Analysis')).toBeInTheDocument();
  });

  it('renders Voice Timestamps heading', () => {
    render(<VisionPanel {...baseProps} />);
    expect(screen.getByText('Voice Timestamps')).toBeInTheDocument();
  });

  it('renders EDL Map heading', () => {
    render(<VisionPanel {...baseProps} />);
    expect(screen.getByText('EDL Map')).toBeInTheDocument();
  });

  it('shows footage asset names', () => {
    const assets = [makeAsset({ id: 'a1', name: 'hook-clip', category: 'hook' })];
    render(<VisionPanel {...baseProps} assets={assets} />);
    expect(screen.getByText('hook-clip')).toBeInTheDocument();
  });

  it('shows analyzed count', () => {
    const assets = [
      makeAsset({ id: 'a1', name: 'clip1', analysis: 'some analysis' }),
      makeAsset({ id: 'a2', name: 'clip2' }),
    ];
    render(<VisionPanel {...baseProps} assets={assets} />);
    expect(screen.getByText('1 / 2 analyzed')).toBeInTheDocument();
  });

  it('shows TH badge for talking head assets', () => {
    const assets = [makeAsset({ isTalkingHead: true })];
    render(<VisionPanel {...baseProps} assets={assets} />);
    expect(screen.getByText('TH')).toBeInTheDocument();
  });

  it('shows Analyzing… spinner during analyzing step for unanalyzed assets', () => {
    const assets = [makeAsset({ id: 'a1', name: 'clip1' })]; // no analysis yet
    render(<VisionPanel {...baseProps} assets={assets} generationStep="analyzing" />);
    expect(screen.getByText('Analyzing…')).toBeInTheDocument();
  });

  it('shows voiceover asset separately', () => {
    const assets = [makeAsset({ id: 'vo', name: 'my-voice', category: 'voiceover', duration: 18 })];
    render(<VisionPanel {...baseProps} assets={assets} />);
    expect(screen.getByText('my-voice')).toBeInTheDocument();
    expect(screen.getByText('18.0s')).toBeInTheDocument();
  });

  it('shows aligned segments when alignmentResult is provided', () => {
    const alignmentResult: ForceAlignmentResult = {
      audioAssetId: 'vo',
      scriptHash: 'abc',
      alignedWords: [],
      alignedAt: Date.now(),
      isLocked: true,
      segments: [
        { label: 'Hook',    startTime: 0,   endTime: 5,  words: [], assetCategory: 'hook' },
        { label: 'Product', startTime: 5,   endTime: 12, words: [], assetCategory: 'product' },
        { label: 'CTA',     startTime: 12,  endTime: 18, words: [], assetCategory: 'cta' },
      ],
    };
    render(<VisionPanel {...baseProps} alignmentResult={alignmentResult} />);
    expect(screen.getByText('Hook')).toBeInTheDocument();
    expect(screen.getByText('Product')).toBeInTheDocument();
    expect(screen.getByText('CTA')).toBeInTheDocument();
  });

  it('shows word pills inside segments', () => {
    const alignmentResult: ForceAlignmentResult = {
      audioAssetId: 'vo',
      scriptHash: 'abc',
      alignedWords: [],
      alignedAt: Date.now(),
      isLocked: true,
      segments: [
        {
          label: 'Hook', startTime: 0, endTime: 5,
          words: [
            { word: 'Hello', start: 0, end: 0.5 },
            { word: 'world', start: 0.5, end: 1.0 },
          ],
          assetCategory: 'hook',
        },
      ],
    };
    render(<VisionPanel {...baseProps} alignmentResult={alignmentResult} />);
    expect(screen.getByText('Hello')).toBeInTheDocument();
    expect(screen.getByText('world')).toBeInTheDocument();
  });

  it('shows EDL map clips after sequence is generated', () => {
    const assets = [makeAsset({ id: 'a1', name: 'hook-clip' })];
    const sequence: EditSequence = {
      clips: [
        { id: 'c1', assetId: 'a1', startTime: 0, endTime: 5, playbackRate: 1, order: 0, globalStart: 0, segmentLabel: 'Hook' },
      ],
      totalDuration: 5,
    };
    render(<VisionPanel {...baseProps} assets={assets} sequence={sequence} />);
    expect(screen.getAllByText('hook-clip').length).toBeGreaterThan(0);
    // Shows in EDL map
    expect(screen.getByText('1 clips · 5.0s')).toBeInTheDocument();
  });

  it('shows Stitching… spinner during generating step', () => {
    render(<VisionPanel {...baseProps} generationStep="generating" />);
    expect(screen.getByText('Stitching…')).toBeInTheDocument();
  });
});
