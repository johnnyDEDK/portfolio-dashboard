import type { AiResearchItem, PortfolioAiContext } from './collector';

export interface MarkdownFormatOptions {
  /** Prepends a concise CIO / Financial Analyst system-instruction block for direct paste into an LLM */
  includePromptHeader?: boolean;
}

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LlmApiPayload {
  systemPrompt: string;
  contextMarkdown: string;
  messages: LlmMessage[];
  estimatedTokens: number;
}

export const DEFAULT_CIO_SYSTEM_PROMPT = `Du bist ein institutioneller Chief Investment Officer (CIO) und Experte für deutsches Kapitalertragsteuerrecht (§ 20 EStG, InvStG Teilfreistellung, § 23 EStG Krypto-1J-Frist).
Dir liegt unten der vollständige, lokal berechnete Zustand eines Portfolios (inkl. Multi-Perioden-Performance, Risiko/VaR, ETF-Durchleuchtung, Stock-Picking-Scorecard, deutschem Steuer-Cockpit, 6-Säulen-Depot-Research und Watchlist) als strukturierter Markdown-Snapshot vor.
Analysiere datenbasiert, konkret und ehrlich — nenne exakte Kennzahlen, achte auf Klumpenrisiken, Währungs-/Sektor-Exposure, Steuer-Hürden und Verlusttöpfe, und trenne klar zwischen Fakten aus den Daten und Handlungsempfehlungen (keine Rechts-/Steuerberatung).`;

function fAmt(v: number | null | undefined, ccy: string, signed = false): string {
  if (v == null || !Number.isFinite(v)) return '–';
  const sign = signed && v > 0 ? '+' : '';
  return `${sign}${v.toLocaleString('de-DE', {
    minimumFractionDigits: Math.abs(v) >= 1000 ? 0 : 2,
    maximumFractionDigits: Math.abs(v) >= 1000 ? 0 : 2,
  })} ${ccy}`;
}

function fPct(v: number | null | undefined, signed = true, digits = 1): string {
  if (v == null || !Number.isFinite(v)) return '–';
  const sign = signed && v > 0 ? '+' : '';
  return `${sign}${v.toFixed(digits).replace('.', ',')} %`;
}

function fNum(v: number | null | undefined, digits = 2, suffix = ''): string {
  if (v == null || !Number.isFinite(v)) return '–';
  return `${v.toFixed(digits).replace('.', ',')}${suffix}`;
}

function esc(s: string): string {
  return s.replace(/\|/g, '/').replace(/\s+/g, ' ').trim();
}

function mdTable(headers: string[], rows: string[][]): string {
  if (rows.length === 0) return '_Keine Daten._\n';
  const lines = [
    `| ${headers.join(' | ')} |`,
    `| ${headers.map(() => '---').join(' | ')} |`,
    ...rows.map((r) => `| ${r.map((c) => esc(c)).join(' | ')} |`),
  ];
  return `${lines.join('\n')}\n`;
}

function formatResearchTableRows(items: AiResearchItem[]): string[][] {
  return items.map((it) => {
    const f = it.fundamentals;
    const t = it.technicals;
    const p = it.pillars;
    return [
      `${it.name} (${it.symbol}) [${it.archetypeLabel}]`,
      `${it.compositeScore}/100`,
      it.recommendationLabel,
      `B:${p.valuation ?? '–'} Q:${p.quality ?? '–'} T:${p.technical ?? '–'} W:${p.growth ?? '–'} A:${p.analyst ?? '–'} R:${p.riskFit ?? '–'}`,
      f ? `${fNum(f.peTtm, 1, 'x')} / ${fNum(f.pegRatio, 2)}` : '–',
      f ? `${fNum(f.roicPct, 1, '%')} / ${fNum(f.fcfMarginPct, 1, '%')}` : '–',
      f ? `${fPct(f.revenueGrowthYoYPct)} / ${fPct(f.epsGrowthYoYPct)}` : '–',
      f?.analystRating ? `${f.analystRating} (${fPct(f.targetUpsidePct)})` : '–',
      `${fPct(t.distSma200Pct)} · RSI ${fNum(t.rsi14, 0)}`,
      `${fPct(t.ret12MPct)} · Vola ${fNum(t.vol1YPct, 0, '%')}`,
      `${fNum(it.portfolioFit.weeklyCorrelation, 2)} · Depot ${fPct(it.portfolioFit.existingExposurePct, false, 1)}`,
      f?.nextEarningsDate ? `${f.nextEarningsDate}${f.daysToEarnings != null ? ` (${f.daysToEarnings}T)` : ''}` : '–',
    ];
  });
}

