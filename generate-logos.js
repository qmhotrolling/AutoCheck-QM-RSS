/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';

const SOURCE_IMAGE = 'src/assets/images/autocheck_pro_matching_font_logo_1784211008819.jpg';
const PUBLIC_DIR = 'public';
const DIST_DIR = 'dist';

function generate() {
  console.log('[Logo Generator] Starting icon generation process...');

  if (!fs.existsSync(SOURCE_IMAGE)) {
    console.error(`[Logo Generator] ERROR: Source image not found at ${SOURCE_IMAGE}`);
    process.exit(1);
  }

  // Ensure directories exist
  if (!fs.existsSync(PUBLIC_DIR)) {
    fs.mkdirSync(PUBLIC_DIR, { recursive: true });
  }

  const targets = [
    {
      name: 'app_logo.jpg',
      cmd: `convert "${SOURCE_IMAGE}" -resize 512x512 -background white -gravity center -extent 512x512 -strip -quality 82 "${path.join(PUBLIC_DIR, 'app_logo.jpg')}"`
    },
    {
      name: 'app_logo.png',
      cmd: `convert "${SOURCE_IMAGE}" -resize 512x512 -background white -gravity center -extent 512x512 -strip -colors 256 "${path.join(PUBLIC_DIR, 'app_logo.png')}"`
    },
    {
      name: 'app_logo_512.png',
      cmd: `convert "${SOURCE_IMAGE}" -resize 502x502 -background white -gravity center -extent 512x512 -strip -colors 256 "${path.join(PUBLIC_DIR, 'app_logo_512.png')}"`
    },
    {
      name: 'app_logo_192.png',
      cmd: `convert "${SOURCE_IMAGE}" -resize 188x188 -background white -gravity center -extent 192x192 -strip -colors 256 "${path.join(PUBLIC_DIR, 'app_logo_192.png')}"`
    },
    {
      name: 'apple-touch-icon.png',
      cmd: `convert "${SOURCE_IMAGE}" -resize 152x152 -background white -gravity center -extent 180x180 -strip -colors 256 "${path.join(PUBLIC_DIR, 'apple-touch-icon.png')}"`
    },
    {
      name: 'favicon.png',
      cmd: `convert "${SOURCE_IMAGE}" -resize 32x32 -background white -gravity center -extent 32x32 -strip -colors 128 "${path.join(PUBLIC_DIR, 'favicon.png')}"`
    },
    {
      name: 'favicon.ico',
      cmd: `convert "${SOURCE_IMAGE}" -resize 48x48 -background white -gravity center -extent 48x48 -strip -define icon:auto-resize=48,32,16 "${path.join(PUBLIC_DIR, 'favicon.ico')}"`
    }
  ];

  for (const t of targets) {
    try {
      console.log(`[Logo Generator] Generating ${t.name}...`);
      execSync(t.cmd, { stdio: 'inherit' });
    } catch (err) {
      console.error(`[Logo Generator] Failed to generate ${t.name}:`, err);
    }
  }

  // Copy to dist if dist exists
  if (fs.existsSync(DIST_DIR)) {
    console.log('[Logo Generator] dist/ folder detected. Syncing icons to dist...');
    for (const t of targets) {
      const srcPath = path.join(PUBLIC_DIR, t.name);
      const destPath = path.join(DIST_DIR, t.name);
      if (fs.existsSync(srcPath)) {
        try {
          fs.copyFileSync(srcPath, destPath);
          console.log(`[Logo Generator] Copied ${t.name} to dist/`);
        } catch (err) {
          console.error(`[Logo Generator] Failed to copy ${t.name} to dist/`, err);
        }
      }
    }
  }

  console.log('[Logo Generator] Generation process completed successfully!');
}

generate();
