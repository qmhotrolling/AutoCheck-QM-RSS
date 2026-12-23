/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import express, { Request, Response, NextFunction } from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import mammoth from 'mammoth';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI } from '@google/genai';
import {
  STANDS_DICT,
  STAND_SUB_DEFECTS,
  DEFECTS_DICT,
  LEVELS_DICT,
  DETAILS_DICT,
  REMARKS_DICT,
  PENDING_RULE_CODES,
} from './src/utils/parser';

const ADMIN_EMAIL = 'rizhalriady@gmail.com';
const DRIVE_FOLDER_NAME = 'Auto Check Pro - Referensi QM';
const MAX_PHOTO_BYTES = 8 * 1024 * 1024; // 8 MB
const MAX_DOC_BYTES = 15 * 1024 * 1024; // 15 MB
const MAX_CHAT_ATTACHMENT_BYTES = 8 * 1024 * 1024; // 8 MB
const MAX_TOTAL_DOC_CONTEXT_CHARS = 22000;
const MAX_INLINE_PDF_DOCS = 2;
const MAX_INLINE_PDF_BYTES = 4 * 1024 * 1024;

const STORE_ROOT = path.resolve(process.cwd(), 'data', 'reference-store');
const PHOTOS_DIR = path.join(STORE_ROOT, 'photos');
const DOCS_DIR = path.join(STORE_ROOT, 'docs');
const PHOTOS_META_FILE = path.join(STORE_ROOT, 'photos.json');
const DOCS_META_FILE = path.join(STORE_ROOT, 'docs.json');
const CONFIG_FILE = path.join(STORE_ROOT, 'config.json');

const SEED_ROOT = fs.existsSync(path.resolve(process.cwd(), 'reference-seed'))
  ? path.resolve(process.cwd(), 'reference-seed')
  : path.resolve(process.cwd(), 'dist', 'reference-seed');
const SEED_PHOTOS_DIR = path.join(SEED_ROOT, 'photos');
const SEED_DOCS_DIR = path.join(SEED_ROOT, 'docs');
const SEED_PHOTOS_META_FILE = path.join(SEED_ROOT, 'photos.json');
const SEED_DOCS_META_FILE = path.join(SEED_ROOT, 'docs.json');
const SEED_CONFIG_FILE = path.join(SEED_ROOT, 'config.json');
const MAX_SEED_DOC_BINARY_BYTES = 512 * 1024; // Keep publish bundle small; full extracted text stays in docs.json
const MAX_SEED_DOC_PHOTO_BYTES = 1.5 * 1024 * 1024; // 1.5 MB cap per doc-extracted image mirrored to publish seed
const MAX_SEED_PHOTOS_TOTAL_BYTES = 40 * 1024 * 1024; // 40 MB total seed photo budget
const MIN_DOC_IMAGE_BYTES = 2 * 1024; // Skip tiny decorative icons/spacers while keeping compact thumbnails
const MAX_DOC_IMAGE_BYTES = 4 * 1024 * 1024; // 4 MB max per embedded image
const MAX_DOC_IMAGES_PER_DOC = 120;
const MAX_DOC_IMAGE_REPEAT_LOGO = 4; // Skip repeated header/footer logos occurring >= 4 times in one doc

const ALLOWED_IMAGE_MIMES: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

const KNOWN_DOC_MIMES: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.csv': 'text/csv',
  '.tsv': 'text/tab-separated-values',
  '.json': 'application/json',
  '.xml': 'application/xml',
  '.yaml': 'text/yaml',
  '.yml': 'text/yaml',
  '.log': 'text/plain',
  '.rtf': 'application/rtf',
  '.zip': 'application/zip',
  '.rar': 'application/vnd.rar',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

const TEXT_LIKE_EXTS = new Set([
  '.txt', '.md', '.csv', '.tsv', '.json', '.log', '.xml', '.yaml', '.yml',
  '.ini', '.conf', '.cfg', '.sql', '.js', '.ts', '.tsx', '.jsx', '.css',
  '.html', '.htm', '.py', '.java', '.c', '.cpp', '.h', '.sh', '.bat',
  '.env', '.properties', '.rtf',
]);

const ACTIVE_BROWSER_MIME_RE = /(text\/html|application\/xhtml|image\/svg|javascript|ecmascript|text\/xml|application\/xml)/i;

const ALLOWED_CATEGORIES = new Set(['TEPI', 'PERMUKAAN', 'UMUM']);

interface StoredPhoto {
  id: string;
  defectCode: string;
  severityLevel?: string;
  title: string;
  description: string;
  category: 'TEPI' | 'PERMUKAAN' | 'UMUM';
  mimeType: string;
  filename: string;
  storedFile: string;
  sizeBytes: number;
  contentHash?: string;
  driveFileId?: string;
  driveWebViewLink?: string;
  sourceDocId?: string;
  sourceDocTitle?: string;
  sourceDocFilename?: string;
  isFromDoc?: boolean;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
}

interface StoredDoc {
  id: string;
  title: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  category: string;
  extractedText: string;
  excerpt: string;
  charCount: number;
  hasBinary: boolean;
  extractedImagesCount?: number;
  storedFile?: string;
  contentHash?: string;
  driveFileId?: string;
  driveWebViewLink?: string;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
}

interface StoreConfig {
  driveFolderId?: string;
  driveFolderName?: string;
  driveFolderUrl?: string;
}

interface VerifiedAdmin {
  email: string;
  name: string;
  accessToken: string;
}

declare global {
  namespace Express {
    interface Request {
      admin?: VerifiedAdmin;
    }
  }
}

function ensureStoreDirs() {
  fs.mkdirSync(PHOTOS_DIR, { recursive: true });
  fs.mkdirSync(DOCS_DIR, { recursive: true });
}

// In-memory cache for fast zero-disk-IO reads during chat turns
const jsonCache = new Map<string, unknown>();

function readJsonFile<T>(filePath: string, fallback: T): T {
  if (jsonCache.has(filePath)) {
    return jsonCache.get(filePath) as T;
  }
  try {
    if (!fs.existsSync(filePath)) {
      jsonCache.set(filePath, fallback);
      return fallback;
    }
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw) as T;
    jsonCache.set(filePath, parsed);
    return parsed;
  } catch (err) {
    console.error(`[Store] Error reading ${filePath}:`, err);
    return fallback;
  }
}

function readRawJson<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf-8')) as T;
  } catch (err) {
    console.error(`[Store] Error reading seed ${filePath}:`, err);
    return fallback;
  }
}

function mirrorFileToSeed(srcDir: string, destDir: string, allowedFiles: Set<string>, maxBytes?: number): void {
  try {
    fs.mkdirSync(destDir, { recursive: true });
    for (const fileName of allowedFiles) {
      const srcPath = safeResolveInside(srcDir, fileName);
      const destPath = safeResolveInside(destDir, fileName);
      if (!srcPath || !destPath || !fs.existsSync(srcPath)) continue;
      if (maxBytes !== undefined) {
        const stat = fs.statSync(srcPath);
        if (stat.size > maxBytes) continue;
      }
      fs.copyFileSync(srcPath, destPath);
    }
    for (const existing of fs.readdirSync(destDir)) {
      if (!allowedFiles.has(existing)) {
        const orphan = safeResolveInside(destDir, existing);
        if (orphan && fs.existsSync(orphan)) {
          fs.unlinkSync(orphan);
        }
      }
    }
  } catch (err) {
    console.error(`[Seed] Failed to mirror ${destDir}:`, err);
  }
}

function syncSeedSnapshot(filePath: string, data: unknown): void {
  if (process.env.NODE_ENV === 'production') return;
  try {
    const devSeedRoot = path.resolve(process.cwd(), 'reference-seed');
    fs.mkdirSync(devSeedRoot, { recursive: true });
    if (filePath === PHOTOS_META_FILE && Array.isArray(data)) {
      const allPhotos = data as StoredPhoto[];
      const seedPhotos: StoredPhoto[] = [];
      const allowed = new Set<string>();
      let usedBytes = 0;

      // Always keep manually uploaded photos first, then mirror doc-extracted photos within budget
      const ordered = allPhotos.slice().sort((a, b) => Number(Boolean(a.isFromDoc)) - Number(Boolean(b.isFromDoc)));
      for (const p of ordered) {
        if (!p.storedFile) continue;
        const srcPath = safeResolveInside(PHOTOS_DIR, p.storedFile);
        if (!srcPath || !fs.existsSync(srcPath)) continue;
        const statSize = fs.statSync(srcPath).size;

        if (p.isFromDoc) {
          if (statSize > MAX_SEED_DOC_PHOTO_BYTES) continue;
          if (usedBytes + statSize > MAX_SEED_PHOTOS_TOTAL_BYTES) continue;
        }

        usedBytes += statSize;
        allowed.add(p.storedFile);
        seedPhotos.push(p);
      }

      seedPhotos.sort(compareByName);
      fs.writeFileSync(path.join(devSeedRoot, 'photos.json'), JSON.stringify(seedPhotos, null, 2), 'utf-8');
      mirrorFileToSeed(PHOTOS_DIR, path.join(devSeedRoot, 'photos'), allowed);
    } else if (filePath === DOCS_META_FILE && Array.isArray(data)) {
      fs.writeFileSync(path.join(devSeedRoot, 'docs.json'), JSON.stringify(data, null, 2), 'utf-8');
      const allowed = new Set(
        (data as StoredDoc[])
          .filter((d) => d.storedFile && (d.sizeBytes || 0) <= MAX_SEED_DOC_BINARY_BYTES)
          .map((d) => d.storedFile as string)
      );
      mirrorFileToSeed(DOCS_DIR, path.join(devSeedRoot, 'docs'), allowed, MAX_SEED_DOC_BINARY_BYTES);
    } else if (filePath === CONFIG_FILE) {
      fs.writeFileSync(path.join(devSeedRoot, 'config.json'), JSON.stringify(data, null, 2), 'utf-8');
    }
  } catch (err) {
    console.error('[Seed] Failed to sync snapshot:', err);
  }
}

function seedStoreFromBundle(): void {
  if (!fs.existsSync(SEED_ROOT)) return;

  // 1. Seed config if absent
  if (!fs.existsSync(CONFIG_FILE) && fs.existsSync(SEED_CONFIG_FILE)) {
    try {
      const cfg = readRawJson<StoreConfig>(SEED_CONFIG_FILE, {});
      fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2), 'utf-8');
      jsonCache.set(CONFIG_FILE, cfg);
    } catch (err) {
      console.error('[Seed] Failed to seed config:', err);
    }
  }

  // 2. Merge seeded photos so published containers immediately serve all admin photos
  const seedPhotos = readRawJson<StoredPhoto[]>(SEED_PHOTOS_META_FILE, []);
  if (seedPhotos.length > 0) {
    const currentPhotos = readRawJson<StoredPhoto[]>(PHOTOS_META_FILE, []);
    const byId = new Set(currentPhotos.map((p) => p.id));
    const byDrive = new Set(currentPhotos.map((p) => p.driveFileId).filter(Boolean));
    const byName = new Set(currentPhotos.map((p) => (p.filename || '').trim().toLowerCase()));
    let changed = false;

    for (const sp of seedPhotos) {
      const nameKey = (sp.filename || '').trim().toLowerCase();
      const exists =
        byId.has(sp.id) ||
        (Boolean(sp.driveFileId) && byDrive.has(sp.driveFileId)) ||
        (Boolean(nameKey) && byName.has(nameKey));

      if (!exists) {
        currentPhotos.push(sp);
        byId.add(sp.id);
        if (sp.driveFileId) byDrive.add(sp.driveFileId);
        if (nameKey) byName.add(nameKey);
        changed = true;
      }

      if (sp.storedFile) {
        const destPath = safeResolveInside(PHOTOS_DIR, sp.storedFile);
        const srcPath = safeResolveInside(SEED_PHOTOS_DIR, sp.storedFile);
        if (destPath && srcPath && !fs.existsSync(destPath) && fs.existsSync(srcPath)) {
          try {
            fs.copyFileSync(srcPath, destPath);
          } catch (err) {
            console.error('[Seed] Failed to copy photo binary:', sp.storedFile, err);
          }
        }
      }
    }

    if (changed || !fs.existsSync(PHOTOS_META_FILE)) {
      fs.writeFileSync(PHOTOS_META_FILE, JSON.stringify(currentPhotos, null, 2), 'utf-8');
    }
    jsonCache.set(PHOTOS_META_FILE, currentPhotos);
    console.log(`[Seed] Reference photos ready: ${currentPhotos.length}`);
  }

  // 3. Merge seeded documents (metadata + full extracted text + small binaries)
  const seedDocs = readRawJson<StoredDoc[]>(SEED_DOCS_META_FILE, []);
  if (seedDocs.length > 0) {
    const currentDocs = readRawJson<StoredDoc[]>(DOCS_META_FILE, []);
    const byId = new Set(currentDocs.map((d) => d.id));
    const byDrive = new Set(currentDocs.map((d) => d.driveFileId).filter(Boolean));
    const byName = new Set(currentDocs.map((d) => (d.filename || '').trim().toLowerCase()));
    let changed = false;

    for (const sd of seedDocs) {
      const nameKey = (sd.filename || '').trim().toLowerCase();
      const exists =
        byId.has(sd.id) ||
        (Boolean(sd.driveFileId) && byDrive.has(sd.driveFileId)) ||
        (Boolean(nameKey) && byName.has(nameKey));

      if (!exists) {
        currentDocs.push(sd);
        byId.add(sd.id);
        if (sd.driveFileId) byDrive.add(sd.driveFileId);
        if (nameKey) byName.add(nameKey);
        changed = true;
      }

      if (sd.storedFile) {
        const destPath = safeResolveInside(DOCS_DIR, sd.storedFile);
        const srcPath = safeResolveInside(SEED_DOCS_DIR, sd.storedFile);
        if (destPath && srcPath && !fs.existsSync(destPath) && fs.existsSync(srcPath)) {
          try {
            fs.copyFileSync(srcPath, destPath);
          } catch (err) {
            console.error('[Seed] Failed to copy doc binary:', sd.storedFile, err);
          }
        }
      }
    }

    if (changed || !fs.existsSync(DOCS_META_FILE)) {
      fs.writeFileSync(DOCS_META_FILE, JSON.stringify(currentDocs, null, 2), 'utf-8');
    }
    jsonCache.set(DOCS_META_FILE, currentDocs);
    console.log(`[Seed] Reference docs ready: ${currentDocs.length}`);
  }
}

function writeJsonFile<T>(filePath: string, data: T): void {
  ensureStoreDirs();
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8');
  jsonCache.set(filePath, data);
  syncSeedSnapshot(filePath, data);
}

function isValidId(id: string): boolean {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(id);
}

function isValidDriveFileId(id: string): boolean {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{10,120}$/.test(id);
}

function safeResolveInside(baseDir: string, fileName: string): string | null {
  if (!fileName || fileName.includes('/') || fileName.includes('\\') || fileName.includes('\0')) {
    return null;
  }
  const resolvedBase = path.resolve(baseDir);
  const resolved = path.resolve(resolvedBase, fileName);
  if (!resolved.startsWith(resolvedBase + path.sep)) {
    return null;
  }
  return resolved;
}

function sanitizeDisplayText(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, maxLen);
}

function sanitizeFilename(name: string): string {
  const base = path.basename(name || 'file').replace(/[\u0000-\u001F<>:"/\\|?*]/g, '_').trim();
  return base.slice(0, 140) || 'file';
}

function matchesImageMagicBytes(buffer: Buffer, mimeType: string): boolean {
  if (buffer.length < 12) return false;
  if (mimeType === 'image/jpeg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mimeType === 'image/png') {
    return (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    );
  }
  if (mimeType === 'image/gif') {
    const header = buffer.subarray(0, 4).toString('ascii');
    return header === 'GIF8';
  }
  if (mimeType === 'image/webp') {
    const riff = buffer.subarray(0, 4).toString('ascii');
    const webp = buffer.subarray(8, 12).toString('ascii');
    return riff === 'RIFF' && webp === 'WEBP';
  }
  return false;
}

function stripDataUrlPrefix(input: string): string {
  const idx = input.indexOf(',');
  if (input.startsWith('data:') && idx !== -1) {
    return input.slice(idx + 1);
  }
  return input;
}

function isSafeGoogleUrl(url?: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === 'https:' &&
      (parsed.hostname === 'drive.google.com' || parsed.hostname === 'docs.google.com')
    );
  } catch {
    return false;
  }
}

const DEFECT_HEADER_NOISE_RE = /^(nomor|qmrss\d*|nama\s+cacat|kode\s+cacat|kode|tingkat|jenis|penyebab|standar|kriteria|keterangan|lampiran|tanggal|disusun|catatan|no\.?|item|gambar)$/i;
const DOC_NOISE_TITLE_RE = /(BUKU\s+PANDUAN|TTRI-QM-|Gambar\s+\d+|图谱|作业指导书|Bank\s+Soal|Tes%20Skill)/i;

function normalizeDefectNameCandidate(raw: string): string {
  const cleaned = (raw || '')
    .replace(/^[\s:：|\-—/]+|[\s:：|\-—/。.,，]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  // Normalize ALL CAPS labels/words like "Bekas LUKA" -> "Bekas luka"
  const upperCount = (cleaned.match(/[A-Z]/g) || []).length;
  const alphaCount = (cleaned.match(/[A-Za-z]/g) || []).length;
  const base =
    alphaCount >= 4 && upperCount / alphaCount > 0.7
      ? cleaned.toLowerCase()
      : cleaned.replace(/\b[A-Z]{4,}\b/g, (w) => w.toLowerCase());
  return base.charAt(0).toUpperCase() + base.slice(1);
}

function isUsefulDefectName(name: string): boolean {
  if (!name || name.length < 3 || name.length > 68) return false;
  if (DEFECT_HEADER_NOISE_RE.test(name)) return false;
  if (DOC_NOISE_TITLE_RE.test(name)) return false;
  if (/^[RSFD]\d{2}(?:-\d{1,2})?$/i.test(name)) return false; // Just another defect code
  if (/^[a-z]\)|^\d+[、.)]|^\*/i.test(name)) return false; // Procedural bullet/step
  if (/[\u4e00-\u9fff]{3,}/.test(name) && !/[A-Za-z]{3,}/.test(name)) return false; // CJK-only line
  if (/[|—]{2,}|…|\.\.\.$/.test(name)) return false;
  return true;
}

function extractCleanDefectNameFromTitle(
  title: string,
  defectCode: string,
  sourceDocTitle?: string
): string | undefined {
  const raw = (title || '').trim();
  if (!raw) return undefined;
  if (sourceDocTitle && raw.toLowerCase().includes(sourceDocTitle.trim().toLowerCase().slice(0, 20))) {
    return undefined;
  }
  if (DOC_NOISE_TITLE_RE.test(raw)) return undefined;

  // Pattern: "S04（Baja pengelupasan besar-besaran）" or "R11 ( Goresan )"
  const parenMatch = raw.match(/^[A-Z0-9/-]+\s*[（(]\s*([^）)]+?)\s*[）)]$/i);
  if (parenMatch) {
    const candidate = normalizeDefectNameCandidate(parenMatch[1]);
    if (isUsefulDefectName(candidate)) return candidate;
  }

  // Pattern: "S03-2：Kulit terangkat/lubang kecil"
  const colonMatch = raw.match(/^[RSFD]\d{2}(?:-\d{1,2})?\s*[:：\-]\s*(.+)$/i);
  if (colonMatch) {
    const candidate = normalizeDefectNameCandidate(colonMatch[1].split(/[：。;]/)[0]);
    if (isUsefulDefectName(candidate)) return candidate;
  }

  // Reject if it's just the exact defect code (e.g., "R01") or starts with a truncated sentence
  if (raw.toUpperCase() === (defectCode || '').toUpperCase()) return undefined;
  if (/^[a-z]/.test(raw)) return undefined; // Starts mid-word/lowercase fragment

  const cleaned = normalizeDefectNameCandidate(raw);
  if (isUsefulDefectName(cleaned)) return cleaned;
  return undefined;
}