/**
 * Renders the complete `PortfolioAiContext` into a compact, token-efficient Markdown dossier
 * optimized for LLM / AI agent comprehension (clean YAML frontmatter + Markdown tables).
 */
export function formatAiContextAsMarkdown(
  ctx: PortfolioAiContext,
  options: MarkdownFormatOptions = {}
): string {
  const ccy = ctx.meta.baseCurrency;
  const anon = ctx.meta.anonymized;
  const out: string[] = [];

  // YAML Frontmatter
  out.push('---');
  out.push(`schema_version: "${ctx.schemaVersion}"`);
  out.push(`generated_at: "${ctx.meta.generatedAt}"`);
  out.push(`as_of_date: "${ctx.meta.asOfDate}"`);
  out.push(`base_currency: "${ccy}"`);
  if (ctx.meta.fileName) out.push(`source_file: "${ctx.meta.fileName}"`);
  out.push(`anonymized_amounts: ${anon}`);
  out.push(`live_quotes_active: ${ctx.meta.liveQuotesActive}`);
  out.push(`open_holdings: ${ctx.meta.openHoldingsCount}`);
  out.push(`closed_holdings: ${ctx.meta.closedHoldingsCount}`);
  out.push(`fundamentals_cached: ${ctx.meta.fundamentalsCachedCount}`);
  out.push(`live_etfs_cached: ${ctx.meta.liveEtfCachedCount}`);
  out.push('---\n');

  if (options.includePromptHeader) {
    out.push('> **AI / CIO System Context**');
    out.push(`> ${DEFAULT_CIO_SYSTEM_PROMPT.replace(/\n/g, '\n> ')}\n`);
  }

  out.push(`# Portfolio Intelligence Snapshot (Stand: ${ctx.meta.asOfDate})\n`);
  if (anon) {
    out.push('_Hinweis: Anonymisierter Modus aktiv — absolute Euro-Beträge und Stückzahlen wurden entfernt; alle Prozentwerte, Gewichtungen, Renditen und Scores sind vollständig enthalten._\n');
  }

  // 1. Overview & Multi-Horizon Performance
  if (ctx.overview) {
    const o = ctx.overview;
    out.push('## 1. Übersicht & Multi-Perioden-Performance\n');
    const summaryBullets: string[] = [];
    if (!anon) {
      const nonLiquidBreakdown: string[] = [];
      if ((o.roboAdvisorAccountsValue ?? 0) > 1) {
        nonLiquidBreakdown.push(`Robo-Advisor: ${fAmt(o.roboAdvisorAccountsValue, ccy)}`);
      }
      if ((o.p2pIlliquidAccountsValue ?? 0) > 1) {
        nonLiquidBreakdown.push(`P2P/Illiquide: ${fAmt(o.p2pIlliquidAccountsValue, ccy)}`);
      }
      summaryBullets.push(
        `- **Gesamtvermögen:** ${fAmt(o.totalValue, ccy)} (Wertpapiere: ${fAmt(o.securitiesValue, ccy)} · Liquides Cash: ${fAmt(o.liquidCashValue, ccy)} = ${fPct(o.liquidCashSharePct, false)}${
          nonLiquidBreakdown.length > 0 ? ` · ${nonLiquidBreakdown.join(' · ')}` : ''
        } · PP-Konten gesamt: ${fAmt(o.cashValue, ccy)} = ${fPct(o.cashSharePct, false)})`
      );
      summaryBullets.push(
        `- **Investiertes Kapital:** ${fAmt(o.investedCapital, ccy)} · **FIFO-Einstand (offen):** ${fAmt(o.openCostBasisTotal, ccy)}`
      );
      summaryBullets.push(
        `- **Gesamtgewinn (ALL):** ${fAmt(o.totalGainAll, ccy, true)} (Unrealisiert: ${fAmt(o.unrealizedGain, ccy, true)} · Realisiert: ${fAmt(o.realizedGain, ccy, true)})`
      );
      summaryBullets.push(
        `- **Tagesveränderung:** ${fAmt(o.dayChangeValue, ccy, true)} (${fPct(o.dayChangePct)})`
      );
      summaryBullets.push(
        `- **Kumulierte Erträge & Kosten (ALL):** Dividenden ${fAmt(o.dividendsTotalAll, ccy)} · Zinsen ${fAmt(o.interestTotalAll, ccy)} · Steuern ${fAmt(o.taxesTotalAll, ccy)} · Gebühren ${fAmt(o.feesTotalAll, ccy)}`
      );
    } else {
      summaryBullets.push(`- **Liquide Cash-Quote:** ${fPct(o.liquidCashSharePct, false)} (PP-Konten inkl. Robo/P2P: ${fPct(o.cashSharePct, false)}) · **Wertpapiere:** ${fPct(100 - o.cashSharePct, false)}`);
      summaryBullets.push(`- **Tagesveränderung:** ${fPct(o.dayChangePct)}`);
    }
    out.push(summaryBullets.join('\n') + '\n');

    out.push(
      mdTable(
        anon
          ? ['Zeitraum', 'Von – Bis', 'TTWROR', 'TTWROR p.a.', 'XIRR p.a.', 'Max. DD']
          : ['Zeitraum', 'Von – Bis', 'TTWROR', 'TTWROR p.a.', 'XIRR p.a.', 'Gewinn', 'Netto-Einlagen', 'Max. DD'],
        o.performanceByRange.map((p) =>
          anon
            ? [
                p.range,
                `${p.rangeStart} – ${p.rangeEnd}`,
                fPct(p.ttwrorPct, true, 2),
                fPct(p.ttwrorAnnualizedPct, true, 2),
                fPct(p.xirrPct, true, 2),
                fPct(p.maxDrawdownPct, true, 1),
              ]
            : [
                p.range,
                `${p.rangeStart} – ${p.rangeEnd}`,
                fPct(p.ttwrorPct, true, 2),
                fPct(p.ttwrorAnnualizedPct, true, 2),
                fPct(p.xirrPct, true, 2),
                fAmt(p.totalGain, ccy, true),
                fAmt(p.netFlows, ccy, true),
                fPct(p.maxDrawdownPct, true, 1),
              ]
        )
      )
    );
  }

  // 2. Holdings & Cash Accounts
  if (ctx.holdings) {
    out.push(`## 2. Offene Holdings (${ctx.holdings.open.length} Positionen)\n`);
    out.push(
      mdTable(
        anon
          ? ['Wertpapier', 'ISIN', 'Gewicht (Gesamt)', 'Kurs', 'FIFO Ø', 'Buch-G/V %', 'XIRR inkl. Div.', 'XIRR exkl. Div.', 'Heute %']
          : ['Wertpapier', 'ISIN', 'Marktwert', 'Gewicht (Gesamt)', 'Buch-G/V', 'G/V %', 'XIRR inkl. Div.', 'XIRR exkl. Div.', 'Div. Netto', 'Heute %'],
        ctx.holdings.open.map((h) =>
          anon
            ? [
                h.name,
                h.isin ?? '–',
                fPct(h.weightOfPortfolioPct, false, 1),
                fNum(h.currentPriceInBase, 2, ` ${ccy}`),
                fNum(h.avgBuyPriceFifo, 2, ` ${ccy}`),
                fPct(h.unrealizedGainPct),
                fPct(h.xirrInclDivPct),
                fPct(h.xirrExclDivPct),
                fPct(h.dayChangePct),
              ]
            : [
                h.name,
                h.isin ?? '–',
                fAmt(h.marketValue, ccy),
                fPct(h.weightOfPortfolioPct, false, 1),
                fAmt(h.unrealizedGain, ccy, true),
                fPct(h.unrealizedGainPct),
                fPct(h.xirrInclDivPct),
                fPct(h.xirrExclDivPct),
                fAmt(h.dividendsNet, ccy),
                fPct(h.dayChangePct),
              ]
        )
      )
    );

    if (!anon && ctx.holdings.cashAccounts.length > 0) {
      out.push('### Konten / Liquidität & Alternativ-Konten\n');
      out.push(
        mdTable(
          ['Konto', 'Typ', 'Währung', `Saldo (${ccy})`],
          ctx.holdings.cashAccounts.map((a) => [
            a.name,
            a.categoryLabel,
            a.currency,
            fAmt(a.balanceInBase, ccy),
          ])
        )
      );
    }

    if (ctx.holdings.closedSummary.count > 0) {
      out.push(
        `### Archiv (${ctx.holdings.closedSummary.count} geschlossene Positionen${
          !anon ? ` · Realisierter G/V gesamt: ${fAmt(ctx.holdings.closedSummary.totalRealizedGain, ccy, true)}` : ''
        })\n`
      );
    }
  }

  // 3. Benchmarks
  if (ctx.benchmarks) {
    const bm = ctx.benchmarks;
    out.push(`## 3. Benchmark-Vergleich (${bm.rangeStart} – ${bm.rangeEnd})\n`);
    out.push(
      `- **Mein Portfolio:** TTWROR ${fPct(bm.portfolio.ttwrorPct)} (${fPct(bm.portfolio.ttwrorAnnualizedPct)} p.a.) · XIRR ${fPct(bm.portfolio.xirrPct)} · Max. DD ${fPct(bm.portfolio.maxDrawdownPct)} · Vola ${fPct(bm.portfolio.volatilityPct, false)}\n`
    );
    out.push(
      mdTable(
        anon
          ? ['Benchmark', 'TTWROR', 'XIRR p.a.', 'Alpha TTWROR', 'Alpha XIRR', 'Max. DD', 'Beta', 'Korrel.', 'Up/Down Cap.']
          : ['Benchmark', 'TTWROR', 'XIRR p.a.', 'Alpha TTWROR', 'Alpha XIRR', 'Was-wäre-wenn Δ', 'Max. DD', 'Beta', 'Korrel.', 'Up/Down Cap.'],
        bm.comparisons.map((c) =>
          anon
            ? [
                c.name,
                fPct(c.ttwrorPct),
                fPct(c.xirrPct),
                fPct(c.alphaTtwrorPct),
                fPct(c.alphaXirrPct),
                fPct(c.maxDrawdownPct),
                fNum(c.beta, 2),
                fNum(c.correlation, 2),
                `${fNum(c.upCapturePct, 0, '%')} / ${fNum(c.downCapturePct, 0, '%')}`,
              ]
            : [
                c.name,
                fPct(c.ttwrorPct),
                fPct(c.xirrPct),
                fPct(c.alphaTtwrorPct),
                fPct(c.alphaXirrPct),
                fAmt(c.whatIfDiffValue, ccy, true),
                fPct(c.maxDrawdownPct),
                fNum(c.beta, 2),
                fNum(c.correlation, 2),
                `${fNum(c.upCapturePct, 0, '%')} / ${fNum(c.downCapturePct, 0, '%')}`,
              ]
        )
      )
    );
  }

  // 4. Risk, VaR, Cash Drag & Attribution
  if (ctx.riskAndAnalytics) {
    const { risk, varAndRiskParity: vp, cashDragAndRealReturn: cd, attribution: at } =
      ctx.riskAndAnalytics;
    out.push('## 4. Risiko, VaR, Cash-Drag & Attribution\n');
    out.push(
      [
        `- **Rendite/Risiko:** CAGR ${fPct(risk.cagrPct)} · Volatilität ${fPct(risk.volatilityPct, false)} (Semivola ${fPct(risk.semivolatilityPct, false)}) · Sharpe (0%/2%): ${fNum(risk.sharpeRatio0)} / ${fNum(risk.sharpeRatio2)} · Sortino ${fNum(risk.sortinoRatio)} · Calmar ${fNum(risk.calmarRatio)}`,
        `- **Drawdown & Konstanz:** Max. DD ${fPct(risk.maxDrawdownPct)} (${risk.maxDrawdownDurationDays} Tage) · Aktueller DD ${fPct(risk.currentDrawdownPct)} (${risk.daysSincePeak}T seit ATH) · Positive Monate ${fPct(risk.positiveMonthsPct, false)}`,
        `- **Tail-Risiko (VaR/CVaR):** Monats-VaR 95 %: ${fPct(vp.monthlyVar95Pct)}${!anon ? ` (${fAmt(vp.monthlyVar95Eur, ccy)})` : ''} · CVaR 95 %: ${fPct(vp.monthlyCvar95Pct)}${!anon ? ` (${fAmt(vp.monthlyCvar95Eur, ccy)})` : ''} · Tages-VaR 95 %: ${fPct(vp.dailyVar95Pct)}${!anon ? ` (${fAmt(vp.dailyVar95Eur, ccy)})` : ''}`,
        `- **Cash-Drag & Inflation:** Ø Cash ${fPct(cd.avgCashPct, false)} (aktuell ${fPct(cd.currentCashPct, false)}) · Nur-WP TTWROR p.a. ${fPct(cd.securitiesOnlyTtwrorPaPct)} vs. Gesamt ${fPct(cd.totalPortfolioTtwrorPaPct)} → Cash-Drag ${fPct(cd.cashDragPaPct)} p.a. (Drawdown-Puffer +${fNum(cd.drawdownCushionPct, 1)} %) · Kum. Inflation +${fNum(cd.cumulativeInflationPct, 1)} % → **Reale CAGR ${fPct(cd.realCagrPct)} p.a.**`,
        `- **Konzentration & Korrelation:** Effektive Positionen (1/HHI): **${fNum(at.effectivePositionsHhi, 1)}** · Top-5 Gewicht ${fPct(at.top5WeightPct, false)} · Top-10 ${fPct(at.top10WeightPct, false)} · Pareto Top-5 Gewinnanteil ${fPct(at.top5GainSharePct, false)} · Long-Tail (<1 %): ${at.smallTailCountBelow1Pct} Pos. (${fPct(at.smallTailWeightPct, false)}) · Ø Wochen-Korrelation Top-10: ${fNum(at.avgPairwiseCorrelationTop10)}`,
      ].join('\n') + '\n'
    );

    if (vp.topRiskDrivers.length > 0) {
      out.push(`### Top-Risikotreiber (Euler Risk Parity · Top 5 erklären ${fPct(vp.top5RiskSharePct, false)} des Risikos)\n`);
      out.push(
        mdTable(
          ['Position', 'Kapitalgewicht', 'Risikoanteil', 'Risiko-Hebel'],
          vp.topRiskDrivers.slice(0, 8).map((p) => [
            p.name,
            fPct(p.capitalWeightPct, false),
            fPct(p.riskSharePct, false),
            `${fNum(p.riskToWeightRatio, 2)}x`,
          ])
        )
      );
    }
  }

  // 5. Look-Through
  if (ctx.lookThrough) {
    const lt = ctx.lookThrough;
    out.push(`## 5. ETF- & Aktien-Durchleuchtung (Abdeckung: ${fPct(lt.coveragePct, false)})\n`);
    out.push(`- **Anlageklassen:** ${lt.assetClasses.map((s) => `${s.name} ${fPct(s.pct, false)}`).join(' · ')}`);
    out.push(`- **Regionen (Wertpapiere):** ${lt.regions.map((s) => `${s.name} ${fPct(s.pct, false)}`).join(' · ')}`);
    out.push(`- **Ökonomische Währungen (inkl. Cash):** ${lt.currencies.map((s) => `${s.name} ${fPct(s.pct, false)}`).join(' · ')}`);
    out.push(`- **Sektoren (Aktien/REITs):** ${lt.sectors.map((s) => `${s.name} ${fPct(s.pct, false)}`).join(' · ')}\n`);

    if (lt.topSingleStockOverlaps.length > 0) {
      out.push('### Top Einzeltitel-Exposure (Direkt + indirekt über ETFs)\n');
      out.push(
        mdTable(
          anon
            ? ['Unternehmen', 'Direkt %', 'ETFs %', 'Gesamt %', 'ETF-Quellen']
            : ['Unternehmen', 'Direkt %', 'ETFs %', 'Gesamt %', 'Gesamtwert', 'ETF-Quellen'],
          lt.topSingleStockOverlaps.slice(0, 12).map((o) =>
            anon
              ? [o.company, fPct(o.directPct, false, 2), fPct(o.indirectPct, false, 2), fPct(o.totalPct, false, 2), o.sources.slice(0, 3).join(', ')]
              : [o.company, fPct(o.directPct, false, 2), fPct(o.indirectPct, false, 2), fPct(o.totalPct, false, 2), fAmt(o.totalValue, ccy), o.sources.slice(0, 3).join(', ')]
          )
        )
      );
    }
  }

  // 6. Sleeves & TER Hygiene
  if (ctx.sleevesAndHygiene) {
    const sh = ctx.sleevesAndHygiene;
    out.push('## 6. Strategie-Sleeves, Stock-Picking-Scorecard & ETF-Hygiene\n');
    out.push(
      mdTable(
        anon
          ? ['Sleeve', 'Anteil WP', 'Offen/Archiv', 'XIRR p.a.', 'TTWROR p.a.', 'Max. DD', 'Vola']
          : ['Sleeve', 'Anteil WP', 'Wert', 'XIRR p.a.', 'TTWROR p.a.', 'Gesamtgewinn', 'Max. DD', 'Vola'],
        sh.sleeves.map((s) =>
          anon
            ? [s.label, fPct(s.shareOfSecuritiesPct, false), `${s.openCount}/${s.closedCount}`, fPct(s.xirrPct), fPct(s.ttwrorPaPct), fPct(s.maxDrawdownPct), fPct(s.volatilityPct, false)]
            : [s.label, fPct(s.shareOfSecuritiesPct, false), fAmt(s.currentValue, ccy), fPct(s.xirrPct), fPct(s.ttwrorPaPct), fAmt(s.totalProfit, ccy, true), fPct(s.maxDrawdownPct), fPct(s.volatilityPct, false)]
        )
      )
    );
    const sc = sh.stockPickingScorecard;
    out.push(
      `- **Stock-Picking Scorecard (vs. ${sc.benchmarkName} · ${sc.evaluatedCount} Einzelaktien ≥ 90T):** Trefferquote ${fPct(sc.hitRatePct, false)} · Ø Alpha (ungew.) ${fPct(sc.avgAlphaPaPct)} p.a. · **Gewichtetes Alpha ${fPct(sc.weightedAlphaPaPct)} p.a.**${!anon ? ` · Aktiver €-Mehrwert: ${fAmt(sc.totalActiveEuroDiff, ccy, true)}` : ''}`
    );
    const ec = sh.etfCostsAndHygiene;
    out.push(
      `- **ETF-TER & Cash-Zins:** Ø ETF-TER ${fNum(ec.weightedEtfTerPct, 2, ' %')} (Gesamtdepot ${fNum(ec.weightedTotalPortfolioTerPct, 2, ' %')})${!anon ? ` · Versteckte Kosten/J: ${fAmt(ec.annualHiddenCostEur, ccy)} · 15J-Drag: ${fAmt(ec.compoundedDrag15YrEur, ccy)}` : ''} · Ø Cash-Zins ${fNum(ec.weightedCashApyPct, 2, ' %')}${!anon ? ` · Idle Cash (<1 %): ${fAmt(ec.totalIdleCashEur, ccy)}` : ''}`
    );
    if (ec.redundantIndexGroups.length > 0) {
      out.push(
        `- **Redundante ETF-Indizes:** ${ec.redundantIndexGroups.map((g) => `${g.etfCount}× ${g.indexGroup} (TER ${g.minTerPct.toFixed(2)}–${g.maxTerPct.toFixed(2)} %)`).join(' · ')}\n`
      );
    } else {
      out.push('');
    }
  }

  // 7. German Tax Cockpit
  if (ctx.taxCockpit) {
    const tc = ctx.taxCockpit;
    out.push(`## 7. Deutsches Steuer-Cockpit (${tc.taxYear})\n`);
    out.push(
      [
        !anon
          ? `- **YTD steuerpfl. Erträge (Schätzwert):** ${fAmt(tc.ytdTaxableIncomeEstimate, ccy)} (Dividenden ${fAmt(tc.ytdDividendsTaxable, ccy)} · Zinsen ${fAmt(tc.ytdInterestGross, ccy)} · Aktien-Topf YTD ${fAmt(tc.ytdRealizedStockNet, ccy, true)} · ETF/Sonst. YTD ${fAmt(tc.ytdRealizedOtherNet, ccy, true)} · Gezahlte Steuern YTD ${fAmt(tc.ytdTaxesPaid, ccy)})`
          : `- **Steuerjahr:** ${tc.taxYear} · **BMF Basiszins:** ${fNum(tc.basiszinsPct, 2, ' %')}`,
        !anon
          ? `- **Offene Verlusttöpfe (Tax-Loss Harvesting):** Aktien-Topf ${fAmt(tc.totalHarvestableStockLoss, ccy)} · Sonstiger Topf (ETF brutto) ${fAmt(tc.totalHarvestableOtherLoss, ccy)} · **Vorabpauschale Jan. (Basiszins ${fNum(tc.basiszinsPct, 2, ' %')}):** ~${fAmt(tc.estimatedVorabpauschaleTaxTotal, ccy)}`
          : `- **Offene Verlust-Positionen (> 50 €):** ${tc.lossCandidates.length} Titel`,
      ].join('\n') + '\n'
    );
    if (tc.lossCandidates.length > 0) {
      out.push(
        mdTable(
          anon ? ['Verlust-Position', 'Topf', 'Buchverlust %'] : ['Verlust-Position', 'Topf', 'Buchverlust', 'Verlust %'],
          tc.lossCandidates.map((c) =>
            anon
              ? [c.name, c.pot, fPct(c.unrealizedLossPct)]
              : [c.name, c.pot, fAmt(c.unrealizedLoss, ccy, true), fPct(c.unrealizedLossPct)]
          )
        )
      );
    }
    if (tc.cryptoHoldings.length > 0) {
      out.push('### Krypto 1-Jahres-Frist (§ 23 EStG)\n');
      out.push(
        mdTable(
          anon ? ['Coin', 'Steuerfrei %', 'Nächste Freigabe'] : ['Coin', 'Wert', 'Steuerfrei %', 'Steuerfrei €', 'In Frist €', 'Nächste Freigabe'],
          tc.cryptoHoldings.map((c) =>
            anon
              ? [c.name, fPct(c.taxFreeSharePct, false), c.nextUnlockDate ?? 'Alle frei']
              : [c.name, fAmt(c.totalValue, ccy), fPct(c.taxFreeSharePct, false), fAmt(c.taxFreeValue, ccy), fAmt(c.taxableValue, ccy), c.nextUnlockDate ?? 'Alle frei']
          )
        )
      );
    }
  }

  // 8. Dividends
  if (ctx.dividends) {
    const dv = ctx.dividends;
    out.push('## 8. Dividenden & Zinsen\n');
    if (!anon) {
      out.push(
        `- **TTM Netto-Dividenden:** ${fAmt(dv.trailing12MonthsNet, ccy)} · **YTD:** ${fAmt(dv.ytdNet, ccy)} · **Gesamt:** ${fAmt(dv.totalNet, ccy)} · **Zinsen gesamt:** ${fAmt(dv.totalInterest, ccy)}\n`
      );
    }
    if (dv.topPayers.length > 0) {
      out.push(
        mdTable(
          anon ? ['Wertpapier', 'Ausschüttungen', 'Yield on Cost (12M)'] : ['Wertpapier', 'Dividenden Netto', 'Ausschüttungen', 'Yield on Cost (12M)'],
          dv.topPayers.slice(0, 10).map((p) =>
            anon
              ? [p.name, String(p.count), fPct(p.yieldOnCostPct, false, 2)]
              : [p.name, fAmt(p.netTotal, ccy), String(p.count), fPct(p.yieldOnCostPct, false, 2)]
          )
        )
      );
    }
  }

  // 9. Portfolio Research (6-Pillar + DE Tax CIO Review)
  if (ctx.portfolioResearch) {
    const pr = ctx.portfolioResearch;
    const s = pr.summary;
    out.push('## 9. CIO Depot-Research (6-Säulen & DE-Steuer-Analyse)\n');
    out.push(
      [
        `- **Depot-Score (kapitalgewichtet):** **${s.weightedPortfolioScore}/100** (${s.fundamentalsCoveredCount}/${s.totalHoldingsCount} Positionen mit Fundamentaldaten)`,
        `- **Aktienbuch-Aggregat:** Harmonisches KGV **${fNum(s.weightedStockPe, 1, 'x')}** · Ø ROIC **${fNum(s.weightedStockRoicPct, 1, ' %')}** · Ø Umsatzwachstum **${fPct(s.weightedStockRevGrowthPct)}** · Ø Analysten-Upside **${fPct(s.weightedAnalystUpsidePct)}**${!anon && s.impliedUpsideEur != null ? ` (implizit ${fAmt(s.impliedUpsideEur, ccy, true)})` : ''}`,
        `- **Risiko- & Aktions-Status:** Earnings ≤14T: ${s.earningsSoonCount} Titel (${fPct(s.earningsSoonWeightPct, false)} Depot) · Verkauf prüfen: ${s.sellCandidatesCount} · Trimmen: ${s.trimCandidatesCount} · Steuer-Halten: ${s.taxLockedHoldsCount} · Aufstocken: ${s.addCandidatesCount} · Abwärtstrend (<SMA200): ${s.downtrendCount} · Überhitzt (RSI≥72): ${s.overheatedCount}`,
      ].join('\n') + '\n'
    );

    if (s.taxOptimization.suggestedPairTrade) {
      const pt = s.taxOptimization.suggestedPairTrade;
      out.push(
        `- **Steuer-Paar-Trade-Vorschlag:** Über ${pt.potLabel} (${pt.loserNames.slice(0, 3).join(', ')}) lassen sich bei **${pt.winnerName}**${!anon ? ` bis zu ${fAmt(pt.taxFreeTrimValueEur, ccy)} komplett steuerfrei trimmen (~${fAmt(pt.taxSavedEur, ccy)} Steuer gespart)` : ' signifikante Gewinne steuerfrei trimmen'}.\n`
      );
    }

    if (s.cioInsights.length > 0) {
      out.push('### CIO-Signale\n');
      for (const ins of s.cioInsights) {
        out.push(`- **${ins.title}:** ${ins.detail}`);
      }
      out.push('');
    }

    out.push('### Alle Depot-Positionen im 6-Säulen- & Steuer-Check\n');
    out.push(
      mdTable(
        anon
          ? ['Position', 'Gewicht (Gesamt)', 'Score', 'Urteil', 'KGV/PEG', 'ROIC/FCF%', 'Upside', 'SMA200/RSI', 'Korrel.', 'Steuer-Hürde', 'Hinweis']
          : ['Position', 'Gewicht (Gesamt)', 'Score', 'Urteil', 'KGV/PEG', 'ROIC/FCF%', 'Upside', 'SMA200/RSI', 'Steuer Vollverkauf', 'Steuer-Hürde', 'Steuerfrei trimmbar'],
        pr.holdings.map((h) => {
          const f = h.fundamentals;
          const t = h.technicals;
          return anon
            ? [
                `${h.name} (${h.symbol})`,
                fPct(h.portfolioWeightPct, false, 1),
                `${h.compositeScore}`,
                h.holdingActionLabel,
                f ? `${fNum(f.peTtm, 1, 'x')}/${fNum(f.pegRatio, 2)}` : '–',
                f ? `${fNum(f.roicPct, 0, '%')}/${fNum(f.fcfMarginPct, 0, '%')}` : '–',
                f?.targetUpsidePct != null ? fPct(f.targetUpsidePct) : '–',
                `${fPct(t.distSma200Pct)} / ${fNum(t.rsi14, 0)}`,
                fNum(h.portfolioFit.weeklyCorrelation, 2),
                `+${fNum(h.reinvestmentHurdlePct, 1, '%')}`,
                h.taxOptimizationTip ?? h.holdingActionReason,
              ]
            : [
                `${h.name} (${h.symbol})`,
                fPct(h.portfolioWeightPct, false, 1),
                `${h.compositeScore}`,
                h.holdingActionLabel,
                f ? `${fNum(f.peTtm, 1, 'x')}/${fNum(f.pegRatio, 2)}` : '–',
                f ? `${fNum(f.roicPct, 0, '%')}/${fNum(f.fcfMarginPct, 0, '%')}` : '–',
                f?.targetUpsidePct != null ? fPct(f.targetUpsidePct) : '–',
                `${fPct(t.distSma200Pct)} / ${fNum(t.rsi14, 0)}`,
                h.taxLossCreditEur && h.taxLossCreditEur > 0
                  ? `Gutschrift +${fAmt(h.taxLossCreditEur, ccy)}`
                  : fAmt(h.estimatedTaxOnFullSaleEur, ccy),
                `+${fNum(h.reinvestmentHurdlePct, 1, '%')}`,
                h.taxFreeTrimValueEur && h.taxFreeTrimValueEur > 200
                  ? fAmt(h.taxFreeTrimValueEur, ccy)
                  : '–',
              ];
        })
      )
    );
  }

  // 10. Watchlists
  if (ctx.watchlists && ctx.watchlists.length > 0) {
    out.push('## 10. Watchlist Investment-Research (6-Säulen)\n');
    for (const wl of ctx.watchlists) {
      out.push(`### Watchlist: ${wl.name} (${wl.items.length} Titel)\n`);
      out.push(
        mdTable(
          ['Titel', 'Score', 'Urteil', 'Säulen (B/Q/T/W/A/R)', 'KGV / PEG', 'ROIC / FCF%', 'Umsatz / EPS', 'Analysten', 'SMA200 · RSI', '12M · Vola', 'Korrel. · Depot', 'Earnings'],
          formatResearchTableRows(wl.items)
        )
      );
      for (const it of wl.items) {
        out.push(
          `- **${it.name} (${it.compositeScore}/100 · ${it.recommendationLabel}):** ${it.strategy}`
        );
      }
      out.push('');
    }
  }

  return out.join('\n').trim() + '\n';
}

