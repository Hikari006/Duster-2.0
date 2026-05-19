import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import App from '../App';

// Mock the services that make external API calls
vi.mock('../services/gemini', () => ({
  analyzeVideoFrames: vi.fn(),
  transcribeAudio: vi.fn(),
  generateEDL: vi.fn(),
}));

vi.mock('../services/elevenlabs', () => ({
  forceAlign: vi.fn(),
  parseScript: vi.fn().mockReturnValue([]),
  resolveSegments: vi.fn().mockReturnValue([]),
  hashScript: vi.fn().mockResolvedValue('mock-hash'),
}));

vi.mock('../services/frameExtractor', () => ({
  extractFrames: vi.fn().mockResolvedValue([]),
}));

vi.mock('../services/exportService', () => ({
  exportWebM: vi.fn(),
  exportPremiereXML: vi.fn(),
}));

describe('App smoke test', () => {
  it('renders without crashing', () => {
    render(<App />);
    // The app should render the main UI
    expect(screen.getByText('DIRECTOR')).toBeInTheDocument();
  });

  it('renders the top bar with V3.1', () => {
    render(<App />);
    expect(screen.getByText('V3.1')).toBeInTheDocument();
  });

  it('renders Generate and Vision tabs', () => {
    render(<App />);
    // Tab buttons are uppercase text-only buttons; Vision tab is unique
    const visionTab = screen.getAllByRole('button').find(
      (b) => b.textContent?.trim().toLowerCase() === 'vision'
    );
    expect(visionTab).toBeTruthy();
    const generateTab = screen.getAllByRole('button').find(
      (b) => b.textContent?.trim().toLowerCase() === 'generate'
    );
    expect(generateTab).toBeTruthy();
  });

  it('renders EXPORT MP4 button', () => {
    render(<App />);
    expect(screen.getByText(/EXPORT MP4/i)).toBeInTheDocument();
  });

  it('shows NO ALIGNMENT status initially', () => {
    render(<App />);
    expect(screen.getByText(/No Alignment/i)).toBeInTheDocument();
  });
});