function extractSeverityLevel(title: string, description = ''): string | undefined {
  const check = (text: string): string | undefined => {
    if (!text) return undefined;
    // Combined labels first (e.g. "Parah（H） Sangat parah（S）" or "Parah/Sangat parah（H/S）")
    if (/[（(]\s*H\s*[/／]\s*S\s*[）)]|([（(]\s*H\s*[）)][\s\S]{0,25}[（(]\s*S\s*[）)])/i.test(text)) {
      return 'H/S (Parah / Serius)';
    }
    if (/[（(]\s*M\s*[/／]\s*H\s*[）)]|([（(]\s*M\s*[）)][\s\S]{0,25}[（(]\s*H\s*[）)])/i.test(text)) {
      return 'M/H (Sedang / Parah)';
    }
    if (/[（(]\s*L\s*[/／]\s*M\s*[）)]|([（(]\s*L\s*[）)][\s\S]{0,25}[（(]\s*M\s*[）)])/i.test(text)) {
      return 'L/M (Ringan / Sedang)';
    }
    if (/[（(]\s*L\s*[）)]|\btingkat\s*(?:L\b|[rl]ingan\b)/i.test(text)) return 'L (Ringan)';
    if (/[（(]\s*M\s*[）)]|\btingkat\s*(?:M\b|sedang\b|medium\b)/i.test(text)) return 'M (Sedang)';
    if (/[（(]\s*H\s*[）)]|\btingkat\s*(?:H\b|parah\b|berat\b)/i.test(text)) return 'H (Parah)';
    if (/[（(]\s*S\s*[）)]|\btingkat\s*(?:S\b|serius\b|sangat\s+parah\b)/i.test(text)) return 'S (Serius)';
    return undefined;
  };
  return check(title) || check(description);
}

let cachedDefectMapKey = '';
let cachedDefectMap = new Map<string, string>();

function getDocDefectNameMap(): Map<string, string> {
  const docs = readJsonFile<StoredDoc[]>(DOCS_META_FILE, []);
  const photos = readJsonFile<StoredPhoto[]>(PHOTOS_META_FILE, []);
  const key = `${docs.length}:${docs.map((d) => d.updatedAt).join(',')}|${photos.length}:${photos[0]?.updatedAt || ''}`;
  if (key === cachedDefectMapKey && cachedDefectMap.size > 0) {
    return cachedDefectMap;
  }

  const map = new Map<string, string>();

  // 1. Prioritize Indonesian defect names directly from uploaded docs (BUKU PANDUAN -> ZY-08 -> ZY-07 -> ZY-06 -> others)
  const docRank = (d: StoredDoc): number => {
    const fn = (d.filename || '').toUpperCase();
    if (fn.includes('BUKU PANDUAN')) return 0;
    if (fn.includes('ZY-08')) return 1;
    if (fn.includes('ZY-07')) return 2;
    if (fn.includes('ZY-06')) return 3;
    return 4;
  };

  const orderedDocs = docs.slice().sort((a, b) => docRank(a) - docRank(b));
  for (const doc of orderedDocs) {
    const text = doc.extractedText || '';
    if (!text) continue;
    const lines = text.split(/\r?\n+/).map((l) => l.trim()).filter(Boolean);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      // Exact code on its own line followed by defect name on next line
      const exactCode = line.match(/^([RSFD]\d{2}(?:-\d{1,2})?|CC)$/i);
      if (exactCode) {
        const code = exactCode[1].toUpperCase();
        if (!map.has(code) && i + 1 < lines.length) {
          const next = normalizeDefectNameCandidate(lines[i + 1]);
          if (isUsefulDefectName(next)) {
            map.set(code, next);
          }
        }
        continue;
      }
      // Inline "S03-2：Kulit terangkat..." or "R52（bekas luka）"
      const inlineMatch = line.match(/^([RSFD]\d{2}(?:-\d{1,2})?)\s*(?:[:：]\s*|[（(]\s*)([^）)：。\n]{3,65})/i);
      if (inlineMatch) {
        const code = inlineMatch[1].toUpperCase();
        if (!map.has(code)) {
          const cand = normalizeDefectNameCandidate(inlineMatch[2]);
          if (isUsefulDefectName(cand)) {
            map.set(code, cand);
          }
        }
      }
    }
  }

  // 2. Fill any remaining names from clean parenthesized photo titles extracted from docs
  for (const p of photos) {
    const code = (p.defectCode || '').toUpperCase();
    if (!code || map.has(code)) continue;
    const clean = extractCleanDefectNameFromTitle(p.title, code, p.sourceDocTitle);
    if (clean) {
      map.set(code, clean);
    }
  }

  cachedDefectMapKey = key;
  cachedDefectMap = map;
  return map;
}

function toPublicPhotoWithMap(p: StoredPhoto, defectMap: Map<string, string>) {
  const code = (p.defectCode || '').toUpperCase();
  const baseCode = code.split('-')[0];
  const ownClean = extractCleanDefectNameFromTitle(p.title, code, p.sourceDocTitle);
  const resolvedName =
    (p.isFromDoc ? ownClean || defectMap.get(code) || defectMap.get(baseCode) : ownClean || defectMap.get(code) || defectMap.get(baseCode)) ||
    undefined;
  const severityLevel = p.severityLevel || extractSeverityLevel(p.title, p.description);

  return {
    id: p.id,
    defectCode: p.defectCode,
    defectName: resolvedName,
    severityLevel,
    title: p.title,
    description: p.description,
    category: p.category,
    mimeType: p.mimeType,
    filename: p.filename,
    sizeBytes: p.sizeBytes,
    driveFileId: p.driveFileId,
    driveWebViewLink: isSafeGoogleUrl(p.driveWebViewLink) ? p.driveWebViewLink : undefined,
    sourceDocId: p.sourceDocId,
    sourceDocTitle: p.sourceDocTitle,
    sourceDocFilename: p.sourceDocFilename,
    isFromDoc: p.isFromDoc,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    updatedBy: p.updatedBy,
  };
}

function toPublicPhoto(p: StoredPhoto) {
  return toPublicPhotoWithMap(p, getDocDefectNameMap());
}

function toPublicDoc(d: StoredDoc) {
  return {
    id: d.id,
    title: d.title,
    filename: d.filename,
    mimeType: d.mimeType,
    sizeBytes: d.sizeBytes,
    category: d.category,
    excerpt: d.excerpt,
    charCount: d.charCount,
    hasBinary: d.hasBinary,
    extractedImagesCount: d.extractedImagesCount,
    driveFileId: d.driveFileId,
    driveWebViewLink: isSafeGoogleUrl(d.driveWebViewLink) ? d.driveWebViewLink : undefined,
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
    updatedBy: d.updatedBy,
  };
}

function sanitizeSafeExt(filename: string): string {
  const raw = path.extname(filename || '').toLowerCase();
  return /^\.[a-z0-9]{1,12}$/.test(raw) ? raw : '.bin';
}

function resolveDocMime(ext: string, clientMime?: unknown): string {
  if (ext in KNOWN_DOC_MIMES) {
    return KNOWN_DOC_MIMES[ext];
  }
  const cleaned = typeof clientMime === 'string'
    ? clientMime.split(';')[0].trim().toLowerCase().slice(0, 120)
    : '';
  if (cleaned && /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(cleaned)) {
    return cleaned;
  }
  return 'application/octet-stream';
}

function sha256Hex(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function normalizeFileKey(name: string): string {
  return (name || '').trim().toLowerCase();
}

function compareByName<T extends { filename?: string; title?: string }>(a: T, b: T): number {
  const nameA = (a.filename || a.title || '').trim();
  const nameB = (b.filename || b.title || '').trim();
  const cmp = nameA.localeCompare(nameB, 'id', { numeric: true, sensitivity: 'base' });
  if (cmp !== 0) return cmp;
  return (a.title || '').localeCompare(b.title || '', 'id', { numeric: true, sensitivity: 'base' });
}

function getFileHashFromDisk(baseDir: string, storedFile?: string): string | null {
  if (!storedFile) return null;
  const safePath = safeResolveInside(baseDir, storedFile);
  if (!safePath || !fs.existsSync(safePath)) return null;
  try {
    return sha256Hex(fs.readFileSync(safePath));
  } catch {
    return null;
  }
}

function findDuplicateDoc(docs: StoredDoc[], filename: string, contentHash: string): StoredDoc | null {
  const key = normalizeFileKey(filename);
  for (const d of docs) {
    if (normalizeFileKey(d.filename) === key) {
      return d;
    }
    const existingHash = d.contentHash || getFileHashFromDisk(DOCS_DIR, d.storedFile);
    if (existingHash && existingHash === contentHash) {
      return d;
    }
  }
  return null;
}

function findDuplicatePhoto(photos: StoredPhoto[], filename: string, contentHash: string): StoredPhoto | null {
  const key = normalizeFileKey(filename);
  for (const p of photos) {
    if (normalizeFileKey(p.filename) === key) {
      return p;
    }
    const existingHash = p.contentHash || getFileHashFromDisk(PHOTOS_DIR, p.storedFile);
    if (existingHash && existingHash === contentHash) {
      return p;
    }
  }
  return null;
}

function looksLikeUtf8Text(buffer: Buffer): boolean {
  const sample = buffer.subarray(0, Math.min(buffer.length, 4096));
  if (sample.length === 0) return false;
  let controlCount = 0;
  for (let i = 0; i < sample.length; i++) {
    const b = sample[i];
    if (b === 0) return false; // NUL byte => binary file
    if (b < 0x09 || (b > 0x0d && b < 0x20)) controlCount++;
  }
  return controlCount / sample.length < 0.05;
}

async function extractDocText(buffer: Buffer, ext: string, mimeType = ''): Promise<string> {
  if (TEXT_LIKE_EXTS.has(ext) || mimeType.startsWith('text/')) {
    return buffer.toString('utf-8').replace(/\u0000/g, '').trim();
  }
  if (ext === '.docx' || mimeType === KNOWN_DOC_MIMES['.docx']) {
    try {
      const result = await mammoth.extractRawText({ buffer });
      return (result.value || '').trim();
    } catch (err) {
      console.error('[Doc] Mammoth DOCX extraction failed:', err);
      return '';
    }
  }
  // Fallback: if an unknown extension is actually readable UTF-8 text, read it for AI context
  if (ext !== '.pdf' && looksLikeUtf8Text(buffer)) {
    return buffer.toString('utf-8').replace(/\u0000/g, '').trim();
  }
  return '';
}

const EDGE_DEFECT_CODES = new Set([
  'R02', 'R04', 'R05', 'CC', 'R06', 'R30', 'R31', 'R32', 'R58', 'R59', 'R60', 'S11',
]);

function isDocxFile(filename: string, mimeType = ''): boolean {
  const ext = sanitizeSafeExt(filename);
  return ext === '.docx' || mimeType === KNOWN_DOC_MIMES['.docx'];
}

function stripHtmlToText(html: string): string {
  const withBreaks = html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h[1-6]|td|th)>/gi, ' | ')
    .replace(/<[^>]+>/g, ' ');

  const decoded = withBreaks
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_m, n) => {
      const code = Number(n);
      return Number.isFinite(code) && code >= 32 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
    });

  return decoded
    .replace(/(\s*\|\s*)+/g, ' | ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .replace(/^[\s|]+|[\s|]+$/g, '')
    .trim();
}

function deriveDocShortCode(title: string, filename: string): string {
  const combined = `${title} ${filename}`.toUpperCase();
  const zyMatch = combined.match(/\b(ZY[-_\s]?\d{1,3})\b/);
  if (zyMatch) return zyMatch[1].replace(/[_\s]+/g, '-');
  const sopMatch = combined.match(/\b([A-Z]{2,4}[-_]\d{2,3})\b/);
  if (sopMatch) return sopMatch[1].replace('_', '-');
  return 'DOK';
}

function inferDefectCategory(defectCode: string): 'TEPI' | 'PERMUKAAN' | 'UMUM' {
  const base = defectCode.toUpperCase().split('-')[0];
  if (EDGE_DEFECT_CODES.has(defectCode.toUpperCase()) || EDGE_DEFECT_CODES.has(base)) {
    return 'TEPI';
  }
  if (/^[RSFD]\d{2}/.test(base)) {
    return 'PERMUKAAN';
  }
  return 'UMUM';
}

function normalizeEmbeddedImageMime(raw: string): string {
  const mime = (raw || '').split(';')[0].trim().toLowerCase();
  if (mime === 'image/jpg' || mime === 'image/pjpeg') return 'image/jpeg';
  if (mime === 'image/x-png') return 'image/png';
  return mime;
}

function findClosestDefectCode(beforeText: string, afterText: string): string | null {
  // Match codes even when concatenated with label text or CJK punctuation (e.g., "R52Bekas", "S03-1（L）")
  const codeRe = /(?<![A-Za-z0-9])([RSFD]\d{2}(?:-\d{1,2})?)(?![0-9])|(?<![A-Za-z0-9])(CC)(?![A-Za-z0-9])/gi;
  let bestCode: string | null = null;
  let bestDist = Infinity;

  let m: RegExpExecArray | null;
  while ((m = codeRe.exec(beforeText)) !== null) {
    const token = (m[1] || m[2] || '').toUpperCase();
    const dist = beforeText.length - (m.index + m[0].length);
    if (token && dist < bestDist) {
      bestDist = dist;
      bestCode = token;
    }
  }
  codeRe.lastIndex = 0;
  while ((m = codeRe.exec(afterText)) !== null) {
    const token = (m[1] || m[2] || '').toUpperCase();
    const dist = m.index;
    if (token && dist < bestDist) {
      bestDist = dist;
      bestCode = token;
    }
  }
  return bestCode;
}

interface TableCellInfo {
  colStart: number;
  colEnd: number;
  html: string;
  text: string;
}

