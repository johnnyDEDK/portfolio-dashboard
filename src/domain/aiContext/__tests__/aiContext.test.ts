import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parsePortfolioBinary } from '../../../parser/portfolioParser';
import { buildPortfolioSnapshot } from '../../engine';
import {
  buildLlmApiPayload,
  collectPortfolioAiContext,
  estimateTokenCount,
  formatAiContextAsJson,
  formatAiContextAsMarkdown,
} from '../index';

const foundPortfolio = readdirSync(process.cwd()).find((f) => f.endsWith('.portfolio'));
const SAMPLE_FILE = foundPortfolio ? resolve(process.cwd(), foundPortfolio) : '';

describe('AI / LLM Portfolio Context Exporter', () => {
  it.skipIf(!SAMPLE_FILE || !existsSync(SAMPLE_FILE))(
    'collects complete dashboard state, formats compact Markdown/JSON, supports anonymization, and builds LLM API payloads',
    () => {
      const buf = readFileSync(SAMPLE_FILE);
      const client = parsePortfolioBinary(buf);
      const snap = buildPortfolioSnapshot(client);

      // 1. Full export
      const ctx = collectPortfolioAiContext(snap, {
        fileName: 'sample.portfolio',
        liveQuotesActive: false,
        anonymizeAmounts: false,
      });

      expect(ctx.schemaVersion).toBe('1.0');
      expect(ctx.overview?.totalValue).toBeGreaterThan(0);
      expect(ctx.overview?.performanceByRange.length).toBe(8);
      expect(ctx.holdings?.open.length).toBe(snap.holdings.length);
      expect(ctx.benchmarks?.comparisons.length).toBeGreaterThan(0);
      expect(ctx.riskAndAnalytics?.risk.maxDrawdownPct).toBeLessThan(0);
      expect(ctx.lookThrough?.assetClasses.length).toBeGreaterThan(0);
      expect(ctx.sleevesAndHygiene?.sleeves.length).toBeGreaterThan(0);
      expect(ctx.taxCockpit?.taxYear).toBeGreaterThanOrEqual(2024);
      expect(ctx.dividends?.totalNet).toBeGreaterThan(0);
      expect(ctx.portfolioResearch?.holdings.length).toBe(snap.holdings.length);
      expect(ctx.watchlists?.length).toBeGreaterThanOrEqual(1);

      // 2. Markdown formatting
      const md = formatAiContextAsMarkdown(ctx, { includePromptHeader: true });
      expect(md).toContain('schema_version: "1.0"');
      expect(md).toContain('## 1. Übersicht & Multi-Perioden-Performance');
      expect(md).toContain('## 9. CIO Depot-Research');
      expect(md).toContain('## 10. Watchlist Investment-Research');
      expect(estimateTokenCount(md)).toBeGreaterThan(500);

      // 3. JSON round-trip
      const jsonStr = formatAiContextAsJson(ctx);
      const parsed = JSON.parse(jsonStr);
      expect(parsed.schemaVersion).toBe('1.0');
      expect(parsed.portfolioResearch.holdings.length).toBe(snap.holdings.length);

      // 4. Anonymized export strips absolute amounts while preserving % and scores
      const anonCtx = collectPortfolioAiContext(snap, {
        anonymizeAmounts: true,
      });
      expect(anonCtx.meta.anonymized).toBe(true);
      expect(anonCtx.overview?.totalValue).toBeNull();
      expect(anonCtx.overview?.cashSharePct).toBeGreaterThanOrEqual(0);
      expect(anonCtx.holdings?.open[0].marketValue).toBeNull();
      expect(anonCtx.holdings?.open[0].shares).toBeNull();
      expect(anonCtx.holdings?.open[0].weightOfPortfolioPct).toBeGreaterThan(0);
      expect(anonCtx.portfolioResearch?.summary.weightedPortfolioScore).toBeGreaterThan(0);

      const anonMd = formatAiContextAsMarkdown(anonCtx);
      expect(anonMd).toContain('anonymized_amounts: true');
      expect(anonMd).not.toContain('### Konten / Liquidität');

      // 5. Future-ready LLM API payload builder
      const payload = buildLlmApiPayload(anonCtx, 'Wo liegen meine größten Klumpenrisiken?');
      expect(payload.messages.length).toBe(2);
      expect(payload.messages[0].role).toBe('system');
      expect(payload.messages[1].role).toBe('user');
      expect(payload.messages[1].content).toContain('Wo liegen meine größten Klumpenrisiken?');
      expect(payload.estimatedTokens).toBeGreaterThan(500);

      console.log('[AI Context Export Verified]', {
        fullMdChars: md.length,
        fullMdTokens: estimateTokenCount(md),
        anonMdTokens: estimateTokenCount(anonMd),
        jsonChars: jsonStr.length,
      });
    }
  );
});
