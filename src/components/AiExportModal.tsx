import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  FileCode2,
  FileText,
  Shield,
  Sparkles,
  X,
} from 'lucide-react';
import {
  ALL_AI_CONTEXT_SECTIONS,
  collectPortfolioAiContext,
  estimateTokenCount,
  formatAiContextAsJson,
  formatAiContextAsMarkdown,
  type AiContextSectionId,
} from '../domain/aiContext';
import type { LiveEtfData } from '../domain/etfDataMapper';
import type { SecurityFundamentals } from '../domain/fundamentalsMapper';
import type { LookThroughOverride } from '../domain/lookthrough';
import type { PortfolioSnapshot } from '../domain/types';
import { loadPref } from '../storage/db';

interface AiExportModalProps {
  open: boolean;
  onClose: () => void;
  snapshot: PortfolioSnapshot;
  fileName?: string;
  liveQuotesActive: boolean;
  defaultAnonymize: boolean;
}

const SECTION_LABELS: Record<AiContextSectionId, string> = {
  overview: 'Übersicht & Performance',
  holdings: 'Holdings & Konten',
  benchmarks: 'Benchmarks',
  riskAndAnalytics: 'Risiko, VaR & Attribution',
  lookThrough: 'ETF-Durchleuchtung',
  sleevesAndHygiene: 'Sleeves, Alpha & TER',
  taxCockpit: 'DE-Steuer-Cockpit',
  dividends: 'Dividenden & Zinsen',
  portfolioResearch: 'Depot-Research (6-Säulen)',
  watchlists: 'Watchlist-Research',
};

const COMPACT_CIO_SECTIONS: AiContextSectionId[] = [
  'overview',
  'riskAndAnalytics',
  'lookThrough',
  'taxCockpit',
  'portfolioResearch',
  'watchlists',
];