function parseHtmlTableRow(rowHtml: string): TableCellInfo[] {
  const cells: TableCellInfo[] = [];
  const cellRe = /<(td|th)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
  let col = 0;
  let m: RegExpExecArray | null;
  while ((m = cellRe.exec(rowHtml)) !== null) {
    const attrs = m[2] || '';
    const innerHtml = m[3] || '';
    const colspanMatch = attrs.match(/\bcolspan=["']?(\d+)/i);
    const span = colspanMatch ? Math.max(1, parseInt(colspanMatch[1], 10)) : 1;
    cells.push({
      colStart: col,
      colEnd: col + span - 1,
      html: innerHtml,
      text: stripHtmlToText(innerHtml).replace(/__DOC_IMG_\d+__/g, ' ').trim(),
    });
    col += span;
  }
  return cells;
}

function findCellTextByCol(rows: TableCellInfo[][], rowIdx: number, colIdx: number): string {
  if (rowIdx < 0 || rowIdx >= rows.length) return '';
  const row = rows[rowIdx];
  const hit = row.find((c) => colIdx >= c.colStart && colIdx <= c.colEnd);
  return hit ? hit.text : '';
}

function extractTableColumnContext(
  preparedHtml: string,
  token: string
): { severityLevel?: string; subCode?: string; criterion?: string } | null {
  const idx = preparedHtml.indexOf(token);
  if (idx === -1) return null;

  const tblStart = preparedHtml.lastIndexOf('<table', idx);
  const tblEndBefore = preparedHtml.lastIndexOf('</table>', idx);
  const tblEndAfter = preparedHtml.indexOf('</table>', idx);
  if (tblStart === -1 || tblStart < tblEndBefore || tblEndAfter === -1 || tblEndAfter - tblStart > 45000) {
    return null;
  }

  const tableHtml = preparedHtml.slice(tblStart, tblEndAfter + 8);
  const rows: TableCellInfo[][] = [];
  const trRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  let tm: RegExpExecArray | null;
  while ((tm = trRe.exec(tableHtml)) !== null) {
    rows.push(parseHtmlTableRow(tm[1]));
  }

  let imgRowIdx = -1;
  let imgColIdx = -1;
  for (let r = 0; r < rows.length; r++) {
    for (const c of rows[r]) {
      if (c.html.includes(token)) {
        imgRowIdx = r;
        imgColIdx = c.colStart;
        break;
      }
    }
    if (imgRowIdx !== -1) break;
  }
  if (imgRowIdx === -1 || imgColIdx === -1) return null;

  // Check matching column in the next 1-2 rows (standard QM defect table puts label & criteria below photos)
  const below1 = findCellTextByCol(rows, imgRowIdx + 1, imgColIdx);
  const below2 = findCellTextByCol(rows, imgRowIdx + 2, imgColIdx);
  const above1 = findCellTextByCol(rows, imgRowIdx - 1, imgColIdx);

  const candidates = [below1, above1, below2].filter(Boolean);
  let severityLevel: string | undefined;
  let subCode: string | undefined;
  let criterion: string | undefined;

  for (const text of candidates) {
    if (!severityLevel) {
      severityLevel = extractSeverityLevel(text, '');
    }
    if (!subCode) {
      const scMatch = text.match(/^(?:kode\s*)?([RSFD]\d{2}-\d{1,2})\b/i);
      if (scMatch) subCode = scMatch[1].toUpperCase();
    }
  }
  // If below1 is a short severity label/subcode and below2 has depth/measurement criteria, save it cleanly
  if (below2 && below2.length <= 160 && !DOC_NOISE_TITLE_RE.test(below2)) {
    criterion = below2;
  } else if (below1 && below1.length <= 160 && !severityLevel && !subCode) {
    criterion = below1;
  }

  if (!severityLevel && !subCode && !criterion) return null;
  return { severityLevel, subCode, criterion };
}

const CAPTION_NOISE_RE = /(?:Risiko rendah|Risiko sedang|Risiko besar|Risiko signifikan|o Risiko|Faktor Lingkungan|Tanggal berlaku|Nomor terkontrol|Versi\s+[A-Z]|Halaman\s+\d+\s+dari|Penyusun\s*[:：]|Penerjemah\s*[:：]|Pemeriksa\s*[:：]|Penyetuju\s*[:：]|Foto Visualisasi|Deskripsi Langkah)/i;
const CAPTION_GENERIC_HEADER_RE = /^(?:saat bekerja|persiapan(?:\s+sebelum\s+operasi)?|sebelum operasi|sesudah operasi|setelah operasi|selesai|tahap|operasi|langkah|no\.?|ya|tidak|\/|\d+)$/i;

function cleanExtractedCaption(raw: string): string {
  let s = (raw || '')
    .replace(/__DOC_IMG_\d+__/g, ' ')
    .replace(/\bu\s+/g, '• ')
    .replace(/^[•·\-\s]+/, '')
    .replace(/[。]+/g, '.')
    .replace(/[；;]+/g, '; ')
    .replace(/[，]+/g, ', ')
    .replace(/\s*\.\s*/g, '. ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s || CAPTION_GENERIC_HEADER_RE.test(s)) return '';
  if (CAPTION_NOISE_RE.test(s) && s.length < 180) return '';
  s = s.replace(/^[|/—\-:]+\s*/, '').replace(/\s*[|/—\-:]+$/, '').trim();
  if (s.length < 6) return '';
  if (s.length > 240) {
    const slice = s.slice(0, 240);
    const lastDot = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('; '));
    s = lastDot > 80 ? slice.slice(0, lastDot + 1).trim() : slice.slice(0, slice.lastIndexOf(' ')).trim() + '...';
  }
  return s;
}

function isUsefulIndonesianCaption(s: string): boolean {
  if (!s) return false;
  const latinCount = (s.match(/[a-zA-Z]/g) || []).length;
  const cjkCount = (s.match(/[\u4e00-\u9fff]/g) || []).length;
  return latinCount >= 6 && latinCount >= cjkCount * 2;
}

function extractSideFirstTableCaption(preparedHtml: string, token: string): string {
  const idx = preparedHtml.indexOf(token);
  if (idx === -1) return '';

  const tblStart = preparedHtml.lastIndexOf('<table', idx);
  const tblEndBefore = preparedHtml.lastIndexOf('</table>', idx);
  const tblEndAfter = preparedHtml.indexOf('</table>', idx);
  const candidates: string[] = [];

  if (tblStart !== -1 && tblStart > tblEndBefore && tblEndAfter !== -1 && tblEndAfter - tblStart < 120000) {
    const tableHtml = preparedHtml.slice(tblStart, tblEndAfter + 8);
    const rows: TableCellInfo[][] = [];
    const trRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
    let tm: RegExpExecArray | null;
    while ((tm = trRe.exec(tableHtml)) !== null) {
      rows.push(parseHtmlTableRow(tm[1]));
    }

    let rIdx = -1;
    let cStart = -1;
    let cEnd = -1;
    for (let r = 0; r < rows.length; r++) {
      for (const c of rows[r]) {
        if (c.html.includes(token)) {
          rIdx = r;
          cStart = c.colStart;
          cEnd = c.colEnd;
          break;
        }
      }
      if (rIdx !== -1) break;
    }

    if (rIdx !== -1) {
      const row = rows[rIdx];
      // Prefer same-row side cells first (left then right), then same cell, then below/above cells
      const leftAdj = row.find((c) => c.colEnd === cStart - 1)?.text || '';
      const rightAdj = row.find((c) => c.colStart === cEnd + 1)?.text || '';
      const leftAll = row.filter((c) => c.colEnd < cStart).map((c) => c.text).reverse();
      const rightAll = row.filter((c) => c.colStart > cEnd).map((c) => c.text);
      const sameCell = row.find((c) => c.colStart === cStart)?.text || '';
      const below1 = findCellTextByCol(rows, rIdx + 1, cStart);
      const below2 = findCellTextByCol(rows, rIdx + 2, cStart);
      const above1 = findCellTextByCol(rows, rIdx - 1, cStart);
      candidates.push(leftAdj, rightAdj, ...leftAll, ...rightAll, sameCell, below1, below2, above1);
    }
  }

  const afterText = stripHtmlToText(preparedHtml.slice(idx + token.length, Math.min(preparedHtml.length, idx + token.length + 600))).replace(/__DOC_IMG_\d+__/g, ' ').trim();
  const beforeText = stripHtmlToText(preparedHtml.slice(Math.max(0, idx - 600), idx)).replace(/__DOC_IMG_\d+__/g, ' ').trim();
  candidates.push(afterText, beforeText);

  const cleaned = candidates.map(cleanExtractedCaption).filter(Boolean);
  return cleaned.find(isUsefulIndonesianCaption) || cleaned[0] || '';
}

function extractImageContextFromHtml(
  preparedHtml: string,
  token: string
): { context: string; caption: string; defectCode: string | null; severityLevel?: string } {
  const idx = preparedHtml.indexOf(token);
  if (idx === -1) {
    return { context: '', caption: '', defectCode: null };
  }

  // First inspect matching column cell in adjacent table rows (e.g. R04 Sedang(M) / Parah(H) / Sangat parah(S), R02-1/2/3)
  const colCtx = extractTableColumnContext(preparedHtml, token);
  const sideFirstCaption = extractSideFirstTableCaption(preparedHtml, token);

  // Prefer the surrounding table row if this image sits inside a table cell
  const trStart = preparedHtml.lastIndexOf('<tr', idx);
  const trEndBefore = preparedHtml.lastIndexOf('</tr>', idx);
  const trEndAfter = preparedHtml.indexOf('</tr>', idx);

  let snippetHtml: string;
  let relIdx: number;
  if (trStart !== -1 && trStart > trEndBefore && trEndAfter !== -1 && trEndAfter - trStart < 12000) {
    snippetHtml = preparedHtml.slice(trStart, trEndAfter + 5);
    relIdx = idx - trStart;
  } else {
    const start = Math.max(0, idx - 1200);
    const end = Math.min(preparedHtml.length, idx + token.length + 1200);
    snippetHtml = preparedHtml.slice(start, end);
    relIdx = idx - start;
  }

  const beforePlain = stripHtmlToText(snippetHtml.slice(0, relIdx)).replace(/__DOC_IMG_\d+__/g, ' ').trim();
  const afterPlain = stripHtmlToText(snippetHtml.slice(relIdx + token.length)).replace(/__DOC_IMG_\d+__/g, ' ').trim();

  const beforeTail = beforePlain.slice(Math.max(0, beforePlain.length - 240)).trim();
  const afterHead = afterPlain.slice(0, 240).trim();
  const contextParts = [colCtx?.criterion, sideFirstCaption || beforeTail, sideFirstCaption ? '' : afterHead].filter(Boolean);
  const contextRaw = contextParts.join(' — ').replace(/\s+/g, ' ').trim();
  const context = contextRaw.length > 340 ? contextRaw.slice(0, 337) + '...' : contextRaw;

  const caption = sideFirstCaption;

  let defectCode = colCtx?.subCode || findClosestDefectCode(beforeTail, afterHead);
  // Fallback: look further back up to 2500 chars for the nearest defect-code heading (e.g. "R52 Bekas luka")
  if (!defectCode) {
    const widerBefore = stripHtmlToText(preparedHtml.slice(Math.max(0, idx - 2500), idx))
      .replace(/__DOC_IMG_\d+__/g, ' ')
      .trim();
    defectCode = findClosestDefectCode(widerBefore, '');
  }

  const severityLevel = colCtx?.severityLevel || extractSeverityLevel(caption, context);
  return { context, caption, defectCode, severityLevel };
}

interface ExtractedDocImageCandidate {
  token: string;
  hash: string;
  mimeType: string;
  buffer: Buffer;
}

async function extractAndStoreDocImages(
  buffer: Buffer,
  docMeta: { id: string; title: string; filename: string; updatedBy: string },
  photos: StoredPhoto[]
): Promise<{ addedCount: number; addedPhotos: StoredPhoto[] }> {
  const addedPhotos: StoredPhoto[] = [];
  try {
    ensureStoreDirs();
    const candidates: ExtractedDocImageCandidate[] = [];
    const hashCounts = new Map<string, number>();

    const htmlResult = await mammoth.convertToHtml(
      { buffer },
      {
        convertImage: mammoth.images.imgElement(async (image) => {
          try {
            const mimeType = normalizeEmbeddedImageMime(image.contentType || '');
            if (!(mimeType in ALLOWED_IMAGE_MIMES)) {
              return { src: '' };
            }
            const base64 = await image.read('base64');
            const imgBuf = Buffer.from(base64, 'base64');
            if (imgBuf.length < MIN_DOC_IMAGE_BYTES || imgBuf.length > MAX_DOC_IMAGE_BYTES) {
              return { src: '' };
            }
            if (!matchesImageMagicBytes(imgBuf, mimeType)) {
              return { src: '' };
            }
            const hash = sha256Hex(imgBuf);
            hashCounts.set(hash, (hashCounts.get(hash) || 0) + 1);
            const token = `__DOC_IMG_${candidates.length}__`;
            candidates.push({ token, hash, mimeType, buffer: imgBuf });
            return { src: token };
          } catch {
            return { src: '' };
          }
        }),
      }
    );

    if (candidates.length === 0) {
      return { addedCount: 0, addedPhotos: [] };
    }

    // Replace <img ... src="__DOC_IMG_N__"> with bare placeholder tokens before stripping HTML
    const preparedHtml = (htmlResult.value || '').replace(
      /<img[^>]*\bsrc=["'](__DOC_IMG_\d+__)["'][^>]*>/gi,
      ' $1 '
    );

    const existingByHash = new Map<string, StoredPhoto>();
    for (const p of photos) {
      const h = p.contentHash || getFileHashFromDisk(PHOTOS_DIR, p.storedFile);
      if (h && !existingByHash.has(h)) existingByHash.set(h, p);
    }

    const seenInDoc = new Set<string>();
    const shortDocCode = deriveDocShortCode(docMeta.title, docMeta.filename);
    const now = new Date().toISOString();
    let keptIdx = 0;

    for (const cand of candidates) {
      if (keptIdx >= MAX_DOC_IMAGES_PER_DOC) break;
      // Skip repeated header/footer logos inside the same .docx
      if ((hashCounts.get(cand.hash) || 0) >= MAX_DOC_IMAGE_REPEAT_LOGO) continue;
      if (seenInDoc.has(cand.hash)) continue;
      seenInDoc.add(cand.hash);
      const existingPhoto = existingByHash.get(cand.hash);
      if (existingPhoto) {
        // Self-heal missing binary file if metadata already exists in photos.json
        if (existingPhoto.storedFile && !resolvePhotoBinaryPath(existingPhoto)) {
          const healPath = safeResolveInside(PHOTOS_DIR, existingPhoto.storedFile);
          if (healPath) {
            fs.writeFileSync(healPath, cand.buffer);
            existingPhoto.sizeBytes = cand.buffer.length;
            existingPhoto.updatedAt = now;
          }
        }
        continue;
      }

      const { context, caption, defectCode, severityLevel } = extractImageContextFromHtml(preparedHtml, cand.token);
      const finalDefectCode = defectCode || shortDocCode;
      const category = inferDefectCategory(finalDefectCode);
      const ext = ALLOWED_IMAGE_MIMES[cand.mimeType];
      const id = 'photo_' + crypto.randomBytes(10).toString('hex');
      const storedFile = `${id}${ext}`;
      const safePath = safeResolveInside(PHOTOS_DIR, storedFile);
      if (!safePath) continue;

      fs.writeFileSync(safePath, cand.buffer);
      keptIdx++;

      const baseFilename = path.basename(docMeta.filename, path.extname(docMeta.filename));
      const photoFilename = sanitizeFilename(`${baseFilename}_img${String(keptIdx).padStart(2, '0')}${ext}`);
      const titleText = (caption || `${docMeta.title} - Gambar ${keptIdx}`).slice(0, 110);
      const descText = context
        ? context.slice(0, 320)
        : `Gambar diekstrak dari dokumen ${docMeta.title}.`;

      const photo: StoredPhoto = {
        id,
        defectCode: finalDefectCode,
        severityLevel,
        title: titleText,
        description: descText,
        category,
        mimeType: cand.mimeType,
        filename: photoFilename,
        storedFile,
        sizeBytes: cand.buffer.length,
        contentHash: cand.hash,
        sourceDocId: docMeta.id,
        sourceDocTitle: docMeta.title,
        sourceDocFilename: docMeta.filename,
        isFromDoc: true,
        createdAt: now,
        updatedAt: now,
        updatedBy: docMeta.updatedBy,
      };

      photos.push(photo);
      addedPhotos.push(photo);
      existingByHash.set(cand.hash, photo);
    }

    return { addedCount: addedPhotos.length, addedPhotos };
  } catch (err) {
    console.error(`[Doc] Embedded image extraction failed for ${docMeta.filename}:`, err);
    return { addedCount: 0, addedPhotos: [] };
  }
}

async function downloadDocBufferForExtraction(doc: StoredDoc, accessToken?: string): Promise<Buffer | null> {
  if (doc.storedFile) {
    const safePath = safeResolveInside(DOCS_DIR, doc.storedFile);
    if (safePath && fs.existsSync(safePath)) {
      try {
        return fs.readFileSync(safePath);
      } catch {
        // Fall through to Drive download if local read fails
      }
    }
  }
  if (doc.driveFileId && accessToken && isValidDriveFileId(doc.driveFileId)) {
    try {
      const dl = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(doc.driveFileId)}?alt=media`,
        { headers: { Authorization: `Bearer ${accessToken}` } }
      );
      if (!dl.ok) return null;
      const buf = Buffer.from(await dl.arrayBuffer());
      if (buf.length === 0 || buf.length > MAX_DOC_BYTES) return null;
      if (doc.storedFile) {
        const safePath = safeResolveInside(DOCS_DIR, doc.storedFile);
        if (safePath) {
          ensureStoreDirs();
          fs.writeFileSync(safePath, buf);
        }
      }
      return buf;
    } catch (err) {
      console.error(`[Drive] Re-download failed for ${doc.filename}:`, err);
      return null;
    }
  }
  return null;
}

const PHOTO_REQUEST_STOPWORDS = new Set([
  'tampilkan', 'tampil', 'kirim', 'kirimkan', 'lihat', 'lihatin', 'munculkan', 'perlihatkan',
  'tolong', 'coba', 'boleh', 'bisa', 'minta', 'dong', 'ya', 'saya', 'aku', 'kita', 'nya',
  'ada', 'mana', 'apa', 'yang', 'dan', 'atau', 'untuk', 'dengan', 'dari', 'pada', 'ke', 'di',
  'foto', 'fotonya', 'gambar', 'gambarnya', 'photo', 'image', 'picture', 'contoh', 'cacat',
  'referensi', 'ilustrasi', 'visual', 'show', 'send', 'please', 'me', 'the', 'of', 'a', 'an',
  'dokumen', 'document', 'file', 'dalam', 'saja', 'semua', 'lampiran',
]);

const FOLLOWUP_FILLER_WORDS = new Set([
  ...PHOTO_REQUEST_STOPWORDS,
  'tingkat', 'level', 'ringan', 'sedang', 'parah', 'berat', 'serius', 'sangat',
  'tadi', 'tersebut', 'itu', 'ini', 'nya', 'yang', 'dong', 'nih', 'sih', 'kah',
  'kok', 'ya', 'lagi', 'lain', 'lainnya', 'sebelumnya', 'diatas', 'atas',
  'gimana', 'bagaimana', 'cara', 'atasi', 'mengatasi', 'menangani', 'penanganan',
  'penyebab', 'penyebabnya', 'solusi', 'solusinya', 'batas', 'batasnya', 'kriteria',
  'definisi', 'maksud', 'maksudnya', 'artinya', 'jelaskan', 'detail', 'lebih',
  'bisa', 'boleh', 'kasih', 'tunjukkan', 'lihat', 'contohnya', 'fotonya', 'gambarnya',
]);

interface HistoryEntry {
  role?: string;
  text?: string;
}

function extractCodesFromText(text: string): string[] {
  if (!text) return [];
  return Array.from(
    new Set((text.toUpperCase().match(/\b(?:[RSFD]\d{2}(?:-\d{1,2})?|ZY-\d{2}|CC)\b/g) || []))
  );
}

function buildContextAwareQuery(message: string, history: HistoryEntry[]): string {
  const msgClean = (message || '').trim();
  if (!msgClean) return '';

  // 1. Explicit defect/doc code in the current message -> use current message directly
  if (extractCodesFromText(msgClean).length > 0) {
    return msgClean;
  }

  // 2. Check if current message already has specific topic words beyond follow-up fillers
  const msgWords = msgClean
    .toLowerCase()
    .split(/[^a-z0-9\u4e00-\u9fff-]+/)
    .filter((w) => w.length >= 2 && !FOLLOWUP_FILLER_WORDS.has(w));
  if (msgWords.length > 0) {
    return msgClean;
  }

  // 3. Follow-up message (e.g. "mana fotonya?", "tingkat H nya?", "cara atasinya?") -> pull topic from history!
  const recent = Array.isArray(history) ? history.slice().reverse() : [];
  for (const h of recent) {
    if (!h || typeof h.text !== 'string') continue;
    const codes = extractCodesFromText(h.text);
    if (codes.length > 0) {
      return `${codes[0]} ${msgClean}`;
    }
  }

  // 4. Fallback: pull last substantive user message topic from history
  for (const h of recent) {
    if (!h || h.role !== 'user' || typeof h.text !== 'string') continue;
    const hWords = h.text
      .toLowerCase()
      .split(/[^a-z0-9\u4e00-\u9fff-]+/)
      .filter((w) => w.length >= 2 && !FOLLOWUP_FILLER_WORDS.has(w));
    if (hWords.length > 0) {
      return `${h.text.slice(0, 160)} ${msgClean}`;
    }
  }

  return msgClean;
}

function isAskingForPhoto(message: string, history: HistoryEntry[] = []): boolean {
  const low = (message || '').toLowerCase().trim();
  if (!low) return false;
  if (/\b(foto|foto\s*nya|gambar|gambar\s*nya|photo|image|picture|ilustrasi|contoh\s+visual|penampakan)\b/i.test(low)) {
    return true;
  }
  // Conversational follow-ups referencing a photo/example of the just-discussed defect code or topic
  const hasTopicInHistory = history.some(
    (h) => h && typeof h.text === 'string' && extractCodesFromText(h.text).length > 0
  );
  if (
    hasTopicInHistory &&
    /\b(contoh\s*nya|mana\s+contoh|tunjukkan|perlihatkan|lihat\s+dong|kirim\s+dong|yang\s+(?:ringan|sedang|parah|serius|sangat\s+parah)\s+mana|tingkat\s*[lmhs]\s*(?:nya)?\s*mana)\b/i.test(low)
  ) {
    return true;
  }
  return false;
}

function isPurePhotoRequest(message: string): boolean {
  const low = (message || '').toLowerCase().trim();
  if (!isAskingForPhoto(low)) return false;
  if (/\b(jelaskan|perbedaan|aturan|kenapa|mengapa|bagaimana|cara|hitung|analisis|cek|periksa|bandingkan|apa\s+itu|ywi|standard?|standar|sop)\b/i.test(low)) {
    return false;
  }
  return true;
}

function detectRequestedSeverity(query: string): 'L' | 'M' | 'H' | 'S' | null {
  const q = (query || '').toLowerCase();
  if (/\btingkat\s*s\b|\bsangat\s+parah\b|\bserius\b|\blevel\s*s\b|[（(]\s*s\s*[）)]/i.test(q)) return 'S';
  if (/\btingkat\s*h\b|\bparah\b|\bberat\b|\blevel\s*h\b|[（(]\s*h\s*[）)]/i.test(q)) return 'H';
  if (/\btingkat\s*m\b|\bsedang\b|\bmedium\b|\blevel\s*m\b|[（(]\s*m\s*[）)]/i.test(q)) return 'M';
  if (/\btingkat\s*l\b|\bring(?:an)?\b|\blevel\s*l\b|[（(]\s*l\s*[）)]/i.test(q)) return 'L';
  return null;
}

function getPhotoSeverityCodes(photo: StoredPhoto): Set<'L' | 'M' | 'H' | 'S'> {
  const lvl = (photo.severityLevel || extractSeverityLevel(photo.title, photo.description) || '').toUpperCase();
  const codes = new Set<'L' | 'M' | 'H' | 'S'>();
  const prefixMatch = lvl.match(/^([LMHS](?:\/[LMHS])*)\b/);
  if (prefixMatch) {
    for (const part of prefixMatch[1].split('/')) {
      if (part === 'L' || part === 'M' || part === 'H' || part === 'S') {
        codes.add(part);
      }
    }
  }
  return codes;
}

function resolvePhotoBinaryPath(photo: StoredPhoto): string | null {
  if (!photo.storedFile) return null;
  const primaryPath = safeResolveInside(PHOTOS_DIR, photo.storedFile);
  if (primaryPath && fs.existsSync(primaryPath)) return primaryPath;
  const seedFallbackPath = safeResolveInside(SEED_PHOTOS_DIR, photo.storedFile);
  if (seedFallbackPath && fs.existsSync(seedFallbackPath)) return seedFallbackPath;
  return null;
}

const PHOTO_SYNONYM_GROUPS: string[][] = [
  ['apd', 'rambu', 'pakaian pelindung', 'pelindung tenaga kerja', 'alat pelindung', 'helm', 'sepatu', 'sarung tangan', 'kacamata', 'masker', 'earplug', 'keselamatan', 'ppe'],
  ['inspeksi', 'pemeriksaan', 'pengujian', '检验'],
  ['layar', 'monitor', 'komputer', '表检仪'],
  ['sakelar', 'saklar', 'tombol', 'daya', 'power', 'listrik', '开关', '电源'],
  ['kalibrasi', 'alat ukur', 'meteran', 'mikrometer', 'jangka sorong'],
  ['sertifikat', 'kartu kerja', 'lisensi', 'izin'],
  ['derek', 'crane', 'pengangkat', '天车'],
  ['bekas roll', 'roll mark', 'bekas rol'],
  ['gelombang', 'tepi', 'central', 'edge wave'],
  ['giling', 'penggiling', 'frais', 'x6132', '铣床'],
  ['tarik', 'regang', 'peregangan', 'tensile', '拉伸'],
  ['potong', 'gunting', 'pemotong', '剪板'],
  ['bengkok', 'lengkung', 'pembengkokan', '冷弯'],
  ['impak', 'dampak', 'palu pemukul', '冲击'],
  ['poles', 'gerinda', '磨边'],
  ['larangan', 'dilarang', '禁止', '禁令'],
  ['darurat', 'emergency', 'stop', 'kebakaran', 'apar', 'hydrant'],
];

const PHOTO_DOC_CONTEXT_WORDS = new Set([
  'prosedur', 'kerja', 'panduan', 'operasi', 'langkah', 'tahap', 'persyaratan',
  'syarat', 'standar', 'instrumen', 'mesin', 'divisi', 'bagian', 'rambu', 'wajib',
  'tanda', 'simbol', 'logo', 'aturan', 'instruksi', 'buku', 'tentang', 'bagaimana',
  'cara', 'mengatasi', 'menangani', 'saat', 'sebelum', 'sesudah', 'setelah',
]);

function matchReferencePhotos(photos: StoredPhoto[], query: string): StoredPhoto[] {
  const availablePhotos = photos.filter((p) => resolvePhotoBinaryPath(p) !== null);
  if (availablePhotos.length === 0) return [];
  photos = availablePhotos;

  const qLow = (query || '').toLowerCase().trim();
  const rawCodes = Array.from(
    new Set((query.toUpperCase().match(/\b([RSFD]\d{2}(?:-\d{1,2})?|ZY-\d{2}|CC)\b/g) || []))
  );
  const requestedSeverity = detectRequestedSeverity(query);

  const rawKeywords = qLow
    .split(/[^a-z0-9\u4e00-\u9fff-]+/)
    .filter((w) => w.length >= 2 && !PHOTO_REQUEST_STOPWORDS.has(w));
  const specificKeywords = rawKeywords.filter((w) => !PHOTO_DOC_CONTEXT_WORDS.has(w));
  const activeKeywords = specificKeywords.length > 0 ? specificKeywords : rawKeywords;

  const expandedSynonyms = new Set<string>();
  for (const group of PHOTO_SYNONYM_GROUPS) {
    const hit = group.some((g) => qLow.includes(g) || rawKeywords.some((k) => k === g || (k.length >= 4 && g.includes(k))));
    if (hit) {
      for (const g of group) {
        if (!activeKeywords.includes(g)) expandedSynonyms.add(g);
      }
    }
  }
  const synList = Array.from(expandedSynonyms);

  const codeMatchScore = (photo: StoredPhoto, code: string): number => {
    const pCode = (photo.defectCode || '').toUpperCase();
    const baseCode = code.split('-')[0];
    let score = 0;
    if (pCode === code) score = 12;
    else if (pCode === baseCode || pCode.startsWith(code + '-')) score = 8;
    else {
      const escaped = code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const codeRe =
        code === 'CC'
          ? new RegExp(`(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])`)
          : new RegExp(`(?<![A-Za-z0-9])${escaped}(?![0-9])`);
      if (codeRe.test(`${photo.title} ${photo.filename}`.toUpperCase())) score = 5;
      else if (codeRe.test(`${photo.description}`.toUpperCase())) score = 3;
    }
    return score;
  };

  if (rawCodes.length > 0) {
    let matched = photos
      .map((p) => {
        const baseScore = Math.max(...rawCodes.map((c) => codeMatchScore(p, c)));
        if (baseScore === 0) return { p, score: 0, sevHit: false };
        const sevHit = Boolean(requestedSeverity && getPhotoSeverityCodes(p).has(requestedSeverity));
        return { p, score: baseScore + (sevHit ? 20 : 0), sevHit };
      })
      .filter((x) => x.score > 0);

    // If user asked for a specific severity level and we have exact matching photos, return only those!
    if (requestedSeverity && matched.some((x) => x.sevHit)) {
      matched = matched.filter((x) => x.sevHit);
    }

    matched.sort(
      (a, b) =>
        b.score - a.score ||
        Number(Boolean(a.p.isFromDoc)) - Number(Boolean(b.p.isFromDoc)) ||
        compareByName(a.p, b.p)
    );
    const seenHash = new Set<string>();
    const deduped: StoredPhoto[] = [];
    for (const m of matched) {
      const key = m.p.contentHash || m.p.id;
      if (seenHash.has(key)) continue;
      seenHash.add(key);
      deduped.push(m.p);
      if (deduped.length >= 6) break;
    }
    return deduped;
  }

  // Require real descriptive keywords — NEVER dump arbitrary/random photos!
  if (activeKeywords.length === 0 && synList.length === 0) {
    return [];
  }

  // Build 2-word phrases for bonus relevance
  const phrases: string[] = [];
  for (let i = 0; i < rawKeywords.length - 1; i++) {
    const p2 = `${rawKeywords[i]} ${rawKeywords[i + 1]}`;
    if (p2.length >= 7) phrases.push(p2);
  }

  const defectNameMap = getDocDefectNameMap();
  const scored = photos
    .map((p) => {
      const defectName = defectNameMap.get((p.defectCode || '').toUpperCase()) || '';
      const contentHay = `${defectName} ${p.title || ''} ${p.description || ''}`.toLowerCase();
      const docHay = `${p.sourceDocTitle || ''} ${p.sourceDocFilename || ''}`.toLowerCase();

      let contentScore = 0;
      let exactSpecificHits = 0;

      for (const ph of phrases) {
        if (contentHay.includes(ph)) {
          contentScore += 12;
          exactSpecificHits++;
        }
      }
      for (const kw of activeKeywords) {
        // Use word-boundary matching for short acronyms like "apd" so "terdapat" never falsely matches "apd"
        const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = kw.length <= 4 ? new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, 'i') : null;
        const hit = re ? re.test(contentHay) : contentHay.includes(kw);
        if (hit) {
          contentScore += 6;
          exactSpecificHits++;
        }
      }
      for (const syn of synList) {
        const escaped = syn.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = syn.length <= 4 ? new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, 'i') : null;
        if (re ? re.test(contentHay) : contentHay.includes(syn)) {
          contentScore += 3;
        }
      }

      // CRITICAL: Only grant document-filename bonus when the photo's OWN caption/content actually matches!
      let docBonus = 0;
      if (contentScore > 0) {
        for (const kw of rawKeywords) {
          if (docHay.includes(kw)) docBonus += 2;
        }
      }

      // Penalty if photo has a defectCode like "R04" but user is asking for general safety/APD/SOP image
      const total = contentScore + docBonus;
      return { p, contentScore, exactSpecificHits, total };
    })
    .filter((x) => x.contentScore >= 3)
    .sort(
      (a, b) =>
        b.exactSpecificHits - a.exactSpecificHits ||
        b.total - a.total ||
        Number(Boolean(a.p.isFromDoc)) - Number(Boolean(b.p.isFromDoc)) ||
        compareByName(a.p, b.p)
    );

  if (scored.length === 0) return [];

  const topTotal = scored[0].total;
  const minKeep = Math.max(4, Math.floor(topTotal * 0.55));
  const seenHash = new Set<string>();
  const results: StoredPhoto[] = [];

  for (const item of scored) {
    if (results.length >= 6) break;
    if (results.length >= 1 && item.total < minKeep) break;
    const key = item.p.contentHash || item.p.id;
    if (seenHash.has(key)) continue;
    seenHash.add(key);
    results.push(item.p);
  }
  return results;
}

function buildExcerpt(text: string, fallback: string): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return fallback;
  return cleaned.length > 220 ? cleaned.slice(0, 220) + '...' : cleaned;
}

let cachedGeminiClient: GoogleGenAI | null = null;
let cachedGeminiApiKey: string | undefined;

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  if (cachedGeminiClient && cachedGeminiApiKey === apiKey) {
    return cachedGeminiClient;
  }
  cachedGeminiApiKey = apiKey;
  cachedGeminiClient = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  return cachedGeminiClient;
}

const DOC_SEARCH_STOPWORDS = new Set([
  'yang', 'dan', 'atau', 'untuk', 'dengan', 'dari', 'pada', 'ke', 'di', 'ini', 'itu',
  'apa', 'bagaimana', 'siapa', 'kapan', 'mana', 'kenapa', 'mengapa', 'berapa', 'tolong',
  'jelaskan', 'sebutkan', 'berikan', 'tampilkan', 'lihat', 'kirim', 'kirimkan', 'bantu',
  'cek', 'periksa', 'saya', 'aku', 'kita', 'kamu', 'anda', 'bisa', 'boleh', 'ada', 'tidak',
  'adalah', 'dalam', 'sebagai', 'tentang', 'menurut', 'sesuai', 'dokumen', 'file', 'doc',
  'docx', 'pdf', 'the', 'and', 'for', 'with', 'from', 'that', 'this', 'what', 'how',
]);

const DOC_SYNONYM_GROUPS: string[][] = [
  ['inspeksi', 'pemeriksaan', 'cek', 'uji', '检验', '检查', '检测'],
  ['layar', 'monitor', '表检仪', '表检', 'instrumen pemeriksaan layar', 'pemeriksaan layar'],
  ['langkah', 'langkah-langkah', 'tahap', 'tahapan', 'urutan', 'prosedur', 'cara', '步骤', '操作步骤'],
  ['persyaratan', 'syarat', 'standar', 'kriteria', 'ketentuan', 'aturan', '要求', '标准'],
  ['operasi', 'pengoperasian', 'operasional', 'kerja', '作业', '运行', '操作'],
  ['proses', 'alur', 'pelaksanaan', '流程'],
  ['giling', 'penggiling', 'frais', 'milling', 'x6132', '铣床'],
  ['tarik', 'regang', 'peregangan', 'tensile', '拉伸', '拉伸机'],
  ['potong', 'gunting', 'pemotong', 'shearing', '剪板', '剪板机'],
  ['bengkok', 'lengkung', 'pembengkokan', 'bending', '冷弯'],
  ['impak', 'dampak', 'charpy', 'palu pemukul', '冲击', '摆锤'],
  ['poles', 'gerinda', 'sisi samping', '磨边', '磨边机'],
  ['stripping', 'recoil', 'rekoil', 'gulung ulang', '重卷', '重卷线'],
  ['record', 'penilaian awal', 'chupan', '初判'],
  ['gelar', 'hampar', 'buka gulungan', 'tanjian', '摊检'],
  ['larangan', 'dilarang', 'tabu', 'sepuluh larangan', '10 larangan', '禁止', '禁令', '十大禁令'],
  ['10', 'sepuluh', '十大'],
  ['bkb', 'kimia', 'berbahaya', '危化品'],
  ['cacat', 'defect', 'kualitas', '缺陷', '图谱'],
  ['keselamatan', 'k3', 'apd', 'bahaya', 'darurat', 'aman', '安全', '应急'],
  ['soal', 'ujian', 'tes', 'bank soal', 'pertanyaan', '试题', '题库'],
  ['kawat', 'benang', 'wire cut', 'dk7725', '线切割'],
  ['proyektor', 'projector', 'pendinginan', 'broaching', '拉床', '投影仪', '低温仪'],
  ['stempel', 'punch', 'pemotong sampel', '冲床'],
];

function normalizeDocText(raw: string): string {
  return (raw || '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function expandDocSearchTerms(queryText: string): {
  primaryTerms: string[];
  synonymTerms: string[];
  phrases: string[];
  codes: string[];
} {
  const qLow = (queryText || '').toLowerCase().replace(/[ \t]+/g, ' ').trim();
  const codes = Array.from(
    new Set(
      (queryText.toUpperCase().match(/\b(?:[RSFD]\d{2}(?:-\d{1,2})?|ZY-\d{2}|CC)\b/g) || [])
    )
  ).map((c) => c.toLowerCase());

  const tokens = qLow
    .split(/[^a-z0-9\u4e00-\u9fff-]+/)
    .filter((w) => w.length >= 2 && !DOC_SEARCH_STOPWORDS.has(w));

  const primarySet = new Set<string>(tokens);
  // Also split hyphenated words (e.g. "langkah-langkah" -> "langkah")
  for (const t of tokens) {
    if (t.includes('-')) {
      for (const part of t.split('-')) {
        if (part.length >= 3 && !DOC_SEARCH_STOPWORDS.has(part)) primarySet.add(part);
      }
    }
  }
  const primaryTerms = Array.from(primarySet);

  const synonymSet = new Set<string>();
  for (const group of DOC_SYNONYM_GROUPS) {
    const matched = group.some((g) => {
      const gl = g.toLowerCase();
      return qLow.includes(gl) || primaryTerms.some((t) => t === gl || (t.length >= 4 && gl.includes(t)));
    });
    if (matched) {
      for (const g of group) {
        const gl = g.toLowerCase();
        if (!primarySet.has(gl)) synonymSet.add(gl);
      }
    }
  }

  // Extract 2-word and 3-word consecutive phrases from meaningful words
  const phraseWords = qLow
    .replace(/[^a-z0-9\u4e00-\u9fff\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  const phraseSet = new Set<string>();
  for (let i = 0; i < phraseWords.length - 1; i++) {
    const w1 = phraseWords[i];
    const w2 = phraseWords[i + 1];
    if (!DOC_SEARCH_STOPWORDS.has(w1) || !DOC_SEARCH_STOPWORDS.has(w2)) {
      const p2 = `${w1} ${w2}`;
      if (p2.length >= 7) phraseSet.add(p2);
    }
    if (i < phraseWords.length - 2) {
      const w3 = phraseWords[i + 2];
      if (!DOC_SEARCH_STOPWORDS.has(w1) && !DOC_SEARCH_STOPWORDS.has(w3)) {
        const p3 = `${w1} ${w2} ${w3}`;
        if (p3.length >= 11) phraseSet.add(p3);
      }
    }
  }

  return {
    primaryTerms,
    synonymTerms: Array.from(synonymSet),
    phrases: Array.from(phraseSet),
    codes,
  };
}

let cachedKamusContext: string | null = null;
function buildKamusReferensiContext(): string {
  if (cachedKamusContext) return cachedKamusContext;
  const activeStands = Object.entries(STANDS_DICT)
    .filter(([code]) => !PENDING_RULE_CODES.has(code.toUpperCase()))
    .map(([code, info]) => {
      const subs = STAND_SUB_DEFECTS[code];
      return `${code}${subs?.length ? ` (${subs.join('/')})` : ''}: ${info.name}`;
    })
    .join('; ');

  const pendingCodes = Array.from(PENDING_RULE_CODES).sort().join(', ');
  const locations = Object.entries(DEFECTS_DICT)
    .map(([code, info]) => `${code}=${info.name}`)
    .join('; ');
  const levels = Object.entries(LEVELS_DICT)
    .map(([code, desc]) => `${code}=${desc}`)
    .join('; ');
  const details = Object.entries(DETAILS_DICT)
    .map(([code, desc]) => `${code}: ${desc}`)
    .join('; ');
  const remarks = Object.entries(REMARKS_DICT)
    .map(([code, desc]) => `${code}: ${desc}`)
    .join('; ');

  const result = [
    '=== KAMUS REFERENSI RESMI (TAB 4) ===',
    `Kode Cacat Aktif (yang memiliki aturan penulisan): ${activeStands}`,
    `Kode Cacat TANPA Aturan Penulisan Resmi (JANGAN mengarang format/aturan penulisannya): ${pendingCodes}, R44, dan kode lain yang belum tercantum di daftar Kode Cacat Aktif di atas.`,
    `Kode Lokasi Cacat: ${locations}`,
    `Tingkat Keparahan: ${levels}`,
    `Kode Detail: ${details}`,
    `Keterangan / Remarks: ${remarks}; serta LDW:1MM s/d LDW:9MM (deviasi lebar, dilarang LDW:0MM/LDW:10MM). Multi-keterangan dipisah " , " (spasi koma spasi).`,
    'Aturan Penulisan Utama Tab 4:',
    '- Anatomi baris: [KODE CACAT] [LOKASI] [METERAN] [TINGKAT/RINCIAN] [DETAIL TAMBAHAN: ZL/CJX/YCL/JEJ/YQC].',
    '- Cacat Tepi (R02, R04, R05/CC, R06, R30, R31, R32, S11): wajib lokasi DS/OS/B; R02/R04/R06/R30/R31/R32 dilarang meteran 6-digit dan wajib T/W/T/W + angka + Q/M (contoh: R02-1 DS T1M H; khusus R02-1 boleh ZJ). R05 pakai W/T...Q + MM + ZL/YCL/tingkat; CC mengganti R05 tanpa tingkat (contoh: CC B W20Q 30MM). R59 hanya "R59 CJX JEJ". S11 wajib SD...MM (rentang kecil→besar).',
    '- R01 (sub-kode R01-1/2/3): DA, PZ/PK...MM atau BD langsung tanpa M/BD. R03 (R03-1/2/3): DA, PB/PH...MM (rentang kecil→besar) atau BD langsung.',
    '- R08/R09: lokasi opsional (contoh: R08 W1Q H). R10: ekor wajib W + H ZL atau H YQC (tanpa 2C/tingkat ganda).',
    '- R11, R20-2, R20-3, R23, R51, D03, D21, D38: boleh detail JD (cacat berkelanjutan). R20 hanya sub-kode R20-2/R20-3/R20-4 (contoh: R20-3 DA 002005 M/JD).',
    '- R13 (R13-1/2/3): wajib siklus ZQ tepat 4 digit MM (di kolom identitas atau setelah meteran 6-digit, contoh: R13-1 BO ZQ2030MM H JEJ atau R13-1 BO 001234 H/ZQ2200MM JEJ). R23 juga boleh ZQ atau JD.',
    '- R18 (R18/R18-1) & R52: boleh K...MM / JB...MM, DILARANG panjang ...M. Mode YWI tingkat H: ≤5m wajib H/JYQC; 6–7m wajib H ZL JEJ (7m boleh H CJX JEJ); >7–25m wajib H CJX JEJ; >25m wajib H JEJ. Mode Hitam/Putih tingkat H: ≤15m cukup H; 16–17m wajib H ZL JEJ; >17–25m wajib H CJX JEJ; >25m wajib H JEJ.',
    '- Aturan YQC tambahan: penulisan YQC (atau YQC5M dst.) di akhir baris pada R18, R52, dan S04 diperbolehkan sebagai keterangan tambahan (tetap di paling akhir setelah ZL/CJX/JEJ bila ada).',
    '- R33: spot tunggal langsung tingkat; rentang jauh wajib jumlah C (misal H/2C). R36 (gelombang tepi): wajib DD/DO/DB. R37 (gelombang central): wajib DA/DC.',
    '- R50: keterangan mandiri (R50-1, R50-1(X):nilai, R50-2(X):nilai, R50-3(T):nilai, R50-4). R62: boleh meteran ZJ atau 6-digit.',
    '- F16 (F16-1/2): DA + 6-digit + H/PZ atau H/PK + JEJ + keterangan Mandarin 修磨坯，板坯厚度[3 digit]MM，板坯宽度[4 digit]MM. F18: boleh PZ/PK.',
    '- S03 (S03-1/S03-2): lokasi TC/TD/TO/TA/BC/BO/BD/BA, wajib panjang ...M & K...MM. S03-2 panjang >3m wajib S + JEJ (≤3m dilarang S); ≥3C panjang ≥1m wajib H + JEJ; ≥4C panjang ≥0.5m JEJ opsional. S03-1 ≥20C panjang ≥0.3m wajib L + JEJ. Gabungan S03-2 yang turun tingkat: prioritas S di depan dan JEJ diletakkan pada S03-2 bertingkat S (bila sesama H, JEJ di cacat kedua).',
    '- S04 & R61: lokasi TC/TD/TO/TA/BC/BO/BD/BA/DA, wajib panjang ...M & K...MM, tingkat M/H/S. Tingkat S wajib panjang >1m + JEJ; H JEJ opsional; M dilarang JEJ. (Pada mode YWI tingkat H, S04 bersifat fleksibel).',
    '- Rentang nilai (M, K...MM, JB...MM, PB/PH, SD) wajib dari angka terkecil ke terbesar. Kolom TINGKAT: 1 = tanpa JEJ, 2 = 1× JEJ (atau turun tingkat S03-2), 3 = 2× JEJ pada jenis cacat berbeda (misal S04 JEJ dan S03 JEJ).',
  ].join('\n');
  cachedKamusContext = result;
  return result;
}

function shouldIncludeKamusReferensi(queryText: string): boolean {
  const q = (queryText || '').toLowerCase();
  if (!q.trim()) return false;
  if (/\b(?:[rsfd]\d{2}(?:-\d{1,2})?|cc|da|dc|dd|do|db|ta|ba|tc|td|to|bc|bd|bo|ds|os|yqc|jyqc|ycl|zl|cjx|jej|jd|zq|sd|pz|pk|pb|ph|jb|ldw|zj|ywi)\b/i.test(q)) {
    return true;
  }
  return /kamus|penulisan|format|kode\s+cacat|kode\s+lokasi|tingkat|keparahan|keterangan|remark|detail|meteran|hitam\/?putih|turun\s+tingkat|toleransi|lebar\s+standar|tebal\s+standar|gelombang|skoliosis|bekas\s+roll|sabuk\s+hitam|kulit\s+oksida/.test(q);
}

interface PreparedDoc {
  doc: StoredDoc;
  normalized: string;
  titleHay: string;
  bodyLow: string;
}

let cachedPreparedDocsSource: StoredDoc[] | null = null;
let cachedPreparedDocs: PreparedDoc[] = [];

function getPreparedDocs(docs: StoredDoc[]): PreparedDoc[] {
  if (cachedPreparedDocsSource === docs) {
    return cachedPreparedDocs;
  }
  const prepared = docs
    .filter((d) => Boolean(d.extractedText && d.extractedText.trim()))
    .map((doc) => {
      const normalized = normalizeDocText(doc.extractedText);
      return {
        doc,
        normalized,
        titleHay: normalizeDocText(`${doc.title} ${doc.filename}`).toLowerCase(),
        bodyLow: normalized.toLowerCase(),
      };
    });
  cachedPreparedDocsSource = docs;
  cachedPreparedDocs = prepared;
  return prepared;
}

function selectRelevantDocContext(docs: StoredDoc[], queryText: string): string[] {
  const docsWithText = getPreparedDocs(docs);
  if (docsWithText.length === 0) return [];

  const qNorm = (queryText || '').toLowerCase().replace(/[ \t]+/g, ' ').trim();
  const qCompact = qNorm.replace(/[^a-z0-9\u4e00-\u9fff\s-]/g, ' ').replace(/\s+/g, ' ').trim();
  const { primaryTerms, synonymTerms, phrases, codes } = expandDocSearchTerms(queryText);

  // Check if query asks specifically for "10 larangan" / "sepuluh larangan"
  const isTenProhibitionsQuery = /\b(?:10|sepuluh)\s*larangan\b|十大禁令/.test(qNorm);

  // Score every doc against its cached normalized text + title + filename
  const scored = docsWithText
    .map((item) => {
      const { doc, normalized, titleHay, bodyLow } = item;
      let score = 0;

      // Exact full query hit in title or body (e.g. "10 larangan")
      if (qCompact.length >= 6) {
        if (titleHay.includes(qCompact)) score += 60;
        if (bodyLow.includes(qCompact)) score += 24;
      }

      if (isTenProhibitionsQuery) {
        if (titleHay.includes('10 larangan') || titleHay.includes('十大禁令') || titleHay.includes('sepuluh larangan')) {
          score += 120;
        }
        if (bodyLow.includes('sepuluh larangan') || bodyLow.includes('十大禁令')) {
          score += 20;
        }
      }

      for (const code of codes) {
        const escaped = code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp(`(?<![a-z0-9])${escaped}(?![0-9])`, 'i');
        if (re.test(titleHay)) score += 35;
        if (re.test(bodyLow)) score += 18;
      }

      for (const phrase of phrases) {
        if (titleHay.includes(phrase)) score += 22;
        if (bodyLow.includes(phrase)) score += 12;
      }

      for (const term of primaryTerms) {
        const useWordBoundary = term.length <= 3 && /^[a-z0-9]+$/.test(term);
        const re = useWordBoundary ? new RegExp(`(?<![a-z0-9])${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9])`, 'i') : null;
        if (re ? re.test(titleHay) : titleHay.includes(term)) score += 9;
        if (re) {
          const matches = bodyLow.match(new RegExp(re.source, 'gi'));
          if (matches && matches.length > 0) score += matches.length >= 2 ? 6 : 4;
        } else {
          const firstIdx = bodyLow.indexOf(term);
          if (firstIdx !== -1) {
            score += 4;
            const secondIdx = bodyLow.indexOf(term, firstIdx + term.length);
            if (secondIdx !== -1) score += 2;
          }
        }
      }

      for (const syn of synonymTerms) {
        if (titleHay.includes(syn)) score += 10;
        if (bodyLow.includes(syn)) score += 3;
      }

      // Bonus for exact phrase combo like "pemeriksaan layar" / "表检仪" when user asks about "inspeksi layar"
      if (synonymTerms.some((s) => s.includes('表检仪') || s.includes('pemeriksaan layar'))) {
        if (titleHay.includes('pemeriksaan layar') || titleHay.includes('表检仪') || titleHay.includes('zy-08')) {
          score += 40;
        }
      }

      return { doc, normalized, bodyLow, score };
    })
    .sort((a, b) => b.score - a.score || compareByName(a.doc, b.doc));

  const totalCharsAllDocs = scored.reduce((sum, x) => sum + x.normalized.length, 0);

  if (totalCharsAllDocs <= MAX_TOTAL_DOC_CONTEXT_CHARS) {
    return scored.map(
      ({ doc, normalized }) => `--- DOKUMEN: ${doc.title} (${doc.filename}) ---\n${normalized}`
    );
  }

  // Focused selection: eliminate unrelated filler docs to keep answers FAST and strictly grounded!
  const positiveMatches = scored.filter((x) => x.score > 0);
  if (positiveMatches.length === 0) {
    return [];
  }

  const topScore = positiveMatches[0].score;
  const secondScore = positiveMatches[1]?.score || 0;
  let selected: typeof positiveMatches;

  if (topScore >= 50 && topScore >= secondScore * 1.9) {
    // Dominant exact match (e.g., "10 larangan" -> 十大禁令-热轧检验科 10 larangan.docx ONLY!)
    selected = positiveMatches.slice(0, 1);
  } else {
    const minScore = Math.max(10, Math.floor(topScore * 0.55));
    selected = positiveMatches.filter((x) => x.score >= minScore).slice(0, 3);
  }

  const perRankCaps = [14000, 5000, 3000];
  let remainingBudget = MAX_TOTAL_DOC_CONTEXT_CHARS;

  const searchTerms = Array.from(new Set([...codes, ...phrases, ...primaryTerms, ...synonymTerms]));
  const sections: string[] = [];

  for (let rank = 0; rank < selected.length; rank++) {
    if (remainingBudget < 800) break;
    const { doc, normalized, bodyLow } = selected[rank];
    const cap = perRankCaps[rank] ?? 3000;
    const budget = Math.min(normalized.length, cap, remainingBudget);

    let snippet = '';
    if (normalized.length <= budget) {
      snippet = normalized;
    } else if (searchTerms.length > 0) {
      // Score tight sliding windows so only the exact matching procedure/table enters the prompt
      const windowSize = 2000;
      const step = 1000;
      const low = bodyLow;
      const windows: Array<{ start: number; end: number; s: number }> = [];
      for (let start = 0; start < normalized.length; start += step) {
        const end = Math.min(normalized.length, start + windowSize);
        const wLow = low.slice(start, end);
        let s = 0;
        for (const c of codes) if (wLow.includes(c)) s += 20;
        for (const p of phrases) if (wLow.includes(p)) s += 14;
        for (const t of primaryTerms) if (wLow.includes(t)) s += t.length >= 4 ? 5 : 3;
        for (const syn of synonymTerms) if (wLow.includes(syn)) s += 2;
        windows.push({ start, end, s });
      }

      windows.sort((a, b) => b.s - a.s || a.start - b.start);
      const chosen: Array<{ start: number; end: number }> = [];
      let used = 0;

      // Keep a short header slice (first 600 chars) if not already picked
      const headerEnd = Math.min(600, budget, normalized.length);
      chosen.push({ start: 0, end: headerEnd });
      used += headerEnd;

      for (const w of windows) {
        if (used >= budget) break;
        // Merge overlapping/adjacent ranges cleanly
        const overlaps = chosen.some((c) => w.start <= c.end + 400 && w.end >= c.start - 400);
        if (overlaps) {
          const hit = chosen.find((c) => w.start <= c.end + 400 && w.end >= c.start - 400);
          if (hit) {
            const addLeft = Math.max(0, hit.start - w.start);
            const addRight = Math.max(0, w.end - hit.end);
            const needed = addLeft + addRight;
            if (needed > 0 && used + needed <= budget) {
              hit.start = Math.min(hit.start, w.start);
              hit.end = Math.max(hit.end, w.end);
              used += needed;
            }
          }
          continue;
        }
        const chunkLen = w.end - w.start;
        if (used + chunkLen <= budget) {
          chosen.push({ start: w.start, end: w.end });
          used += chunkLen;
        } else if (budget - used >= 600) {
          chosen.push({ start: w.start, end: w.start + (budget - used) });
          used = budget;
        }
      }

      chosen.sort((a, b) => a.start - b.start);
      snippet = chosen.map((c) => normalized.slice(c.start, c.end).trim()).join('\n...\n');
    } else {
      snippet = normalized.slice(0, budget);
    }

    remainingBudget -= snippet.length;
    sections.push(`--- DOKUMEN: ${doc.title} (${doc.filename}) ---\n${snippet}`);
  }

  return sections;
}

// --- Server-side Admin Verification (strictly enforced for rizhalriady@gmail.com) ---
async function verifyBearerAdmin(
  req: Request
): Promise<{ ok: true; admin: VerifiedAdmin } | { ok: false; status: number; error: string }> {
  const authHeader = req.headers.authorization || '';
  const match = authHeader.match(/^Bearer\s+([^\s]+)$/);
  if (!match) {
    return { ok: false, status: 401, error: 'Autentikasi admin diperlukan.' };
  }
  const accessToken = match[1];
  try {
    const infoRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!infoRes.ok) {
      return {
        ok: false,
        status: 401,
        error: 'Sesi Google telah berakhir atau tidak valid. Silakan masuk kembali.',
      };
    }
    const info = (await infoRes.json()) as {
      email?: string;
      email_verified?: boolean;
      name?: string;
    };
    const email = (info.email || '').trim().toLowerCase();
    if (!email || !info.email_verified) {
      return {
        ok: false,
        status: 403,
        error: 'Email akun Google belum terverifikasi.',
      };
    }
    if (email !== ADMIN_EMAIL.toLowerCase()) {
      return {
        ok: false,
        status: 403,
        error: `Akses ditolak. Perubahan foto, dokumen, dan Google Drive hanya diizinkan untuk akun admin ${ADMIN_EMAIL}.`,
      };
    }
    return {
      ok: true,
      admin: {
        email,
        name: info.name || email,
        accessToken,
      },
    };
  } catch (err) {
    console.error('[Auth] Token verification error:', err);
    return { ok: false, status: 500, error: 'Gagal memverifikasi akun admin Google.' };
  }
}

async function requireAdmin(req: Request, res: Response, next: NextFunction) {
  const result = await verifyBearerAdmin(req);
  if (result.ok === false) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  req.admin = result.admin;
  next();
}

// --- Google Drive API v3 Helpers ---
function buildMultipartBody(
  metadata: Record<string, unknown>,
  mimeType: string,
  fileBuffer: Buffer,
  boundary: string
): Buffer {
  const metaPart = Buffer.from(
    `--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${JSON.stringify(metadata)}\r\n` +
      `--${boundary}\r\n` +
      `Content-Type: ${mimeType}\r\n\r\n`,
    'utf-8'
  );
  const endPart = Buffer.from(`\r\n--${boundary}--`, 'utf-8');
  return Buffer.concat([metaPart, fileBuffer, endPart]);
}

async function ensureDriveFolder(accessToken: string): Promise<StoreConfig> {
  const config = readJsonFile<StoreConfig>(CONFIG_FILE, {});

  if (config.driveFolderId && isValidDriveFileId(config.driveFolderId)) {
    const checkRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(config.driveFolderId)}?fields=id,name,trashed,webViewLink`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (checkRes.ok) {
      const existing = (await checkRes.json()) as {
        id: string;
        name: string;
        trashed?: boolean;
        webViewLink?: string;
      };
      if (!existing.trashed) {
        return {
          driveFolderId: existing.id,
          driveFolderName: existing.name,
          driveFolderUrl:
            existing.webViewLink || `https://drive.google.com/drive/folders/${existing.id}`,
        };
      }
    }
  }

  // Search for existing app-created folder by exact name
  const query = `name='${DRIVE_FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`;
  const listRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(query)}&fields=files(id,name,webViewLink)&pageSize=5`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );

  if (!listRes.ok) {
    const errText = await listRes.text();
    throw new Error(`Gagal mengakses Google Drive (${listRes.status}): ${errText}`);
  }

  const listData = (await listRes.json()) as {
    files?: Array<{ id: string; name: string; webViewLink?: string }>;
  };

  let folder = listData.files?.[0];
  if (!folder) {
    const createRes = await fetch(
      'https://www.googleapis.com/drive/v3/files?fields=id,name,webViewLink',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: DRIVE_FOLDER_NAME,
          mimeType: 'application/vnd.google-apps.folder',
        }),
      }
    );
    if (!createRes.ok) {
      const errText = await createRes.text();
      throw new Error(`Gagal membuat folder Google Drive (${createRes.status}): ${errText}`);
    }
    folder = (await createRes.json()) as { id: string; name: string; webViewLink?: string };
  }

  const updated: StoreConfig = {
    driveFolderId: folder.id,
    driveFolderName: folder.name,
    driveFolderUrl: folder.webViewLink || `https://drive.google.com/drive/folders/${folder.id}`,
  };
  writeJsonFile(CONFIG_FILE, updated);
  return updated;
}

