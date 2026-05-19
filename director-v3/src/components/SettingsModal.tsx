import { useState, useEffect } from 'react';
import { X, Key } from 'lucide-react';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const SettingsModal: React.FC<SettingsModalProps> = ({ isOpen, onClose }) => {
  const [geminiKey, setGeminiKey] = useState('');
  const [elevenLabsKey, setElevenLabsKey] = useState('');
  const [freepikKey, setFreepikKey] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setGeminiKey(localStorage.getItem('gemini_api_key') || import.meta.env.VITE_GEMINI_API_KEY || '');
      setElevenLabsKey(localStorage.getItem('elevenlabs_api_key') || import.meta.env.VITE_ELEVENLABS_API_KEY || '');
      setFreepikKey(localStorage.getItem('freepik_api_key') || import.meta.env.VITE_FREEPIK_API_KEY || '');
      setSaved(false);
    }
  }, [isOpen]);

  const handleSave = () => {
    if (geminiKey) localStorage.setItem('gemini_api_key', geminiKey);
    if (elevenLabsKey) localStorage.setItem('elevenlabs_api_key', elevenLabsKey);
    if (freepikKey) localStorage.setItem('freepik_api_key', freepikKey);
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} />

      {/* Modal */}
      <div className="relative z-10 w-full max-w-md bg-[#111] border border-[#2a2a2a] rounded-xl shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#1a1a1a]">
          <div className="flex items-center gap-2">
            <Key size={14} className="text-indigo-400" />
            <span className="text-sm font-medium text-white">API Configuration</span>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded hover:bg-[#1a1a1a] text-[#555] hover:text-white transition-colors"
          >
            <X size={14} />
          </button>
        </div>

        {/* Body */}
        <div className="px-5 py-4 space-y-4">
          <p className="text-[11px] font-mono text-[#444]">
            Keys are stored in localStorage as overrides. Original values from .env are used as fallback.
          </p>

          {/* Gemini */}
          <div>
            <label className="block text-[10px] font-mono uppercase tracking-widest text-[#555] mb-1.5">
              Gemini API Key
            </label>
            <input
              type="password"
              value={geminiKey}
              onChange={(e) => setGeminiKey(e.target.value)}
              placeholder="AIzaSy..."
              className="w-full bg-[#0d0d0d] border border-[#2a2a2a] hover:border-[#333] focus:border-indigo-500/50 rounded-lg px-3 py-2 text-[12px] font-mono text-[#ccc] placeholder-[#333] outline-none transition-colors"
            />
          </div>

          {/* ElevenLabs */}
          <div>
            <label className="block text-[10px] font-mono uppercase tracking-widest text-[#555] mb-1.5">
              ElevenLabs API Key
            </label>
            <input
              type="password"
              value={elevenLabsKey}
              onChange={(e) => setElevenLabsKey(e.target.value)}
              placeholder="18cebd..."
              className="w-full bg-[#0d0d0d] border border-[#2a2a2a] hover:border-[#333] focus:border-indigo-500/50 rounded-lg px-3 py-2 text-[12px] font-mono text-[#ccc] placeholder-[#333] outline-none transition-colors"
            />
          </div>

          {/* Freepik */}
          <div>
            <label className="block text-[10px] font-mono uppercase tracking-widest text-[#555] mb-1.5">
              Freepik API Key
            </label>
            <input
              type="password"
              value={freepikKey}
              onChange={(e) => setFreepikKey(e.target.value)}
              placeholder="FPSX..."
              className="w-full bg-[#0d0d0d] border border-[#2a2a2a] hover:border-[#333] focus:border-indigo-500/50 rounded-lg px-3 py-2 text-[12px] font-mono text-[#ccc] placeholder-[#333] outline-none transition-colors"
            />
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-4 border-t border-[#1a1a1a] flex items-center justify-between">
          <span className={`text-[10px] font-mono transition-opacity ${saved ? 'text-green-400 opacity-100' : 'opacity-0'}`}>
            Saved to localStorage
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="px-3 py-1.5 rounded text-[11px] font-mono text-[#555] hover:text-white hover:bg-[#1a1a1a] transition-colors"
            >
              Cancel
            </button>
            <button
              onClick={handleSave}
              className="px-4 py-1.5 rounded bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-mono transition-colors"
            >
              Save Keys
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default SettingsModal;