export function AiExportModal({
  open,
  onClose,
  snapshot,
  fileName,
  liveQuotesActive,
  defaultAnonymize,
}: AiExportModalProps) {
  const [format, setFormat] = useState<'md' | 'json'>('md');
  const [anonymize, setAnonymize] = useState<boolean>(defaultAnonymize);
  const [includePromptHeader, setIncludePromptHeader] = useState<boolean>(true);
  const [selectedSections, setSelectedSections] = useState<AiContextSectionId[]>(
    ALL_AI_CONTEXT_SECTIONS
  );
  const [showPreview, setShowPreview] = useState(false);
  const [copied, setCopied] = useState(false);

  const [fundamentalsMap, setFundamentalsMap] = useState<Record<string, SecurityFundamentals>>({});
  const [liveEtfCache, setLiveEtfCache] = useState<Record<string, LiveEtfData>>({});
  const [lookThroughOverrides, setLookThroughOverrides] = useState<
    Record<string, LookThroughOverride>
  >({});
  const [selectedBenchmarkIds, setSelectedBenchmarkIds] = useState<string[]>([]);
  const [prefsLoaded, setPrefsLoaded] = useState(false);

  useEffect(() => {
    if (!open) return;
    setAnonymize(defaultAnonymize);
    setCopied(false);
    let cancelled = false;
    Promise.all([
      loadPref<Record<string, SecurityFundamentals>>('watchlist_fundamentals_v1', {}),
      loadPref<Record<string, LiveEtfData>>('live_etf_cache_v1', {}),
      loadPref<Record<string, LookThroughOverride>>('lookthrough_overrides_v1', {}),
      loadPref<string[]>('benchmark_selection_v1', []),
    ]).then(([fMap, etfCache, overrides, bmIds]) => {
      if (cancelled) return;
      setFundamentalsMap(fMap);
      setLiveEtfCache(etfCache);
      setLookThroughOverrides(overrides);
      setSelectedBenchmarkIds(bmIds);
      setPrefsLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [open, defaultAnonymize]);

  const aiContext = useMemo(() => {
    if (!open || !prefsLoaded) return null;
    return collectPortfolioAiContext(snapshot, {
      fileName,
      liveQuotesActive,
      anonymizeAmounts: anonymize,
      fundamentalsMap,
      liveEtfCache,
      lookThroughOverrides,
      selectedBenchmarkIds,
      sections: selectedSections,
    });
  }, [
    open,
    prefsLoaded,
    snapshot,
    fileName,
    liveQuotesActive,
    anonymize,
    fundamentalsMap,
    liveEtfCache,
    lookThroughOverrides,
    selectedBenchmarkIds,
    selectedSections,
  ]);

  const outputText = useMemo(() => {
    if (!aiContext) return '';
    return format === 'md'
      ? formatAiContextAsMarkdown(aiContext, { includePromptHeader })
      : formatAiContextAsJson(aiContext);
  }, [aiContext, format, includePromptHeader]);

  const tokenEstimate = useMemo(() => estimateTokenCount(outputText), [outputText]);
  const sizeKb = useMemo(
    () => (new Blob([outputText]).size / 1024).toFixed(1).replace('.', ','),
    [outputText]
  );

  if (!open) return null;

  const toggleSection = (id: AiContextSectionId) => {
    setSelectedSections((prev) => {
      if (prev.includes(id)) {
        if (prev.length === 1) return prev; // keep at least 1 section
        return prev.filter((x) => x !== id);
      }
      return ALL_AI_CONTEXT_SECTIONS.filter((s) => s === id || prev.includes(s));
    });
  };

  const handleDownload = () => {
    if (!outputText) return;
    const ext = format === 'md' ? 'md' : 'json';
    const mime = format === 'md' ? 'text/markdown;charset=utf-8' : 'application/json;charset=utf-8';
    const blob = new Blob([outputText], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `portfolio-ai-context-${snapshot.asOfDate}${anonymize ? '-anon' : ''}.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleCopy = async () => {
    if (!outputText) return;
    try {
      await navigator.clipboard.writeText(outputText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      // Fallback textarea copy
      const ta = document.createElement('textarea');
      ta.value = outputText;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="AI / LLM Portfolio Export"
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-2xl max-h-[90vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-slate-900 border border-slate-700/80 shadow-2xl p-5 pb-safe space-y-4"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-indigo-500/15 border border-indigo-500/35 text-indigo-300 flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h3 className="text-base font-bold text-white leading-snug">
                AI / LLM Context Export
              </h3>
              <p className="text-xs text-slate-400">
                Exportiert alle berechneten Dashboard-Kennzahlen strukturiert für LLMs, Agenten &amp; APIs.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 shrink-0"
            aria-label="Schließen"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Format & Privacy Options */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div className="rounded-2xl bg-slate-950/70 border border-slate-800 p-3 space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Export-Format
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setFormat('md')}
                className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border transition-colors ${
                  format === 'md'
                    ? 'bg-indigo-500 text-white border-indigo-400'
                    : 'bg-slate-900 text-slate-300 border-slate-800 hover:border-slate-700'
                }`}
              >
                <FileText className="w-3.5 h-3.5" />
                Markdown (.md)
              </button>
              <button
                type="button"
                onClick={() => setFormat('json')}
                className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border transition-colors ${
                  format === 'json'
                    ? 'bg-indigo-500 text-white border-indigo-400'
                    : 'bg-slate-900 text-slate-300 border-slate-800 hover:border-slate-700'
                }`}
              >
                <FileCode2 className="w-3.5 h-3.5" />
                JSON (.json)
              </button>
            </div>
            {format === 'md' && (
              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer pt-0.5">
                <input
                  type="checkbox"
                  checked={includePromptHeader}
                  onChange={(e) => setIncludePromptHeader(e.target.checked)}
                  className="rounded accent-indigo-500"
                />
                CIO-Analysten System-Prompt voranstellen
              </label>
            )}
          </div>

          <div className="rounded-2xl bg-slate-950/70 border border-slate-800 p-3 space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <Shield className="w-3.5 h-3.5 text-emerald-400" />
              Datenschutz-Modus
            </div>
            <label className="flex items-start gap-2.5 text-xs text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={anonymize}
                onChange={(e) => setAnonymize(e.target.checked)}
                className="mt-0.5 rounded accent-emerald-500"
              />
              <span>
                <strong>Beträge anonymisieren (nur % &amp; Scores)</strong>
                <span className="block text-[11px] text-slate-400 mt-0.5">
                  Entfernt absolute €-Summen und Stückzahlen — ideal zum Teilen mit Cloud-LLMs.
                </span>
              </span>
            </label>
          </div>
        </div>

        {/* Section Picker */}
        <div className="rounded-2xl bg-slate-950/70 border border-slate-800 p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Enthaltene Dashboard-Bereiche ({selectedSections.length}/{ALL_AI_CONTEXT_SECTIONS.length})
            </span>
            <div className="flex items-center gap-1.5 text-[11px]">
              <button
                type="button"
                onClick={() => setSelectedSections(ALL_AI_CONTEXT_SECTIONS)}
                className="px-2 py-0.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium"
              >
                Alle
              </button>
              <button
                type="button"
                onClick={() => setSelectedSections(COMPACT_CIO_SECTIONS)}
                className="px-2 py-0.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-indigo-300 font-medium"
              >
                Kompakt (CIO)
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {ALL_AI_CONTEXT_SECTIONS.map((id) => {
              const active = selectedSections.includes(id);
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => toggleSection(id)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors ${
                    active
                      ? 'bg-indigo-500/20 text-indigo-200 border-indigo-500/45'
                      : 'bg-slate-900 text-slate-500 border-slate-800 hover:text-slate-300'
                  }`}
                >
                  {SECTION_LABELS[id]}
                </button>
              );
            })}
          </div>
        </div>

        {/* Live Stats + Primary Action Buttons */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
          <div className="text-xs text-slate-400 tabular-nums">
            Umfang:{' '}
            <strong className="text-slate-100">
              ~{tokenEstimate.toLocaleString('de-DE')} Tokens
            </strong>{' '}
            ({sizeKb} KB)
            {Object.keys(fundamentalsMap).length === 0 && (
              <span className="block text-[11px] text-amber-300/90 mt-0.5">
                Tipp: Lade unter „Research“ zuerst die Fundamentaldaten für noch tiefere AI-Analysen.
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleCopy()}
              disabled={!outputText}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-xs font-semibold transition-colors disabled:opacity-50"
            >
              {copied ? (
                <>
                  <Check className="w-4 h-4 text-emerald-400" />
                  Kopiert!
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4" />
                  Kopieren
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handleDownload}
              disabled={!outputText}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-500 hover:bg-indigo-400 text-white text-xs font-bold shadow-lg shadow-indigo-500/25 transition-colors disabled:opacity-50"
            >
              <Download className="w-4 h-4" />
              Als .{format} herunterladen
            </button>
          </div>
        </div>

        {/* Collapsible Live Preview */}
        <div className="rounded-2xl bg-slate-950/80 border border-slate-800 overflow-hidden">
          <button
            type="button"
            onClick={() => setShowPreview((v) => !v)}
            className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-semibold text-slate-300 hover:bg-slate-900/60"
          >
            <span>Vorschau anzeigen</span>
            {showPreview ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
          {showPreview && (
            <pre className="p-3.5 border-t border-slate-800 text-[11px] font-mono text-slate-300 overflow-x-auto max-h-64 whitespace-pre-wrap leading-relaxed">
              {outputText.slice(0, 6000)}
              {outputText.length > 6000 ? '\n\n… (vollständiger Inhalt im Download / Kopie)' : ''}
            </pre>
          )}
        </div>
      </div>
    </div>
  );
}
