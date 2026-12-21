/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo } from 'react';
import {
  Activity,
  AlertTriangle,
  Layers,
  MapPin,
  Gauge,
  TrendingUp,
  Flame,
  ShieldAlert,
} from 'lucide-react';
import { ParsedEntry } from '../utils/parser';

interface AnalyticsPanelProps {
  entries: ParsedEntry[];
}

interface HeatStyle {
  barClass: string;
  badgeClass: string;
  textClass: string;
  dotClass: string;
}

function getFrequencyHeatStyle(count: number, minCount: number, maxCount: number): HeatStyle {
  // Ratio: 1 = highest frequency (Merah), 0 = lowest frequency (Hijau)
  const ratio = maxCount === minCount ? 1 : (count - minCount) / (maxCount - minCount);

  if (ratio >= 0.8) {
    return {
      barClass: 'bg-gradient-to-r from-red-500 to-rose-600',
      badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
      textClass: 'text-rose-700',
      dotClass: 'bg-rose-600',
    };
  }
  if (ratio >= 0.6) {
    return {
      barClass: 'bg-gradient-to-r from-orange-500 to-red-500',
      badgeClass: 'bg-orange-50 text-orange-700 border-orange-200',
      textClass: 'text-orange-700',
      dotClass: 'bg-orange-500',
    };
  }
  if (ratio >= 0.4) {
    return {
      barClass: 'bg-gradient-to-r from-amber-400 to-orange-500',
      badgeClass: 'bg-amber-50 text-amber-700 border-amber-200',
      textClass: 'text-amber-700',
      dotClass: 'bg-amber-500',
    };
  }
  if (ratio >= 0.2) {
    return {
      barClass: 'bg-gradient-to-r from-lime-500 to-amber-400',
      badgeClass: 'bg-lime-50 text-lime-700 border-lime-200',
      textClass: 'text-lime-700',
      dotClass: 'bg-lime-500',
    };
  }
  return {
    barClass: 'bg-gradient-to-r from-emerald-500 to-green-600',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    textClass: 'text-emerald-700',
    dotClass: 'bg-emerald-600',
  };
}

