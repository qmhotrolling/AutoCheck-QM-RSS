/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useMemo, useRef } from 'react';
import { 
  FileText, 
  Layers, 
  Check,
  Info,
  Ruler
} from 'lucide-react';
import { parseTableReport, ParsedTableReport } from './utils/parser';
import ReportEditor from './components/ReportEditor';
import SpecificationPanel from './components/SpecificationPanel';
import DictionaryPanel from './components/DictionaryPanel';

export default function App() {
  const [rawText, setRawText] = useState<string>("");
  const [isYwi, setIsYwi] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<'editor' | 'spec' | 'dictionary'>('editor');

  // Toast Feedbacks
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'info' } | null>(null);
  const toastTimerRef = useRef<any>(null);

  const showToast = (message: string, type: 'success' | 'info' = 'info') => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    setToast({ message, type });
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
    }, 2500);
  };

  // Parse entries & table in real-time
  const tableReport = useMemo<ParsedTableReport>(() => {
    return parseTableReport(rawText, isYwi);
  }, [rawText, isYwi]);

  const parsedEntries = useMemo(() => {
    return tableReport.allEntries;
  }, [tableReport]);

  const handleTabChange = (tab: 'editor' | 'spec' | 'dictionary') => {
    setActiveTab(tab);
  };

  const handleSelectExample = (exampleText: string) => {
    if (!rawText.trim()) {
      // If setting an example, format as valid table row: 1 \t [STAND] \t [EXAMPLE]
      const firstWord = exampleText.trim().split(/\s+/)[0] || 'R18';
      setRawText(`TINGKAT\tKODE CACAT\tKETERANGAN\n1\t${firstWord}\t${exampleText}`);
    } else {
      const trimmed = rawText.trim();
      const firstWord = exampleText.trim().split(/\s+/)[0] || 'R18';
      setRawText(`${trimmed}\n1\t${firstWord}\t${exampleText}`);
    }
    setActiveTab('editor');
  };

  return (
    <div className="min-h-screen bg-slate-50/50 font-sans text-slate-900 flex flex-col selection:bg-indigo-100 selection:text-indigo-900" id="app-root">
      {/* PRIMARY WORKSPACE */}
      <main className="flex-1 overflow-y-auto p-4 md:p-6">
          <div className="max-w-7xl mx-auto space-y-6">
            
            {/* TABS BAR */}
            <div className="flex flex-col gap-3 bg-white p-3.5 rounded-2xl border border-slate-200/80 shadow-xs">
              {/* TOP ROW: CHECKER TABS SIDE-BY-SIDE */}
              <div className="grid grid-cols-3 gap-1.5 bg-slate-100/80 p-1 rounded-xl border border-slate-200/50 w-full">
                <button
                  onClick={() => handleTabChange('editor')}
                  className={`px-1.5 py-2.5 sm:px-3 sm:py-3 text-xs font-bold tracking-wide rounded-lg transition-all duration-200 cursor-pointer flex items-center justify-center gap-1.5 sm:gap-2 group/tab ${
                    activeTab === 'editor'
                      ? 'bg-white text-indigo-600 shadow-xs border border-slate-200/50 font-bold'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-white/50 font-bold'
                  }`}
                >
                  <FileText className="h-4.5 w-4.5 sm:h-5 sm:w-5 shrink-0 text-indigo-500" />
                  <div className="flex flex-col text-left leading-tight">
                    <span className="text-[8px] xs:text-[9px] sm:text-[10px] font-bold opacity-80 uppercase">Pengecekan</span>
                    <span className="text-[10px] xs:text-[11px] sm:text-xs md:text-sm font-black tracking-wide">LAPORAN</span>
                  </div>
                </button>

                <button
                  onClick={() => handleTabChange('spec')}
                  className={`px-1.5 py-2.5 sm:px-3 sm:py-3 text-xs font-bold tracking-wide rounded-lg transition-all duration-200 cursor-pointer flex items-center justify-center gap-1.5 sm:gap-2 group/tab ${
                    activeTab === 'spec'
                      ? 'bg-white text-indigo-600 shadow-xs border border-slate-200/50 font-bold'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-white/50 font-bold'
                  }`}
                >
                  <Ruler className="h-4.5 w-4.5 sm:h-5 sm:w-5 shrink-0 text-indigo-500" />
                  <div className="flex flex-col text-left leading-tight">
                    <span className="text-[8px] xs:text-[9px] sm:text-[10px] font-bold opacity-80 uppercase">Pengecekan</span>
                    <span className="text-[10px] xs:text-[11px] sm:text-xs md:text-sm font-black tracking-wide">SPESIFIKASI</span>
                  </div>
                </button>

                <button
                  onClick={() => handleTabChange('dictionary')}
                  className={`px-1.5 py-2.5 sm:px-3 sm:py-3 text-xs font-bold tracking-wide rounded-lg transition-all duration-200 cursor-pointer flex items-center justify-center gap-1.5 sm:gap-2 group/tab ${
                    activeTab === 'dictionary'
                      ? 'bg-white text-indigo-600 shadow-xs border border-slate-200/50 font-bold'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-white/50 font-bold'
                  }`}
                >
                  <Layers className="h-4.5 w-4.5 sm:h-5 sm:w-5 shrink-0 text-indigo-500" />
                  <div className="flex flex-col text-left leading-tight">
                    <span className="text-[8px] xs:text-[9px] sm:text-[10px] font-bold opacity-80 uppercase">Kamus</span>
                    <span className="text-[10px] xs:text-[11px] sm:text-xs md:text-sm font-black tracking-wide">REFERENSI</span>
                  </div>
                </button>
              </div>
            </div>

            {/* TAB CONTENT VIEWER */}
            <div className="min-h-[460px]">
              {activeTab === 'editor' && (
                <ReportEditor
                  rawText={rawText}
                  onChange={setRawText}
                  parsedEntries={parsedEntries}
                  tableReport={tableReport}
                  isYwi={isYwi}
                  onToggleYwi={() => {
                    setIsYwi(!isYwi);
                    showToast(`Pengecekan YWI ${!isYwi ? 'AKTIF' : 'NON-AKTIF'}`, 'info');
                  }}
                />
              )}

              {activeTab === 'spec' && (
                <SpecificationPanel />
              )}

              {activeTab === 'dictionary' && (
                <DictionaryPanel onSelectExample={handleSelectExample} />
              )}
            </div>

          </div>
        </main>

        {/* FOOTER */}
        <footer className="bg-white border-t border-slate-200/85 py-5 px-6 text-center text-slate-500 text-[11px] md:text-xs shrink-0 flex justify-center items-center">
          <p className="font-medium">© 2026 Quality Management Department — RSS Hot Rolling Division.</p>
        </footer>

        {/* FLOATING ACTION NOTIFICATION (TOAST FEEDBACK) */}
        {toast && (
          <div className="fixed bottom-6 right-6 z-50 flex items-center gap-2.5 bg-slate-950/95 backdrop-blur-xs text-white text-xs font-bold py-3.5 px-5 rounded-2xl border border-slate-800 shadow-xl animate-in fade-in slide-in-from-bottom-5 duration-300">
            {toast.type === 'success' ? (
              <Check className="h-4.5 w-4.5 text-emerald-400 flex-shrink-0" />
            ) : (
              <Info className="h-4.5 w-4.5 text-indigo-400 flex-shrink-0" />
            )}
            <span className="tracking-wide font-semibold">{toast.message}</span>
          </div>
        )}

      </div>
  );
}

