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
      className={`liquid-theme relative ${
        activeTab === 'assistant' ? 'h-dvh overflow-hidden' : 'min-h-screen'
      } font-sans text-slate-900 flex flex-col selection:bg-indigo-200/70 selection:text-indigo-950`}
      id="app-root"
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchCancel}
    >
      {/* AMBIENT OPTICAL LIQUID GLASS BACKDROP */}
      <div className="liquid-ambient-bg" aria-hidden="true">
        <div className="liquid-ambient-orb liquid-ambient-orb-1" />
        <div className="liquid-ambient-orb liquid-ambient-orb-2" />
        <div className="liquid-ambient-orb liquid-ambient-orb-3" />
      </div>

      {/* SIMPLIFIED HEADER: Logo + Auto Check Pro + QM Hot Rolling RSS + Asisten AI button + TY & QM logos */}
      <header className="sticky top-0 z-40 liquid-glass-header py-3 px-3 sm:px-4 md:px-8 shrink-0">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <img
              src="/assets/aistudio/app_logo_transparent.png"
              alt="Auto Check Pro Logo"
              className="h-11 w-11 object-contain shrink-0 select-none drop-shadow-[0_2px_6px_rgba(15,23,42,0.12)]"
              draggable={false}
            />
            <div className="flex flex-col leading-tight min-w-0">
              <h1 className="text-xs sm:text-base font-extrabold text-slate-900 tracking-tight leading-none truncate uppercase">
                Auto Check <span className="text-indigo-600">Pro</span>
              </h1>
              <p className="text-[10px] sm:text-[11px] text-slate-600 mt-1 font-medium leading-none truncate">
                QM Hot Rolling RSS
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={() => handleTabChange('assistant')}
              className={`px-2.5 sm:px-3 py-1.5 rounded-full font-bold tracking-wide flex items-center gap-1 sm:gap-1.5 shrink-0 cursor-pointer active:scale-[0.97] ${
                activeTab === 'assistant'
                  ? 'liquid-glass-btn-ai-active'
                  : 'liquid-glass-btn-ai'
              }`}
            >
              <Bot className="h-3.5 w-3.5 shrink-0" />
              <span className="text-[9px] sm:text-[10px] tracking-wide leading-none whitespace-nowrap font-bold">ASISTEN AI</span>
            </button>
            <div className="flex items-center gap-1 sm:gap-2 shrink-0">
              <img
                src="/assets/aistudio/file_00000000a39482119eb6f6a8e6b3e10e_daaf71ab.png"
                alt="Logo"
                className="h-11 w-11 object-contain shrink-0 select-none drop-shadow-[0_2px_6px_rgba(15,23,42,0.10)]"
                draggable={false}
              />
              <img
                src="/assets/aistudio/qm_logo_silver.png?v=3"
                alt="Logo QM"
                className="h-11 w-11 object-contain shrink-0 select-none drop-shadow-[0_2px_6px_rgba(15,23,42,0.10)]"
                draggable={false}
              />
            </div>
          </div>
        </div>
      </header>

      {/* PRIMARY WORKSPACE */}
      <main
        className={`relative z-10 ${
          activeTab === 'assistant'
            ? 'flex-1 min-h-0 overflow-hidden px-2.5 pt-2.5 pb-[86px] sm:px-4 md:px-6 md:pt-3 md:pb-[98px]'
            : 'flex-1 overflow-y-auto p-4 md:p-6 pb-28 md:pb-32'
        }`}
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

      {/* FOOTER (hidden on Assistant tab so the chat composer sits cleanly above floating dock) */}
      {activeTab !== 'assistant' && (
        <footer className="relative z-10 mx-4 md:mx-6 mb-[86px] md:mb-[98px] rounded-2xl liquid-glass-footer py-3.5 px-6 text-center text-slate-600 text-[11px] md:text-xs shrink-0 flex justify-center items-center">
          <p className="font-medium">© 2026 Quality Management Department — RSS Hot Rolling Division.</p>
        </footer>
      )}

      {/* FLOATING iOS 27 LIQUID GLASS BOTTOM NAVIGATION DOCK (4 TABS) */}
      <nav
        aria-label="Navigasi utama"
        className="fixed bottom-2.5 md:bottom-3.5 inset-x-0 z-40 px-2.5 sm:px-4 md:px-6 pointer-events-none"
      >
        <div className="liquid-glass-dock pointer-events-auto max-w-3xl md:max-w-5xl lg:max-w-7xl mx-auto rounded-[26px] md:rounded-[30px] p-1.5 md:p-2 grid grid-cols-4 gap-1 md:gap-2">
          <button
            onClick={() => handleTabChange('editor')}
            className={`py-2 px-1 md:py-3 md:px-4 md:min-h-[50px] rounded-[20px] md:rounded-[22px] flex flex-col md:flex-row items-center justify-center gap-1 md:gap-2.5 cursor-pointer active:scale-[0.97] whitespace-nowrap ${
              activeTab === 'editor'
                ? 'liquid-glass-tab-active font-extrabold'
                : 'liquid-glass-tab font-semibold'
            }`}
          >
            <FileText className={`h-4.5 w-4.5 md:h-5 md:w-5 shrink-0 ${activeTab === 'editor' ? 'text-indigo-600' : 'text-slate-600'}`} />
            <span className="text-[9px] sm:text-[10px] md:text-xs lg:text-[13px] tracking-wide md:tracking-wider leading-none">LAPORAN</span>
          </button>

          <button
            onClick={() => handleTabChange('spec')}
            className={`py-2 px-1 md:py-3 md:px-4 md:min-h-[50px] rounded-[20px] md:rounded-[22px] flex flex-col md:flex-row items-center justify-center gap-1 md:gap-2.5 cursor-pointer active:scale-[0.97] whitespace-nowrap ${
              activeTab === 'spec'
                ? 'liquid-glass-tab-active font-extrabold'
                : 'liquid-glass-tab font-semibold'
            }`}
          >
            <Ruler className={`h-4.5 w-4.5 md:h-5 md:w-5 shrink-0 ${activeTab === 'spec' ? 'text-indigo-600' : 'text-slate-600'}`} />
            <span className="text-[9px] sm:text-[10px] md:text-xs lg:text-[13px] tracking-wide md:tracking-wider leading-none">SPESIFIKASI</span>
          </button>

          <button
            onClick={() => handleTabChange('analytics')}
            className={`py-2 px-1 md:py-3 md:px-4 md:min-h-[50px] rounded-[20px] md:rounded-[22px] flex flex-col md:flex-row items-center justify-center gap-1 md:gap-2.5 cursor-pointer active:scale-[0.97] whitespace-nowrap ${
              activeTab === 'analytics'
                ? 'liquid-glass-tab-active font-extrabold'
                : 'liquid-glass-tab font-semibold'
            }`}
          >
            <Activity className={`h-4.5 w-4.5 md:h-5 md:w-5 shrink-0 ${activeTab === 'analytics' ? 'text-indigo-600' : 'text-slate-600'}`} />
            <span className="text-[9px] sm:text-[10px] md:text-xs lg:text-[13px] tracking-wide md:tracking-wider leading-none">ANALISIS</span>
          </button>

          <button
            onClick={() => handleTabChange('dictionary')}
            className={`py-2 px-1 md:py-3 md:px-4 md:min-h-[50px] rounded-[20px] md:rounded-[22px] flex flex-col md:flex-row items-center justify-center gap-1 md:gap-2.5 cursor-pointer active:scale-[0.97] whitespace-nowrap ${
              activeTab === 'dictionary'
                ? 'liquid-glass-tab-active font-extrabold'
                : 'liquid-glass-tab font-semibold'
            }`}
          >
            <Layers className={`h-4.5 w-4.5 md:h-5 md:w-5 shrink-0 ${activeTab === 'dictionary' ? 'text-indigo-600' : 'text-slate-600'}`} />
            <span className="text-[9px] sm:text-[10px] md:text-xs lg:text-[13px] tracking-wide md:tracking-wider leading-none">REFERENSI</span>
          </button>
        </div>
      </nav>

      {/* FLOATING LIQUID GLASS NOTIFICATION (TOAST FEEDBACK) */}
      {toast && (
        <div className="fixed bottom-24 md:bottom-28 right-4 sm:right-6 z-50 flex items-center gap-2.5 liquid-glass-toast text-white text-xs font-bold py-3.5 px-5 rounded-full animate-in fade-in slide-in-from-bottom-5 duration-300">
          {toast.type === 'success' ? (
            <Check className="h-4.5 w-4.5 text-emerald-400 flex-shrink-0" />
          ) : (
            <Info className="h-4.5 w-4.5 text-indigo-300 flex-shrink-0" />
          )}
          <span className="tracking-wide font-semibold">{toast.message}</span>
        </div>
      )}
    </div>
  );
}