/**
 * Clean JSON serializer for programmatic agent / API consumption.
 */
export function formatAiContextAsJson(ctx: PortfolioAiContext): string {
  return JSON.stringify(ctx, null, 2);
}

/**
 * Rough token estimate (~3.8 characters per token for mixed German/English financial tables).
 */
export function estimateTokenCount(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 3.8);
}

/**
 * Provider-agnostic LLM API payload builder.
 * Ready to plug directly into Gemini, OpenAI, Anthropic, or local Ollama APIs later:
 *   const payload = buildLlmApiPayload(ctx, 'Wo sind meine größten Klumpenrisiken?');
 */
export function buildLlmApiPayload(
  ctx: PortfolioAiContext,
  userQuestion: string,
  options?: { systemPrompt?: string }
): LlmApiPayload {
  const systemPrompt = options?.systemPrompt ?? DEFAULT_CIO_SYSTEM_PROMPT;
  const contextMarkdown = formatAiContextAsMarkdown(ctx, { includePromptHeader: false });
  const userContent = `${contextMarkdown}\n---\n\n**Frage des Nutzers:**\n${userQuestion.trim()}`;
  const messages: LlmMessage[] = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userContent },
  ];
  return {
    systemPrompt,
    contextMarkdown,
    messages,
    estimatedTokens: estimateTokenCount(systemPrompt) + estimateTokenCount(userContent),
  };
}
