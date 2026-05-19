import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import TopBar from '../../components/TopBar';

const defaultProps = {
  alignmentStatus: 'none' as const,
  assetCount: 0,
  clipCount: 0,
  onSettings: vi.fn(),
  onExportMp4: vi.fn(),
  onExportPremiere: vi.fn(),
};

describe('TopBar', () => {
  it('renders DIRECTOR text', () => {
    render(<TopBar {...defaultProps} />);
    expect(screen.getByText('DIRECTOR')).toBeInTheDocument();
  });

  it('renders V3.1 badge', () => {
    render(<TopBar {...defaultProps} />);
    expect(screen.getByText('V3.1')).toBeInTheDocument();
  });

  it('renders NO ALIGNMENT status when alignmentStatus is none', () => {
    render(<TopBar {...defaultProps} alignmentStatus="none" />);
    expect(screen.getByText(/No Alignment/i)).toBeInTheDocument();
  });

  it('renders ALIGNING status when alignmentStatus is aligning', () => {
    render(<TopBar {...defaultProps} alignmentStatus="aligning" />);
    expect(screen.getByText(/Aligning/i)).toBeInTheDocument();
  });

  it('renders ALIGNED status when alignmentStatus is aligned', () => {
    render(<TopBar {...defaultProps} alignmentStatus="aligned" />);
    expect(screen.getByText(/Aligned/i)).toBeInTheDocument();
  });

  it('renders EXPORT MP4 button', () => {
    render(<TopBar {...defaultProps} />);
    expect(screen.getByText(/EXPORT MP4/i)).toBeInTheDocument();
  });

  it('renders PREMIERE button', () => {
    render(<TopBar {...defaultProps} />);
    expect(screen.getByText(/PREMIERE/i)).toBeInTheDocument();
  });

  it('shows asset count', () => {
    render(<TopBar {...defaultProps} assetCount={5} clipCount={3} />);
    expect(screen.getByText(/5 Assets Loaded/)).toBeInTheDocument();
    expect(screen.getByText(/3 Clips in Timeline/)).toBeInTheDocument();
  });
});
