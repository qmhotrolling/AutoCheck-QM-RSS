/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface ReferencePhoto {
  id: string;
  defectCode: string;
  defectName?: string;
  severityLevel?: string;
  title: string;
  description: string;
  category: 'TEPI' | 'PERMUKAAN' | 'UMUM';
  mimeType: string;
  filename: string;
  sizeBytes: number;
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

export interface ReferenceDoc {
  id: string;
  title: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  category: string;
  excerpt: string;
  charCount: number;
  hasBinary: boolean;
  extractedImagesCount?: number;
  driveFileId?: string;
  driveWebViewLink?: string;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
}

export interface DriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  webViewLink?: string;
  thumbnailLink?: string;
  isSyncedPhoto?: boolean;
  isSyncedDoc?: boolean;
}

export interface AdminStatus {
  isAdmin: boolean;
  email?: string;
  name?: string;
  driveFolderId?: string;
  driveFolderName?: string;
  driveFolderUrl?: string;
}

export interface ChatAttachment {
  name: string;
  mimeType: string;
  dataBase64: string;
  kind: 'image' | 'document' | 'docx' | 'text' | 'file';
  previewUrl?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
  attachmentName?: string;
  attachmentPreviewUrl?: string;
  photos?: ReferencePhoto[];
  isError?: boolean;
}

export function isSafeDriveUrl(url?: string): boolean {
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

export function formatBytes(bytes?: number | string): string {
  const num = typeof bytes === 'string' ? parseInt(bytes, 10) : bytes;
  if (!num || isNaN(num)) return '-';
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
  return `${(num / (1024 * 1024)).toFixed(2)} MB`;
}