async function uploadToDrive(
  accessToken: string,
  folderId: string,
  name: string,
  mimeType: string,
  buffer: Buffer
): Promise<{ id: string; webViewLink?: string }> {
  const boundary = 'autocheckpro_' + crypto.randomBytes(12).toString('hex');
  const body = buildMultipartBody(
    { name, parents: [folderId] },
    mimeType,
    buffer,
    boundary
  );

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: new Uint8Array(body),
    }
  );
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gagal mengunggah ke Google Drive (${res.status}): ${errText}`);
  }
  return (await res.json()) as { id: string; webViewLink?: string };
}

async function updateDriveFile(
  accessToken: string,
  fileId: string,
  name: string,
  mimeType?: string,
  buffer?: Buffer
): Promise<{ id: string; webViewLink?: string }> {
  if (!isValidDriveFileId(fileId)) {
    throw new Error('ID file Google Drive tidak valid.');
  }

  if (buffer && mimeType) {
    const boundary = 'autocheckpro_' + crypto.randomBytes(12).toString('hex');
    const body = buildMultipartBody({ name }, mimeType, buffer, boundary);
    const res = await fetch(
      `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(fileId)}?uploadType=multipart&fields=id,name,webViewLink`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body: new Uint8Array(body),
      }
    );
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Gagal memperbarui file Google Drive (${res.status}): ${errText}`);
    }
    return (await res.json()) as { id: string; webViewLink?: string };
  }

  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,name,webViewLink`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name }),
    }
  );
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gagal memperbarui metadata Google Drive (${res.status}): ${errText}`);
  }
  return (await res.json()) as { id: string; webViewLink?: string };
}

