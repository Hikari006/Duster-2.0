import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import ScriptEditor from '../../components/ScriptEditor';

const defaultProps = {
  script: '',
  onChange: vi.fn(),
  alignmentStatus: 'none' as const,
  onAlign: vi.fn(),
  hasVoiceover: false,
  alignmentResult: null,
  onResetAlignment: vi.fn(),
};

describe('ScriptEditor', () => {
  it('renders textarea', () => {
    render(<ScriptEditor {...defaultProps} />);
    const textarea = screen.getByRole('textbox');
    expect(textarea).toBeInTheDocument();
  });

  it('calls onChange when user types', () => {
    const onChange = vi.fn();
    render(<ScriptEditor {...defaultProps} onChange={onChange} />);
    const textarea = screen.getByRole('textbox');
    fireEvent.change(textarea, { target: { value: 'Hook: new content' } });
    expect(onChange).toHaveBeenCalledWith('Hook: new content');
  });

  it('ALIGN button is disabled when no voiceover', () => {
    render(<ScriptEditor {...defaultProps} hasVoiceover={false} />);
    const alignBtn = screen.getByRole('button', { name: /align voiceover/i });
    expect(alignBtn).toBeDisabled();
  });

  it('ALIGN button is enabled when voiceover is available', () => {
    render(<ScriptEditor {...defaultProps} hasVoiceover={true} />);
    const alignBtn = screen.getByRole('button', { name: /align voiceover/i });
    expect(alignBtn).not.toBeDisabled();
  });

  it('renders in lock state (read-only) when aligned and locked', () => {
    const mockAlignmentResult = {
      audioAssetId: 'test-id',
      scriptHash: 'abc123',
      alignedWords: [],
      segments: [],
      alignedAt: Date.now(),
      isLocked: true,
    };
    render(
      <ScriptEditor
        {...defaultProps}
        alignmentStatus="aligned"
        alignmentResult={mockAlignmentResult}
        script="Hook: test script content"
      />
    );
    // In locked state, there's no textarea - instead a div with the script content
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('shows ALIGN VOICEOVER text on button when no alignment', () => {
    render(<ScriptEditor {...defaultProps} hasVoiceover={true} />);
    expect(screen.getByText(/Align Voiceover/i)).toBeInTheDocument();
  });

  it('shows aligning text during alignment', () => {
    render(<ScriptEditor {...defaultProps} alignmentStatus="aligning" hasVoiceover={true} />);
    expect(screen.getByText(/Aligning/i)).toBeInTheDocument();
  });

  it('displays character count', () => {
    render(<ScriptEditor {...defaultProps} script="Hello world" />);
    expect(screen.getByText(/11 characters/)).toBeInTheDocument();
  });
});
