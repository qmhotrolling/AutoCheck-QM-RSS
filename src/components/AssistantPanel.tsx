/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import ReactMarkdown from 'react-markdown';
import {
  Bot,
  Send,
  Paperclip,
  Trash2,
  FileText,
  Image as ImageIcon,
  Search,
  Upload,
  Pencil,
  X,
  ExternalLink,
  RefreshCw,
  FolderOpen,
  HardDrive,
  Download,
  LogOut,
  ShieldCheck,
  AlertCircle,
  Loader2,
  Check,
  Maximize2,
  BookOpen,
  Plus,
  Sparkles,
  HelpCircle,
} from 'lucide-react';
import {
  ReferencePhoto,
  ReferenceDoc,
  DriveFileItem,
  AdminStatus,
  ChatAttachment,
  ChatMessage,
  isSafeDriveUrl,
  formatBytes,
} from '../utils/referenceTypes';
import {
  ADMIN_EMAIL,
  isAdminEmail,
  isAdminEntryVisibleByContext,
  initAuth,
  googleSignIn,
  getAccessToken,
  clearCachedToken,
  logout,
} from '../utils/firebaseAuth';

interface AssistantPanelProps {
  rawText: string;
  parsedEntriesCount: number;
  onToast?: (msg: string, type?: 'success' | 'info') => void;
  isActive?: boolean;
}

const PHOTO_CATEGORIES: Array<'SEMUA' | 'TEPI' | 'PERMUKAAN' | 'UMUM'> = [
  'SEMUA',
  'TEPI',
  'PERMUKAAN',
  'UMUM',
];

const DOC_CATEGORIES = [
  'SOP / Standar QM',
  'Instruksi Kerja',
  'Katalog Cacat',
  'Kebijakan YWI',
  'Lainnya',
];

const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

const RELATED_PROMPT_GROUPS: string[][] = [
  // Foto & visual cacat
  [
    'Tunjukkan gambar cacat R04 tingkat H',
    'Contoh foto cacat bekas roll R13?',
    'Tampilkan foto cacat R52 tingkat H',
    'Contoh gambar cacat S04 (baja pengelupasan besar)',
    'Tunjukkan foto cacat R18',
    'Foto cacat gelombang tepi R36 tingkat H',
    'Tunjukkan gambar cacat tepi R05',
    'Contoh foto cacat R23 tingkat H/S',
    'Tampilkan gambar cacat R10 tingkat L',
    'Contoh foto cacat R06 tingkat M',
    'Tunjukkan foto cacat bekas pengelupasan kulit oksida R20',
  ],
  // Penanganan & solusi cacat
  [
    'Bagaimana menangani cacat gelombang tepi R36?',
    'Cara mengatasi cacat gelombang central R37?',
    'Apa penyebab dan penanganan cacat R18?',
    'Bagaimana penanganan cacat R52 di lini produksi?',
    'Langkah penanganan saat ditemukan cacat S03-2?',
    'Apa penyebab cacat S04 (baja pengelupasan besar) dan cara mengatasinya?',
    'Bagaimana mengatasi cacat kerusakan transportasi R04?',
    'Apa penyebab cacat bekas roll R13?',
    'Bagaimana menangani cacat R01 dan R03?',
    'Cara membedakan cacat R02-1, R02-2, dan R02-3?',
  ],
  // SOP, prosedur & keselamatan (APD)
  [
    'Apa saja langkah proses operasi inspeksi layar?',
    'Apa saja 10 larangan inspeksi record?',
    'Aturan wajib APD sebelum bekerja inspeksi?',
    'Tunjukkan rambu wajib APD di area inspeksi',
    'Persyaratan standar keselamatan saat inspeksi gulungan?',
    'Bagaimana prosedur pengecekan kualitas gulungan panas?',
    'Apa yang wajib dicek sebelum mulai shift inspeksi?',
    'Bagaimana prosedur penanganan coil yang bermasalah?',
    'Apa saja tugas utama personel inspeksi RSS?',
  ],
  // Aturan penulisan & standar kode
  [
    'Kapan kode YQC boleh ditulis di akhir baris?',
    'Contoh penulisan cacat R20-3 dengan kode /JD?',
    'Aturan penulisan meteran R18 dan R52 pada YWI?',
    'Apa perbedaan kode ZL, CJX, JEJ, dan JYQC?',
    'Bagaimana aturan turun tingkat cacat S03-2 dan S04?',
    'Format penulisan cacat R13 dengan siklus ZQ?',
    'Aturan penulisan cacat R01/R03 gelombang (BD)?',
    'Kapan kolom Tingkat harus bernilai 1, 2, atau 3?',
  ],
];

const LAST_PROMPTS_STORAGE_KEY = 'autocheckpro_last_prompts_v1';

function pickDiverseRelatedPrompts(previous?: string[]): string[] {
  let prevSet = new Set<string>(previous || []);
  if (!previous) {
    try {
      const saved = window.localStorage.getItem(LAST_PROMPTS_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          prevSet = new Set(parsed.filter((item): item is string => typeof item === 'string'));
        }
      }
    } catch {
      // Ignore storage errors
    }
  }

  const picked = RELATED_PROMPT_GROUPS.map((group) => {
    const fresh = group.filter((q) => !prevSet.has(q));
    const pool = fresh.length > 0 ? fresh : group;
    return pool[Math.floor(Math.random() * pool.length)];
  });

  // Fisher-Yates shuffle so category order also varies on every open
  for (let i = picked.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [picked[i], picked[j]] = [picked[j], picked[i]];
  }

  try {
    window.localStorage.setItem(LAST_PROMPTS_STORAGE_KEY, JSON.stringify(picked));
  } catch {
    // Ignore storage errors
  }

  return picked;
}

function formatCategoryLabel(category?: string): string {
  if (category === 'TEPI') return 'Tepi';
  if (category === 'PERMUKAAN') return 'Permukaan';
  return 'Umum';
}

function isDefectCodePhoto(defectCode?: string): boolean {
  return /^(?:[RSFD]\d{2}(?:-\d{1,2})?|CC)$/i.test((defectCode || '').trim());
}

function getCleanPhotoLabel(photo: ReferencePhoto): string {
  if (photo.defectName && photo.defectName.trim()) {
    return photo.defectName.trim();
  }
  const raw = (photo.title || '').trim();
  if (
    !raw ||
    /(BUKU\s+PANDUAN|TTRI-QM-|Gambar\s+\d+|图谱|作业指导书)/i.test(raw) ||
    (photo.sourceDocTitle && raw.toLowerCase().includes(photo.sourceDocTitle.trim().toLowerCase().slice(0, 18)))
  ) {
    return photo.defectCode || 'Foto Referensi';
  }
  return raw;
}

function getCleanContextCaption(photo: ReferencePhoto): string {
  const candidates = [photo.title, photo.description];
  for (const c of candidates) {
    const s = (c || '').trim();
    if (!s) continue;
    if (/(BUKU\s+PANDUAN|TTRI-QM-|Gambar\s+\d+|Gambar diekstrak|图谱|作业指导书)/i.test(s)) continue;
    if (photo.sourceDocTitle && s.toLowerCase().includes(photo.sourceDocTitle.trim().toLowerCase().slice(0, 18))) continue;
    if (s.toUpperCase() === (photo.defectCode || '').toUpperCase()) continue;
    if (s.length >= 6) return s;
  }
  return '';
}

function sortByName<T extends { filename?: string; title?: string }>(items: T[]): T[] {
  return items.slice().sort((a, b) => {
    const nameA = (a.filename || a.title || '').trim();
    const nameB = (b.filename || b.title || '').trim();
    const cmp = nameA.localeCompare(nameB, 'id', { numeric: true, sensitivity: 'base' });
    if (cmp !== 0) return cmp;
    return (a.title || '').localeCompare(b.title || '', 'id', { numeric: true, sensitivity: 'base' });
  });
}

interface ConfirmState {
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  showDriveOption?: boolean;
  driveOptionLabel?: string;
  onConfirm: (deleteFromDrive: boolean) => Promise<void>;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Gagal membaca file.'));
    reader.readAsDataURL(file);
  });
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function formatReadableAssistantText(raw: string): string {
  if (!raw || (!raw.includes('$') && !raw.includes('\\'))) return raw;

  const cleanMathExpr = (expr: string): string => {
    let s = expr;
    // Unwrap common text/font wrappers (run twice for nested wrappers)
    for (let i = 0; i < 2; i++) {
      s = s.replace(/\\(?:text|mathrm|mathbf|textbf|textit|mathit|operatorname|mbox)\{([^{}]*)\}/g, '$1');
    }
    s = s
      .replace(/\\(?:leq|le)\b/g, '≤')
      .replace(/\\(?:geq|ge)\b/g, '≥')
      .replace(/\\(?:neq|ne)\b/g, '≠')
      .replace(/\\times\b/g, '×')
      .replace(/\\pm\b/g, '±')
      .replace(/\\approx\b/g, '≈')
      .replace(/\\(?:rightarrow|to)\b/g, '→')
      .replace(/\\cdot\b/g, '·')
      .replace(/\\div\b/g, '÷')
      .replace(/\^?\{\s*\\circ\s*\}|\\degree\b|\^\\circ\b/g, '°')
      .replace(/\\(?:left|right)\b/g, '')
      .replace(/\\(?:quad|qquad|;|,|:)/g, ' ')
      .replace(/\\!/g, '')
      .replace(/\\%/g, '%')
      .replace(/\\_/g, '_')
      .replace(/\{([^{}]*)\}/g, '$1')
      .replace(/\s{2,}/g, ' ')
      .replace(/\s*([<>≤≥≠=])\s*/g, ' $1 ')
      .replace(/(\d)\s+(mm|cm|m|kg|%|°)\b/gi, '$1$2')
      .trim();
    return s;
  };

  // Block math $$...$$
  let out = raw.replace(/\$\$([\s\S]*?)\$\$/g, (_m, inner) => cleanMathExpr(inner));

  // Inline math $...$ (only unwrap when it actually looks like math/LaTeX, preserving normal currency like $100)
  out = out.replace(/\$([^\n$]{1,200}?)\$/g, (full, inner) => {
    if (/[\\<>=≤≥≠±×÷≈→^_]/.test(inner) || /\d\s*(?:mm|cm|m|kg)\b/i.test(inner)) {
      return cleanMathExpr(inner);
    }
    return full;
  });

  // Also clean any stray LaTeX commands left outside $...$
  if (out.includes('\\')) {
    out = out
      .replace(/\\(?:text|mathrm|mathbf|textbf|textit|mathit|operatorname|mbox)\{([^{}]*)\}/g, '$1')
      .replace(/\\(?:leq|le)\b/g, '≤')
      .replace(/\\(?:geq|ge)\b/g, '≥')
      .replace(/\\(?:neq|ne)\b/g, '≠')
      .replace(/\\times\b/g, '×')
      .replace(/\\pm\b/g, '±')
      .replace(/\\approx\b/g, '≈')
      .replace(/\\(?:rightarrow|to)\b/g, '→')
      .replace(/\\cdot\b/g, '·')
      .replace(/\\div\b/g, '÷')
      .replace(/\\%/g, '%');
  }

  return out;
}

function getFileExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot).toLowerCase() : '';
}

export default function AssistantPanel({
  rawText,
  parsedEntriesCount,
  onToast,
  isActive = true,
}: AssistantPanelProps) {
  // Layout & panel tabs
  const [mobileSection, setMobileSection] = useState<'chat' | 'photos' | 'docs'>('chat');
  const [rightTab, setRightTab] = useState<'photos' | 'docs'>('photos');

  // Public data
  const [photos, setPhotos] = useState<ReferencePhoto[]>([]);
  const [docs, setDocs] = useState<ReferenceDoc[]>([]);
  const [loadingPhotos, setLoadingPhotos] = useState<boolean>(true);
  const [loadingDocs, setLoadingDocs] = useState<boolean>(true);

  // Filters
  const [photoSearch, setPhotoSearch] = useState<string>('');
  const [photoCategory, setPhotoCategory] = useState<'SEMUA' | 'TEPI' | 'PERMUKAAN' | 'UMUM'>('SEMUA');

  // Admin state (server-verified strictly for rizhalriady@gmail.com)
  const [adminStatus, setAdminStatus] = useState<AdminStatus>({ isAdmin: false });
  const [showAdminEntry] = useState<boolean>(() => isAdminEntryVisibleByContext());
  const [showLoginModal, setShowLoginModal] = useState<boolean>(false);
  const [authBusy, setAuthBusy] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Chat state (kept in memory across tab switches; clears on close/restart)
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState<string>('');
  const [includeActiveReport, setIncludeActiveReport] = useState<boolean>(true);
  const [chatAttachment, setChatAttachment] = useState<ChatAttachment | null>(null);
  const [chatLoading, setChatLoading] = useState<boolean>(false);
  const [relatedPrompts, setRelatedPrompts] = useState<string[]>(() => pickDiverseRelatedPrompts());
  const wasActiveRef = useRef<boolean>(isActive);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const chatFileInputRef = useRef<HTMLInputElement | null>(null);

  const refreshRelatedPrompts = useCallback(() => {
    setRelatedPrompts((prev) => pickDiverseRelatedPrompts(prev));
  }, []);

  // Modals: Lightbox
  const [lightboxPhoto, setLightboxPhoto] = useState<ReferencePhoto | null>(null);

  // Modals: Photo Upload / Edit
  const [photoModalMode, setPhotoModalMode] = useState<'create' | 'edit' | null>(null);
  const [editingPhoto, setEditingPhoto] = useState<ReferencePhoto | null>(null);
  const [photoDefectCode, setPhotoDefectCode] = useState<string>('');
  const [photoTitle, setPhotoTitle] = useState<string>('');
  const [photoDesc, setPhotoDesc] = useState<string>('');
  const [photoCat, setPhotoCat] = useState<'TEPI' | 'PERMUKAAN' | 'UMUM'>('PERMUKAAN');
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [photoSyncDrive, setPhotoSyncDrive] = useState<boolean>(true);
  const [photoSaving, setPhotoSaving] = useState<boolean>(false);
  const [photoFormError, setPhotoFormError] = useState<string | null>(null);

  // Modals: Doc Upload
  const [showDocModal, setShowDocModal] = useState<boolean>(false);
  const [docTitle, setDocTitle] = useState<string>('');
  const [docCategory, setDocCategory] = useState<string>(DOC_CATEGORIES[0]);
  const [docFile, setDocFile] = useState<File | null>(null);
  const [docSyncDrive, setDocSyncDrive] = useState<boolean>(true);
  const [docSaving, setDocSaving] = useState<boolean>(false);
  const [docFormError, setDocFormError] = useState<string | null>(null);
  const [extractingDocId, setExtractingDocId] = useState<string | null>(null);

  // Modals: Drive File Manager
  const [showDriveModal, setShowDriveModal] = useState<boolean>(false);
  const [driveFiles, setDriveFiles] = useState<DriveFileItem[]>([]);
  const [driveLoading, setDriveLoading] = useState<boolean>(false);
  const [driveSyncing, setDriveSyncing] = useState<boolean>(false);
  const [driveError, setDriveError] = useState<string | null>(null);

  // Custom Confirmation Modal
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  const [confirmDeleteDrive, setConfirmDeleteDrive] = useState<boolean>(false);
  const [confirmBusy, setConfirmBusy] = useState<boolean>(false);

  const [brokenPhotoIds, setBrokenPhotoIds] = useState<Record<string, boolean>>({});
  const autoSyncedRef = useRef<boolean>(false);

  const notify = useCallback(
    (msg: string, type: 'success' | 'info' = 'info') => {
      onToast?.(msg, type);
    },
    [onToast]
  );

  const runBackgroundDriveSync = useCallback(
    async (accessToken: string) => {
      setDriveSyncing(true);
      try {
        const syncRes = await fetch('/api/drive/sync', {
          method: 'POST',
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (!syncRes.ok) return;
        const syncData = (await syncRes.json()) as {
          importedPhotos?: number;
          importedDocs?: number;
          extractedDocImages?: number;
          photos?: ReferencePhoto[];
          docs?: ReferenceDoc[];
        };
        if (Array.isArray(syncData.photos)) setPhotos(sortByName(syncData.photos));
        if (Array.isArray(syncData.docs)) setDocs(sortByName(syncData.docs));
        const importedTotal =
          (syncData.importedPhotos || 0) +
          (syncData.importedDocs || 0) +
          (syncData.extractedDocImages || 0);
        if (importedTotal > 0) {
          const parts: string[] = [];
          if (syncData.importedPhotos) parts.push(`${syncData.importedPhotos} foto`);
          if (syncData.importedDocs) parts.push(`${syncData.importedDocs} dokumen`);
          if (syncData.extractedDocImages) {
            parts.push(`${syncData.extractedDocImages} gambar dari dokumen`);
          }
          notify(`Sinkronisasi otomatis Google Drive selesai: ${parts.join(', ')}.`, 'success');
        }
      } catch {
        // Non-blocking background sync
      } finally {
        setDriveSyncing(false);
      }
    },
    [notify]
  );

  // --- Data Loaders ---
  const fetchPhotos = useCallback(async () => {
    setLoadingPhotos(true);
    try {
      const res = await fetch('/api/reference-photos');
      if (!res.ok) throw new Error('Gagal memuat foto referensi.');
      const data = (await res.json()) as { photos?: ReferencePhoto[] };
      setPhotos(Array.isArray(data.photos) ? sortByName(data.photos) : []);
    } catch (err) {
      console.error('[Photos] Load error:', err);
    } finally {
      setLoadingPhotos(false);
    }
  }, []);

  const fetchDocs = useCallback(async () => {
    setLoadingDocs(true);
    try {
      const res = await fetch('/api/reference-docs');
      if (!res.ok) throw new Error('Gagal memuat dokumen rujukan.');
      const data = (await res.json()) as { docs?: ReferenceDoc[] };
      setDocs(Array.isArray(data.docs) ? sortByName(data.docs) : []);
    } catch (err) {
      console.error('[Docs] Load error:', err);
    } finally {
      setLoadingDocs(false);
    }
  }, []);

  const verifyAdminWithServer = useCallback(async (token: string): Promise<AdminStatus | null> => {
    const res = await fetch('/api/admin/status', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.status === 401 || res.status === 403) {
      const errBody = (await res.json().catch(() => ({}))) as { error?: string };
      return { isAdmin: false, email: errBody.error };
    }
    if (!res.ok) {
      throw new Error('Gagal memverifikasi status admin dengan server.');
    }
    return (await res.json()) as AdminStatus;
  }, []);

  const handleUnauthorized = useCallback(
    (status: number, message?: string) => {
      if (status === 401) {
        clearCachedToken();
        setAdminStatus({ isAdmin: false });
        notify(message || 'Sesi admin berakhir. Silakan masuk kembali.', 'info');
        return true;
      }
      return false;
    },
    [notify]
  );

  // Initial load
  useEffect(() => {
    fetchPhotos();
    fetchDocs();
  }, [fetchPhotos, fetchDocs]);

  // Listen to Firebase Auth state (only keeps admin active if in-memory token exists & server verified)
  useEffect(() => {
    const unsubscribe = initAuth(
      async (_user, token) => {
        try {
          const status = await verifyAdminWithServer(token);
          if (status?.isAdmin) {
            setAdminStatus(status);
            if (!autoSyncedRef.current) {
              autoSyncedRef.current = true;
              void runBackgroundDriveSync(token);
            }
          } else {
            setAdminStatus({ isAdmin: false });
          }
        } catch {
          setAdminStatus({ isAdmin: false });
        }
      },
      () => {
        autoSyncedRef.current = false;
        setAdminStatus({ isAdmin: false });
      }
    );
    return () => unsubscribe();
  }, [verifyAdminWithServer, runBackgroundDriveSync]);

  // Clean up any previously persisted chat so restarts always start fresh
  useEffect(() => {
    try {
      window.localStorage.removeItem('autocheckpro_ai_chat_v1');
    } catch {
      // Ignore storage errors
    }
  }, []);

  // Keyboard shortcut Ctrl+Shift+A / Alt+A to open hidden Admin Sign-In modal
  useEffect(() => {
    if (!isActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'a') || (e.altKey && e.key.toLowerCase() === 'a')) {
        e.preventDefault();
        setAuthError(null);
        setShowLoginModal(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isActive]);

  // Regenerate diverse suggested questions whenever the user opens the AI Assistant tab again
  useEffect(() => {
    if (isActive && !wasActiveRef.current && messages.length === 0) {
      setRelatedPrompts((prev) => pickDiverseRelatedPrompts(prev));
    }
    wasActiveRef.current = isActive;
  }, [isActive, messages.length]);

  // Scroll only inside the chat messages container (never hijack outer page scroll)
  useEffect(() => {
    if (!isActive || !chatScrollRef.current) return;
    if (messages.length === 0) {
      chatScrollRef.current.scrollTop = 0;
      return;
    }
    chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
  }, [messages, chatLoading, isActive]);

  // Clean up preview object URLs
  useEffect(() => {
    return () => {
      if (photoPreviewUrl && photoPreviewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(photoPreviewUrl);
      }
    };
  }, [photoPreviewUrl]);

  // Filtered photos
  const filteredPhotos = useMemo(() => {
    const q = photoSearch.trim().toLowerCase();
    return photos.filter((p) => {
      const catOk = photoCategory === 'SEMUA' || p.category === photoCategory;
      if (!catOk) return false;
      if (!q) return true;
      return (
        p.defectCode.toLowerCase().includes(q) ||
        p.title.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q)
      );
    });
  }, [photos, photoSearch, photoCategory]);

  // --- Admin Auth Actions ---
  const handleAdminGoogleLogin = async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      const res = await googleSignIn();
      if (!res) {
        setAuthError('Proses masuk dibatalkan.');
        return;
      }
      if (!isAdminEmail(res.user.email)) {
        await logout();
        setAdminStatus({ isAdmin: false });
        setAuthError(`Mode admin hanya diizinkan untuk akun ${ADMIN_EMAIL}.`);
        return;
      }
      const status = await verifyAdminWithServer(res.accessToken);
      if (!status?.isAdmin) {
        await logout();
        setAdminStatus({ isAdmin: false });
        setAuthError(`Akses ditolak. Mode admin hanya untuk ${ADMIN_EMAIL}.`);
        return;
      }
      setAdminStatus(status);
      setShowLoginModal(false);
      notify('Mode Admin aktif — Google Drive terhubung.', 'success');

      // Auto-sync any new reference photos/documents & extract .docx images in the background
      autoSyncedRef.current = true;
      void runBackgroundDriveSync(res.accessToken);
    } catch (err: any) {
      setAuthError(err?.message || 'Gagal masuk dengan Google.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleAdminLogout = async () => {
    try {
      await logout();
    } catch {
      clearCachedToken();
    }
    setAdminStatus({ isAdmin: false });
    setShowDriveModal(false);
    setPhotoModalMode(null);
    setShowDocModal(false);
    notify('Keluar dari mode admin.', 'info');
  };

  // --- Google Drive Management (Admin Only) ---
  const handleConnectDriveFolder = async () => {
    const token = await getAccessToken();
    if (!token) {
      setShowLoginModal(true);
      return;
    }
    setDriveSyncing(true);
    setDriveError(null);
    try {
      const res = await fetch('/api/drive/folder', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok) {
        if (!handleUnauthorized(res.status, data?.error)) {
          setDriveError(data?.error || 'Gagal menghubungkan folder Google Drive.');
          notify(data?.error || 'Gagal menghubungkan folder Drive.', 'info');
        }
        return;
      }
      setAdminStatus((prev) => ({
        ...prev,
        driveFolderId: data.folder?.driveFolderId,
        driveFolderName: data.folder?.driveFolderName,
        driveFolderUrl: data.folder?.driveFolderUrl,
      }));
      notify('Folder Google Drive siap digunakan.', 'success');
    } catch (err: any) {
      setDriveError(err?.message || 'Gagal menghubungi server.');
    } finally {
      setDriveSyncing(false);
    }
  };

  const handleSyncDrive = async () => {
    const token = await getAccessToken();
    if (!token) {
      setShowLoginModal(true);
      return;
    }
    setDriveSyncing(true);
    setDriveError(null);
    try {
      const res = await fetch('/api/drive/sync', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok) {
        if (!handleUnauthorized(res.status, data?.error)) {
          notify(data?.error || 'Sinkronisasi Google Drive gagal.', 'info');
        }
        return;
      }
      if (Array.isArray(data.photos)) setPhotos(sortByName(data.photos));
      if (Array.isArray(data.docs)) setDocs(sortByName(data.docs));
      const importedTotal =
        (data.importedPhotos || 0) +
        (data.importedDocs || 0) +
        (data.extractedDocImages || 0);
      const syncParts: string[] = [];
      if (data.importedPhotos) syncParts.push(`${data.importedPhotos} foto`);
      if (data.importedDocs) syncParts.push(`${data.importedDocs} dokumen`);
      if (data.extractedDocImages) {
        syncParts.push(`${data.extractedDocImages} gambar dari dokumen`);
      }
      notify(
        importedTotal > 0
          ? `Sinkronisasi selesai: ${syncParts.join(', ')}.`
          : 'Semua file Google Drive sudah sinkron.',
        'success'
      );
    } catch (err: any) {
      notify(err?.message || 'Sinkronisasi gagal.', 'info');
    } finally {
      setDriveSyncing(false);
    }
  };

  const openDriveManager = async () => {
    const token = await getAccessToken();
    if (!token) {
      setShowLoginModal(true);
      return;
    }
    setShowDriveModal(true);
    setDriveLoading(true);
    setDriveError(null);
    try {
      const res = await fetch('/api/drive/files', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok) {
        if (!handleUnauthorized(res.status, data?.error)) {
          setDriveError(data?.error || 'Gagal memuat daftar file Drive.');
        }
        return;
      }
      setDriveFiles(Array.isArray(data.files) ? data.files : []);
      if (data.folder) {
        setAdminStatus((prev) => ({
          ...prev,
          driveFolderId: data.folder.driveFolderId,
          driveFolderName: data.folder.driveFolderName,
          driveFolderUrl: data.folder.driveFolderUrl,
        }));
      }
    } catch (err: any) {
      setDriveError(err?.message || 'Gagal memuat file Google Drive.');
    } finally {
      setDriveLoading(false);
    }
  };

  const requestDeleteDriveFile = (file: DriveFileItem) => {
    setConfirmDeleteDrive(false);
    setConfirmState({
      title: 'Hapus File dari Google Drive',
      message: `Hapus file "${file.name}" secara permanen dari Google Drive? Tautan lokal di aplikasi akan dilepas.`,
      confirmLabel: 'Hapus dari Drive',
      danger: true,
      onConfirm: async () => {
        const token = await getAccessToken();
        if (!token) return;
        const res = await fetch(`/api/drive/files/${encodeURIComponent(file.id)}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (!handleUnauthorized(res.status, data?.error)) {
            throw new Error(data?.error || 'Gagal menghapus file Drive.');
          }
          return;
        }
        setDriveFiles((prev) => prev.filter((f) => f.id !== file.id));
        fetchPhotos();
        fetchDocs();
        notify('File dihapus dari Google Drive.', 'success');
      },
    });
  };

  // --- Photo CRUD (Admin Only) ---
  const openCreatePhotoModal = () => {
    setPhotoModalMode('create');
    setEditingPhoto(null);
    setPhotoDefectCode('');
    setPhotoTitle('');
    setPhotoDesc('');
    setPhotoCat('PERMUKAAN');
    setPhotoFile(null);
    setPhotoPreviewUrl(null);
    setPhotoSyncDrive(true);
    setPhotoFormError(null);
  };

  const openEditPhotoModal = (photo: ReferencePhoto) => {
    setPhotoModalMode('edit');
    setEditingPhoto(photo);
    setPhotoDefectCode(photo.defectCode);
    setPhotoTitle(photo.title);
    setPhotoDesc(photo.description);
    setPhotoCat(photo.category);
    setPhotoFile(null);
    setPhotoPreviewUrl(`/api/reference-photos/${encodeURIComponent(photo.id)}/file`);
    setPhotoSyncDrive(Boolean(photo.driveFileId));
    setPhotoFormError(null);
  };

  const handlePhotoFileSelect = (file: File | null) => {
    if (!file) return;
    if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
      setPhotoFormError('Format gambar harus JPG, PNG, WEBP, atau GIF.');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setPhotoFormError('Ukuran foto maksimal 8 MB.');
      return;
    }
    setPhotoFormError(null);
    setPhotoFile(file);
    if (photoPreviewUrl && photoPreviewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(photoPreviewUrl);
    }
    setPhotoPreviewUrl(URL.createObjectURL(file));
  };

  const executePhotoSave = async () => {
    const token = await getAccessToken();
    if (!token) {
      setShowLoginModal(true);
      return;
    }
    setPhotoSaving(true);
    setPhotoFormError(null);
    try {
      let dataBase64: string | undefined;
      if (photoFile) {
        dataBase64 = await readFileAsBase64(photoFile);
      }

      if (photoModalMode === 'create') {
        const res = await fetch('/api/reference-photos', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            defectCode: photoDefectCode.trim(),
            title: photoTitle.trim(),
            description: photoDesc.trim(),
            category: photoCat,
            filename: photoFile?.name || `${photoDefectCode.trim()}.jpg`,
            mimeType: photoFile?.type || 'image/jpeg',
            dataBase64,
            syncToDrive: photoSyncDrive,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          if (!handleUnauthorized(res.status, data?.error)) {
            setPhotoFormError(data?.error || 'Gagal mengunggah foto.');
          }
          return;
        }
        if (data.photo) {
          setPhotos((prev) => sortByName([data.photo, ...prev]));
        }
        setPhotoModalMode(null);
        notify(
          data.warning ? data.warning : 'Foto referensi berhasil diunggah.',
          data.warning ? 'info' : 'success'
        );
      } else if (photoModalMode === 'edit' && editingPhoto) {
        const res = await fetch(`/api/reference-photos/${encodeURIComponent(editingPhoto.id)}`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            defectCode: photoDefectCode.trim(),
            title: photoTitle.trim(),
            description: photoDesc.trim(),
            category: photoCat,
            ...(dataBase64 && photoFile
              ? {
                  filename: photoFile.name,
                  mimeType: photoFile.type,
                  dataBase64,
                }
              : {}),
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          if (!handleUnauthorized(res.status, data?.error)) {
            setPhotoFormError(data?.error || 'Gagal memperbarui foto.');
          }
          return;
        }
        if (data.photo) {
          setPhotos((prev) => sortByName(prev.map((p) => (p.id === data.photo.id ? data.photo : p))));
        }
        setPhotoModalMode(null);
        notify(
          data.warning ? data.warning : 'Foto referensi berhasil diperbarui.',
          data.warning ? 'info' : 'success'
        );
      }
    } catch (err: any) {
      setPhotoFormError(err?.message || 'Terjadi kesalahan saat menyimpan foto.');
    } finally {
      setPhotoSaving(false);
    }
  };

  const handlePhotoSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!photoDefectCode.trim() || !photoTitle.trim()) {
      setPhotoFormError('Kode cacat dan judul wajib diisi.');
      return;
    }
    if (photoModalMode === 'create' && !photoFile) {
      setPhotoFormError('Pilih file foto terlebih dahulu.');
      return;
    }
    // Require explicit confirmation before replacing a Drive-linked photo file
    if (photoModalMode === 'edit' && editingPhoto?.driveFileId && photoFile) {
      setConfirmDeleteDrive(false);
      setConfirmState({
        title: 'Ganti Gambar di Google Drive',
        message: `Gambar baru akan menimpa file "${editingPhoto.title}" yang tertaut di Google Drive. Lanjutkan?`,
        confirmLabel: 'Ya, Ganti Gambar',
        onConfirm: async () => {
          await executePhotoSave();
        },
      });
      return;
    }
    await executePhotoSave();
  };

  const requestDeletePhoto = (photo: ReferencePhoto) => {
    setConfirmDeleteDrive(false);
    setConfirmState({
      title: 'Hapus Foto Referensi',
      message: `Hapus foto "[${photo.defectCode}] ${photo.title}" dari galeri Auto Check Pro?`,
      confirmLabel: 'Hapus Foto',
      danger: true,
      showDriveOption: Boolean(photo.driveFileId),
      driveOptionLabel: 'Hapus juga salinan file di Google Drive',
      onConfirm: async (deleteFromDrive) => {
        const token = await getAccessToken();
        if (!token) return;
        const res = await fetch(
          `/api/reference-photos/${encodeURIComponent(photo.id)}?deleteFromDrive=${deleteFromDrive ? 'true' : 'false'}`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${token}` },
          }
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (!handleUnauthorized(res.status, data?.error)) {
            throw new Error(data?.error || 'Gagal menghapus foto.');
          }
          return;
        }
        setPhotos((prev) => prev.filter((p) => p.id !== photo.id));
        if (lightboxPhoto?.id === photo.id) setLightboxPhoto(null);
        notify(data?.warning || 'Foto referensi dihapus.', data?.warning ? 'info' : 'success');
      },
    });
  };

  // --- Reference Document CRUD (Admin Only) ---
  const openDocUploadModal = () => {
    setDocTitle('');
    setDocCategory(DOC_CATEGORIES[0]);
    setDocFile(null);
    setDocSyncDrive(true);
    setDocFormError(null);
    setShowDocModal(true);
  };

  const handleDocFileSelect = (file: File | null) => {
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) {
      setDocFormError('Ukuran dokumen maksimal 15 MB.');
      return;
    }
    const normalized = file.name.trim().toLowerCase();
    const duplicate = docs.find((d) => d.filename.trim().toLowerCase() === normalized);
    if (duplicate) {
      setDocFile(null);
      setDocFormError(`File "${duplicate.filename}" sudah ada dalam aplikasi.`);
      return;
    }
    setDocFormError(null);
    setDocFile(file);
    if (!docTitle.trim()) {
      setDocTitle(file.name.replace(/\.[^.]+$/, ''));
    }
  };

  const handleDocSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!docFile) {
      setDocFormError('Pilih file dokumen terlebih dahulu.');
      return;
    }
    const token = await getAccessToken();
    if (!token) {
      setShowLoginModal(true);
      return;
    }
    setDocSaving(true);
    setDocFormError(null);
    try {
      const dataBase64 = await readFileAsBase64(docFile);
      const res = await fetch('/api/reference-docs', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          title: docTitle.trim() || docFile.name,
          category: docCategory,
          filename: docFile.name,
          mimeType: docFile.type || 'application/octet-stream',
          dataBase64,
          syncToDrive: docSyncDrive,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (!handleUnauthorized(res.status, data?.error)) {
          setDocFormError(data?.error || 'Gagal mengunggah dokumen.');
        }
        return;
      }
      if (data.doc) {
        setDocs((prev) => sortByName([data.doc, ...prev]));
      }
      if (Array.isArray(data.photos)) {
        setPhotos(sortByName(data.photos));
      } else if ((data.extractedImagesCount || 0) > 0) {
        void fetchPhotos();
      }
      setShowDocModal(false);
      const extractedCount = Number(data.extractedImagesCount || 0);
      notify(
        data.warning
          ? data.warning
          : extractedCount > 0
          ? `Dokumen ditambahkan & ${extractedCount} gambar berhasil diekstrak.`
          : 'Dokumen rujukan berhasil ditambahkan untuk Asisten AI.',
        data.warning ? 'info' : 'success'
      );
    } catch (err: any) {
      setDocFormError(err?.message || 'Gagal mengunggah dokumen.');
    } finally {
      setDocSaving(false);
    }
  };

  const handleExtractDocImages = async (doc: ReferenceDoc) => {
    const token = await getAccessToken();
    if (!token) {
      setShowLoginModal(true);
      return;
    }
    setExtractingDocId(doc.id);
    try {
      const res = await fetch(`/api/reference-docs/${encodeURIComponent(doc.id)}/extract-images`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (!handleUnauthorized(res.status, data?.error)) {
          notify(data?.error || 'Gagal mengekstrak gambar dari dokumen.', 'info');
        }
        return;
      }
      if (data.doc) {
        setDocs((prev) => sortByName(prev.map((d) => (d.id === data.doc.id ? data.doc : d))));
      }
      if (Array.isArray(data.photos)) {
        setPhotos(sortByName(data.photos));
      }
      const count = Number(data.extractedImagesCount || 0);
      notify(
        count > 0
          ? `${count} gambar berhasil diekstrak dari "${doc.title}".`
          : `Tidak ditemukan gambar baru pada "${doc.title}".`,
        'success'
      );
    } catch (err: any) {
      notify(err?.message || 'Gagal mengekstrak gambar.', 'info');
    } finally {
      setExtractingDocId(null);
    }
  };

  const requestDeleteDoc = (doc: ReferenceDoc) => {
    setConfirmDeleteDrive(false);
    setConfirmState({
      title: 'Hapus Dokumen Rujukan',
      message: `Hapus dokumen "${doc.title}" dari basis rujukan Asisten AI?`,
      confirmLabel: 'Hapus Dokumen',
      danger: true,
      showDriveOption: Boolean(doc.driveFileId),
      driveOptionLabel: 'Hapus juga salinan file di Google Drive',
      onConfirm: async (deleteFromDrive) => {
        const token = await getAccessToken();
        if (!token) return;
        const res = await fetch(
          `/api/reference-docs/${encodeURIComponent(doc.id)}?deleteFromDrive=${deleteFromDrive ? 'true' : 'false'}`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${token}` },
          }
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (!handleUnauthorized(res.status, data?.error)) {
            throw new Error(data?.error || 'Gagal menghapus dokumen.');
          }
          return;
        }
        setDocs((prev) => prev.filter((d) => d.id !== doc.id));
        setPhotos((prev) => prev.filter((p) => p.sourceDocId !== doc.id));
        if (lightboxPhoto?.sourceDocId === doc.id) {
          setLightboxPhoto(null);
        }
        notify(
          data?.warning ||
            (data?.removedPhotosCount
              ? `Dokumen & ${data.removedPhotosCount} gambar terkait dihapus.`
              : 'Dokumen rujukan dihapus.'),
          data?.warning ? 'info' : 'success'
        );
      },
    });
  };

  // --- AI Chat Actions ---
  const handleChatFileSelect = async (file: File | null) => {
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
      notify('Ukuran lampiran chat maksimal 8 MB.', 'info');
      return;
    }
    const ext = getFileExtension(file.name);
    let kind: ChatAttachment['kind'] = 'file';
    if (ALLOWED_IMAGE_TYPES.includes(file.type)) {
      kind = 'image';
    } else if (file.type === 'application/pdf' || ext === '.pdf') {
      kind = 'document';
    } else if (
      ext === '.docx' ||
      file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    ) {
      kind = 'docx';
    } else if (
      ['.txt', '.md', '.csv', '.tsv', '.json', '.xml', '.yaml', '.yml', '.log'].includes(ext) ||
      file.type.startsWith('text/')
    ) {
      kind = 'text';
    }
    try {
      const dataBase64 = await readFileAsBase64(file);
      const previewUrl = kind === 'image' ? URL.createObjectURL(file) : undefined;
      setChatAttachment({
        name: file.name,
        mimeType:
          kind === 'document'
            ? 'application/pdf'
            : kind === 'docx'
            ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
            : file.type || 'application/octet-stream',
        dataBase64,
        kind,
        previewUrl,
      });
    } catch {
      notify('Gagal membaca lampiran.', 'info');
    }
  };

  const sendChatMessage = async (textOverride?: string) => {
    const text = (textOverride ?? chatInput).trim();
    if (!text && !chatAttachment) return;
    if (chatLoading) return;

    const currentAttachment = chatAttachment;
    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: text || `Lampiran: ${currentAttachment?.name}`,
      timestamp: new Date().toISOString(),
      attachmentName: currentAttachment?.name,
      attachmentPreviewUrl: currentAttachment?.previewUrl,
    };

    const assistantId = `a_${Date.now() + 1}`;
    const priorHistory = messages
      .filter((m) => !m.isError)
      .slice(-6)
      .map((m) => ({ role: m.role, text: m.text }));

    setMessages((prev) => [...prev, userMsg]);
    setChatInput('');
    setChatAttachment(null);
    setChatLoading(true);

    let streamedText = '';
    let streamedPhotos: ReferencePhoto[] | undefined;
    let addedBubble = false;

    const updateAssistantBubble = (
      nextText: string,
      isError = false,
      nextPhotos?: ReferencePhoto[]
    ) => {
      if (nextPhotos !== undefined) {
        streamedPhotos = nextPhotos;
      }
      if (!addedBubble) {
        addedBubble = true;
        setMessages((prev) => [
          ...prev,
          {
            id: assistantId,
            role: 'assistant',
            text: nextText,
            timestamp: new Date().toISOString(),
            photos: streamedPhotos && streamedPhotos.length > 0 ? streamedPhotos : undefined,
            isError,
          },
        ]);
      } else {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  text: nextText,
                  photos: streamedPhotos && streamedPhotos.length > 0 ? streamedPhotos : m.photos,
                  isError,
                }
              : m
          )
        );
      }
    };

    try {
      const res = await fetch('/api/assistant-chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        },
        body: JSON.stringify({
          message: text,
          history: priorHistory,
          activeReport: includeActiveReport && rawText.trim() ? rawText : '',
          stream: true,
          attachment: currentAttachment
            ? {
                name: currentAttachment.name,
                mimeType: currentAttachment.mimeType,
                dataBase64: currentAttachment.dataBase64,
                kind: currentAttachment.kind,
              }
            : undefined,
        }),
      });

      const contentType = res.headers.get('content-type') || '';

      if (!res.ok || !contentType.includes('text/event-stream') || !res.body) {
        const data = (await res.json().catch(() => ({}))) as {
          reply?: string;
          photos?: ReferencePhoto[];
          error?: string;
        };
        if (!res.ok || (!data.reply && (!data.photos || data.photos.length === 0))) {
          updateAssistantBubble(
            data.error || 'Terjadi kendala saat menghubungi Asisten AI. Silakan coba lagi.',
            true
          );
          return;
        }
        updateAssistantBubble(data.reply || 'Berikut foto referensi yang sesuai:', false, data.photos);
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) continue;
          const jsonStr = line.slice(5).trim();
          if (!jsonStr) continue;
          try {
            const payload = JSON.parse(jsonStr) as {
              delta?: string;
              photos?: ReferencePhoto[];
              error?: string;
              done?: boolean;
            };
            if (Array.isArray(payload.photos)) {
              streamedPhotos = payload.photos;
              if (payload.photos.length > 0 && !payload.delta) {
                updateAssistantBubble(streamedText, false, payload.photos);
              }
            }
            if (payload.delta) {
              streamedText += payload.delta;
              updateAssistantBubble(streamedText, false, streamedPhotos);
            } else if (payload.error) {
              updateAssistantBubble(streamedText || payload.error, !streamedText);
            }
          } catch {
            // Ignore partial JSON chunk
          }
        }
      }

      if (!streamedText.trim() && (!streamedPhotos || streamedPhotos.length === 0) && !addedBubble) {
        updateAssistantBubble(
          'Asisten AI tidak mengembalikan teks jawaban. Silakan coba lagi.',
          true
        );
      }
    } catch (err: any) {
      updateAssistantBubble(
        streamedText || err?.message || 'Koneksi ke server terputus. Silakan coba lagi.',
        !streamedText
      );
    } finally {
      setChatLoading(false);
    }
  };

  const handleConfirmExecute = async () => {
    if (!confirmState) return;
    setConfirmBusy(true);
    try {
      await confirmState.onConfirm(confirmDeleteDrive);
      setConfirmState(null);
    } catch (err: any) {
      notify(err?.message || 'Tindakan gagal dilakukan.', 'info');
    } finally {
      setConfirmBusy(false);
    }
  };

  const isAdmin = adminStatus.isAdmin;

  return (
    <div className="h-full min-h-0 flex flex-col gap-2.5">
      {/* Mobile / Tablet Sub-Tab Switcher (Admin Only) */}
      {isAdmin && (
        <div className="grid grid-cols-3 gap-1.5 bg-slate-100 p-1 rounded-xl border border-slate-200/70 lg:hidden shrink-0">
          <button
            onClick={() => setMobileSection('chat')}
            className={`py-2 px-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              mobileSection === 'chat'
                ? 'bg-white text-indigo-600 shadow-xs border border-slate-200/60'
                : 'text-slate-600'
            }`}
          >
            <Bot className="h-3.5 w-3.5" />
            <span>Chat AI</span>
          </button>
          <button
            onClick={() => {
              setMobileSection('photos');
              setRightTab('photos');
            }}
            className={`py-2 px-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              mobileSection === 'photos'
                ? 'bg-white text-indigo-600 shadow-xs border border-slate-200/60'
                : 'text-slate-600'
            }`}
          >
            <ImageIcon className="h-3.5 w-3.5" />
            <span>Foto ({photos.length})</span>
          </button>
          <button
            onClick={() => {
              setMobileSection('docs');
              setRightTab('docs');
            }}
            className={`py-2 px-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              mobileSection === 'docs'
                ? 'bg-white text-indigo-600 shadow-xs border border-slate-200/60'
                : 'text-slate-600'
            }`}
          >
            <BookOpen className="h-3.5 w-3.5" />
            <span>Dokumen ({docs.length})</span>
          </button>
        </div>
      )}

      {/* Main Workspace (Chat-Only when published/non-admin; Split view when Admin) */}
      <div
        className={
          isAdmin
            ? 'flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 lg:grid-rows-[auto_1fr] gap-x-5 gap-y-2.5'
            : 'flex-1 min-h-0 max-w-4xl w-full mx-auto flex flex-col gap-2.5'
        }
      >
        {/* Top Compact Header Card (matches reference layout) */}
        <div
          className={`${
            isAdmin ? 'lg:col-span-7 lg:col-start-1 lg:row-start-1' : 'w-full'
          } bg-white rounded-2xl border border-slate-200/80 shadow-xs px-4 py-2.5 flex items-center justify-between gap-3 shrink-0 ${
            isAdmin && mobileSection !== 'chat' ? 'hidden lg:flex' : 'flex'
          }`}
        >
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-indigo-600 mb-0.5">
              <Sparkles className="h-3.5 w-3.5 shrink-0" />
              <span className="text-[10px] font-extrabold tracking-widest uppercase">
                Asisten AI
              </span>
            </div>
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900 tracking-tight leading-tight">
              Asisten AI Kualitas RSS
            </h2>
            <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5">
              Respon Cepat • Mendukung Penampilan Foto Referensi Cacat
            </p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {/* Hidden on published non-admin URLs unless ?admin=1 or Ctrl+Shift+A */}
            {!isAdmin && showAdminEntry && (
              <button
                onClick={() => {
                  setAuthError(null);
                  setShowLoginModal(true);
                }}
                className="text-[11px] font-semibold text-slate-500 hover:text-indigo-600 px-2.5 py-1.5 rounded-lg hover:bg-slate-50 border border-slate-200/70 transition-colors cursor-pointer flex items-center gap-1"
                title="Masuk mode admin"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>Admin</span>
              </button>
            )}
            {messages.length > 0 && (
              <button
                onClick={() => {
                  setMessages([]);
                  refreshRelatedPrompts();
                }}
                title="Bersihkan percakapan"
                className="p-2 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        {/* LEFT COLUMN: AI ASSISTANT CHAT BOX */}
        <section
          className={`${isAdmin ? 'lg:col-span-7 lg:col-start-1 lg:row-start-2 h-full' : 'w-full flex-1'} min-h-0 bg-white rounded-2xl border border-slate-200/80 shadow-xs flex flex-col overflow-hidden ${
            isAdmin && mobileSection !== 'chat' ? 'hidden lg:flex' : 'flex'
          }`}
        >
          {/* Minimal Admin Info Strip (non-admin view stays completely clean) */}
          {isAdmin && (
            <div className="px-4 py-2 border-b border-slate-100 bg-slate-50/70 flex items-center justify-between gap-2 shrink-0">
              <span className="text-[11px] font-semibold text-slate-500 truncate">
                Rujukan aktif: {docs.length} dokumen · {photos.length} foto cacat
              </span>
            </div>
          )}

          {/* Chat Messages */}
          <div ref={chatScrollRef} className="flex-1 overflow-y-auto p-3.5 sm:p-4 space-y-4 liquid-chat-surface">
            {messages.length === 0 ? (
              <div className="flex items-start gap-2.5 sm:gap-3">
                <div className="h-9 w-9 rounded-xl bg-indigo-50 text-indigo-600 border border-indigo-100 flex items-center justify-center shrink-0 mt-0.5 shadow-2xs">
                  <Bot className="h-4.5 w-4.5" />
                </div>

                <div className="flex-1 min-w-0 space-y-3">
                  {/* Welcome Bubble */}
                  <div className="rounded-2xl border border-slate-200/80 bg-white shadow-2xs p-4 text-xs leading-relaxed text-slate-700 space-y-2.5">
                    <p>
                      Halo rekan kerja! Saya adalah{' '}
                      <span className="font-semibold text-indigo-600">Asisten AI Kualitas RSS</span>.
                    </p>
                    <p>
                      Ada gejala cacat, SOP pengerolan panas, atau foto referensi cacat yang ingin
                      Anda tanyakan? Saya dibekali seluruh isi{' '}
                      <span className="font-semibold text-indigo-600">
                        Buku Panduan Pengerolan Cacat Kualitas RSS 2026
                      </span>{' '}
                      beserta katalog gambar cacatnya.
                    </p>
                    <p className="text-slate-600">
                      Tanyakan apa saja, misal:{' '}
                      <em className="italic text-slate-700">&apos;Cara mengatasi gelombang tepi?&apos;</em>{' '}
                      atau{' '}
                      <em className="italic text-slate-700">
                        &apos;Tunjukkan gambar cacat R04 tingkat H&apos;
                      </em>
                    </p>
                  </div>

                  {/* Related Questions Card */}
                  <div className="rounded-2xl border border-slate-200/80 bg-white shadow-2xs p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 px-0.5">
                      <div className="flex items-center gap-1.5">
                        <HelpCircle className="h-4 w-4 text-indigo-600 shrink-0" />
                        <span className="text-[11px] font-bold tracking-wider uppercase text-slate-500">
                          Pertanyaan Terkait
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={refreshRelatedPrompts}
                        title="Ganti saran pertanyaan"
                        className="p-1 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 transition-colors cursor-pointer"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="space-y-2">
                      {relatedPrompts.map((prompt) => (
                        <button
                          key={prompt}
                          type="button"
                          onClick={() => sendChatMessage(prompt)}
                          className="w-full px-3.5 py-3 rounded-xl border border-slate-200/80 bg-white hover:bg-indigo-50/50 hover:border-indigo-300 flex items-center justify-between gap-3 text-left text-xs font-medium text-slate-800 transition-colors cursor-pointer group shadow-2xs"
                        >
                          <span className="leading-snug">{prompt}</span>
                          <Send className="h-3.5 w-3.5 text-indigo-600 shrink-0 group-hover:translate-x-0.5 transition-transform" />
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[88%] sm:max-w-[82%] rounded-2xl px-4 py-3 text-xs leading-relaxed shadow-2xs ${
                      msg.role === 'user'
                        ? 'liquid-chat-bubble-user rounded-br-md'
                        : msg.isError
                        ? 'bg-rose-50 text-rose-800 border border-rose-200 rounded-bl-md'
                        : 'bg-white text-slate-800 border border-slate-200/80 rounded-bl-md'
                    }`}
                  >
                    {msg.attachmentPreviewUrl && (
                      <img
                        src={msg.attachmentPreviewUrl}
                        alt={msg.attachmentName || 'Lampiran'}
                        className="max-h-48 rounded-lg mb-2 object-cover border border-white/20"
                      />
                    )}
                    {msg.attachmentName && !msg.attachmentPreviewUrl && (
                      <div
                        className={`flex items-center gap-1.5 text-[11px] font-semibold mb-2 px-2.5 py-1.5 rounded-lg ${
                          msg.role === 'user' ? 'bg-white/15 text-white' : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        <FileText className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{msg.attachmentName}</span>
                      </div>
                    )}
                    {msg.role === 'assistant' && !msg.isError ? (
                      <div className="chat-markdown text-slate-800">
                        <ReactMarkdown>{formatReadableAssistantText(msg.text)}</ReactMarkdown>
                      </div>
                    ) : (
                      <p className="whitespace-pre-wrap break-words">{msg.text}</p>
                    )}
                    {msg.photos && msg.photos.length > 0 && (
                      <div
                        className={`mt-2.5 grid gap-2 ${
                          msg.photos.length === 1 ? 'grid-cols-1' : 'grid-cols-2'
                        }`}
                      >
                        {msg.photos.map((photo) => {
                          const isDefect = isDefectCodePhoto(photo.defectCode);
                          const cleanName = isDefect ? getCleanPhotoLabel(photo) : '';
                          const categoryLabel = isDefect ? formatCategoryLabel(photo.category) : '';
                          const contextCaption = !isDefect ? getCleanContextCaption(photo) : '';
                          return (
                            <button
                              key={photo.id}
                              type="button"
                              onClick={() => setLightboxPhoto(photo)}
                              className="text-left rounded-xl overflow-hidden border border-slate-200 bg-slate-50 hover:border-indigo-300 transition-colors cursor-pointer group flex flex-col"
                            >
                              <div className="aspect-[4/3] w-full bg-slate-100 overflow-hidden flex items-center justify-center">
                                {brokenPhotoIds[photo.id] ? (
                                  <div className="flex flex-col items-center justify-center gap-1 px-2 text-center text-slate-400">
                                    <span className="text-[10px] font-semibold">Gambar gagal dimuat</span>
                                  </div>
                                ) : (
                                  <img
                                    src={`/api/reference-photos/${encodeURIComponent(photo.id)}/file`}
                                    alt={isDefect ? `${photo.defectCode} - ${cleanName}` : contextCaption || 'Gambar referensi'}
                                    onError={() =>
                                      setBrokenPhotoIds((prev) => ({ ...prev, [photo.id]: true }))
                                    }
                                    className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform"
                                  />
                                )}
                              </div>
                              {isDefect ? (
                                <div className="px-2.5 py-2 space-y-1">
                                  <div className="flex items-center gap-1 flex-wrap">
                                    <span className="inline-block text-[9px] font-extrabold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded px-1.5 py-0.5">
                                      {photo.defectCode}
                                    </span>
                                    <span
                                      className={`inline-block text-[9px] font-bold rounded px-1.5 py-0.5 border ${
                                        photo.category === 'TEPI'
                                          ? 'text-teal-700 bg-teal-50 border-teal-200'
                                          : photo.category === 'PERMUKAAN'
                                          ? 'text-indigo-700 bg-indigo-50 border-indigo-200'
                                          : 'text-slate-600 bg-slate-100 border-slate-200'
                                      }`}
                                    >
                                      {categoryLabel}
                                    </span>
                                  </div>
                                  <p className="text-[11px] font-bold text-slate-900 line-clamp-2 leading-snug">
                                    {cleanName}
                                  </p>
                                  <p className="text-[10px] font-medium text-slate-600">
                                    Tingkat: {photo.severityLevel || '-'}
                                  </p>
                                </div>
                              ) : contextCaption ? (
                                <div className="px-2.5 py-2">
                                  <p className="text-[11px] font-medium text-slate-700 line-clamp-3 leading-snug">
                                    {contextCaption}
                                  </p>
                                </div>
                              ) : null}
                            </button>
                          );
                        })}
                      </div>
                    )}
                    <div
                      className={`text-[10px] mt-1.5 ${
                        msg.role === 'user'
                          ? 'text-indigo-200 text-right'
                          : msg.isError
                          ? 'text-rose-500'
                          : 'text-slate-400'
                      }`}
                    >
                      {formatTime(msg.timestamp)}
                    </div>
                  </div>
                </div>
              ))
            )}

            {chatLoading && messages[messages.length - 1]?.role !== 'assistant' && (
              <div className="flex justify-start">
                <div className="bg-white border border-slate-200/80 rounded-2xl rounded-bl-md px-4 py-3 flex items-center gap-2 text-xs text-slate-500 shadow-2xs">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-600" />
                  <span>Menyiapkan jawaban...</span>
                </div>
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          {/* Chat Composer */}
          <div className="liquid-composer-bar px-3.5 py-3 space-y-2 shrink-0">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-500 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeActiveReport}
                  onChange={(e) => setIncludeActiveReport(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>
                  Sertakan draft laporan aktif
                  {parsedEntriesCount > 0 ? ` (${parsedEntriesCount} baris)` : ''}
                </span>
              </label>

              {chatAttachment && (
                <div className="inline-flex items-center gap-1.5 bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-lg px-2.5 py-1 text-[11px] font-semibold max-w-[240px]">
                  {chatAttachment.kind === 'image' ? (
                    <ImageIcon className="h-3 w-3 shrink-0" />
                  ) : (
                    <FileText className="h-3 w-3 shrink-0" />
                  )}
                  <span className="truncate">{chatAttachment.name}</span>
                  <button
                    onClick={() => setChatAttachment(null)}
                    className="hover:text-rose-600 cursor-pointer"
                    title="Hapus lampiran"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendChatMessage();
              }}
              className="flex items-center gap-2"
            >
              <input
                ref={chatFileInputRef}
                type="file"
                className="hidden"
                onChange={(e) => {
                  handleChatFileSelect(e.target.files?.[0] || null);
                  e.target.value = '';
                }}
              />
              <div className="flex-1 flex items-center gap-1.5 rounded-full liquid-composer-pill focus-within:border-indigo-400 focus-within:ring-2 focus-within:ring-indigo-200/60 pl-2 pr-3 py-1.5 transition-all">
                <button
                  type="button"
                  onClick={() => chatFileInputRef.current?.click()}
                  title="Lampirkan file apa saja (maks 8 MB)"
                  className="h-8 w-8 rounded-xl text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                >
                  <Paperclip className="h-4 w-4" />
                </button>
                <textarea
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      sendChatMessage();
                    }
                  }}
                  rows={1}
                  placeholder="Tanyakan penanganan, penyebab, atau foto cacat..."
                  className="flex-1 resize-none bg-transparent py-1.5 text-xs text-slate-900 placeholder:text-slate-400 outline-none max-h-24"
                />
              </div>
              <button
                type="submit"
                disabled={chatLoading || (!chatInput.trim() && !chatAttachment)}
                aria-label="Kirim pertanyaan"
                className={`h-11 w-11 rounded-full flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                  chatInput.trim() || chatAttachment
                    ? 'bg-indigo-600 hover:bg-indigo-700 text-white shadow-xs'
                    : 'bg-slate-100 text-slate-500 disabled:opacity-70 disabled:cursor-not-allowed'
                }`}
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          </div>
        </section>

        {/* RIGHT COLUMN: FOTO REFERENSI CACAT & DOKUMEN RUJUKAN (ADMIN ONLY) */}
        {isAdmin && (
        <section
          className={`lg:col-span-5 lg:col-start-8 lg:row-start-1 lg:row-span-2 h-full min-h-0 bg-white rounded-2xl border border-slate-200/80 shadow-xs flex flex-col overflow-hidden ${
            mobileSection === 'chat' ? 'hidden lg:flex' : 'flex'
          }`}
        >
          {/* Right Panel Tabs */}
          <div className="px-3.5 pt-3 pb-2.5 border-b border-slate-200/80 bg-slate-50/70 shrink-0 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex bg-slate-200/70 p-0.5 rounded-lg">
                <button
                  onClick={() => {
                    setRightTab('photos');
                    setMobileSection('photos');
                  }}
                  className={`px-3 py-1.5 rounded-md text-[11px] font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                    rightTab === 'photos'
                      ? 'bg-white text-indigo-700 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <ImageIcon className="h-3.5 w-3.5" />
                  <span>Foto Referensi ({photos.length})</span>
                </button>
                <button
                  onClick={() => {
                    setRightTab('docs');
                    setMobileSection('docs');
                  }}
                  className={`px-3 py-1.5 rounded-md text-[11px] font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                    rightTab === 'docs'
                      ? 'bg-white text-indigo-700 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <BookOpen className="h-3.5 w-3.5" />
                  <span>Dokumen ({docs.length})</span>
                </button>
              </div>

            </div>

            {/* ADMIN-ONLY GOOGLE DRIVE TOOLBAR (strictly rendered only for verified rizhalriady@gmail.com) */}
            {isAdmin && (
              <div className="bg-indigo-50/80 border border-indigo-200/80 rounded-xl p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <ShieldCheck className="h-3.5 w-3.5 text-indigo-600 shrink-0" />
                    <span className="text-[11px] font-bold text-indigo-900 truncate">
                      Admin: {adminStatus.email}
                    </span>
                  </div>
                  <button
                    onClick={handleAdminLogout}
                    className="text-[10px] font-bold text-rose-600 hover:text-rose-700 bg-white border border-rose-200 px-2 py-1 rounded-md flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <LogOut className="h-3 w-3" />
                    <span>Keluar</span>
                  </button>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  <button
                    onClick={handleConnectDriveFolder}
                    disabled={driveSyncing}
                    className="text-[11px] font-semibold bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 px-2.5 py-1.5 rounded-lg flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <FolderOpen className="h-3.5 w-3.5 text-indigo-600" />
                    <span>{adminStatus.driveFolderId ? 'Folder Terhubung' : 'Buat Folder Drive'}</span>
                  </button>
                  <button
                    onClick={handleSyncDrive}
                    disabled={driveSyncing}
                    className="text-[11px] font-semibold bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 px-2.5 py-1.5 rounded-lg flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 text-emerald-600 ${driveSyncing ? 'animate-spin' : ''}`} />
                    <span>Sinkronkan</span>
                  </button>
                  <button
                    onClick={openDriveManager}
                    className="text-[11px] font-semibold bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 px-2.5 py-1.5 rounded-lg flex items-center gap-1.5 cursor-pointer"
                  >
                    <HardDrive className="h-3.5 w-3.5 text-blue-600" />
                    <span>Kelola File Drive</span>
                  </button>
                  {isSafeDriveUrl(adminStatus.driveFolderUrl) && (
                    <a
                      href={adminStatus.driveFolderUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[11px] font-semibold bg-white hover:bg-slate-50 text-indigo-700 border border-indigo-200 px-2.5 py-1.5 rounded-lg flex items-center gap-1"
                    >
                      <ExternalLink className="h-3 w-3" />
                      <span>Buka Drive</span>
                    </a>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* RIGHT TAB 1: FOTO REFERENSI CACAT */}
          {(rightTab === 'photos' || mobileSection === 'photos') && (
            <div className="flex-1 flex flex-col min-h-0">
              <div className="p-3 border-b border-slate-100 space-y-2 shrink-0">
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={photoSearch}
                      onChange={(e) => setPhotoSearch(e.target.value)}
                      placeholder="Cari kode cacat atau judul..."
                      className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 text-xs bg-slate-50/70 focus:bg-white focus:border-indigo-500 outline-none"
                    />
                  </div>
                  {isAdmin && (
                    <button
                      onClick={openCreatePhotoModal}
                      className="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1 shrink-0 cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Unggah</span>
                    </button>
                  )}
                </div>

                <div className="flex gap-1 overflow-x-auto pb-0.5">
                  {PHOTO_CATEGORIES.map((cat) => (
                    <button
                      key={cat}
                      onClick={() => setPhotoCategory(cat)}
                      className={`px-2.5 py-1 rounded-md text-[10px] font-bold tracking-wide transition-colors cursor-pointer shrink-0 ${
                        photoCategory === cat
                          ? 'bg-indigo-600 text-white'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-3">
                {loadingPhotos ? (
                  <div className="h-40 flex items-center justify-center text-xs text-slate-500 gap-2">
                    <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
                    <span>Memuat galeri foto...</span>
                  </div>
                ) : filteredPhotos.length === 0 ? (
                  <div className="h-48 flex flex-col items-center justify-center text-center px-4">
                    <ImageIcon className="h-8 w-8 text-slate-300 mb-2" />
                    <p className="text-xs font-semibold text-slate-600">
                      Belum ada foto referensi yang cocok
                    </p>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      {isAdmin
                        ? 'Klik tombol Unggah di atas untuk menambahkan foto cacat.'
                        : 'Galeri foto dikelola oleh administrator QM.'}
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2.5">
                    {filteredPhotos.map((photo) => (
                      <div
                        key={photo.id}
                        className="group bg-white border border-slate-200 rounded-xl overflow-hidden hover:border-indigo-300 transition-all flex flex-col shadow-2xs"
                      >
                        <div
                          onClick={() => setLightboxPhoto(photo)}
                          className="relative aspect-[4/3] bg-slate-100 overflow-hidden cursor-pointer"
                        >
                          <img
                            src={`/api/reference-photos/${encodeURIComponent(photo.id)}/file`}
                            alt={`${photo.defectCode} - ${photo.title}`}
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                            loading="lazy"
                          />
                          <div className="absolute top-1.5 left-1.5 bg-slate-900/80 text-white text-[10px] font-bold px-2 py-0.5 rounded-md">
                            {photo.defectCode}
                          </div>
                          <div className="absolute bottom-1.5 right-1.5 bg-white/90 text-slate-700 p-1 rounded-md opacity-0 group-hover:opacity-100 transition-opacity">
                            <Maximize2 className="h-3 w-3" />
                          </div>
                        </div>
                        <div className="p-2.5 flex-1 flex flex-col justify-between gap-2">
                          <div>
                            <h4 className="text-xs font-bold text-slate-900 line-clamp-1">
                              {photo.title}
                            </h4>
                            <p className="text-[10px] text-slate-500 line-clamp-2 mt-0.5">
                              {photo.description || photo.category}
                            </p>
                            {photo.isFromDoc && photo.sourceDocTitle && (
                              <span className="mt-1 inline-block text-[9px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5 truncate max-w-full">
                                Dari: {photo.sourceDocTitle}
                              </span>
                            )}
                          </div>
                          {isAdmin && (
                            <div className="flex items-center justify-between gap-1 pt-1.5 border-t border-slate-100">
                              <button
                                onClick={() => openEditPhotoModal(photo)}
                                className="flex-1 py-1 px-1.5 rounded-md bg-slate-100 hover:bg-indigo-50 text-slate-700 hover:text-indigo-700 text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                              >
                                <Pencil className="h-3 w-3" />
                                <span>Ubah</span>
                              </button>
                              <button
                                onClick={() => requestDeletePhoto(photo)}
                                className="py-1 px-2 rounded-md bg-slate-100 hover:bg-rose-50 text-slate-600 hover:text-rose-600 text-[10px] font-bold flex items-center justify-center cursor-pointer"
                                title="Hapus foto"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* RIGHT TAB 2: DOKUMEN RUJUKAN AI */}
          {(rightTab === 'docs' || mobileSection === 'docs') && (
            <div className="flex-1 flex flex-col min-h-0">
              <div className="p-3 border-b border-slate-100 flex items-center justify-between gap-2 shrink-0">
                <div>
                  <h3 className="text-xs font-bold text-slate-900">Dokumen Rujukan AI</h3>
                  <p className="text-[10px] text-slate-500">
                    PDF, DOCX, TXT, MD, CSV, atau JSON sebagai acuan jawaban
                  </p>
                </div>
                {isAdmin && (
                  <button
                    onClick={openDocUploadModal}
                    className="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <span>Upload Doc</span>
                  </button>
                )}
              </div>

              <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
                {isAdmin &&
                  docs.some(
                    (d) =>
                      d.extractedImagesCount === undefined &&
                      (d.filename.toLowerCase().endsWith('.docx') ||
                        d.mimeType ===
                          'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
                  ) && (
                    <div className="p-2.5 rounded-xl border border-amber-200 bg-amber-50 text-[11px] text-amber-800 flex items-start gap-2">
                      <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600" />
                      <div className="space-y-1">
                        <p className="font-bold">Gambar di dalam dokumen .docx belum diekstrak</p>
                        <p className="text-[10px] leading-snug text-amber-700">
                          {driveSyncing
                            ? 'Sedang mengunduh & mengekstrak gambar dari Google Drive...'
                            : 'Tekan Sinkronkan di atas atau Ekstrak Gambar pada kartu dokumen agar foto cacat di dalamnya bisa dikirim Asisten AI.'}
                        </p>
                      </div>
                    </div>
                  )}
                {loadingDocs ? (
                  <div className="h-40 flex items-center justify-center text-xs text-slate-500 gap-2">
                    <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
                    <span>Memuat dokumen rujukan...</span>
                  </div>
                ) : docs.length === 0 ? (
                  <div className="h-48 flex flex-col items-center justify-center text-center px-4">
                    <BookOpen className="h-8 w-8 text-slate-300 mb-2" />
                    <p className="text-xs font-semibold text-slate-600">
                      Belum ada dokumen rujukan
                    </p>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      {isAdmin
                        ? 'Unggah SOP, katalog cacat, atau instruksi kerja untuk memperkaya jawaban Asisten AI.'
                        : 'Dokumen rujukan dikelola oleh administrator QM.'}
                    </p>
                  </div>
                ) : (
                  docs.map((doc) => (
                    <div
                      key={doc.id}
                      className="p-3 rounded-xl border border-slate-200 bg-white hover:border-indigo-200 transition-colors space-y-2 shadow-2xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2.5 min-w-0">
                          <div className="h-8 w-8 rounded-lg bg-indigo-50 text-indigo-600 border border-indigo-100 flex items-center justify-center shrink-0">
                            <FileText className="h-4 w-4" />
                          </div>
                          <div className="min-w-0">
                            <h4 className="text-xs font-bold text-slate-900 truncate">
                              {doc.title}
                            </h4>
                            <p className="text-[10px] text-slate-500 truncate mt-0.5">
                              {doc.filename} · {formatBytes(doc.sizeBytes)} · {doc.category}
                            </p>
                            {typeof doc.extractedImagesCount === 'number' && (
                              <span className="mt-1 inline-flex items-center gap-1 text-[9px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5">
                                <ImageIcon className="h-2.5 w-2.5" />
                                <span>{doc.extractedImagesCount} gambar</span>
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {doc.excerpt && (
                        <p className="text-[11px] text-slate-600 leading-snug line-clamp-2 bg-slate-50 rounded-lg px-2.5 py-1.5 border border-slate-100">
                          {doc.excerpt}
                        </p>
                      )}

                      <div className="flex items-center justify-between gap-2 pt-1 flex-wrap">
                        <div className="flex items-center gap-2 flex-wrap">
                          <a
                            href={`/api/reference-docs/${encodeURIComponent(doc.id)}/file`}
                            className="text-[10px] font-bold text-indigo-600 hover:text-indigo-800 inline-flex items-center gap-1"
                          >
                            <Download className="h-3 w-3" />
                            <span>Unduh</span>
                          </a>
                          {isAdmin && isSafeDriveUrl(doc.driveWebViewLink) && (
                            <a
                              href={doc.driveWebViewLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-[10px] font-bold text-blue-600 hover:text-blue-800 inline-flex items-center gap-1"
                            >
                              <ExternalLink className="h-3 w-3" />
                              <span>Drive</span>
                            </a>
                          )}
                          {isAdmin &&
                            (doc.filename.toLowerCase().endsWith('.docx') ||
                              doc.mimeType ===
                                'application/vnd.openxmlformats-officedocument.wordprocessingml.document') && (
                              <button
                                onClick={() => handleExtractDocImages(doc)}
                                disabled={extractingDocId === doc.id}
                                className="text-[10px] font-bold text-amber-700 hover:text-amber-800 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                              >
                                {extractingDocId === doc.id ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <ImageIcon className="h-3 w-3" />
                                )}
                                <span>
                                  {extractingDocId === doc.id ? 'Mengekstrak...' : 'Ekstrak Gambar'}
                                </span>
                              </button>
                            )}
                        </div>
                        {isAdmin && (
                          <button
                            onClick={() => requestDeleteDoc(doc)}
                            className="text-[10px] font-bold text-rose-600 hover:text-rose-700 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="h-3 w-3" />
                            <span>Hapus</span>
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </section>
        )}
      </div>

      {/* MODAL: ADMIN GOOGLE SIGN-IN */}
      {showLoginModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-sm w-full p-5 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="h-9 w-9 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center border border-indigo-100">
                  <ShieldCheck className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900">Masuk Mode Admin</h3>
                  <p className="text-[11px] text-slate-500">Khusus {ADMIN_EMAIL}</p>
                </div>
              </div>
              <button
                onClick={() => setShowLoginModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              Masuk dengan akun Google admin untuk mengelola foto referensi cacat, dokumen rujukan AI, dan sinkronisasi Google Drive.
            </p>

            {authError && (
              <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-start gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{authError}</span>
              </div>
            )}

            <div className="flex justify-center pt-1">
              <button
                type="button"
                className="gsi-material-button"
                onClick={handleAdminGoogleLogin}
                disabled={authBusy}
              >
                <div className="gsi-material-button-state" />
                <div className="gsi-material-button-content-wrapper">
                  <div className="gsi-material-button-icon">
                    <svg
                      version="1.1"
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 48 48"
                      style={{ display: 'block' }}
                    >
                      <path
                        fill="#EA4335"
                        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                      />
                      <path
                        fill="#4285F4"
                        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                      />
                      <path
                        fill="#34A853"
                        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                      />
                      <path fill="none" d="M0 0h48v48H0z" />
                    </svg>
                  </div>
                  <span className="gsi-material-button-contents">
                    {authBusy ? 'Memverifikasi...' : 'Sign in with Google'}
                  </span>
                </div>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: LIGHTBOX PHOTO */}
      {lightboxPhoto && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setLightboxPhoto(null)}
        >
          <div
            className="relative bg-white rounded-2xl max-w-3xl w-full overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {!isDefectCodePhoto(lightboxPhoto.defectCode) && (
              <button
                onClick={() => setLightboxPhoto(null)}
                className="absolute top-3 right-3 z-10 p-2 rounded-full bg-slate-900/75 hover:bg-slate-900 text-white cursor-pointer"
                aria-label="Tutup"
              >
                <X className="h-4 w-4" />
              </button>
            )}
            <div
              className={`bg-slate-950 flex items-center justify-center min-h-[180px] overflow-hidden ${
                isDefectCodePhoto(lightboxPhoto.defectCode) ? 'max-h-[65vh]' : 'max-h-[82vh]'
              }`}
            >
              {brokenPhotoIds[lightboxPhoto.id] ? (
                <div className="px-4 py-8 text-center text-xs font-medium text-slate-300">
                  Gambar tidak dapat dimuat saat ini.
                </div>
              ) : (
                <img
                  src={`/api/reference-photos/${encodeURIComponent(lightboxPhoto.id)}/file`}
                  alt={isDefectCodePhoto(lightboxPhoto.defectCode) ? getCleanPhotoLabel(lightboxPhoto) : 'Gambar referensi'}
                  onError={() =>
                    setBrokenPhotoIds((prev) => ({ ...prev, [lightboxPhoto.id]: true }))
                  }
                  className={`w-auto object-contain ${
                    isDefectCodePhoto(lightboxPhoto.defectCode) ? 'max-h-[65vh]' : 'max-h-[82vh]'
                  }`}
                />
              )}
            </div>
            {isDefectCodePhoto(lightboxPhoto.defectCode) ? (
              <div className="p-4 flex items-start justify-between gap-4">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="px-2 py-0.5 rounded-md bg-indigo-100 text-indigo-800 text-[11px] font-bold">
                      {lightboxPhoto.defectCode}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                        lightboxPhoto.category === 'TEPI'
                          ? 'text-teal-700 bg-teal-50 border-teal-200'
                          : lightboxPhoto.category === 'PERMUKAAN'
                          ? 'text-indigo-700 bg-indigo-50 border-indigo-200'
                          : 'text-slate-700 bg-slate-100 border-slate-200'
                      }`}
                    >
                      Jenis: {formatCategoryLabel(lightboxPhoto.category)}
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-bold">
                      Tingkat: {lightboxPhoto.severityLevel || '-'}
                    </span>
                  </div>
                  <h3 className="text-sm font-extrabold text-slate-900">
                    {getCleanPhotoLabel(lightboxPhoto)}
                  </h3>
                  {!lightboxPhoto.isFromDoc &&
                    lightboxPhoto.description &&
                    !/^[\s|/—-]+$/.test(lightboxPhoto.description) && (
                      <p className="text-xs text-slate-600 leading-relaxed">
                        {lightboxPhoto.description}
                      </p>
                    )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {isAdmin && isSafeDriveUrl(lightboxPhoto.driveWebViewLink) && (
                    <a
                      href={lightboxPhoto.driveWebViewLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-2 rounded-lg bg-slate-100 hover:bg-indigo-50 text-slate-700 hover:text-indigo-700"
                      title="Lihat di Google Drive"
                    >
                      <ExternalLink className="h-4 w-4" />
                    </a>
                  )}
                  <button
                    onClick={() => setLightboxPhoto(null)}
                    className="p-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ) : getCleanContextCaption(lightboxPhoto) ? (
              <div className="p-4 flex items-start justify-between gap-4">
                <p className="text-xs font-medium text-slate-700 leading-relaxed">
                  {getCleanContextCaption(lightboxPhoto)}
                </p>
                <button
                  onClick={() => setLightboxPhoto(null)}
                  className="p-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer shrink-0"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            ) : null}
          </div>
        </div>
      )}

      {/* MODAL: UPLOAD / EDIT PHOTO (ADMIN ONLY) */}
      {isAdmin && photoModalMode && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handlePhotoSubmit}
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-md w-full p-5 space-y-3.5 max-h-[92vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-slate-900">
                {photoModalMode === 'create' ? 'Unggah Foto Referensi Cacat' : 'Ubah Foto Referensi'}
              </h3>
              <button
                type="button"
                onClick={() => setPhotoModalMode(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {photoFormError && (
              <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-start gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{photoFormError}</span>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Kode Cacat *
                </label>
                <input
                  type="text"
                  value={photoDefectCode}
                  onChange={(e) => setPhotoDefectCode(e.target.value)}
                  placeholder="Misal: R18, S11"
                  maxLength={30}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs focus:border-indigo-500 outline-none uppercase"
                  required
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Kategori</label>
                <select
                  value={photoCat}
                  onChange={(e) => setPhotoCat(e.target.value as 'TEPI' | 'PERMUKAAN' | 'UMUM')}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs focus:border-indigo-500 outline-none bg-white"
                >
                  <option value="PERMUKAAN">PERMUKAAN</option>
                  <option value="TEPI">TEPI</option>
                  <option value="UMUM">UMUM</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">Judul Foto *</label>
              <input
                type="text"
                value={photoTitle}
                onChange={(e) => setPhotoTitle(e.target.value)}
                placeholder="Misal: Goresan Roll Atas Parah"
                maxLength={120}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs focus:border-indigo-500 outline-none"
                required
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                Deskripsi / Ciri Visual
              </label>
              <textarea
                rows={2}
                value={photoDesc}
                onChange={(e) => setPhotoDesc(e.target.value)}
                placeholder="Tambahkan catatan pemeriksaan singkat..."
                maxLength={1000}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs focus:border-indigo-500 outline-none resize-none"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                {photoModalMode === 'create' ? 'Pilih File Gambar *' : 'Ganti File Gambar (Opsional)'}
              </label>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                onChange={(e) => handlePhotoFileSelect(e.target.files?.[0] || null)}
                className="w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-indigo-50 file:text-indigo-700 file:font-bold file:cursor-pointer"
              />
              {photoPreviewUrl && (
                <div className="mt-2 rounded-xl overflow-hidden border border-slate-200 bg-slate-50 max-h-40 flex items-center justify-center">
                  <img
                    src={photoPreviewUrl}
                    alt="Pratinjau"
                    className="max-h-40 w-auto object-contain"
                  />
                </div>
              )}
            </div>

            {photoModalMode === 'create' && (
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={photoSyncDrive}
                  onChange={(e) => setPhotoSyncDrive(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600"
                />
                <span>Simpan juga ke folder Google Drive admin</span>
              </label>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setPhotoModalMode(null)}
                className="px-3.5 py-2 rounded-lg text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={photoSaving}
                className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                {photoSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                <span>{photoModalMode === 'create' ? 'Unggah Foto' : 'Simpan Perubahan'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: UPLOAD REFERENCE DOC (ADMIN ONLY) */}
      {isAdmin && showDocModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleDocSubmit}
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-md w-full p-5 space-y-3.5"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-slate-900">Upload Dokumen Rujukan AI</h3>
              <button
                type="button"
                onClick={() => setShowDocModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {docFormError && (
              <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-start gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{docFormError}</span>
              </div>
            )}

            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                File Dokumen * (Semua format didukung — maks 15 MB)
              </label>
              <input
                type="file"
                onChange={(e) => handleDocFileSelect(e.target.files?.[0] || null)}
                className="w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-indigo-50 file:text-indigo-700 file:font-bold file:cursor-pointer"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">Judul Dokumen</label>
              <input
                type="text"
                value={docTitle}
                onChange={(e) => setDocTitle(e.target.value)}
                placeholder="Misal: SOP Inspeksi Permukaan 2026"
                maxLength={150}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs focus:border-indigo-500 outline-none"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">Kategori</label>
              <select
                value={docCategory}
                onChange={(e) => setDocCategory(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs focus:border-indigo-500 outline-none bg-white"
              >
                {DOC_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={docSyncDrive}
                onChange={(e) => setDocSyncDrive(e.target.checked)}
                className="rounded border-slate-300 text-indigo-600"
              />
              <span>Simpan juga ke folder Google Drive admin</span>
            </label>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowDocModal(false)}
                className="px-3.5 py-2 rounded-lg text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={docSaving || !docFile}
                className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                {docSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                <span>Upload Dokumen</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: DRIVE FILE MANAGER (ADMIN ONLY) */}
      {isAdmin && showDriveModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-2xl w-full p-5 space-y-3.5 max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <HardDrive className="h-5 w-5 text-blue-600 shrink-0" />
                <div className="min-w-0">
                  <h3 className="text-sm font-extrabold text-slate-900 truncate">
                    File Google Drive: {adminStatus.driveFolderName || 'Auto Check Pro - Referensi QM'}
                  </h3>
                  <p className="text-[11px] text-slate-500">Kelola file foto dan dokumen di folder Drive</p>
                </div>
              </div>
              <button
                onClick={() => setShowDriveModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {driveError && (
              <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs shrink-0">
                {driveError}
              </div>
            )}

            <div className="flex-1 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100">
              {driveLoading ? (
                <div className="p-8 flex items-center justify-center text-xs text-slate-500 gap-2">
                  <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
                  <span>Memuat isi folder Google Drive...</span>
                </div>
              ) : driveFiles.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  Folder Google Drive masih kosong.
                </div>
              ) : (
                driveFiles.map((file) => (
                  <div key={file.id} className="p-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900 truncate">{file.name}</p>
                      <p className="text-[10px] text-slate-500 mt-0.5">
                        {formatBytes(file.size)} ·{' '}
                        {file.isSyncedPhoto
                          ? 'Tertaut ke Foto Referensi'
                          : file.isSyncedDoc
                          ? 'Tertaut ke Dokumen Rujukan'
                          : 'Belum disinkronkan'}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {isSafeDriveUrl(file.webViewLink) && (
                        <a
                          href={file.webViewLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="p-1.5 rounded-lg bg-slate-100 hover:bg-indigo-50 text-slate-600 hover:text-indigo-700"
                          title="Buka di Google Drive"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}
                      <button
                        onClick={() => requestDeleteDriveFile(file)}
                        className="p-1.5 rounded-lg bg-slate-100 hover:bg-rose-50 text-slate-600 hover:text-rose-600 cursor-pointer"
                        title="Hapus dari Google Drive"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL: EXPLICIT CONFIRMATION */}
      {confirmState && (
        <div className="fixed inset-0 z-[60] bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-sm w-full p-5 space-y-4">
            <h3 className="text-sm font-extrabold text-slate-900">{confirmState.title}</h3>
            <p className="text-xs text-slate-600 leading-relaxed">{confirmState.message}</p>

            {confirmState.showDriveOption && (
              <label className="flex items-center gap-2 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-xl p-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmDeleteDrive}
                  onChange={(e) => setConfirmDeleteDrive(e.target.checked)}
                  className="rounded border-slate-300 text-rose-600"
                />
                <span>{confirmState.driveOptionLabel || 'Hapus juga di Google Drive'}</span>
              </label>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={confirmBusy}
                onClick={() => setConfirmState(null)}
                className="px-3.5 py-2 rounded-lg text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={confirmBusy}
                onClick={handleConfirmExecute}
                className={`px-4 py-2 rounded-lg text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-60 ${
                  confirmState.danger ? 'bg-rose-600 hover:bg-rose-700' : 'bg-indigo-600 hover:bg-indigo-700'
                }`}
              >
                {confirmBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{confirmState.confirmLabel}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
