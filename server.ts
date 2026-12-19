/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import express from 'express';
import http from 'http';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI } from '@google/genai';

async function startServer() {
  // Regenerate pristine logos and icons on start to prevent corruption
  try {
    const { execSync } = await import('child_process');
    console.log('[QC Server] Regenerating logos and icons from source...');
    execSync('node generate-logos.js', { stdio: 'inherit' });
  } catch (err) {
    console.error('[QC Server] Failed to run logo generator on startup:', err);
  }

  const app = express();
  const httpServer = http.createServer(app);
  const PORT = 3000;

  app.use(express.json());

  // API Route: Expert Quality Audit using Gemini 3.5 Flash
  app.post('/api/analyze-report', async (req, res) => {
    try {
      const { report, entries } = req.body;

      if (!report || typeof report !== 'string') {
        res.status(400).json({ error: 'Format data laporan tidak valid' });
        return;
      }

      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        res.status(404).json({
          error: 'GEMINI_API_KEY tidak dikonfigurasi',
          advisory: 'Kunci API Gemini belum dikonfigurasi dalam rahasia (Secrets) lingkungan AI Studio Anda. Silakan tambahkan kunci API Anda di menu Settings > Secrets untuk mengaktifkan audit AI pakar.',
        });
        return;
      }

      // Lazy initialization of GenAI SDK with mandated telemetry headers
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      // Construct a professional industrial engineering prompt
      const prompt = `Anda adalah seorang Senior Quality Control & Metallurgy Engineer khusus untuk pabrik RSS Hot Rolling Mill (Pabrik Pengerolan Panas Baja lembaran/strip).
Tugas Anda adalah memberikan "Laporan Audit Kualitas & Rekomendasi Teknis" berdasarkan data laporan QM berikut.

Laporan Mentah:
"${report}"

Berikut adalah representasi entri yang telah diurai oleh parser kami (berisi kode Stand, kode Defek, ID gulungan, dan detail):
${JSON.stringify(entries.slice(0, 50), null, 2)}

Silakan buat tanggapan komprehensif, teknis, praktis, dan profesional dalam bahasa Indonesia dengan struktur markdown berikut:

### 📊 Ringkasan Eksekutif Kualitas
(Berikan ringkasan tingkat keparahan cacat secara keseluruhan, seberapa banyak cacat kritis yang terdeteksi, dan analisis status operasi pengerolan saat ini).

### 🔍 Analisis Kluster Masalah & Akar Penyebab (Root Cause)
(Identifikasi pola cacat. Stand mana yang paling bermasalah? Apakah di Roughing Mill (R) atau Sizing Shear (S)? Apa penjelasan metalurgi/mekanis di balik kode cacat seperti TC (Top Crack), DA (Damage), DS (Double Skin), BC (Bottom Crack), atau B (Bent)? Contoh: jika banyak TC di S03-2, jelaskan kemungkinan keausan shear knife atau pendinginan rol tidak merata).

### 🛠 Rencana Tindakan Korektif (Corrective Action Plan)
(Berikan daftar rekomendasi langkah konkret yang harus diambil oleh kru lapangan dan operator rol pengerolan untuk menanggulangi cacat-cacat tersebut secara preventif maupun korektif, misal inspeksi bearing roll, grind ulang roll, kalibrasi sensor ketebalan/off-gauge, dll).

Gunakan bahasa yang teknis, berwibawa, namun praktis dan mudah dipahami oleh operator pabrik baja. Hindari pengulangan kalimat pembuka formalitas yang panjang.`;

      const response = await ai.models.generateContent({
        model: 'gemini-3.5-flash',
        contents: prompt,
      });

      res.json({
        analysis: response.text,
      });

    } catch (err: any) {
      console.error('Error in analyze-report:', err);
      res.status(500).json({ error: 'Gagal melakukan analisis AI: ' + err.message });
    }
  });

  // Serve static files / Vite dev middleware
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`[QC Server] running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
