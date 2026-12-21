/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useMemo, useRef } from 'react';
import {
  FileText,
  Layers,
  Activity,
  Bot,
  Check,
  Info,
  Ruler,
} from 'lucide-react';
import { parseTableReport, ParsedTableReport } from './utils/parser';
import ReportEditor from './components/ReportEditor';
import SpecificationPanel from './components/SpecificationPanel';
import AnalyticsPanel from './components/AnalyticsPanel';
import AssistantPanel from './components/AssistantPanel';
import DictionaryPanel from './components/DictionaryPanel';

type ActiveTab = 'editor' | 'spec' | 'analytics' | 'assistant' | 'dictionary';

const MAIN_TABS: ActiveTab[] = ['editor', 'spec', 'analytics', 'dictionary'];

function findSwipeContext(target: EventTarget | null): {
  ignored: boolean;
  scrollEl: HTMLElement | null;
  startScrollLeft: number;
} {
  if (!(target instanceof Element)) {
    return { ignored: false, scrollEl: null, startScrollLeft: 0 };
  }
  if (target.closest('input, textarea, select, [contenteditable="true"], header, nav')) {
    return { ignored: true, scrollEl: null, startScrollLeft: 0 };
  }
  let el: HTMLElement | null = target instanceof HTMLElement ? target : target.parentElement;
  while (el && el.id !== 'app-root') {
    const style = window.getComputedStyle(el);
    const isScrollableX =
      (style.overflowX === 'auto' || style.overflowX === 'scroll') &&
      el.scrollWidth > el.clientWidth + 6;
    if (isScrollableX) {
      return { ignored: false, scrollEl: el, startScrollLeft: el.scrollLeft };
    }
    el = el.parentElement;
  }
  return { ignored: false, scrollEl: null, startScrollLeft: 0 };
}

