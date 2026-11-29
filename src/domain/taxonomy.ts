import type {
  AccountBalance,
  AllocationNode,
  PortfolioClient,
  SecurityHolding,
  Taxonomy,
  TaxonomyAllocation,
} from './types';

export const PALETTE = [
  '#6366f1', // indigo
  '#10b981', // emerald
  '#38bdf8', // sky
  '#f59e0b', // amber
  '#ec4899', // pink
  '#8b5cf6', // violet
  '#14b8a6', // teal
  '#f97316', // orange
  '#06b6d4', // cyan
  '#84cc16', // lime
  '#e11d48', // rose
  '#64748b', // slate
];

export function calculateAllocations(
  client: PortfolioClient,
  holdings: SecurityHolding[],
  accounts: AccountBalance[],
  portfolioSecurityValues: Map<string, number>
): TaxonomyAllocation[] {
  const results: TaxonomyAllocation[] = [];

  // Map every investment vehicle UUID (security or account) -> current base value
  const vehicleValues = new Map<string, number>();
  for (const h of holdings) {
    vehicleValues.set(h.security.uuid, h.marketValue);
  }
  for (const a of accounts) {
    if (a.balanceInBase > 0) {
      vehicleValues.set(a.account.uuid, a.balanceInBase);
    }
  }
  const totalNetWorth =
    holdings.reduce((s, h) => s + h.marketValue, 0) +
    accounts.reduce((s, a) => s + Math.max(0, a.balanceInBase), 0);

  // 1. Official Portfolio Performance taxonomies (if defined in .portfolio file)
  for (const tax of client.taxonomies) {
    const alloc = buildTaxonomyAllocation(tax, vehicleValues, totalNetWorth);
    if (alloc.nodes.length > 0) {
      results.push(alloc);
    }
  }

  // 2. Built-in Virtual Taxonomy: Anlageklassen (Wertpapiere vs. Cash)
  const totalSec = holdings.reduce((s, h) => s + h.marketValue, 0);
  const totalCash = accounts.reduce((s, a) => s + Math.max(0, a.balanceInBase), 0);
  const assetNodes: AllocationNode[] = [];
  if (totalSec > 0) {
    assetNodes.push({
      id: 'virtual-securities',
      name: 'Wertpapiere',
      color: PALETTE[0],
      value: totalSec,
      actualPct: totalNetWorth > 0 ? (totalSec / totalNetWorth) * 100 : 0,
      targetPct: null,
      deltaValue: null,
      children: [],
    });
  }
  if (totalCash > 0) {
    assetNodes.push({
      id: 'virtual-cash',
      name: 'Cash / Konten',
      color: PALETTE[1],
      value: totalCash,
      actualPct: totalNetWorth > 0 ? (totalCash / totalNetWorth) * 100 : 0,
      targetPct: null,
      deltaValue: null,
      children: [],
    });
  }
  if (assetNodes.length > 0) {
    results.push({
      taxonomyId: '__builtin_asset_class',
      taxonomyName: 'Wertpapiere vs. Cash',
      totalClassifiedValue: totalNetWorth,
      unclassifiedValue: 0,
      nodes: assetNodes,
    });
  }

  // 3. Built-in Virtual Taxonomy: Depots & Konten
  const depotNodes: AllocationNode[] = [];
  let colorIdx = 0;
  for (const p of client.portfolios) {
    const v = portfolioSecurityValues.get(p.uuid) ?? 0;
    if (v > 0.01) {
      depotNodes.push({
        id: `portfolio-${p.uuid}`,
        name: p.name,
        color: PALETTE[colorIdx++ % PALETTE.length],
        value: v,
        actualPct: totalNetWorth > 0 ? (v / totalNetWorth) * 100 : 0,
        targetPct: null,
        deltaValue: null,
        children: [],
      });
    }
  }
  for (const a of accounts) {
    if (a.balanceInBase > 0.01) {
      depotNodes.push({
        id: `account-${a.account.uuid}`,
        name: `${a.account.name} (Cash)`,
        color: PALETTE[colorIdx++ % PALETTE.length],
        value: a.balanceInBase,
        actualPct: totalNetWorth > 0 ? (a.balanceInBase / totalNetWorth) * 100 : 0,
        targetPct: null,
        deltaValue: null,
        children: [],
      });
    }
  }
  depotNodes.sort((a, b) => b.value - a.value);
  if (depotNodes.length > 0) {
    results.push({
      taxonomyId: '__builtin_depots',
      taxonomyName: 'Depots & Konten',
      totalClassifiedValue: depotNodes.reduce((s, n) => s + n.value, 0),
      unclassifiedValue: 0,
      nodes: depotNodes,
    });
  }

  // 4. Built-in Virtual Taxonomy: Top Wertpapiere
  if (holdings.length > 0) {
    const topLimit = 9;
    const top = holdings.slice(0, topLimit);
    const rest = holdings.slice(topLimit);
    const secNodes: AllocationNode[] = top.map((h, i) => ({
      id: `sec-${h.security.uuid}`,
      name: h.security.name,
      color: PALETTE[i % PALETTE.length],
      value: h.marketValue,
      actualPct: totalSec > 0 ? (h.marketValue / totalSec) * 100 : 0,
      targetPct: null,
      deltaValue: null,
      children: [],
    }));
    const restVal = rest.reduce((s, h) => s + h.marketValue, 0);
    if (restVal > 0.01) {
      secNodes.push({
        id: 'sec-others',
        name: `Sonstige (${rest.length})`,
        color: '#64748b',
        value: restVal,
        actualPct: totalSec > 0 ? (restVal / totalSec) * 100 : 0,
        targetPct: null,
        deltaValue: null,
        children: [],
      });
    }
    results.push({
      taxonomyId: '__builtin_securities',
      taxonomyName: 'Wertpapiere (Holdings)',
      totalClassifiedValue: totalSec,
      unclassifiedValue: 0,
      nodes: secNodes,
    });
  }

  return results;
}