export default function AnalyticsPanel({ entries }: AnalyticsPanelProps) {
  // 1. Filter for valid, standard entries (ignore invalid or system entries like shift headers)
  const validEntries = useMemo(() => {
    return entries.filter((e) => e.isValid && !e.isSystemCode && e.parsedData);
  }, [entries]);

  // 2. Aggregate defect codes (stand field holds main defect code in parser)
  const standData = useMemo(() => {
    const counts: Record<string, number> = {};
    validEntries.forEach((e) => {
      const stand = e.parsedData?.stand || 'Unknown';
      counts[stand] = (counts[stand] || 0) + 1;
    });
    return Object.entries(counts)
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8);
  }, [validEntries]);

  // 3. Aggregate location codes
  const defectData = useMemo(() => {
    const counts: Record<string, number> = {};
    validEntries.forEach((e) => {
      const defect = e.parsedData?.defect || 'Unknown';
      counts[defect] = (counts[defect] || 0) + 1;
    });
    return Object.entries(counts)
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count);
  }, [validEntries]);

  // 4. Group by Edge and Surface location codes
  const locationStats = useMemo(() => {
    let edgeCount = 0;
    let surfaceCount = 0;

    const edgeLocs = { OS: 0, DS: 0, B: 0 };
    const surfaceSides = {
      Top: 0,
      Bottom: 0,
      Double: 0,
    };
    const surfaceSections = {
      Center: 0,
      DS: 0,
      OS: 0,
      All: 0,
    };

    validEntries.forEach((e) => {
      const data = e.parsedData;
      if (!data) return;

      if (data.isEdgeDefect) {
        edgeCount++;
        const code = data.locationCode;
        if (code in edgeLocs) {
          edgeLocs[code as keyof typeof edgeLocs]++;
        }
      } else {
        surfaceCount++;
        const code = data.locationCode;

        if (['TA', 'TC', 'TD', 'TO'].includes(code)) {
          surfaceSides.Top++;
        } else if (['BA', 'BC', 'BD', 'BO'].includes(code)) {
          surfaceSides.Bottom++;
        } else if (['DA', 'DC', 'DD', 'DO', 'DB'].includes(code)) {
          surfaceSides.Double++;
        }

        if (['DC', 'TC', 'BC'].includes(code)) {
          surfaceSections.Center++;
        } else if (['DD', 'TD', 'BD'].includes(code)) {
          surfaceSections.DS++;
        } else if (['DO', 'TO', 'BO'].includes(code)) {
          surfaceSections.OS++;
        } else if (['DA', 'TA', 'BA', 'DB'].includes(code)) {
          surfaceSections.All++;
        }
      }
    });

    return {
      edgeCount,
      surfaceCount,
      edgeLocs,
      surfaceSides,
      surfaceSections,
    };
  }, [validEntries]);

  // 5. Severity distribution using explicit levels with fallback
  const severityStats = useMemo(() => {
    let severe = 0; // H
    let serious = 0; // S
    let medium = 0; // M
    let light = 0; // L

    validEntries.forEach((e) => {
      const data = e.parsedData;
      if (!data) return;

      if (data.severityLevel) {
        if (data.severityLevel === 'H') severe++;
        else if (data.severityLevel === 'S') serious++;
        else if (data.severityLevel === 'M') medium++;
        else if (data.severityLevel === 'L') light++;
      } else {
        const crackStr = data.crackSize || '';
        const len = data.length || 0;
        const crackVal = crackStr.match(/\d+/);
        const kVal = crackVal ? parseInt(crackVal[0], 10) : 0;

        if (kVal > 0) {
          if (kVal <= 10) light++;
          else if (kVal <= 20) medium++;
          else severe++;
        } else if (len > 0) {
          if (len <= 0.5) light++;
          else if (len <= 1.5) medium++;
          else severe++;
        }
      }
    });

    const total = severe + serious + medium + light;
    return { severe, serious, medium, light, total };
  }, [validEntries]);

  if (validEntries.length === 0) {
    return (
      <div
        className="bg-white border border-slate-200/85 rounded-2xl p-10 md:p-14 text-center shadow-xs"
        id="analytics-panel-empty"
      >
        <div className="h-14 w-14 rounded-2xl bg-indigo-50 border border-indigo-100 text-indigo-600 flex items-center justify-center mx-auto mb-4 shadow-2xs">
          <Activity className="h-7 w-7" />
        </div>
        <h3 className="text-sm font-extrabold text-slate-900 tracking-tight">
          Belum Ada Data untuk Dianalisis
        </h3>
        <p className="text-xs text-slate-500 mt-1.5 max-w-md mx-auto leading-relaxed">
          Masukkan laporan Quality Management yang valid pada tab <span className="font-bold text-indigo-600">LAPORAN</span> untuk menampilkan grafik frekuensi cacat, sebaran lokasi strip, dan ringkasan keparahan secara real-time.
        </p>
      </div>
    );
  }

  const maxStandCount = standData.length > 0 ? Math.max(...standData.map((d) => d.count)) : 1;
  const minStandCount = standData.length > 0 ? Math.min(...standData.map((d) => d.count)) : 0;
  const maxDefectCount = defectData.length > 0 ? Math.max(...defectData.map((d) => d.count)) : 1;
  const topStand = standData[0];
  const severePct =
    severityStats.total > 0 ? Math.round((severityStats.severe / severityStats.total) * 100) : 0;

  return (
    <div className="space-y-5" id="analytics-panel-grid">
      {/* KPI SUMMARY HEADER (modern cards matching ReportEditor style) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-xs flex items-center gap-3.5">
          <div className="h-10 w-10 rounded-xl bg-indigo-50 border border-indigo-100 text-indigo-600 flex items-center justify-center shrink-0">
            <Activity className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
              Total Cacat Valid
            </p>
            <p className="text-xl font-extrabold text-slate-900 leading-tight mt-0.5 tabular-nums">
              {validEntries.length}
            </p>
          </div>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-xs flex items-center gap-3.5">
          <div className="h-10 w-10 rounded-xl bg-rose-50 border border-rose-100 text-rose-600 flex items-center justify-center shrink-0">
            <Flame className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
              Kode Tertinggi
            </p>
            <div className="flex items-baseline gap-1.5 mt-0.5">
              <span className="text-lg font-extrabold font-mono text-rose-700 leading-tight truncate">
                {topStand?.name || '-'}
              </span>
              <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
                ({topStand?.count || 0}×)
              </span>
            </div>
          </div>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-xs flex items-center gap-3.5">
          <div className="h-10 w-10 rounded-xl bg-sky-50 border border-sky-100 text-sky-600 flex items-center justify-center shrink-0">
            <TrendingUp className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
              Permukaan / Tepi
            </p>
            <p className="text-lg font-extrabold text-slate-900 leading-tight mt-0.5 tabular-nums">
              {locationStats.surfaceCount}{' '}
              <span className="text-slate-300 font-normal">/</span>{' '}
              <span className="text-rose-600">{locationStats.edgeCount}</span>
            </p>
          </div>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-xs flex items-center gap-3.5">
          <div className="h-10 w-10 rounded-xl bg-red-50 border border-red-100 text-red-600 flex items-center justify-center shrink-0">
            <ShieldAlert className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
              Tingkat Parah (H)
            </p>
            <div className="flex items-baseline gap-1.5 mt-0.5">
              <span className="text-xl font-extrabold text-slate-900 leading-tight tabular-nums">
                {severityStats.severe}
              </span>
              <span className="text-[11px] font-bold text-red-600 tabular-nums">
                ({severePct}%)
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* MAIN CHARTS GRID */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* 1. Bar Chart: FREKUENSI PER KODE CACAT (Merah = Tertinggi, Hijau = Tersedikit) */}
        <div className="bg-white border border-slate-200/80 rounded-2xl shadow-xs overflow-hidden flex flex-col">
          <div className="bg-slate-50/70 border-b border-slate-200/70 px-5 py-3.5 flex items-center gap-2.5">
            <div className="h-8 w-8 rounded-xl bg-blue-50 border border-blue-200 text-blue-600 flex items-center justify-center shrink-0">
              <Layers className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-xs font-extrabold text-slate-900 uppercase tracking-wider leading-tight">
                Frekuensi per Kode Cacat
              </h3>
              <p className="text-[11px] text-slate-500 leading-tight mt-0.5">
                8 kode dengan kemunculan tertinggi
              </p>
            </div>
          </div>

          <div className="p-5 space-y-3.5 flex-1">
            {standData.map((d, idx) => {
              const percent = (d.count / maxStandCount) * 100;
              const share = ((d.count / validEntries.length) * 100).toFixed(0);
              const heat = getFrequencyHeatStyle(d.count, minStandCount, maxStandCount);

              return (
                <div key={d.name} className="space-y-1.5">
                  <div className="flex justify-between items-center text-xs gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-[10px] font-mono font-bold text-slate-400 w-5 shrink-0 tabular-nums">
                        #{idx + 1}
                      </span>
                      <span
                        className={`font-mono font-extrabold px-2 py-0.5 rounded-lg border text-[11px] ${heat.badgeClass}`}
                      >
                        {d.name}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 tabular-nums">
                      <span className="text-[10px] font-semibold text-slate-400">{share}%</span>
                      <span className={`font-extrabold text-xs ${heat.textClass}`}>
                        {d.count} kali
                      </span>
                    </div>
                  </div>
                  <div className="w-full bg-slate-100 rounded-full h-3 overflow-hidden border border-slate-200/70 p-0.5">
                    <div
                      className={`${heat.barClass} h-full rounded-full transition-all duration-500 shadow-2xs`}
                      style={{ width: `${Math.max(percent, 6)}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* 2. Bar Chart: Penyebaran Kode Lokasi */}
        <div className="bg-white border border-slate-200/80 rounded-2xl shadow-xs overflow-hidden flex flex-col">
          <div className="bg-slate-50/70 border-b border-slate-200/70 px-5 py-3.5 flex items-center gap-2.5">
            <div className="h-8 w-8 rounded-xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center shrink-0">
              <AlertTriangle className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-xs font-extrabold text-slate-900 uppercase tracking-wider leading-tight">
                Penyebaran Kode Lokasi
              </h3>
              <p className="text-[11px] text-slate-500 leading-tight mt-0.5">
                Distribusi kode lokasi yang tercatat dalam laporan
              </p>
            </div>
          </div>

          <div className="p-5 space-y-3.5 flex-1">
            {defectData.slice(0, 8).map((d, idx) => {
              const percent = (d.count / maxDefectCount) * 100;
              const share = ((d.count / validEntries.length) * 100).toFixed(0);
              return (
                <div key={d.name} className="space-y-1.5">
                  <div className="flex justify-between items-center text-xs gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-[10px] font-mono font-bold text-slate-400 w-5 shrink-0 tabular-nums">
                        #{idx + 1}
                      </span>
                      <span className="font-mono font-extrabold text-indigo-800 bg-indigo-50 px-2 py-0.5 rounded-lg border border-indigo-200 text-[11px]">
                        {d.name}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 tabular-nums">
                      <span className="text-[10px] font-semibold text-slate-400">{share}%</span>
                      <span className="font-bold text-slate-700 text-xs">{d.count} kali</span>
                    </div>
                  </div>
                  <div className="w-full bg-slate-100 rounded-full h-3 overflow-hidden border border-slate-200/70 p-0.5">
                    <div
                      className="bg-gradient-to-r from-indigo-500 to-sky-500 h-full rounded-full transition-all duration-500 shadow-2xs"
                      style={{ width: `${Math.max(percent, 6)}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* 3. Strip Map: Defect location heatmap */}
        <div className="bg-white border border-slate-200/80 rounded-2xl shadow-xs overflow-hidden flex flex-col">
          <div className="bg-slate-50/70 border-b border-slate-200/70 px-5 py-3.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="h-8 w-8 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center shrink-0">
                <MapPin className="h-4 w-4" />
              </div>
              <div>
                <h3 className="text-xs font-extrabold text-slate-900 uppercase tracking-wider leading-tight">
                  Distribusi Lokasi pada Strip
                </h3>
                <p className="text-[11px] text-slate-500 leading-tight mt-0.5">
                  Pemetaan tepi (OS/DS) dan permukaan (Atas/Bawah)
                </p>
              </div>
            </div>
            <span className="text-[10px] bg-white text-slate-700 px-2.5 py-1 rounded-lg border border-slate-200 font-mono font-bold shrink-0">
              {validEntries.length} Cacat
            </span>
          </div>

          <div className="p-5 space-y-4 flex-1 flex flex-col justify-between">
            <div className="border border-slate-200 bg-slate-50/60 rounded-2xl p-4 flex flex-col gap-3">
              {/* Operator Side Edge */}
              <div className="flex items-center justify-between text-[11px] border-b border-dashed border-slate-300/80 pb-2">
                <span className="flex items-center gap-2 font-bold text-rose-700">
                  <span className="w-2.5 h-2.5 rounded-full bg-rose-500 ring-4 ring-rose-100" />
                  Sisi Operator (Tepi OS)
                </span>
                <span className="font-mono font-extrabold text-rose-700 bg-white border border-rose-200 px-2 py-0.5 rounded-lg tabular-nums">
                  {locationStats.edgeLocs.OS} kali
                </span>
              </div>

              {/* Surface Plate */}
              <div className="bg-white rounded-xl border border-slate-200/90 p-3.5 shadow-2xs flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider">
                    Area Permukaan Pelat
                  </span>
                  <span className="text-[10px] font-semibold text-indigo-600 bg-indigo-50 border border-indigo-100 px-2 py-0.5 rounded-md">
                    {locationStats.surfaceCount} titik
                  </span>
                </div>

                {/* Surface Sides (Top / Bottom / Double) */}
                <div className="grid grid-cols-3 gap-2 text-center text-[11px]">
                  <div className="bg-indigo-50/80 border border-indigo-100 rounded-xl p-2.5">
                    <div className="text-indigo-700 font-bold text-[10px]">Atas (T)</div>
                    <div className="font-mono font-extrabold text-slate-900 text-base mt-1 tabular-nums">
                      {locationStats.surfaceSides.Top}
                    </div>
                  </div>
                  <div className="bg-violet-50/80 border border-violet-100 rounded-xl p-2.5">
                    <div className="text-violet-700 font-bold text-[10px]">Bawah (B)</div>
                    <div className="font-mono font-extrabold text-slate-900 text-base mt-1 tabular-nums">
                      {locationStats.surfaceSides.Bottom}
                    </div>
                  </div>
                  <div className="bg-sky-50/80 border border-sky-100 rounded-xl p-2.5">
                    <div className="text-sky-700 font-bold text-[10px]">Dua Sisi (D)</div>
                    <div className="font-mono font-extrabold text-slate-900 text-base mt-1 tabular-nums">
                      {locationStats.surfaceSides.Double}
                    </div>
                  </div>
                </div>

                {/* Surface Horizontal Sections */}
                <div className="grid grid-cols-3 gap-2 text-center border-t border-slate-100 pt-2.5 text-[10px]">
                  <div>
                    <div className="font-semibold text-slate-500">Bagian OS</div>
                    <div className="font-mono font-extrabold text-slate-900 text-sm mt-0.5 tabular-nums">
                      {locationStats.surfaceSections.OS}
                    </div>
                  </div>
                  <div className="border-x border-slate-100">
                    <div className="font-semibold text-slate-500">Tengah</div>
                    <div className="font-mono font-extrabold text-slate-900 text-sm mt-0.5 tabular-nums">
                      {locationStats.surfaceSections.Center}
                    </div>
                  </div>
                  <div>
                    <div className="font-semibold text-slate-500">Bagian DS</div>
                    <div className="font-mono font-extrabold text-slate-900 text-sm mt-0.5 tabular-nums">
                      {locationStats.surfaceSections.DS}
                    </div>
                  </div>
                </div>
              </div>

              {/* Drive Side Edge */}
              <div className="flex items-center justify-between text-[11px] border-t border-dashed border-slate-300/80 pt-2">
                <span className="flex items-center gap-2 font-bold text-rose-700">
                  <span className="w-2.5 h-2.5 rounded-full bg-rose-500 ring-4 ring-rose-100" />
                  Sisi Drive (Tepi DS)
                </span>
                <span className="font-mono font-extrabold text-rose-700 bg-white border border-rose-200 px-2 py-0.5 rounded-lg tabular-nums">
                  {locationStats.edgeLocs.DS} kali
                </span>
              </div>
            </div>

            {/* Edge classification highlights */}
            <div className="grid grid-cols-2 gap-3 text-center">
              <div className="bg-indigo-50/70 border border-indigo-100 p-3 rounded-xl">
                <span className="text-[11px] font-bold text-indigo-700">Cacat Permukaan</span>
                <div className="font-mono text-slate-900 font-extrabold text-xl mt-0.5 tabular-nums">
                  {locationStats.surfaceCount}
                </div>
                <span className="text-[10px] text-slate-500 font-medium">
                  {((locationStats.surfaceCount / validEntries.length) * 100).toFixed(0)}% dari total
                </span>
              </div>
              <div className="bg-rose-50/70 border border-rose-100 p-3 rounded-xl">
                <span className="text-[11px] font-bold text-rose-700">Cacat Tepi (Edge)</span>
                <div className="font-mono text-slate-900 font-extrabold text-xl mt-0.5 tabular-nums">
                  {locationStats.edgeCount}
                </div>
                <span className="text-[10px] text-slate-500 font-medium">
                  {((locationStats.edgeCount / validEntries.length) * 100).toFixed(0)}% (termasuk{' '}
                  {locationStats.edgeLocs.B} kedua sisi)
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* 4. Severity Analyzer */}
        <div className="bg-white border border-slate-200/80 rounded-2xl shadow-xs overflow-hidden flex flex-col">
          <div className="bg-slate-50/70 border-b border-slate-200/70 px-5 py-3.5 flex items-center gap-2.5">
            <div className="h-8 w-8 rounded-xl bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center shrink-0">
              <Gauge className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-xs font-extrabold text-slate-900 uppercase tracking-wider leading-tight">
                Analisis Keparahan (Severity)
              </h3>
              <p className="text-[11px] text-slate-500 leading-tight mt-0.5">
                Pengelompokan tingkat L / M / H / S
              </p>
            </div>
          </div>

          <div className="p-5 flex-1 flex flex-col justify-center">
            {severityStats.total > 0 ? (
              <div className="space-y-4">
                <div className="w-full bg-slate-100 rounded-full h-5 overflow-hidden flex border border-slate-200/80 p-0.5 gap-0.5">
                  {severityStats.light > 0 && (
                    <div
                      className="bg-gradient-to-r from-emerald-500 to-green-500 h-full rounded-full transition-all duration-500"
                      style={{ width: `${(severityStats.light / severityStats.total) * 100}%` }}
                      title={`L Ringan: ${severityStats.light}`}
                    />
                  )}
                  {severityStats.medium > 0 && (
                    <div
                      className="bg-gradient-to-r from-amber-400 to-amber-500 h-full rounded-full transition-all duration-500"
                      style={{ width: `${(severityStats.medium / severityStats.total) * 100}%` }}
                      title={`M Medium: ${severityStats.medium}`}
                    />
                  )}
                  {severityStats.severe > 0 && (
                    <div
                      className="bg-gradient-to-r from-orange-500 to-orange-600 h-full rounded-full transition-all duration-500"
                      style={{ width: `${(severityStats.severe / severityStats.total) * 100}%` }}
                      title={`H Parah: ${severityStats.severe}`}
                    />
                  )}
                  {severityStats.serious > 0 && (
                    <div
                      className="bg-gradient-to-r from-red-500 to-rose-600 h-full rounded-full transition-all duration-500"
                      style={{ width: `${(severityStats.serious / severityStats.total) * 100}%` }}
                      title={`S Serius: ${severityStats.serious}`}
                    />
                  )}
                </div>

                <div className="space-y-2.5 text-xs">
                  <div className="flex items-center justify-between p-3 border border-emerald-200/70 bg-emerald-50/50 rounded-xl">
                    <div className="flex items-center gap-2.5">
                      <span className="w-3 h-3 bg-emerald-500 rounded-full shadow-2xs" />
                      <span className="font-bold text-slate-800">L Ringan</span>
                    </div>
                    <span className="font-mono font-extrabold text-emerald-700 tabular-nums">
                      {severityStats.light} cacat (
                      {((severityStats.light / severityStats.total) * 100).toFixed(0)}%)
                    </span>
                  </div>

                  <div className="flex items-center justify-between p-3 border border-amber-200/70 bg-amber-50/50 rounded-xl">
                    <div className="flex items-center gap-2.5">
                      <span className="w-3 h-3 bg-amber-500 rounded-full shadow-2xs" />
                      <span className="font-bold text-slate-800">M Medium</span>
                    </div>
                    <span className="font-mono font-extrabold text-amber-700 tabular-nums">
                      {severityStats.medium} cacat (
                      {((severityStats.medium / severityStats.total) * 100).toFixed(0)}%)
                    </span>
                  </div>

                  <div className="flex items-center justify-between p-3 border border-orange-200/70 bg-orange-50/50 rounded-xl">
                    <div className="flex items-center gap-2.5">
                      <span className="w-3 h-3 bg-orange-500 rounded-full shadow-2xs" />
                      <span className="font-bold text-slate-800">H Parah</span>
                    </div>
                    <span className="font-mono font-extrabold text-orange-700 tabular-nums">
                      {severityStats.severe} cacat (
                      {((severityStats.severe / severityStats.total) * 100).toFixed(0)}%)
                    </span>
                  </div>

                  <div className="flex items-center justify-between p-3 border border-rose-200/70 bg-rose-50/50 rounded-xl">
                    <div className="flex items-center gap-2.5">
                      <span className="w-3 h-3 bg-rose-600 rounded-full shadow-2xs" />
                      <span className="font-bold text-slate-800">S Serius</span>
                    </div>
                    <span className="font-mono font-extrabold text-rose-700 tabular-nums">
                      {severityStats.serious} cacat (
                      {((severityStats.serious / severityStats.total) * 100).toFixed(0)}%)
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="py-10 text-center text-xs text-slate-500">
                Tidak ada data keparahan spesifik untuk dikelompokkan.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