async function deleteDriveFile(accessToken: string, fileId: string): Promise<void> {
  if (!isValidDriveFileId(fileId)) {
    throw new Error('ID file Google Drive tidak valid.');
  }
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!res.ok && res.status !== 404) {
    const errText = await res.text();
    throw new Error(`Gagal menghapus file dari Google Drive (${res.status}): ${errText}`);
  }
}

async function startServer() {
  ensureStoreDirs();
  seedStoreFromBundle();

  // Only regenerate logos on start if main PNG logo assets are missing or corrupted
  const hasValidPngHeader = (filePath: string): boolean => {
    try {
      if (!fs.existsSync(filePath)) return false;
      const fd = fs.openSync(filePath, 'r');
      const header = Buffer.alloc(8);
      const bytesRead = fs.readSync(fd, header, 0, 8, 0);
      fs.closeSync(fd);
      return (
        bytesRead === 8 &&
        header.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
      );
    } catch {
      return false;
    }
  };
  const publicDir = path.join(process.cwd(), 'public');
  const needsLogos =
    !hasValidPngHeader(path.join(publicDir, 'app_logo.png')) ||
    !hasValidPngHeader(path.join(publicDir, 'app_logo_192.png')) ||
    !hasValidPngHeader(path.join(publicDir, 'favicon.png'));
  if (needsLogos) {
    try {
      const { execSync } = await import('child_process');
      console.log('[QC Server] Generating missing or invalid logos and icons from source...');
      execSync('node generate-logos.js', { stdio: 'inherit' });
    } catch (err) {
      console.error('[QC Server] Failed to run logo generator on startup:', err);
    }
  }

  const app = express();
  const httpServer = http.createServer(app);
  const PORT = 3000;

  app.use(express.json({ limit: '25mb' }));

  // --- Admin Auth Status ---
  app.get('/api/admin/status', async (req, res) => {
    const result = await verifyBearerAdmin(req);
    if (result.ok === false) {
      res.status(result.status).json({ isAdmin: false, error: result.error });
      return;
    }
    const config = readJsonFile<StoreConfig>(CONFIG_FILE, {});
    res.json({
      isAdmin: true,
      email: result.admin.email,
      name: result.admin.name,
      driveFolderId: config.driveFolderId,
      driveFolderName: config.driveFolderName || DRIVE_FOLDER_NAME,
      driveFolderUrl: isSafeGoogleUrl(config.driveFolderUrl) ? config.driveFolderUrl : undefined,
    });
  });

  // --- Public Read: Reference Photos ---
  app.get('/api/reference-photos', (_req, res) => {
    const photos = readJsonFile<StoredPhoto[]>(PHOTOS_META_FILE, []);
    res.json({
      photos: photos
        .slice()
        .sort(compareByName)
        .map(toPublicPhoto),
    });
  });

  app.get('/api/reference-photos/:id/file', (req, res) => {
    const { id } = req.params;
    if (!isValidId(id)) {
      res.status(400).json({ error: 'ID foto tidak valid.' });
      return;
    }
    const photos = readJsonFile<StoredPhoto[]>(PHOTOS_META_FILE, []);
    const photo = photos.find((p) => p.id === id);
    if (!photo) {
      res.status(404).json({ error: 'Foto tidak ditemukan.' });
      return;
    }
    const resolvedPath = resolvePhotoBinaryPath(photo);
    if (!resolvedPath) {
      res.status(404).json({ error: 'File gambar tidak tersedia.' });
      return;
    }
    const safeMime = photo.mimeType in ALLOWED_IMAGE_MIMES ? photo.mimeType : 'image/jpeg';
    res.setHeader('Content-Type', safeMime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.sendFile(resolvedPath);
  });

  // --- Admin-Only Mutations: Reference Photos ---
  app.post('/api/reference-photos', requireAdmin, async (req, res) => {
    try {
      const defectCode = sanitizeDisplayText(req.body.defectCode, 30).toUpperCase();
      const title = sanitizeDisplayText(req.body.title, 120);
      const description = sanitizeDisplayText(req.body.description, 1000);
      const rawCategory = sanitizeDisplayText(req.body.category, 20).toUpperCase();
      const category = (ALLOWED_CATEGORIES.has(rawCategory) ? rawCategory : 'UMUM') as
        | 'TEPI'
        | 'PERMUKAAN'
        | 'UMUM';
      const filename = sanitizeFilename(req.body.filename || `${defectCode || 'foto'}.jpg`);
      const mimeType = sanitizeDisplayText(req.body.mimeType, 50).toLowerCase();
      const dataBase64 = typeof req.body.dataBase64 === 'string' ? stripDataUrlPrefix(req.body.dataBase64) : '';
      const syncToDrive = req.body.syncToDrive !== false;

      if (!title || !defectCode) {
        res.status(400).json({ error: 'Kode cacat dan judul foto wajib diisi.' });
        return;
      }
      if (!dataBase64) {
        res.status(400).json({ error: 'File foto wajib diunggah.' });
        return;
      }
      const ext = ALLOWED_IMAGE_MIMES[mimeType];
      if (!ext) {
        res.status(400).json({ error: 'Format gambar tidak didukung. Gunakan JPG, PNG, WEBP, atau GIF.' });
        return;
      }

      const buffer = Buffer.from(dataBase64, 'base64');
      if (buffer.length === 0 || buffer.length > MAX_PHOTO_BYTES) {
        res.status(400).json({ error: 'Ukuran foto tidak valid (maksimal 8 MB).' });
        return;
      }
      if (!matchesImageMagicBytes(buffer, mimeType)) {
        res.status(400).json({ error: 'Isi file tidak sesuai dengan format gambar yang dipilih.' });
        return;
      }

      const contentHash = sha256Hex(buffer);
      const existingPhotos = readJsonFile<StoredPhoto[]>(PHOTOS_META_FILE, []);
      const dupPhoto = findDuplicatePhoto(existingPhotos, filename, contentHash);
      if (dupPhoto) {
        res.status(409).json({
          error: `File foto "${dupPhoto.filename}" sudah ada dalam aplikasi.`,
        });
        return;
      }

      const id = 'photo_' + crypto.randomBytes(10).toString('hex');
      const storedFile = `${id}${ext}`;
      const safePath = safeResolveInside(PHOTOS_DIR, storedFile);
      if (!safePath) {
        res.status(400).json({ error: 'Nama file penyimpanan tidak valid.' });
        return;
      }

      let driveFileId: string | undefined;
      let driveWebViewLink: string | undefined;
      let driveWarning: string | undefined;

      if (syncToDrive && req.admin?.accessToken) {
        try {
          const folder = await ensureDriveFolder(req.admin.accessToken);
          const driveName = `${defectCode}_${title.replace(/[^\w\s-]/g, '').trim() || 'foto'}${ext}`;
          const uploaded = await uploadToDrive(
            req.admin.accessToken,
            folder.driveFolderId!,
            driveName,
            mimeType,
            buffer
          );
          driveFileId = uploaded.id;
          driveWebViewLink = uploaded.webViewLink;
        } catch (err: any) {
          console.error('[Drive] Upload photo failed:', err);
          driveWarning = 'Foto tersimpan di server, tetapi sinkronisasi ke Google Drive gagal: ' + (err?.message || 'Unknown error');
        }
      }

      fs.writeFileSync(safePath, buffer);
      const now = new Date().toISOString();
      const newPhoto: StoredPhoto = {
        id,
        defectCode,
        title,
        description,
        category,
        mimeType,
        filename,
        storedFile,
        sizeBytes: buffer.length,
        contentHash,
        driveFileId,
        driveWebViewLink,
        createdAt: now,
        updatedAt: now,
        updatedBy: req.admin!.email,
      };

      const photos = readJsonFile<StoredPhoto[]>(PHOTOS_META_FILE, []);
      photos.unshift(newPhoto);
      writeJsonFile(PHOTOS_META_FILE, photos);

      res.status(201).json({ photo: toPublicPhoto(newPhoto), warning: driveWarning });
    } catch (err: any) {
      console.error('[Photo] Create error:', err);
      res.status(500).json({ error: 'Gagal menyimpan foto referensi: ' + (err?.message || 'Unknown error') });
    }
  });

  app.put('/api/reference-photos/:id', requireAdmin, async (req, res) => {
    try {
      const { id } = req.params;
      if (!isValidId(id)) {
        res.status(400).json({ error: 'ID foto tidak valid.' });
        return;
      }

      const photos = readJsonFile<StoredPhoto[]>(PHOTOS_META_FILE, []);
      const idx = photos.findIndex((p) => p.id === id);
      if (idx === -1) {
        res.status(404).json({ error: 'Foto tidak ditemukan.' });
        return;
      }

      const existing = photos[idx];
      const defectCode = sanitizeDisplayText(req.body.defectCode, 30).toUpperCase() || existing.defectCode;
      const title = sanitizeDisplayText(req.body.title, 120) || existing.title;
      const description =
        typeof req.body.description === 'string'
          ? sanitizeDisplayText(req.body.description, 1000)
          : existing.description;
      const rawCategory = sanitizeDisplayText(req.body.category, 20).toUpperCase();
      const category = (ALLOWED_CATEGORIES.has(rawCategory) ? rawCategory : existing.category) as
        | 'TEPI'
        | 'PERMUKAAN'
        | 'UMUM';

      let nextStoredFile = existing.storedFile;
      let nextMimeType = existing.mimeType;
      let nextFilename = existing.filename;
      let nextSizeBytes = existing.sizeBytes;
      let replacementBuffer: Buffer | undefined;

      const rawBase64 = typeof req.body.dataBase64 === 'string' ? stripDataUrlPrefix(req.body.dataBase64) : '';
      if (rawBase64) {
        const mimeType = sanitizeDisplayText(req.body.mimeType, 50).toLowerCase();
        const ext = ALLOWED_IMAGE_MIMES[mimeType];
        if (!ext) {
          res.status(400).json({ error: 'Format gambar tidak didukung. Gunakan JPG, PNG, WEBP, atau GIF.' });
          return;
        }
        const buffer = Buffer.from(rawBase64, 'base64');
        if (buffer.length === 0 || buffer.length > MAX_PHOTO_BYTES) {
          res.status(400).json({ error: 'Ukuran foto tidak valid (maksimal 8 MB).' });
          return;
        }
        if (!matchesImageMagicBytes(buffer, mimeType)) {
          res.status(400).json({ error: 'Isi file tidak sesuai dengan format gambar yang dipilih.' });
          return;
        }

        const newStoredFile = `${id}_${Date.now()}${ext}`;
        const newSafePath = safeResolveInside(PHOTOS_DIR, newStoredFile);
        if (!newSafePath) {
          res.status(400).json({ error: 'Nama file penyimpanan tidak valid.' });
          return;
        }
        fs.writeFileSync(newSafePath, buffer);

        // Remove old image file if different
        const oldSafePath = safeResolveInside(PHOTOS_DIR, existing.storedFile);
        if (oldSafePath && oldSafePath !== newSafePath && fs.existsSync(oldSafePath)) {
          fs.unlinkSync(oldSafePath);
        }

        nextStoredFile = newStoredFile;
        nextMimeType = mimeType;
        nextFilename = sanitizeFilename(req.body.filename || `${defectCode}${ext}`);
        nextSizeBytes = buffer.length;
        replacementBuffer = buffer;
      }

      let driveWarning: string | undefined;
      let driveWebViewLink = existing.driveWebViewLink;
      if (existing.driveFileId && req.admin?.accessToken) {
        try {
          const ext = ALLOWED_IMAGE_MIMES[nextMimeType] || '.jpg';
          const driveName = `${defectCode}_${title.replace(/[^\w\s-]/g, '').trim() || 'foto'}${ext}`;
          const updatedDrive = await updateDriveFile(
            req.admin.accessToken,
            existing.driveFileId,
            driveName,
            replacementBuffer ? nextMimeType : undefined,
            replacementBuffer
          );
          if (updatedDrive.webViewLink) {
            driveWebViewLink = updatedDrive.webViewLink;
          }
        } catch (err: any) {
          console.error('[Drive] Update photo failed:', err);
          driveWarning = 'Foto diperbarui di server, tetapi gagal memperbarui Google Drive: ' + (err?.message || 'Unknown error');
        }
      }

      const updated: StoredPhoto = {
        ...existing,
        defectCode,
        title,
        description,
        category,
        storedFile: nextStoredFile,
        mimeType: nextMimeType,
        filename: nextFilename,
        sizeBytes: nextSizeBytes,
        driveWebViewLink,
        updatedAt: new Date().toISOString(),
        updatedBy: req.admin!.email,
      };
      photos[idx] = updated;
      writeJsonFile(PHOTOS_META_FILE, photos);

      res.json({ photo: toPublicPhoto(updated), warning: driveWarning });
    } catch (err: any) {
      console.error('[Photo] Update error:', err);
      res.status(500).json({ error: 'Gagal memperbarui foto referensi: ' + (err?.message || 'Unknown error') });
    }
  });

  app.delete('/api/reference-photos/:id', requireAdmin, async (req, res) => {
    try {
      const { id } = req.params;
      const deleteFromDriveFlag = req.query.deleteFromDrive === 'true';
      if (!isValidId(id)) {
        res.status(400).json({ error: 'ID foto tidak valid.' });
        return;
      }

      const photos = readJsonFile<StoredPhoto[]>(PHOTOS_META_FILE, []);
      const idx = photos.findIndex((p) => p.id === id);
      if (idx === -1) {
        res.status(404).json({ error: 'Foto tidak ditemukan.' });
        return;
      }

      const [removed] = photos.splice(idx, 1);
      writeJsonFile(PHOTOS_META_FILE, photos);

      const safePath = safeResolveInside(PHOTOS_DIR, removed.storedFile);
      if (safePath && fs.existsSync(safePath)) {
        fs.unlinkSync(safePath);
      }

      let driveWarning: string | undefined;
      if (deleteFromDriveFlag && removed.driveFileId && req.admin?.accessToken) {
        try {
          await deleteDriveFile(req.admin.accessToken, removed.driveFileId);
        } catch (err: any) {
          driveWarning = 'Foto dihapus dari aplikasi, tetapi gagal menghapus file di Google Drive: ' + (err?.message || 'Unknown error');
        }
      }

      res.json({ success: true, id, warning: driveWarning });
    } catch (err: any) {
      console.error('[Photo] Delete error:', err);
      res.status(500).json({ error: 'Gagal menghapus foto referensi: ' + (err?.message || 'Unknown error') });
    }
  });

  // --- Public Read: Reference Docs (sorted by name) ---
  app.get('/api/reference-docs', (_req, res) => {
    const docs = readJsonFile<StoredDoc[]>(DOCS_META_FILE, []);
    res.json({
      docs: docs
        .slice()
        .sort(compareByName)
        .map(toPublicDoc),
    });
  });

  app.get('/api/reference-docs/:id/file', (req, res) => {
    const { id } = req.params;
    if (!isValidId(id)) {
      res.status(400).json({ error: 'ID dokumen tidak valid.' });
      return;
    }
    const docs = readJsonFile<StoredDoc[]>(DOCS_META_FILE, []);
    const doc = docs.find((d) => d.id === id);
    if (!doc || !doc.storedFile) {
      res.status(404).json({ error: 'Dokumen tidak ditemukan.' });
      return;
    }
    const primaryPath = safeResolveInside(DOCS_DIR, doc.storedFile);
    const seedFallbackPath = safeResolveInside(SEED_DOCS_DIR, doc.storedFile);
    const resolvedPath =
      primaryPath && fs.existsSync(primaryPath)
        ? primaryPath
        : seedFallbackPath && fs.existsSync(seedFallbackPath)
        ? seedFallbackPath
        : null;
    if (!resolvedPath) {
      if (isSafeGoogleUrl(doc.driveWebViewLink)) {
        res.redirect(302, doc.driveWebViewLink!);
        return;
      }
      res.status(404).json({ error: 'File dokumen tidak tersedia.' });
      return;
    }
    const rawMime = doc.mimeType || 'application/octet-stream';
    const downloadMime = ACTIVE_BROWSER_MIME_RE.test(rawMime) ? 'application/octet-stream' : rawMime;
    res.setHeader('Content-Type', downloadMime);
    res.setHeader('Content-Disposition', `attachment; filename="${sanitizeFilename(doc.filename)}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(resolvedPath);
  });

  // --- Admin-Only Mutations: Reference Docs (accepts any file type; blocks duplicates) ---
  app.post('/api/reference-docs', requireAdmin, async (req, res) => {
    try {
      const rawFilename = sanitizeFilename(req.body.filename || 'dokumen.bin');
      const ext = sanitizeSafeExt(rawFilename);
      const docMime = resolveDocMime(ext, req.body.mimeType);

      const title = sanitizeDisplayText(req.body.title, 150) || rawFilename;
      const category = sanitizeDisplayText(req.body.category, 60) || 'SOP / Standar QM';
      const dataBase64 = typeof req.body.dataBase64 === 'string' ? stripDataUrlPrefix(req.body.dataBase64) : '';
      const syncToDrive = req.body.syncToDrive !== false;

      if (!dataBase64) {
        res.status(400).json({ error: 'File dokumen wajib diunggah.' });
        return;
      }

      const buffer = Buffer.from(dataBase64, 'base64');
      if (buffer.length === 0 || buffer.length > MAX_DOC_BYTES) {
        res.status(400).json({ error: 'Ukuran dokumen tidak valid (maksimal 15 MB).' });
        return;
      }

      const contentHash = sha256Hex(buffer);
      const docs = readJsonFile<StoredDoc[]>(DOCS_META_FILE, []);
      const dup = findDuplicateDoc(docs, rawFilename, contentHash);
      if (dup) {
        res.status(409).json({
          error: `File "${dup.filename}" sudah ada dalam aplikasi.`,
        });
        return;
      }

      const id = 'doc_' + crypto.randomBytes(10).toString('hex');
      const storedFile = `${id}${ext}`;
      const safePath = safeResolveInside(DOCS_DIR, storedFile);
      if (!safePath) {
        res.status(400).json({ error: 'Nama file penyimpanan tidak valid.' });
        return;
      }

      const extractedText = await extractDocText(buffer, ext, docMime);
      fs.writeFileSync(safePath, buffer);

      // Extract embedded images from .docx files so AI chat can return them when asked
      let extractedImagesCount: number | undefined;
      let updatedPhotosList: ReturnType<typeof toPublicPhoto>[] | undefined;
      if (isDocxFile(rawFilename, docMime)) {
        const photos = readJsonFile<StoredPhoto[]>(PHOTOS_META_FILE, []);
        const extracted = await extractAndStoreDocImages(
          buffer,
          { id, title, filename: rawFilename, updatedBy: req.admin!.email },
          photos
        );
        extractedImagesCount = extracted.addedCount;
        if (extracted.addedCount > 0) {
          photos.sort(compareByName);
          writeJsonFile(PHOTOS_META_FILE, photos);
          updatedPhotosList = photos.map(toPublicPhoto);
        }
      }

      let driveFileId: string | undefined;
      let driveWebViewLink: string | undefined;
      let driveWarning: string | undefined;

      if (syncToDrive && req.admin?.accessToken) {
        try {
          const folder = await ensureDriveFolder(req.admin.accessToken);
          const uploaded = await uploadToDrive(
            req.admin.accessToken,
            folder.driveFolderId!,
            rawFilename,
            docMime,
            buffer
          );
          driveFileId = uploaded.id;
          driveWebViewLink = uploaded.webViewLink;
        } catch (err: any) {
          console.error('[Drive] Upload doc failed:', err);
          driveWarning = 'Dokumen tersimpan di server, tetapi sinkronisasi ke Google Drive gagal: ' + (err?.message || 'Unknown error');
        }
      }

      const now = new Date().toISOString();
      const newDoc: StoredDoc = {
        id,
        title,
        filename: rawFilename,
        mimeType: docMime,
        sizeBytes: buffer.length,
        category,
        extractedText,
        excerpt: buildExcerpt(
          extractedText,
          ext === '.pdf'
            ? 'Dokumen PDF (dibaca langsung oleh Asisten AI).'
            : `Dokumen referensi aktif (${ext.replace('.', '').toUpperCase() || 'FILE'}).`
        ),
        charCount: extractedText.length,
        hasBinary: true,
        extractedImagesCount,
        storedFile,
        contentHash,
        driveFileId,
        driveWebViewLink,
        createdAt: now,
        updatedAt: now,
        updatedBy: req.admin!.email,
      };

      docs.push(newDoc);
      docs.sort(compareByName);
      writeJsonFile(DOCS_META_FILE, docs);

      res.status(201).json({
        doc: toPublicDoc(newDoc),
        extractedImagesCount: extractedImagesCount || 0,
        photos: updatedPhotosList,
        warning: driveWarning,
      });
    } catch (err: any) {
      console.error('[Doc] Upload error:', err);
      res.status(500).json({ error: 'Gagal mengunggah dokumen rujukan: ' + (err?.message || 'Unknown error') });
    }
  });

  app.post('/api/reference-docs/:id/extract-images', requireAdmin, async (req, res) => {
    try {
      const { id } = req.params;
      if (!isValidId(id)) {
        res.status(400).json({ error: 'ID dokumen tidak valid.' });
        return;
      }

      const docs = readJsonFile<StoredDoc[]>(DOCS_META_FILE, []);
      const doc = docs.find((d) => d.id === id);
      if (!doc) {
        res.status(404).json({ error: 'Dokumen tidak ditemukan.' });
        return;
      }
      if (!isDocxFile(doc.filename, doc.mimeType)) {
        res.status(400).json({ error: 'Ekstraksi gambar otomatis saat ini hanya tersedia untuk file .docx.' });
        return;
      }

      const buffer = await downloadDocBufferForExtraction(doc, req.admin?.accessToken);
      if (!buffer) {
        res.status(404).json({
          error: 'File dokumen tidak tersedia di server maupun Google Drive untuk diekstrak.',
        });
        return;
      }

      const photos = readJsonFile<StoredPhoto[]>(PHOTOS_META_FILE, []);
      const remainingPhotos: StoredPhoto[] = [];
      for (const p of photos) {
        if (p.sourceDocId === doc.id) {
          if (p.storedFile) {
            const oldPath = safeResolveInside(PHOTOS_DIR, p.storedFile);
            if (oldPath && fs.existsSync(oldPath)) {
              fs.unlinkSync(oldPath);
            }
          }
        } else {
          remainingPhotos.push(p);
        }
      }

      const extracted = await extractAndStoreDocImages(
        buffer,
        { id: doc.id, title: doc.title, filename: doc.filename, updatedBy: req.admin!.email },
        remainingPhotos
      );

      remainingPhotos.sort(compareByName);
      writeJsonFile(PHOTOS_META_FILE, remainingPhotos);

      doc.extractedImagesCount = extracted.addedCount;
      doc.updatedAt = new Date().toISOString();
      writeJsonFile(DOCS_META_FILE, docs);

      res.json({
        success: true,
        doc: toPublicDoc(doc),
        extractedImagesCount: extracted.addedCount,
        photos: remainingPhotos.map(toPublicPhoto),
      });
    } catch (err: any) {
      console.error('[Doc] Re-extract images error:', err);
      res.status(500).json({ error: 'Gagal mengekstrak gambar dari dokumen: ' + (err?.message || 'Unknown error') });
    }
  });

  app.delete('/api/reference-docs/:id', requireAdmin, async (req, res) => {
    try {
      const { id } = req.params;
      const deleteFromDriveFlag = req.query.deleteFromDrive === 'true';
      if (!isValidId(id)) {
        res.status(400).json({ error: 'ID dokumen tidak valid.' });
        return;
      }

      const docs = readJsonFile<StoredDoc[]>(DOCS_META_FILE, []);
      const idx = docs.findIndex((d) => d.id === id);
      if (idx === -1) {
        res.status(404).json({ error: 'Dokumen tidak ditemukan.' });
        return;
      }

      const [removed] = docs.splice(idx, 1);
      writeJsonFile(DOCS_META_FILE, docs);

      if (removed.storedFile) {
        const safePath = safeResolveInside(DOCS_DIR, removed.storedFile);
        if (safePath && fs.existsSync(safePath)) {
          fs.unlinkSync(safePath);
        }
      }

      // Clean up photos auto-extracted from this document
      const photos = readJsonFile<StoredPhoto[]>(PHOTOS_META_FILE, []);
      const remainingPhotos: StoredPhoto[] = [];
      let removedPhotosCount = 0;
      for (const p of photos) {
        if (p.sourceDocId === id) {
          removedPhotosCount++;
          if (p.storedFile) {
            const pPath = safeResolveInside(PHOTOS_DIR, p.storedFile);
            if (pPath && fs.existsSync(pPath)) {
              fs.unlinkSync(pPath);
            }
          }
        } else {
          remainingPhotos.push(p);
        }
      }
      if (removedPhotosCount > 0) {
        writeJsonFile(PHOTOS_META_FILE, remainingPhotos);
      }

      let driveWarning: string | undefined;
      if (deleteFromDriveFlag && removed.driveFileId && req.admin?.accessToken) {
        try {
          await deleteDriveFile(req.admin.accessToken, removed.driveFileId);
        } catch (err: any) {
          driveWarning = 'Dokumen dihapus dari aplikasi, tetapi gagal menghapus file di Google Drive: ' + (err?.message || 'Unknown error');
        }
      }

      res.json({ success: true, id, removedPhotosCount, warning: driveWarning });
    } catch (err: any) {
      console.error('[Doc] Delete error:', err);
      res.status(500).json({ error: 'Gagal menghapus dokumen rujukan: ' + (err?.message || 'Unknown error') });
    }
  });

  // --- Admin-Only Google Drive Management Routes ---
  app.post('/api/drive/folder', requireAdmin, async (req, res) => {
    try {
      const folder = await ensureDriveFolder(req.admin!.accessToken);
      res.json({ folder });
    } catch (err: any) {
      console.error('[Drive] Folder error:', err);
      res.status(500).json({ error: err?.message || 'Gagal menghubungkan folder Google Drive.' });
    }
  });

  app.get('/api/drive/files', requireAdmin, async (req, res) => {
    try {
      const folder = await ensureDriveFolder(req.admin!.accessToken);
      const query = `'${folder.driveFolderId}' in parents and trashed=false`;
      const driveRes = await fetch(
        `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(query)}&fields=files(id,name,mimeType,size,modifiedTime,webViewLink,thumbnailLink)&orderBy=modifiedTime desc&pageSize=100`,
        { headers: { Authorization: `Bearer ${req.admin!.accessToken}` } }
      );
      if (!driveRes.ok) {
        const errText = await driveRes.text();
        res.status(driveRes.status).json({ error: `Gagal membaca Google Drive: ${errText}` });
        return;
      }
      const data = (await driveRes.json()) as {
        files?: Array<{
          id: string;
          name: string;
          mimeType: string;
          size?: string;
          modifiedTime?: string;
          webViewLink?: string;
          thumbnailLink?: string;
        }>;
      };
      const photos = readJsonFile<StoredPhoto[]>(PHOTOS_META_FILE, []);
      const docs = readJsonFile<StoredDoc[]>(DOCS_META_FILE, []);
      const syncedPhotoIds = new Set(photos.map((p) => p.driveFileId).filter(Boolean));
      const syncedDocIds = new Set(docs.map((d) => d.driveFileId).filter(Boolean));

      res.json({
        folder,
        files: (data.files || []).map((f) => ({
          ...f,
          webViewLink: isSafeGoogleUrl(f.webViewLink) ? f.webViewLink : undefined,
          isSyncedPhoto: syncedPhotoIds.has(f.id),
          isSyncedDoc: syncedDocIds.has(f.id),
        })),
      });
    } catch (err: any) {
      console.error('[Drive] List error:', err);
      res.status(500).json({ error: err?.message || 'Gagal memuat daftar file Google Drive.' });
    }
  });

  app.post('/api/drive/sync', requireAdmin, async (req, res) => {
    try {
      const folder = await ensureDriveFolder(req.admin!.accessToken);
      const query = `'${folder.driveFolderId}' in parents and trashed=false`;
      const driveRes = await fetch(
        `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(query)}&fields=files(id,name,mimeType,size,modifiedTime,webViewLink)&pageSize=100`,
        { headers: { Authorization: `Bearer ${req.admin!.accessToken}` } }
      );
      if (!driveRes.ok) {
        const errText = await driveRes.text();
        res.status(driveRes.status).json({ error: `Gagal menyinkronkan Google Drive: ${errText}` });
        return;
      }

      const data = (await driveRes.json()) as {
        files?: Array<{
          id: string;
          name: string;
          mimeType: string;
          webViewLink?: string;
        }>;
      };

      const photos = readJsonFile<StoredPhoto[]>(PHOTOS_META_FILE, []);
      const docs = readJsonFile<StoredDoc[]>(DOCS_META_FILE, []);
      const existingPhotoIds = new Set(photos.map((p) => p.driveFileId).filter(Boolean));
      const existingDocIds = new Set(docs.map((d) => d.driveFileId).filter(Boolean));

      let importedPhotos = 0;
      let importedDocs = 0;
      let extractedDocImages = 0;
      let updatedExistingDocs = false;
      const now = new Date().toISOString();

      for (const file of data.files || []) {
        if (!isValidDriveFileId(file.id)) continue;

        if (file.mimeType in ALLOWED_IMAGE_MIMES && !existingPhotoIds.has(file.id)) {
          const dl = await fetch(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}?alt=media`,
            { headers: { Authorization: `Bearer ${req.admin!.accessToken}` } }
          );
          if (!dl.ok) continue;
          const buf = Buffer.from(await dl.arrayBuffer());
          if (buf.length === 0 || buf.length > MAX_PHOTO_BYTES) continue;
          if (!matchesImageMagicBytes(buf, file.mimeType)) continue;

          const safeName = sanitizeFilename(file.name);
          const contentHash = sha256Hex(buf);
          if (findDuplicatePhoto(photos, safeName, contentHash)) continue;

          const ext = ALLOWED_IMAGE_MIMES[file.mimeType];
          const id = 'photo_' + crypto.randomBytes(10).toString('hex');
          const storedFile = `${id}${ext}`;
          const safePath = safeResolveInside(PHOTOS_DIR, storedFile);
          if (!safePath) continue;
          fs.writeFileSync(safePath, buf);

          const baseName = path.basename(file.name, path.extname(file.name));
          const codeMatch = baseName.toUpperCase().match(/^([A-Z]\d{2}(?:-\d)?|CC)/);
          const defectCode = codeMatch ? codeMatch[1] : 'UMUM';
          const title = baseName.replace(/^([A-Za-z]\d{2}(?:-\d)?|CC)[_\s-]*/i, '').trim() || baseName;

          photos.push({
            id,
            defectCode,
            title: title.slice(0, 120),
            description: 'Disinkronkan dari Google Drive.',
            category: 'UMUM',
            mimeType: file.mimeType,
            filename: safeName,
            storedFile,
            sizeBytes: buf.length,
            contentHash,
            driveFileId: file.id,
            driveWebViewLink: file.webViewLink,
            createdAt: now,
            updatedAt: now,
            updatedBy: req.admin!.email,
          });
          importedPhotos++;
          continue;
        }

        if (file.mimeType?.startsWith('application/vnd.google-apps.')) continue;
        if (!existingDocIds.has(file.id)) {
          const safeName = sanitizeFilename(file.name);
          const ext = sanitizeSafeExt(safeName);
          const dl = await fetch(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}?alt=media`,
            { headers: { Authorization: `Bearer ${req.admin!.accessToken}` } }
          );
          if (!dl.ok) continue;
          const buf = Buffer.from(await dl.arrayBuffer());
          if (buf.length === 0 || buf.length > MAX_DOC_BYTES) continue;

          const contentHash = sha256Hex(buf);
          if (findDuplicateDoc(docs, safeName, contentHash)) continue;

          const docMime = resolveDocMime(ext, file.mimeType);
          const id = 'doc_' + crypto.randomBytes(10).toString('hex');
          const storedFile = `${id}${ext}`;
          const safePath = safeResolveInside(DOCS_DIR, storedFile);
          if (!safePath) continue;
          fs.writeFileSync(safePath, buf);

          const docTitle = path.basename(file.name, path.extname(file.name)).slice(0, 150) || safeName;
          const extractedText = await extractDocText(buf, ext, docMime);
          let extractedImagesCount: number | undefined;
          if (isDocxFile(safeName, docMime)) {
            const extracted = await extractAndStoreDocImages(
              buf,
              { id, title: docTitle, filename: safeName, updatedBy: req.admin!.email },
              photos
            );
            extractedImagesCount = extracted.addedCount;
            extractedDocImages += extracted.addedCount;
          }

          docs.push({
            id,
            title: docTitle,
            filename: safeName,
            mimeType: docMime,
            sizeBytes: buf.length,
            category: 'Google Drive',
            extractedText,
            excerpt: buildExcerpt(
              extractedText,
              ext === '.pdf' ? 'Dokumen PDF (dibaca langsung oleh Asisten AI).' : 'Dokumen dari Google Drive.'
            ),
            charCount: extractedText.length,
            hasBinary: true,
            extractedImagesCount,
            storedFile,
            contentHash,
            driveFileId: file.id,
            driveWebViewLink: file.webViewLink,
            createdAt: now,
            updatedAt: now,
            updatedBy: req.admin!.email,
          });
          importedDocs++;
        }
      }

      // Backfill embedded images for previously synced .docx docs that haven't been scanned yet
      for (const existingDoc of docs) {
        if (existingDoc.extractedImagesCount !== undefined) continue;
        if (!isDocxFile(existingDoc.filename, existingDoc.mimeType)) continue;
        const buf = await downloadDocBufferForExtraction(existingDoc, req.admin?.accessToken);
        if (!buf) continue;
        const extracted = await extractAndStoreDocImages(
          buf,
          {
            id: existingDoc.id,
            title: existingDoc.title,
            filename: existingDoc.filename,
            updatedBy: req.admin!.email,
          },
          photos
        );
        existingDoc.extractedImagesCount = extracted.addedCount;
        extractedDocImages += extracted.addedCount;
        updatedExistingDocs = true;
        console.log(`[Drive] Extracted ${extracted.addedCount} embedded images from ${existingDoc.filename}`);

        // Save progressively after each doc so extracted images are never lost on timeout
        if (extracted.addedCount > 0) {
          photos.sort(compareByName);
          writeJsonFile(PHOTOS_META_FILE, photos);
        }
        docs.sort(compareByName);
        writeJsonFile(DOCS_META_FILE, docs);
      }

      if (importedPhotos > 0 || extractedDocImages > 0) {
        photos.sort(compareByName);
        writeJsonFile(PHOTOS_META_FILE, photos);
      }
      if (importedDocs > 0 || updatedExistingDocs) {
        docs.sort(compareByName);
        writeJsonFile(DOCS_META_FILE, docs);
      }

      res.json({
        success: true,
        importedPhotos,
        importedDocs,
        extractedDocImages,
        photos: photos.slice().sort(compareByName).map(toPublicPhoto),
        docs: docs.slice().sort(compareByName).map(toPublicDoc),
      });
    } catch (err: any) {
      console.error('[Drive] Sync error:', err);
      res.status(500).json({ error: err?.message || 'Gagal menyinkronkan file dari Google Drive.' });
    }
  });

  app.delete('/api/drive/files/:fileId', requireAdmin, async (req, res) => {
    try {
      const { fileId } = req.params;
      if (!isValidDriveFileId(fileId)) {
        res.status(400).json({ error: 'ID file Google Drive tidak valid.' });
        return;
      }
      await deleteDriveFile(req.admin!.accessToken, fileId);

      // Unlink matching local metadata if present
      const photos = readJsonFile<StoredPhoto[]>(PHOTOS_META_FILE, []);
      let changedPhotos = false;
      for (const p of photos) {
        if (p.driveFileId === fileId) {
          p.driveFileId = undefined;
          p.driveWebViewLink = undefined;
          changedPhotos = true;
        }
      }
      if (changedPhotos) writeJsonFile(PHOTOS_META_FILE, photos);

      const docs = readJsonFile<StoredDoc[]>(DOCS_META_FILE, []);
      let changedDocs = false;
      for (const d of docs) {
        if (d.driveFileId === fileId) {
          d.driveFileId = undefined;
          d.driveWebViewLink = undefined;
          changedDocs = true;
        }
      }
      if (changedDocs) writeJsonFile(DOCS_META_FILE, docs);

      res.json({ success: true, fileId });
    } catch (err: any) {
      console.error('[Drive] Delete file error:', err);
      res.status(500).json({ error: err?.message || 'Gagal menghapus file dari Google Drive.' });
    }
  });

  // --- AI Assistant Chat (Fast Streaming via Gemini Interactions API) ---
  app.post('/api/assistant-chat', async (req, res) => {
    try {
      const message = sanitizeDisplayText(req.body.message, 6000);
      const history = Array.isArray(req.body.history) ? req.body.history.slice(-6) : [];
      const activeReport =
        typeof req.body.activeReport === 'string' ? req.body.activeReport.slice(0, 8000) : '';
      const attachment = req.body.attachment as
        | { name?: string; mimeType?: string; dataBase64?: string; kind?: string }
        | undefined;
      const wantsStream = req.body.stream !== false;

      if (!message && !attachment?.dataBase64) {
        res.status(400).json({ error: 'Pesan atau lampiran tidak boleh kosong.' });
        return;
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error:
            'Kunci API Gemini belum dikonfigurasi pada Settings > Secrets. Tambahkan GEMINI_API_KEY untuk mengaktifkan Asisten AI.',
        });
        return;
      }

      const docs = readJsonFile<StoredDoc[]>(DOCS_META_FILE, []);
      const photos = readJsonFile<StoredPhoto[]>(PHOTOS_META_FILE, []);

      // Context-aware photo & document lookup (understands follow-ups like "mana fotonya?" after "cacat R52")
      const contextQuery = buildContextAwareQuery(message, history);
      const wantsPhoto = isAskingForPhoto(message, history);
      const matchedPhotos = wantsPhoto ? matchReferencePhotos(photos, contextQuery) : [];
      const publicMatchedPhotos = matchedPhotos.map(toPublicPhoto);

      // Avoid polluting document retrieval with an unrelated pasted draft report unless user asks about it
      const mentionsDraftReport = /\b(draft|laporan|cek|periksa|analisis|error|baris|salah|tabel|koreksi|perbaiki)\b/i.test(message);
      const docQuery = mentionsDraftReport && activeReport.trim() ? `${contextQuery} ${activeReport}` : contextQuery;

      // Fast cached keyword-prioritized text context from reference documents
      const docSections = selectRelevantDocContext(docs, docQuery);
      const includeKamus = shouldIncludeKamusReferensi(docQuery) || docSections.length === 0;
      const kamusContext = includeKamus ? buildKamusReferensiContext() : '';

      const photoCatalog = wantsPhoto
        ? (() => {
            const defectNameMap = getDocDefectNameMap();
            const matchedIdSet = new Set(matchedPhotos.map((p) => p.id));
            const catalogOrdered = [
              ...matchedPhotos,
              ...photos.filter((p) => !matchedIdSet.has(p.id) && !p.isFromDoc),
              ...photos.filter((p) => !matchedIdSet.has(p.id) && p.isFromDoc),
            ];
            return catalogOrdered
              .slice(0, 30)
              .map((p) => {
                const pub = toPublicPhotoWithMap(p, defectNameMap);
                const jenis = p.category === 'TEPI' ? 'Tepi' : p.category === 'PERMUKAAN' ? 'Permukaan' : 'Umum';
                const level = pub.severityLevel ? `, Tingkat ${pub.severityLevel}` : '';
                return `- [${p.defectCode}] ${pub.defectName || p.defectCode} (Jenis: ${jenis}${level})`;
              })
              .join('\n');
          })()
        : '';

      const docIndex =
        docSections.length === 0
          ? docs
              .slice(0, 40)
              .map((d) => `- ${d.title}`)
              .join('\n')
          : '';

      let photoDirective = '';
      if (wantsPhoto) {
        if (publicMatchedPhotos.length > 0) {
          photoDirective = `\nPENTING: Foto yang relevan (${publicMatchedPhotos.map((p) => (p.defectName ? `[${p.defectCode}] ${p.defectName}` : p.title)).join('; ')}) SUDAH langsung dikirim dan ditampilkan di dalam pesan chat ini. Jangan mengatakan Anda tidak bisa mengirim foto. Jelaskan secara singkat isi/maksud masing-masing foto sesuai keterangannya tanpa menyebutkan nama file atau sumber dokumennya.`;
        } else {
          photoDirective = `\nPENTING: Jika pengguna belum menyebut kode cacat atau topik spesifik (baik di pesan ini maupun di riwayat obrolan), tanyakan dengan ramah kode cacat atau bagian prosedur mana yang ingin dilihat fotonya. Jangan mengklaim foto tidak bisa dikirim.`;
        }
      }

      const systemInstruction = `Anda "Asisten AI Auto Check Pro" (QM Hot Rolling Mill RSS) yang CEPAT, AKURAT, dan HANYA menjawab berdasarkan fakta dari **Dokumen Rujukan** dan **Kamus Referensi (Tab 4)** yang diberikan di bawah ini. Jawab dalam Bahasa Indonesia yang jelas, ringkas, rapi (poin bernomor / bullet points bila sesuai).

ATURAN AKURAT (WAJIB DIPATUHI):
- Pahami riwayat percakapan! Jika pengguna mengirim pertanyaan lanjutan singkat ("mana fotonya?", "contohnya?", "penyebabnya?", "cara atasinya?"), kaitkan dengan topik atau kode cacat pada pesan sebelumnya.
- SUMBER TUNGGAL: Setiap fakta, angka, batas toleransi, langkah kerja, daftar larangan, maupun aturan penulisan kode HANYA boleh diambil dari **Dokumen Rujukan** dan **Kamus Referensi (Tab 4)** di bawah ini (serta lampiran chat pengguna).
- DILARANG KERAS mengarang, menebak, menambah, mengurangi, atau mengubah isi poin/angka/aturan yang tidak tertulis di dokumen atau Kamus Referensi (Tab 4).
- KHUSUS DAFTAR BERNOMOR (seperti "10 larangan", langkah kerja, syarat operasi): salin/rangkum SELURUH poinnya secara akurat dan berurutan sesuai teks asli dokumen (termasuk poin yang terjemahan Indonesianya dipisahkan tanda ";"/"；" walau nomor urutnya terlewat di hasil ekstrak). Jika sebuah dokumen memuat beberapa kategori (misalnya "10 larangan" memiliki: (1) Inspeksi Record, (2) Inspektur Inspeksi/Layar, dan (3) Ruang Mekanik), pisahkan setiap kategori dengan jelas dan tampilkan seluruh 10 poin masing-masing tanpa mencampur atau memotong!
- KODE CACAT TANPA ATURAN PENULISAN (misalnya R19, R25, R57, R58, R60, R44, dsb.): JANGAN PERNAH mengarang format/aturan penulisannya! Jika ditanya aturan penulisan kode tersebut, sampaikan secara jujur dan singkat bahwa aturan penulisan resmi kode tersebut belum tersedia di Kamus Referensi.
- Jika pertanyaan tentang detail yang benar-benar tidak tercantum di Dokumen Rujukan maupun Kamus Referensi (Tab 4), sampaikan secara jujur, singkat, dan spesifik bahwa detail tersebut belum tercantum (jangan mengarang jawaban).
- Kenali padanan istilah Indonesia–Mandarin (misal: "inspeksi layar" = "Instrumen Pemeriksaan Layar" / "表检仪", "10 larangan" = "Sepuluh larangan" / "十大禁令").
- Jangan menyebutkan nama file atau nama dokumen di dalam jawaban kecuali pengguna secara khusus menanyakannya.
- FORMAT ANGKA & SIMBOL (WAJIB): DILARANG menggunakan format rumus LaTeX seperti tanda dolar \`$...$\` atau perintah seperti \`\\text{...}\`, \`\\leq\`, \`\\geq\`, \`\\times\`, \`\\pm\`. Selalu tulis angka, satuan, dan perbandingan dengan teks biasa yang mudah dibaca, misalnya: 0,5m < panjang < 3m, jumlah > 3 bagian, ≤ 5m, ≥ 3C, ± 0,05mm, ×.${photoDirective}
${kamusContext ? `\n${kamusContext}` : ''}
${photoCatalog ? `\nFoto Referensi (${photos.length}):\n${photoCatalog}` : ''}
${docIndex ? `\nDaftar Dokumen Rujukan (${docs.length}):\n${docIndex}` : ''}
${docSections.length > 0 ? `\nIsi Dokumen Rujukan Terkait:\n${docSections.join('\n\n')}` : ''}`;

      const inputBlocks: Array<
        | { type: 'text'; text: string }
        | { type: 'image'; mime_type: string; data: string }
        | { type: 'document'; mime_type: string; data: string }
      > = [];

      let hasBinaryAttachment = false;

      // Only inline uploaded PDF binaries when the question mentions a document/PDF
      const msgLow = message.toLowerCase();
      const mentionsDoc =
        /pdf|dokumen|doc|docx|sop|panduan|lampiran|referensi|file|aturan baru/.test(msgLow) ||
        docs.some((d) => d.mimeType === 'application/pdf' && msgLow.includes(d.title.toLowerCase().slice(0, 10)));

      if (mentionsDoc) {
        // Only inline raw PDF binaries when extracted text is missing/scanned (<300 chars) to avoid multi-MB upload latency
        const pdfCandidates = docs.filter(
          (d) =>
            d.mimeType === 'application/pdf' &&
            d.storedFile &&
            d.sizeBytes <= MAX_INLINE_PDF_BYTES &&
            (d.charCount || (d.extractedText || '').length) < 300
        );
        const prioritizedPdfs = pdfCandidates.sort((a, b) => {
          const aHit = msgLow.includes(a.title.toLowerCase().slice(0, 10)) || msgLow.includes(a.filename.toLowerCase().slice(0, 10)) ? 1 : 0;
          const bHit = msgLow.includes(b.title.toLowerCase().slice(0, 10)) || msgLow.includes(b.filename.toLowerCase().slice(0, 10)) ? 1 : 0;
          return bHit - aHit || compareByName(a, b);
        });
        for (const pdfDoc of prioritizedPdfs.slice(0, MAX_INLINE_PDF_DOCS)) {
          const pdfPath = safeResolveInside(DOCS_DIR, pdfDoc.storedFile!);
          if (pdfPath && fs.existsSync(pdfPath)) {
            const pdfBuf = fs.readFileSync(pdfPath);
            if (pdfBuf.subarray(0, 4).toString('ascii') === '%PDF') {
              inputBlocks.push({
                type: 'document',
                mime_type: 'application/pdf',
                data: pdfBuf.toString('base64'),
              });
              inputBlocks.push({
                type: 'text',
                text: `(Lampiran PDF rujukan: "${pdfDoc.title}" — ${pdfDoc.filename})`,
              });
              hasBinaryAttachment = true;
            }
          }
        }
      }

      // Attach temporary user file sent with this chat turn (supports any file type!)
      if (attachment?.dataBase64) {
        const cleanBase64 = stripDataUrlPrefix(attachment.dataBase64);
        const attBuf = Buffer.from(cleanBase64, 'base64');
        const attName = sanitizeFilename(attachment.name || 'lampiran');
        const attExt = sanitizeSafeExt(attName);
        const attMime = resolveDocMime(attExt, attachment.mimeType);
        if (attBuf.length > 0 && attBuf.length <= MAX_CHAT_ATTACHMENT_BYTES) {
          if (attMime in ALLOWED_IMAGE_MIMES && matchesImageMagicBytes(attBuf, attMime)) {
            inputBlocks.push({
              type: 'image',
              mime_type: attMime,
              data: cleanBase64,
            });
            hasBinaryAttachment = true;
          } else if (
            attMime === 'application/pdf' &&
            attBuf.subarray(0, 4).toString('ascii') === '%PDF'
          ) {
            inputBlocks.push({
              type: 'document',
              mime_type: 'application/pdf',
              data: cleanBase64,
            });
            hasBinaryAttachment = true;
          } else if (attExt === '.docx' || attMime === KNOWN_DOC_MIMES['.docx']) {
            const docxText = await extractDocText(attBuf, '.docx', KNOWN_DOC_MIMES['.docx']);
            if (docxText) {
              inputBlocks.push({
                type: 'text',
                text: `[Lampiran DOCX: ${attName}]\n${docxText.slice(0, 14000)}`,
              });
            } else {
              inputBlocks.push({
                type: 'text',
                text: `[Lampiran DOCX: ${attName}] (Tidak ada teks yang dapat diekstrak dari dokumen ini.)`,
              });
            }
            // Also pass up to 4 embedded images from the attached .docx to the model for visual inspection
            try {
              const inlineImages: Array<{ mimeType: string; base64: string }> = [];
              const seenAttHashes = new Set<string>();
              await mammoth.convertToHtml(
                { buffer: attBuf },
                {
                  convertImage: mammoth.images.imgElement(async (img) => {
                    try {
                      if (inlineImages.length >= 4) return { src: '' };
                      let imgMime = (img.contentType || '').split(';')[0].trim().toLowerCase();
                      if (imgMime === 'image/jpg') imgMime = 'image/jpeg';
                      if (!(imgMime in ALLOWED_IMAGE_MIMES)) return { src: '' };
                      const b64 = await img.read('base64');
                      const imgBuf = Buffer.from(b64, 'base64');
                      if (imgBuf.length < MIN_DOC_IMAGE_BYTES || imgBuf.length > 1.5 * 1024 * 1024) {
                        return { src: '' };
                      }
                      if (!matchesImageMagicBytes(imgBuf, imgMime)) return { src: '' };
                      const h = sha256Hex(imgBuf);
                      if (seenAttHashes.has(h)) return { src: '' };
                      seenAttHashes.add(h);
                      inlineImages.push({ mimeType: imgMime, base64: b64 });
                    } catch {
                      // Skip unreadable embedded image
                    }
                    return { src: '' };
                  }),
                }
              );
              for (const inlineImg of inlineImages) {
                inputBlocks.push({
                  type: 'image',
                  mime_type: inlineImg.mimeType,
                  data: inlineImg.base64,
                });
                hasBinaryAttachment = true;
              }
              if (inlineImages.length > 0) {
                inputBlocks.push({
                  type: 'text',
                  text: `(${inlineImages.length} gambar di dalam lampiran DOCX "${attName}" dilampirkan di atas untuk diperiksa.)`,
                });
              }
            } catch {
              // Non-fatal: keep text-only analysis if DOCX image parsing fails
            }
          } else {
            const extracted = await extractDocText(attBuf, attExt, attMime);
            if (extracted) {
              inputBlocks.push({
                type: 'text',
                text: `[Lampiran File: ${attName}]\n${extracted.slice(0, 14000)}`,
              });
            } else {
              inputBlocks.push({
                type: 'text',
                text: `[Lampiran File: ${attName}] (Format biner ${attExt.replace('.', '').toUpperCase() || 'FILE'}, ukuran ${Math.round(attBuf.length / 1024)} KB.)`,
              });
            }
          }
        }
      }

      const transcriptLines: string[] = [];
      for (const h of history) {
        if (!h || typeof h.text !== 'string') continue;
        transcriptLines.push(`${h.role === 'assistant' ? 'AI' : 'User'}: ${h.text.slice(0, 800)}`);
      }

      const promptParts: string[] = [];
      if (activeReport.trim()) {
        promptParts.push(`[Draft Laporan]\n${activeReport.trim()}`);
      }
      if (transcriptLines.length > 0) {
        promptParts.push(`[Riwayat]\n${transcriptLines.join('\n')}`);
      }
      promptParts.push(
        `[Pertanyaan]\n${message || 'Analisis lampiran ini berdasarkan dokumen rujukan yang diunggah.'}`
      );

      inputBlocks.push({ type: 'text', text: promptParts.join('\n\n') });

      // Use ultra-fast gemini-3.5-flash-lite (minimal thinking) for ~1s text Q&A; gemini-helium for binary attachments
      const targetModel = hasBinaryAttachment ? 'gemini-helium' : 'gemini-3.5-flash-lite';

      if (wantsStream) {
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('X-Accel-Buffering', 'no');
        res.flushHeaders();

        let emitted = '';
        const sendEvent = (payload: Record<string, unknown>) => {
          res.write(`data: ${JSON.stringify(payload)}\n\n`);
        };

        if (publicMatchedPhotos.length > 0) {
          sendEvent({ photos: publicMatchedPhotos });
        }

        const runStream = async (modelId: string) => {
          const stream = await ai.interactions.create({
            model: modelId,
            input: inputBlocks,
            system_instruction: systemInstruction,
            generation_config: { thinking_level: 'minimal' },
            stream: true,
            store: false,
          });
          for await (const event of stream) {
            if (event.event_type === 'step.delta' && event.delta.type === 'text' && event.delta.text) {
              emitted += event.delta.text;
              sendEvent({ delta: event.delta.text });
            }
          }
        };

        try {
          await runStream(targetModel);
        } catch (primaryErr) {
          if (targetModel !== 'gemini-helium' && !emitted) {
            await runStream('gemini-helium');
          } else {
            throw primaryErr;
          }
        }

        if (!emitted.trim() && publicMatchedPhotos.length === 0) {
          sendEvent({ error: 'Asisten AI tidak mengembalikan teks jawaban. Silakan coba lagi.' });
        } else {
          sendEvent({ done: true });
        }
        res.end();
        return;
      }

      const interaction = await ai.interactions.create({
        model: targetModel,
        input: inputBlocks,
        system_instruction: systemInstruction,
        generation_config: { thinking_level: 'minimal' },
        store: false,
      });

      const reply = interaction.output_text?.trim();
      if (!reply && publicMatchedPhotos.length === 0) {
        res.status(502).json({ error: 'Asisten AI tidak mengembalikan teks jawaban. Silakan coba lagi.' });
        return;
      }

      res.json({
        reply: reply || 'Berikut foto referensi yang sesuai:',
        photos: publicMatchedPhotos.length > 0 ? publicMatchedPhotos : undefined,
        sources: {
          docsCount: docs.length,
          photosCount: photos.length,
        },
      });
    } catch (err: any) {
      console.error('[Assistant Chat] Error:', err);
      if (res.headersSent) {
        res.write(
          `data: ${JSON.stringify({
            error: 'Gagal menghubungi Asisten AI: ' + (err?.message || 'Terjadi kesalahan server.'),
          })}\n\n`
        );
        res.end();
        return;
      }
      res.status(500).json({
        error: 'Gagal menghubungi Asisten AI: ' + (err?.message || 'Terjadi kesalahan server.'),
      });
    }
  });

  // API Route: Expert Quality Audit using Gemini
  app.post('/api/analyze-report', async (req, res) => {
    try {
      const { report, entries } = req.body;

      if (!report || typeof report !== 'string') {
        res.status(400).json({ error: 'Format data laporan tidak valid' });
        return;
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(404).json({
          error: 'GEMINI_API_KEY tidak dikonfigurasi',
          advisory:
            'Kunci API Gemini belum dikonfigurasi dalam rahasia (Secrets) lingkungan AI Studio Anda. Silakan tambahkan kunci API Anda di menu Settings > Secrets untuk mengaktifkan audit AI pakar.',
        });
        return;
      }

      const prompt = `Anda adalah seorang Senior Quality Control & Metallurgy Engineer khusus untuk pabrik RSS Hot Rolling Mill (Pabrik Pengerolan Panas Baja lembaran/strip).
Tugas Anda adalah memberikan "Laporan Audit Kualitas & Rekomendasi Teknis" berdasarkan data laporan QM berikut.

Laporan Mentah:
"${report}"

Berikut adalah representasi entri yang telah diurai oleh parser kami (berisi kode Stand, kode Defek, ID gulungan, dan detail):
${JSON.stringify((Array.isArray(entries) ? entries : []).slice(0, 50), null, 2)}

Silakan buat tanggapan komprehensif, teknis, praktis, dan profesional dalam bahasa Indonesia dengan struktur markdown berikut:

### Ringkasan Eksekutif Kualitas
(Berikan ringkasan tingkat keparahan cacat secara keseluruhan, seberapa banyak cacat kritis yang terdeteksi, dan analisis status operasi pengerolan saat ini).

### Analisis Kluster Masalah & Akar Penyebab (Root Cause)
(Identifikasi pola cacat. Stand mana yang paling bermasalah? Apa penjelasan metalurgi/mekanis di balik kode cacat seperti TC, DA, DS, BC, atau B?).

### Rencana Tindakan Korektif (Corrective Action Plan)
(Berikan daftar rekomendasi langkah konkret yang harus diambil oleh kru lapangan dan operator rol pengerolan untuk menanggulangi cacat-cacat tersebut secara preventif maupun korektif).`;

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: prompt,
        store: false,
      });

      res.json({
        analysis: interaction.output_text || '',
      });
    } catch (err: any) {
      console.error('Error in analyze-report:', err);
      res.status(500).json({ error: 'Gagal melakukan analisis AI: ' + err.message });
    }
  });

  // Serve static files / Vite dev middleware
  if (process.env.NODE_ENV !== 'production') {
    const enableHmr = process.env.ENABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: enableHmr ? { server: httpServer } : false,
        ws: enableHmr ? undefined : false,
        watch: enableHmr ? { ignored: ['**/data/**', '**/public/**'] } : null,
      },
      appType: 'spa',
    });
    if (!enableHmr) {
      app.get('/@vite/client', async (_req, res, next) => {
        try {
          const transformed = await vite.transformRequest('/@vite/client');
          if (!transformed) {
            next();
            return;
          }
          const safeCode = transformed.code
            .replace(
              'transport.connect(createHMRHandler(handleMessage));',
              '/* HMR WebSocket disabled */'
            )
            .replace(
              'console.debug("[vite] connecting...");',
              '/* HMR disabled */'
            );
          res.set('Cache-Control', 'no-store').type('application/javascript').send(safeCode);
        } catch (err) {
          next(err);
        }
      });
    }
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`[QC Server] running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