function buildTaxonomyAllocation(
  tax: Taxonomy,
  vehicleValues: Map<string, number>,
  totalNetWorth: number
): TaxonomyAllocation {
  const byId = new Map(tax.classifications.map((c) => [c.id, c]));
  const childrenByParent = new Map<string, typeof tax.classifications>();
  let rootId: string | undefined;

  for (const c of tax.classifications) {
    if (!c.parentId || !byId.has(c.parentId)) {
      if (!rootId) rootId = c.id;
    } else {
      let arr = childrenByParent.get(c.parentId);
      if (!arr) {
        arr = [];
        childrenByParent.set(c.parentId, arr);
      }
      arr.push(c);
    }
  }

  const topLevel = rootId ? (childrenByParent.get(rootId) ?? []) : tax.classifications.filter((c) => !c.parentId);

  const computeNodeValue = (classId: string): number => {
    const c = byId.get(classId);
    if (!c) return 0;
    let sum = 0;
    for (const a of c.assignments) {
      const v = vehicleValues.get(a.investmentVehicleUuid) ?? 0;
      sum += v * a.weight;
    }
    for (const child of childrenByParent.get(classId) ?? []) {
      sum += computeNodeValue(child.id);
    }
    return sum;
  };

  const totalClassifiedValue = topLevel.reduce((s, c) => s + computeNodeValue(c.id), 0);
  const denom = totalClassifiedValue > 0 ? totalClassifiedValue : totalNetWorth;

  const buildNode = (classId: string, colorIndex: number): AllocationNode => {
    const c = byId.get(classId)!;
    const value = computeNodeValue(classId);
    const targetPct = c.weight > 0 ? c.weight * 100 : null;
    const actualPct = denom > 0 ? (value / denom) * 100 : 0;
    const deltaValue = targetPct != null ? (targetPct / 100) * denom - value : null;
    const children = (childrenByParent.get(classId) ?? [])
      .sort((a, b) => a.rank - b.rank)
      .map((child, idx) => buildNode(child.id, idx))
      .filter((n) => n.value > 0.01 || (n.targetPct != null && n.targetPct > 0));

    return {
      id: c.id,
      name: c.name,
      color: c.color && c.color.startsWith('#') ? c.color : PALETTE[colorIndex % PALETTE.length],
      value,
      actualPct,
      targetPct,
      deltaValue,
      children,
    };
  };

  const nodes = topLevel
    .sort((a, b) => a.rank - b.rank)
    .map((c, idx) => buildNode(c.id, idx))
    .filter((n) => n.value > 0.01 || (n.targetPct != null && n.targetPct > 0))
    .sort((a, b) => b.value - a.value);

  const unclassifiedValue = Math.max(0, totalNetWorth - totalClassifiedValue);

  return {
    taxonomyId: tax.id,
    taxonomyName: tax.name,
    totalClassifiedValue,
    unclassifiedValue,
    nodes,
  };
}