export default function App() {
  const [rawText, setRawText] = useState<string>('');
  const [isYwi, setIsYwi] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<ActiveTab>('editor');

  // Touch swipe tracking for switching tabs left/right
  const swipeStartRef = useRef<{
    x: number;
    y: number;
    time: number;
    ignored: boolean;
    scrollEl: HTMLElement | null;
    startScrollLeft: number;
  } | null>(null);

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
    }, 2800);
  };

  // Parse entries & table in real-time
  const tableReport = useMemo<ParsedTableReport>(() => {
    return parseTableReport(rawText, isYwi);
  }, [rawText, isYwi]);

  const parsedEntries = useMemo(() => {
    return tableReport.allEntries;
  }, [tableReport]);

  const handleTabChange = (tab: ActiveTab) => {
    setActiveTab(tab);
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLElement>) => {
    if (e.touches.length !== 1 || activeTab === 'assistant') {
      swipeStartRef.current = null;
      return;
    }
    const touch = e.touches[0];
    const ctx = findSwipeContext(e.target);
    swipeStartRef.current = {
      x: touch.clientX,
      y: touch.clientY,
      time: Date.now(),
      ...ctx,
    };
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLElement>) => {
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    if (!start || start.ignored || activeTab === 'assistant' || e.changedTouches.length !== 1) {
      return;
    }

    const touch = e.changedTouches[0];
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    const elapsed = Date.now() - start.time;
    const absDx = Math.abs(dx);
    const absDy = Math.abs(dy);

    // Allow responsive thumb swipes and quick flicks while ignoring vertical scrolls
    const minDistance = elapsed < 280 ? 28 : 42;
    if (elapsed > 900 || absDx < minDistance || absDx <= absDy * 1.15) {
      return;
    }

    // Only skip if a horizontally scrollable inner container actually scrolled
    // or can still scroll further in the swipe direction
    if (start.scrollEl) {
      const movedScroll = Math.abs(start.scrollEl.scrollLeft - start.startScrollLeft) > 2;
      const canScrollRight =
        start.scrollEl.scrollLeft + start.scrollEl.clientWidth < start.scrollEl.scrollWidth - 2;
      const canScrollLeft = start.scrollEl.scrollLeft > 2;
      if (movedScroll || (dx < 0 && canScrollRight) || (dx > 0 && canScrollLeft)) {
        return;
      }
    }

    const currentIdx = MAIN_TABS.indexOf(activeTab);
    if (currentIdx === -1) return;

    if (dx < 0 && currentIdx < MAIN_TABS.length - 1) {
      handleTabChange(MAIN_TABS[currentIdx + 1]);
    } else if (dx > 0 && currentIdx > 0) {
      handleTabChange(MAIN_TABS[currentIdx - 1]);
    }
  };

  const handleTouchCancel = () => {
    swipeStartRef.current = null;
  };

  const handleSelectExample = (exampleText: string) => {
    if (!rawText.trim()) {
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
    <div
      className={`${
        activeTab === 'assistant' ? 'h-dvh overflow-hidden' : 'min-h-screen'
      } bg-slate-50/50 font-sans text-slate-900 flex flex-col selection:bg-indigo-100 selection:text-indigo-900`}
      id="app-root"
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchCancel}
    >
      {/* SIMPLIFIED HEADER: Logo + Auto Check Pro + QM Hot Rolling RSS + Asisten AI button */}
      <header className="sticky top-0 z-40 bg-white/85 backdrop-blur-md border-b border-slate-200/80 py-3 px-4 md:px-8 shrink-0 shadow-xs">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src="/app_logo_192.png?v=14"
              alt="Auto Check Pro Logo"
              className="h-11 w-11 rounded-full object-cover border border-slate-200/70 shadow-sm shrink-0"
            />
            <div className="flex flex-col leading-tight min-w-0">
              <h1 className="text-sm sm:text-base font-extrabold text-slate-900 tracking-tight leading-none truncate uppercase">
                Auto Check <span className="text-indigo-600">Pro</span>
              </h1>
              <p className="text-[10px] sm:text-[11px] text-slate-500 mt-1 font-medium leading-none truncate">
                QM Hot Rolling RSS
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => handleTabChange('assistant')}
            className={`px-2.5 py-1.5 rounded-lg border font-bold tracking-wide flex items-center gap-1.5 shrink-0 transition-all cursor-pointer ${
              activeTab === 'assistant'
                ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                : 'bg-indigo-50/80 text-indigo-700 border-indigo-200 hover:bg-indigo-100/80'
            }`}
          >
            <Bot className="h-3.5 w-3.5 shrink-0" />
            <span className="text-[9px] sm:text-[10px] tracking-wide leading-none whitespace-nowrap font-bold">ASISTEN AI</span>
          </button>
        </div>
      </header>

      {/* PRIMARY WORKSPACE */}
      <main
        className={
          activeTab === 'assistant'
            ? 'flex-1 min-h-0 overflow-hidden px-2.5 pt-2.5 pb-[70px] sm:px-4 md:px-6 md:pt-3'
            : 'flex-1 overflow-y-auto p-4 md:p-6 pb-24'
        }
      >
        <div className={activeTab === 'assistant' ? 'max-w-7xl mx-auto h-full flex flex-col min-h-0' : 'max-w-7xl mx-auto space-y-6'}>
          <div className={activeTab === 'assistant' ? 'flex-1 min-h-0 h-full' : 'min-h-[460px]'}>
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

            {activeTab === 'spec' && <SpecificationPanel />}

            {activeTab === 'analytics' && <AnalyticsPanel entries={parsedEntries} />}

            {/* Kept mounted so chat history & active stream persist across tab switches */}
            <div className={activeTab === 'assistant' ? 'h-full min-h-0' : 'hidden'}>
              <AssistantPanel
                rawText={rawText}
                parsedEntriesCount={parsedEntries.length}
                onToast={showToast}
                isActive={activeTab === 'assistant'}
              />
            </div>

            {activeTab === 'dictionary' && (
              <DictionaryPanel onSelectExample={handleSelectExample} />
            )}
          </div>
        </div>
      </main>

      {/* FOOTER (hidden on Assistant tab so the chat composer sits flush above bottom tabs) */}
      {activeTab !== 'assistant' && (
        <footer className="bg-white border-t border-slate-200/85 py-4 px-6 mb-[68px] text-center text-slate-500 text-[11px] md:text-xs shrink-0 flex justify-center items-center">
          <p className="font-medium">© 2026 Quality Management Department — RSS Hot Rolling Division.</p>
        </footer>
      )}

      {/* STICKY BOTTOM NAVIGATION (4 TABS) */}
      <nav
        aria-label="Navigasi utama"
        className="fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200/90 shadow-lg px-2 py-2"
      >
        <div className="max-w-3xl mx-auto grid grid-cols-4 gap-1.5">
          <button
            onClick={() => handleTabChange('editor')}
            className={`py-2 px-1 rounded-xl border flex flex-col items-center justify-center gap-1 transition-all cursor-pointer active:scale-[0.99] ${
              activeTab === 'editor'
                ? 'bg-indigo-50 text-indigo-700 border-indigo-200 font-extrabold shadow-xs'
                : 'bg-white text-slate-500 border-slate-200 hover:text-slate-900 hover:bg-slate-100/70 font-semibold shadow-2xs'
            }`}
          >
            <FileText className={`h-4.5 w-4.5 ${activeTab === 'editor' ? 'text-indigo-600' : 'text-slate-500'}`} />
            <span className="text-[9px] sm:text-[10px] tracking-wide leading-none">LAPORAN</span>
          </button>

          <button
            onClick={() => handleTabChange('spec')}
            className={`py-2 px-1 rounded-xl border flex flex-col items-center justify-center gap-1 transition-all cursor-pointer active:scale-[0.99] ${
              activeTab === 'spec'
                ? 'bg-indigo-50 text-indigo-700 border-indigo-200 font-extrabold shadow-xs'
                : 'bg-white text-slate-500 border-slate-200 hover:text-slate-900 hover:bg-slate-100/70 font-semibold shadow-2xs'
            }`}
          >
            <Ruler className={`h-4.5 w-4.5 ${activeTab === 'spec' ? 'text-indigo-600' : 'text-slate-500'}`} />
            <span className="text-[9px] sm:text-[10px] tracking-wide leading-none">SPESIFIKASI</span>
          </button>

          <button
            onClick={() => handleTabChange('analytics')}
            className={`py-2 px-1 rounded-xl border flex flex-col items-center justify-center gap-1 transition-all cursor-pointer active:scale-[0.99] ${
              activeTab === 'analytics'
                ? 'bg-indigo-50 text-indigo-700 border-indigo-200 font-extrabold shadow-xs'
                : 'bg-white text-slate-500 border-slate-200 hover:text-slate-900 hover:bg-slate-100/70 font-semibold shadow-2xs'
            }`}
          >
            <Activity className={`h-4.5 w-4.5 ${activeTab === 'analytics' ? 'text-indigo-600' : 'text-slate-500'}`} />
            <span className="text-[9px] sm:text-[10px] tracking-wide leading-none">ANALISIS</span>
          </button>

          <button
            onClick={() => handleTabChange('dictionary')}
            className={`py-2 px-1 rounded-xl border flex flex-col items-center justify-center gap-1 transition-all cursor-pointer active:scale-[0.99] ${
              activeTab === 'dictionary'
                ? 'bg-indigo-50 text-indigo-700 border-indigo-200 font-extrabold shadow-xs'
                : 'bg-white text-slate-500 border-slate-200 hover:text-slate-900 hover:bg-slate-100/70 font-semibold shadow-2xs'
            }`}
          >
            <Layers className={`h-4.5 w-4.5 ${activeTab === 'dictionary' ? 'text-indigo-600' : 'text-slate-500'}`} />
            <span className="text-[9px] sm:text-[10px] tracking-wide leading-none">REFERENSI</span>
          </button>
        </div>
      </nav>

      {/* FLOATING ACTION NOTIFICATION (TOAST FEEDBACK) */}
      {toast && (
        <div className="fixed bottom-24 right-4 sm:right-6 z-50 flex items-center gap-2.5 bg-slate-950/95 backdrop-blur-xs text-white text-xs font-bold py-3.5 px-5 rounded-2xl border border-slate-800 shadow-xl animate-in fade-in slide-in-from-bottom-5 duration-300">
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

