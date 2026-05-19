import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import ClipInspector from '../../components/ClipInspector';
import type { EditClip, VideoAsset } from '../../types';

const mockClip: EditClip = {
  id: 'clip_1',
  assetId: 'asset_1',
  startTime: 0,
  endTime: 5,
  playbackRate: 1.0,
  order: 0,
  muteAudio: false,
};

const mockAsset: VideoAsset = {
  id: 'asset_1',
  name: 'product-shot-1',
  url: 'blob:mock',
  file: new File([], 'product.mp4'),
  category: 'product',
  duration: 10,
};

describe('ClipInspector', () => {
  it('renders empty state when no clip selected', () => {
    render(<ClipInspector clip={null} asset={null} onUpdate={vi.fn()} />);
    expect(screen.getByText(/No Clip Selected/i)).toBeInTheDocument();
  });

  it('renders clip details when a clip is selected', () => {
    render(<ClipInspector clip={mockClip} asset={mockAsset} onUpdate={vi.fn()} />);
    expect(screen.getByText('product-shot-1')).toBeInTheDocument();
    expect(screen.getByText('product')).toBeInTheDocument();
  });

  it('calls onUpdate when in-point changes', () => {
    const onUpdate = vi.fn();
    render(<ClipInspector clip={mockClip} asset={mockAsset} onUpdate={onUpdate} />);
    const inputs = screen.getAllByRole('spinbutton');
    fireEvent.change(inputs[0], { target: { value: '1' } });
    expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({ startTime: 1 }));
  });

  it('calls onUpdate when out-point changes', () => {
    const onUpdate = vi.fn();
    render(<ClipInspector clip={mockClip} asset={mockAsset} onUpdate={onUpdate} />);
    const inputs = screen.getAllByRole('spinbutton');
    fireEvent.change(inputs[1], { target: { value: '8' } });
    expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({ endTime: 8 }));
  });

  it('toggles mute audio', () => {
    const onUpdate = vi.fn();
    render(<ClipInspector clip={mockClip} asset={mockAsset} onUpdate={onUpdate} />);
    const muteBtn = screen.getByRole('button');
    fireEvent.click(muteBtn);
    expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({ muteAudio: true }));
  });

  it('shows B-Roll Fallback warning for fallback clips', () => {
    const fallbackClip = { ...mockClip, isBrollFallback: true };
    render(<ClipInspector clip={fallbackClip} asset={mockAsset} onUpdate={vi.fn()} />);
    expect(screen.getByText(/B-Roll Fallback/i)).toBeInTheDocument();
  });

  it('shows segment label badge when clip has label', () => {
    const labelledClip = { ...mockClip, segmentLabel: 'Hook' as const };
    render(<ClipInspector clip={labelledClip} asset={mockAsset} onUpdate={vi.fn()} />);
    expect(screen.getByText('Hook')).toBeInTheDocument();
  });

  it('shows playback rate slider and label', () => {
    render(<ClipInspector clip={mockClip} asset={mockAsset} onUpdate={vi.fn()} />);
    expect(screen.getByText('Playback Rate')).toBeInTheDocument();
    // "1.0x" appears as both the live value label and a tick mark span
    const matches = screen.getAllByText('1.0x');
    expect(matches.length).toBeGreaterThanOrEqual(1);
  });
});
