import type {
  Account,
  HistoricalPrice,
  Portfolio,
  PortfolioClient,
  PPDashboard,
  PPDashboardColumn,
  PPDashboardWidget,
  Security,
  Taxonomy,
  TaxonomyAssignment,
  TaxonomyClassification,
  Transaction,
  TransactionType,
  TransactionUnit,
  TransactionUnitType,
  Watchlist,
} from '../domain/types';

export interface XmlNode {
  tag: string;
  attrs: Record<string, string>;
  text: string;
  children: XmlNode[];
  parent: XmlNode | null;
}

const AMOUNT_SCALE = 100;
const WEIGHT_SCALE = 10_000;

function decodeXmlEntities(s: string): string {
  if (!s.includes('&')) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (m, code: string) => {
    switch (code) {
      case 'amp':
        return '&';
      case 'lt':
        return '<';
      case 'gt':
        return '>';
      case 'quot':
        return '"';
      case 'apos':
        return "'";
      default:
        if (code.startsWith('#x') || code.startsWith('#X')) {
          const cp = parseInt(code.slice(2), 16);
          return Number.isFinite(cp) ? String.fromCodePoint(cp) : m;
        }
        if (code.startsWith('#')) {
          const cp = parseInt(code.slice(1), 10);
          return Number.isFinite(cp) ? String.fromCodePoint(cp) : m;
        }
        return m;
    }
  });
}

/**
 * Fast, zero-dependency XML tree parser designed for large Portfolio Performance `.xml` files.
 * Works identically in browsers, Web Workers, and Node/Vitest, and tracks `id="..."` attributes
 * for XStream ID_REFERENCES as well as parent/children pointers for XStream XPATH_RELATIVE_REFERENCES.
 */
export function parseXmlTree(xml: string): { root: XmlNode; idMap: Map<string, XmlNode> } {
  const input = xml.charCodeAt(0) === 0xfeff ? xml.slice(1) : xml;
  const len = input.length;
  const idMap = new Map<string, XmlNode>();
  const stack: XmlNode[] = [];
  let root: XmlNode | null = null;
  let i = 0;

  while (i < len) {
    const lt = input.indexOf('<', i);
    if (lt === -1) break;

    if (lt > i && stack.length > 0) {
      const chunk = input.slice(i, lt);
      if (chunk.trim().length > 0 || stack[stack.length - 1].text.length > 0) {
        stack[stack.length - 1].text += decodeXmlEntities(chunk);
      }
    }

    if (lt + 1 >= len) break;
    const next = input.charCodeAt(lt + 1);

    // Processing instruction <? ... ?>
    if (next === 0x3f /* ? */) {
      const end = input.indexOf('?>', lt + 2);
      if (end === -1) break;
      i = end + 2;
      continue;
    }

    // Comment <!-- ... --> or CDATA <![CDATA[ ... ]]> or <!DOCTYPE ...>
    if (next === 0x21 /* ! */) {
      if (input.startsWith('<!--', lt)) {
        const end = input.indexOf('-->', lt + 4);
        if (end === -1) break;
        i = end + 3;
        continue;
      }
      if (input.startsWith('<![CDATA[', lt)) {
        const end = input.indexOf(']]>', lt + 9);
        if (end === -1) break;
        if (stack.length > 0) {
          stack[stack.length - 1].text += input.slice(lt + 9, end);
        }
        i = end + 3;
        continue;
      }
      const end = input.indexOf('>', lt + 2);
      if (end === -1) break;
      i = end + 1;
      continue;
    }

    // Closing tag </tag>
    if (next === 0x2f /* / */) {
      const gt = input.indexOf('>', lt + 2);
      if (gt === -1) break;
      if (stack.length > 0) {
        stack.pop();
      }
      i = gt + 1;
      continue;
    }

    // Opening or self-closing tag <tag ...>
    let pos = lt + 1;
    while (pos < len) {
      const ch = input.charCodeAt(pos);
      if (ch === 0x20 || ch === 0x09 || ch === 0x0a || ch === 0x0d || ch === 0x2f || ch === 0x3e) {
        break;
      }
      pos++;
    }
    const tag = input.slice(lt + 1, pos);
    const attrs: Record<string, string> = {};
    let selfClosing = false;

    while (pos < len) {
      // skip whitespace
      while (pos < len) {
        const ch = input.charCodeAt(pos);
        if (ch === 0x20 || ch === 0x09 || ch === 0x0a || ch === 0x0d) pos++;
        else break;
      }
      if (pos >= len) break;
      const ch = input.charCodeAt(pos);
      if (ch === 0x3e /* > */) {
        pos++;
        break;
      }
      if (ch === 0x2f /* / */ && input.charCodeAt(pos + 1) === 0x3e /* > */) {
        selfClosing = true;
        pos += 2;
        break;
      }

      // Attribute name
      const nameStart = pos;
      while (pos < len) {
        const c = input.charCodeAt(pos);
        if (c === 0x3d /* = */ || c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d || c === 0x3e || c === 0x2f) {
          break;
        }
        pos++;
      }
      const attrName = input.slice(nameStart, pos);

      // skip whitespace around '='
      while (pos < len) {
        const c = input.charCodeAt(pos);
        if (c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d) pos++;
        else break;
      }

      let attrVal = '';
      if (pos < len && input.charCodeAt(pos) === 0x3d /* = */) {
        pos++;
        while (pos < len) {
          const c = input.charCodeAt(pos);
          if (c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d) pos++;
          else break;
        }
        if (pos < len) {
          const quote = input.charCodeAt(pos);
          if (quote === 0x22 /* " */ || quote === 0x27 /* ' */) {
            pos++;
            const valStart = pos;
            const endQuote = input.indexOf(quote === 0x22 ? '"' : "'", pos);
            if (endQuote === -1) break;
            attrVal = decodeXmlEntities(input.slice(valStart, endQuote));
            pos = endQuote + 1;
          } else {
            const valStart = pos;
            while (pos < len) {
              const c = input.charCodeAt(pos);
              if (c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d || c === 0x3e) break;
              pos++;
            }
            attrVal = decodeXmlEntities(input.slice(valStart, pos));
          }
        }
      }

      if (attrName) {
        attrs[attrName] = attrVal;
      }
    }

    const parent = stack.length > 0 ? stack[stack.length - 1] : null;
    const node: XmlNode = { tag, attrs, text: '', children: [], parent };
    if (attrs.id) {
      idMap.set(attrs.id, node);
    }
    if (parent) {
      parent.children.push(node);
    } else if (!root) {
      root = node;
    }

    if (!selfClosing) {
      stack.push(node);
    }

    i = pos;
  }

  if (!root) {
    throw new Error('Ungültige XML-Datei: kein Wurzelelement gefunden.');
  }

  return { root, idMap };
}

/**
 * Resolves XStream `reference="..."` attributes — supports BOTH:
 *  - `XStream.ID_REFERENCES` (numeric `id="42"` / `reference="42"`)
 *  - `XStream.XPATH_RELATIVE_REFERENCES` (e.g. `../../../../../securities/security[3]`, `..`, `/client/...`)
 */
function resolveRef(
  node: XmlNode | undefined | null,
  idMap: Map<string, XmlNode>,
  root: XmlNode
): XmlNode | null {
  if (!node) return null;
  let cur: XmlNode | null = node;
  let hops = 0;

  while (cur && cur.attrs.reference && hops < 12) {
    hops++;
    const ref = cur.attrs.reference.trim();
    if (!ref) break;

    if (/^\d+$/.test(ref) && idMap.has(ref)) {
      cur = idMap.get(ref) ?? null;
      continue;
    }

    let cursor: XmlNode | null = cur;
    let segments: string[];
    if (ref.startsWith('/')) {
      cursor = root;
      segments = ref.slice(1).split('/');
      if (segments[0] === root.tag) {
        segments = segments.slice(1);
      }
    } else {
      segments = ref.split('/');
    }

    for (const seg of segments) {
      if (!cursor) break;
      if (!seg || seg === '.') continue;
      if (seg === '..') {
        cursor = cursor.parent;
        continue;
      }

      const bracket = seg.indexOf('[');
      let tagName = seg;
      let idx = 1; // 1-based XPath index
      if (bracket !== -1 && seg.endsWith(']')) {
        tagName = seg.slice(0, bracket);
        idx = parseInt(seg.slice(bracket + 1, -1), 10) || 1;
      }

      let found: XmlNode | null = null;
      let count = 0;
      for (const ch of cursor.children) {
        if (ch.tag === tagName) {
          count++;
          if (count === idx) {
            found = ch;
            break;
          }
        }
      }
      cursor = found;
    }

    cur = cursor;
  }

  return cur;
}

function getChild(node: XmlNode | null | undefined, tag: string): XmlNode | undefined {
  if (!node) return undefined;
  return node.children.find((c) => c.tag === tag);
}

function getChildText(node: XmlNode | null | undefined, tag: string): string | undefined {
  const ch = getChild(node, tag);
  if (!ch) return undefined;
  const trimmed = ch.text.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function getChildNum(node: XmlNode | null | undefined, tag: string): number {
  const t = getChildText(node, tag);
  if (t == null) return 0;
  const n = Number(t);
  return Number.isFinite(n) ? n : 0;
}

function isoDateToEpochDay(iso: string): number {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

function parseXmlDate(raw?: string): { date: string; timestamp: number } {
  if (!raw) return { date: '1970-01-01', timestamp: 0 };
  const s = raw.trim();
  const date = s.slice(0, 10);
  if (s.length === 10) {
    const ts = Date.parse(`${date}T00:00:00Z`);
    return { date, timestamp: Number.isFinite(ts) ? ts : 0 };
  }
  const hasTz = /[zZ]|[+-]\d{2}:?\d{2}$/.test(s);
  const ts = Date.parse(hasTz ? s : `${s}Z`);
  return { date, timestamp: Number.isFinite(ts) ? ts : Date.parse(`${date}T00:00:00Z`) || 0 };
}

function parseTransactionUnits(txNode: XmlNode, fallbackCurrency: string): TransactionUnit[] {
  const unitsParent = getChild(txNode, 'units');
  if (!unitsParent) return [];

  const units: TransactionUnit[] = [];
  for (const u of unitsParent.children) {
    if (u.tag !== 'unit') continue;
    const rawType = (u.attrs.type || '').toUpperCase();
    let type: TransactionUnitType = 'GROSS_VALUE';
    if (rawType === 'TAX') type = 'TAX';
    else if (rawType === 'FEE') type = 'FEE';

    const amountEl = getChild(u, 'amount');
    const amountRaw = Number(amountEl?.attrs.amount ?? 0);
    const currencyCode = amountEl?.attrs.currency || fallbackCurrency;

    const forexEl = getChild(u, 'forex');
    const fxAmount =
      forexEl && forexEl.attrs.amount != null
        ? Number(forexEl.attrs.amount) / AMOUNT_SCALE
        : undefined;
    const fxCurrencyCode = forexEl?.attrs.currency || undefined;

    const rateText = getChildText(u, 'exchangeRate');
    const fxRateToBase = rateText != null && Number.isFinite(Number(rateText)) ? Number(rateText) : undefined;

    units.push({
      type,
      amount: (Number.isFinite(amountRaw) ? amountRaw : 0) / AMOUNT_SCALE,
      currencyCode,
      fxAmount: fxAmount != null && Number.isFinite(fxAmount) ? fxAmount : undefined,
      fxCurrencyCode,
      fxRateToBase,
    });
  }
  return units;
}

function mapPortfolioTxType(raw?: string): TransactionType | null {
  switch ((raw || '').toUpperCase()) {
    case 'BUY':
      return 'PURCHASE';
    case 'SELL':
      return 'SALE';
    case 'DELIVERY_INBOUND':
      return 'INBOUND_DELIVERY';
    case 'DELIVERY_OUTBOUND':
      return 'OUTBOUND_DELIVERY';
    case 'TRANSFER_OUT':
    case 'TRANSFER_IN':
      return 'SECURITY_TRANSFER';
    default:
      return null;
  }
}

function mapAccountTxType(raw?: string): TransactionType | null {
  switch ((raw || '').toUpperCase()) {
    case 'DEPOSIT':
      return 'DEPOSIT';
    case 'REMOVAL':
      return 'REMOVAL';
    case 'DIVIDENDS':
    case 'DIVIDEND':
      return 'DIVIDEND';
    case 'INTEREST':
      return 'INTEREST';
    case 'INTEREST_CHARGE':
      return 'INTEREST_CHARGE';
    case 'TAXES':
    case 'TAX':
      return 'TAX';
    case 'TAX_REFUND':
      return 'TAX_REFUND';
    case 'FEES':
    case 'FEE':
      return 'FEE';
    case 'FEES_REFUND':
    case 'FEE_REFUND':
      return 'FEE_REFUND';
    case 'TRANSFER_OUT':
    case 'TRANSFER_IN':
      return 'CASH_TRANSFER';
    case 'BUY':
      return 'PURCHASE';
    case 'SELL':
      return 'SALE';
    default:
      return null;
  }
}

/**
 * Parses a Portfolio Performance XML file (`.xml`, both XPath-relative and ID-based XStream formats)
 * into the exact same `PortfolioClient` structure as the binary Protobuf parser.
 */
export function parsePortfolioXml(xmlText: string): PortfolioClient {
  const { root, idMap } = parseXmlTree(xmlText);
  if (root.tag !== 'client') {
    throw new Error(
      `Ungültiges Portfolio-Performance-XML: Wurzelelement ist <${root.tag}> statt <client>.`
    );
  }

  const version = getChildNum(root, 'version') || 70;
  const baseCurrency = getChildText(root, 'baseCurrency') || 'EUR';

  // Exact historical precision scaling from PP ClientFactory.java
  const shareScale = version >= 49 ? 100_000_000 : version >= 26 ? 1_000_000 : 100_000;
  const quoteScale = version >= 49 ? 100_000_000 : version >= 30 ? 10_000 : 100;

  // Deterministic UUID lookup for any entity/tx node (even legacy <v50 files lacking <uuid>)
  const nodeUuidMap = new WeakMap<XmlNode, string>();
  let syntheticCounter = 1;
  const getNodeUuid = (node: XmlNode | null, prefix: string): string => {
    if (!node) return '';
    const existing = nodeUuidMap.get(node);
    if (existing) return existing;
    const fromXml = getChildText(node, 'uuid');
    const uuid = fromXml || `${prefix}-${syntheticCounter++}`;
    nodeUuidMap.set(node, uuid);
    return uuid;
  };

  // --- 1. Securities ---
  const securities: Security[] = [];
  const seenSecNodes = new Set<XmlNode>();
  const securitiesEl = getChild(root, 'securities');

  const registerSecurityNode = (secNode: XmlNode | null): Security | null => {
    if (!secNode) return null;
    if (seenSecNodes.has(secNode)) return null;
    seenSecNodes.add(secNode);

    const uuid = getNodeUuid(secNode, 'sec');
    const pricesEl = getChild(secNode, 'prices');
    const prices: HistoricalPrice[] = [];

    if (pricesEl) {
      for (const p of pricesEl.children) {
        if (p.tag !== 'price') continue;
        const dateStr = p.attrs.t;
        const valRaw = Number(p.attrs.v);
        if (!dateStr || !Number.isFinite(valRaw) || valRaw <= 0) continue;
        const epochDay = isoDateToEpochDay(dateStr);
        prices.push({
          epochDay,
          date: dateStr.slice(0, 10),
          close: valRaw / quoteScale,
        });
      }
      prices.sort((a, b) => a.epochDay - b.epochDay);
    }

    let latest: HistoricalPrice | undefined;
    const lastHist = prices.length > 0 ? prices[prices.length - 1] : undefined;
    const latestEl = getChild(secNode, 'latest');
    if (latestEl) {
      const dateStr = latestEl.attrs.t;
      const valRaw = Number(latestEl.attrs.v);
      if (dateStr && Number.isFinite(valRaw) && valRaw > 0) {
        const latestQuote: HistoricalPrice = {
          epochDay: isoDateToEpochDay(dateStr),
          date: dateStr.slice(0, 10),
          close: valRaw / quoteScale,
        };
        latest = !lastHist || latestQuote.epochDay >= lastHist.epochDay ? latestQuote : lastHist;
      } else if (lastHist) {
        latest = lastHist;
      }
    } else if (lastHist) {
      latest = lastHist;
    }

    let coinGeckoId: string | undefined;
    for (const ch of secNode.children) {
      if (ch.tag === 'property') {
        const propType = (ch.attrs.type || '').toUpperCase();
        const propName = (ch.attrs.name || '').toUpperCase();
        if (propType === 'FEED' && propName === 'COINGECKOCOINID' && ch.text.trim()) {
          coinGeckoId = ch.text.trim();
        }
      }
    }

    const sec: Security = {
      uuid,
      name: getChildText(secNode, 'name') || 'Unbenannt',
      currencyCode: getChildText(secNode, 'currencyCode') || baseCurrency,
      targetCurrencyCode: getChildText(secNode, 'targetCurrencyCode'),
      isin: getChildText(secNode, 'isin'),
      tickerSymbol: getChildText(secNode, 'tickerSymbol'),
      wkn: getChildText(secNode, 'wkn'),
      feed: getChildText(secNode, 'feed'),
      coinGeckoId,
      note: getChildText(secNode, 'note'),
      isRetired: getChildText(secNode, 'isRetired') === 'true',
      prices,
      latest,
    };
    securities.push(sec);
    return sec;
  };

  if (securitiesEl) {
    for (const ch of securitiesEl.children) {
      if (ch.tag !== 'security') continue;
      registerSecurityNode(resolveRef(ch, idMap, root));
    }
  }

  // --- 2. Accounts ---
  const accounts: Account[] = [];
  const accountNodes: XmlNode[] = [];
  const seenAccountNodes = new Set<XmlNode>();
  const accountsEl = getChild(root, 'accounts');
  if (accountsEl) {
    for (const ch of accountsEl.children) {
      if (ch.tag !== 'account') continue;
      const accNode = resolveRef(ch, idMap, root);
      if (!accNode || seenAccountNodes.has(accNode)) continue;
      seenAccountNodes.add(accNode);
      accountNodes.push(accNode);
      accounts.push({
        uuid: getNodeUuid(accNode, 'acc'),
        name: getChildText(accNode, 'name') || 'Konto',
        currencyCode: getChildText(accNode, 'currencyCode') || baseCurrency,
        note: getChildText(accNode, 'note'),
        isRetired: getChildText(accNode, 'isRetired') === 'true',
      });
    }
  }

  // --- 3. Portfolios ---
  const portfolios: Portfolio[] = [];
  const portfolioNodes: XmlNode[] = [];
  const seenPortfolioNodes = new Set<XmlNode>();
  const portfoliosEl = getChild(root, 'portfolios');
  if (portfoliosEl) {
    for (const ch of portfoliosEl.children) {
      if (ch.tag !== 'portfolio') continue;
      const portNode = resolveRef(ch, idMap, root);
      if (!portNode || seenPortfolioNodes.has(portNode)) continue;
      seenPortfolioNodes.add(portNode);
      portfolioNodes.push(portNode);

      const refAccNode = resolveRef(getChild(portNode, 'referenceAccount'), idMap, root);
      portfolios.push({
        uuid: getNodeUuid(portNode, 'port'),
        name: getChildText(portNode, 'name') || 'Depot',
        note: getChildText(portNode, 'note'),
        isRetired: getChildText(portNode, 'isRetired') === 'true',
        referenceAccountUuid: refAccNode ? getNodeUuid(refAccNode, 'acc') : undefined,
      });
    }
  }

  // --- 4. Transactions (with XStream crossEntry deduplication into canonical PP single-entry model) ---
  const transactions: Transaction[] = [];
  const seenCrossEntries = new Set<XmlNode>();
  const seenTxNodes = new Set<XmlNode>();

  const processCrossEntry = (ceNode: XmlNode): boolean => {
    if (seenCrossEntries.has(ceNode)) return true;
    seenCrossEntries.add(ceNode);

    const cls = (ceNode.attrs.class || '').toLowerCase();

    if (cls === 'buysell') {
      const portNode = resolveRef(getChild(ceNode, 'portfolio'), idMap, root);
      const portTx = resolveRef(getChild(ceNode, 'portfolioTransaction'), idMap, root);
      const accNode = resolveRef(getChild(ceNode, 'account'), idMap, root);
      const accTx = resolveRef(getChild(ceNode, 'accountTransaction'), idMap, root);

      if (portTx) seenTxNodes.add(portTx);
      if (accTx) seenTxNodes.add(accTx);
      if (!portTx) return true;

      const txType = mapPortfolioTxType(getChildText(portTx, 'type')) ?? 'PURCHASE';
      const { date, timestamp } = parseXmlDate(getChildText(portTx, 'date'));
      const currencyCode = getChildText(portTx, 'currencyCode') || baseCurrency;
      const secNode = resolveRef(getChild(portTx, 'security'), idMap, root);
      if (secNode && !seenSecNodes.has(secNode)) registerSecurityNode(secNode);

      transactions.push({
        uuid: getNodeUuid(portTx, 'tx'),
        type: txType,
        portfolioUuid: portNode ? getNodeUuid(portNode, 'port') : undefined,
        accountUuid: accNode ? getNodeUuid(accNode, 'acc') : undefined,
        otherUuid: accTx ? getNodeUuid(accTx, 'tx') : undefined,
        date,
        timestamp,
        currencyCode,
        amount: getChildNum(portTx, 'amount') / AMOUNT_SCALE,
        shares: getChildNum(portTx, 'shares') / shareScale,
        note: getChildText(portTx, 'note') || getChildText(accTx, 'note'),
        securityUuid: secNode ? getNodeUuid(secNode, 'sec') : undefined,
        units: parseTransactionUnits(portTx, currencyCode),
        source: getChildText(portTx, 'source'),
      });
      return true;
    }

    if (cls === 'account-transfer') {
      const accFrom = resolveRef(getChild(ceNode, 'accountFrom'), idMap, root);
      const txFrom = resolveRef(getChild(ceNode, 'transactionFrom'), idMap, root);
      const accTo = resolveRef(getChild(ceNode, 'accountTo'), idMap, root);
      const txTo = resolveRef(getChild(ceNode, 'transactionTo'), idMap, root);

      if (txFrom) seenTxNodes.add(txFrom);
      if (txTo) seenTxNodes.add(txTo);
      if (!txFrom) return true;

      const { date, timestamp } = parseXmlDate(getChildText(txFrom, 'date'));
      const fromCcy = getChildText(txFrom, 'currencyCode') || baseCurrency;
      const fromAmount = getChildNum(txFrom, 'amount') / AMOUNT_SCALE;
      const units = parseTransactionUnits(txFrom, fromCcy);

      // For cross-currency cash transfers, ensure GROSS_VALUE unit carries target fxAmount
      if (txTo) {
        const toCcy = getChildText(txTo, 'currencyCode') || fromCcy;
        const toAmount = getChildNum(txTo, 'amount') / AMOUNT_SCALE;
        if (toCcy !== fromCcy && !units.some((u) => u.type === 'GROSS_VALUE' && u.fxAmount != null)) {
          units.push({
            type: 'GROSS_VALUE',
            amount: fromAmount,
            currencyCode: fromCcy,
            fxAmount: toAmount,
            fxCurrencyCode: toCcy,
          });
        }
      }

      transactions.push({
        uuid: getNodeUuid(txFrom, 'tx'),
        type: 'CASH_TRANSFER',
        accountUuid: accFrom ? getNodeUuid(accFrom, 'acc') : undefined,
        otherAccountUuid: accTo ? getNodeUuid(accTo, 'acc') : undefined,
        otherUuid: txTo ? getNodeUuid(txTo, 'tx') : undefined,
        date,
        timestamp,
        currencyCode: fromCcy,
        amount: fromAmount,
        shares: 0,
        note: getChildText(txFrom, 'note'),
        units,
        source: getChildText(txFrom, 'source'),
      });
      return true;
    }

    if (cls === 'portfolio-transfer') {
      const portFrom = resolveRef(getChild(ceNode, 'portfolioFrom'), idMap, root);
      const txFrom = resolveRef(getChild(ceNode, 'transactionFrom'), idMap, root);
      const portTo = resolveRef(getChild(ceNode, 'portfolioTo'), idMap, root);
      const txTo = resolveRef(getChild(ceNode, 'transactionTo'), idMap, root);

      if (txFrom) seenTxNodes.add(txFrom);
      if (txTo) seenTxNodes.add(txTo);
      if (!txFrom) return true;

      const { date, timestamp } = parseXmlDate(getChildText(txFrom, 'date'));
      const currencyCode = getChildText(txFrom, 'currencyCode') || baseCurrency;
      const secNode = resolveRef(getChild(txFrom, 'security'), idMap, root);
      if (secNode && !seenSecNodes.has(secNode)) registerSecurityNode(secNode);

      transactions.push({
        uuid: getNodeUuid(txFrom, 'tx'),
        type: 'SECURITY_TRANSFER',
        portfolioUuid: portFrom ? getNodeUuid(portFrom, 'port') : undefined,
        otherPortfolioUuid: portTo ? getNodeUuid(portTo, 'port') : undefined,
        otherUuid: txTo ? getNodeUuid(txTo, 'tx') : undefined,
        date,
        timestamp,
        currencyCode,
        amount: getChildNum(txFrom, 'amount') / AMOUNT_SCALE,
        shares: getChildNum(txFrom, 'shares') / shareScale,
        note: getChildText(txFrom, 'note'),
        securityUuid: secNode ? getNodeUuid(secNode, 'sec') : undefined,
        units: parseTransactionUnits(txFrom, currencyCode),
        source: getChildText(txFrom, 'source'),
      });
      return true;
    }

    return false;
  };

  // Walk portfolio transactions first
  for (const portNode of portfolioNodes) {
    const portUuid = getNodeUuid(portNode, 'port');
    const txList = getChild(portNode, 'transactions');
    if (!txList) continue;

    for (const rawTx of txList.children) {
      if (rawTx.tag !== 'portfolio-transaction') continue;
      const txNode = resolveRef(rawTx, idMap, root);
      if (!txNode) continue;

      const ceNode = resolveRef(getChild(txNode, 'crossEntry'), idMap, root);
      if (ceNode && processCrossEntry(ceNode)) continue;
      if (seenTxNodes.has(txNode)) continue;
      seenTxNodes.add(txNode);

      const txType = mapPortfolioTxType(getChildText(txNode, 'type'));
      if (!txType) continue;

      const { date, timestamp } = parseXmlDate(getChildText(txNode, 'date'));
      const currencyCode = getChildText(txNode, 'currencyCode') || baseCurrency;
      const secNode = resolveRef(getChild(txNode, 'security'), idMap, root);
      if (secNode && !seenSecNodes.has(secNode)) registerSecurityNode(secNode);

      transactions.push({
        uuid: getNodeUuid(txNode, 'tx'),
        type: txType,
        portfolioUuid: portUuid,
        date,
        timestamp,
        currencyCode,
        amount: getChildNum(txNode, 'amount') / AMOUNT_SCALE,
        shares: getChildNum(txNode, 'shares') / shareScale,
        note: getChildText(txNode, 'note'),
        securityUuid: secNode ? getNodeUuid(secNode, 'sec') : undefined,
        units: parseTransactionUnits(txNode, currencyCode),
        source: getChildText(txNode, 'source'),
      });
    }
  }

  // Walk account transactions
  for (const accNode of accountNodes) {
    const accUuid = getNodeUuid(accNode, 'acc');
    const txList = getChild(accNode, 'transactions');
    if (!txList) continue;

    for (const rawTx of txList.children) {
      if (rawTx.tag !== 'account-transaction') continue;
      const txNode = resolveRef(rawTx, idMap, root);
      if (!txNode) continue;

      const ceNode = resolveRef(getChild(txNode, 'crossEntry'), idMap, root);
      if (ceNode && processCrossEntry(ceNode)) continue;
      if (seenTxNodes.has(txNode)) continue;
      seenTxNodes.add(txNode);

      const txType = mapAccountTxType(getChildText(txNode, 'type'));
      if (!txType) continue;

      const { date, timestamp } = parseXmlDate(getChildText(txNode, 'date'));
      const currencyCode = getChildText(txNode, 'currencyCode') || baseCurrency;
      const secNode = resolveRef(getChild(txNode, 'security'), idMap, root);
      if (secNode && !seenSecNodes.has(secNode)) registerSecurityNode(secNode);

      transactions.push({
        uuid: getNodeUuid(txNode, 'tx'),
        type: txType,
        accountUuid: accUuid,
        date,
        timestamp,
        currencyCode,
        amount: getChildNum(txNode, 'amount') / AMOUNT_SCALE,
        shares: getChildNum(txNode, 'shares') / shareScale,
        note: getChildText(txNode, 'note'),
        securityUuid: secNode ? getNodeUuid(secNode, 'sec') : undefined,
        units: parseTransactionUnits(txNode, currencyCode),
        source: getChildText(txNode, 'source'),
      });
    }
  }

  // --- 5. Watchlists ---
  const watchlists: Watchlist[] = [];
  const watchlistsEl = getChild(root, 'watchlists');
  if (watchlistsEl) {
    for (const wl of watchlistsEl.children) {
      if (wl.tag !== 'watchlist') continue;
      const wlNode = resolveRef(wl, idMap, root);
      if (!wlNode) continue;
      const secUuids: string[] = [];
      const secsEl = getChild(wlNode, 'securities');
      if (secsEl) {
        for (const s of secsEl.children) {
          if (s.tag !== 'security') continue;
          const resolved = resolveRef(s, idMap, root);
          if (resolved) secUuids.push(getNodeUuid(resolved, 'sec'));
        }
      }
      watchlists.push({
        name: getChildText(wlNode, 'name') || 'Watchlist',
        securityUuids: secUuids,
      });
    }
  }

  // --- 6. Taxonomies ---
  const taxonomies: Taxonomy[] = [];
  const taxonomiesEl = getChild(root, 'taxonomies');
  if (taxonomiesEl) {
    for (const t of taxonomiesEl.children) {
      if (t.tag !== 'taxonomy') continue;
      const taxNode = resolveRef(t, idMap, root);
      if (!taxNode) continue;

      const classifications: TaxonomyClassification[] = [];
      const walkClass = (node: XmlNode, parentId?: string) => {
        const resolved = resolveRef(node, idMap, root);
        if (!resolved) return;
        const id = getChildText(resolved, 'id') || getNodeUuid(resolved, 'cls');
        const assignments: TaxonomyAssignment[] = [];
        const assignsEl = getChild(resolved, 'assignments');
        if (assignsEl) {
          for (const a of assignsEl.children) {
            if (a.tag !== 'assignment') continue;
            const vehicle = resolveRef(getChild(a, 'investmentVehicle'), idMap, root);
            if (!vehicle) continue;
            assignments.push({
              investmentVehicleUuid: getNodeUuid(vehicle, 'veh'),
              weight: getChildNum(a, 'weight') / WEIGHT_SCALE,
              rank: getChildNum(a, 'rank'),
            });
          }
        }
        classifications.push({
          id,
          parentId,
          name: getChildText(resolved, 'name') || '',
          note: getChildText(resolved, 'note'),
          color: getChildText(resolved, 'color') || '#6366f1',
          weight: getChildNum(resolved, 'weight') / WEIGHT_SCALE,
          rank: getChildNum(resolved, 'rank'),
          assignments,
        });

        const childrenEl = getChild(resolved, 'children');
        if (childrenEl) {
          for (const ch of childrenEl.children) {
            if (ch.tag === 'classification') walkClass(ch, id);
          }
        }
      };

      const rootClass = getChild(taxNode, 'root');
      if (rootClass) walkClass(rootClass, undefined);

      const dimensionsEl = getChild(taxNode, 'dimensions');
      const dimensions: string[] = [];
      if (dimensionsEl) {
        for (const ch of dimensionsEl.children) {
          if (ch.tag === 'string' && ch.text.trim()) {
            dimensions.push(ch.text.trim());
          }
        }
      }

      taxonomies.push({
        id: getChildText(taxNode, 'id') || getNodeUuid(taxNode, 'tax'),
        name: getChildText(taxNode, 'name') || 'Taxonomie',
        dimensions,
        classifications,
      });
    }
  }

  // --- 7. Dashboards ---
  const dashboards: PPDashboard[] = [];
  const dashboardsEl = getChild(root, 'dashboards');
  if (dashboardsEl) {
    for (const d of dashboardsEl.children) {
      if (d.tag !== 'dashboard') continue;
      const columns: PPDashboardColumn[] = [];
      const colsEl = getChild(d, 'columns');
      if (colsEl) {
        for (const col of colsEl.children) {
          if (col.tag !== 'column') continue;
          const widgets: PPDashboardWidget[] = [];
          const widgetsEl = getChild(col, 'widgets');
          if (widgetsEl) {
            for (const w of widgetsEl.children) {
              if (w.tag !== 'widget') continue;
              const configuration: Record<string, string> = {};
              const cfgEl = getChild(w, 'configuration');
              if (cfgEl) {
                for (const entry of cfgEl.children) {
                  if (entry.tag !== 'entry') continue;
                  const strings = entry.children.filter((c) => c.tag === 'string');
                  if (strings.length >= 2) {
                    configuration[strings[0].text] = strings[1].text;
                  }
                }
              }
              widgets.push({
                type: w.attrs.type || '',
                label: getChildText(w, 'label') || '',
                configuration,
              });
            }
          }
          columns.push({
            weight: getChildNum(col, 'weight') || 1,
            widgets,
          });
        }
      }
      dashboards.push({
        id: d.attrs.id || getChildText(d, 'id') || `dash-${dashboards.length + 1}`,
        name: d.attrs.name || getChildText(d, 'name') || 'Dashboard',
        columns,
      });
    }
  }

  // --- 8. Properties ---
  const properties: Record<string, string> = {};
  const propsEl = getChild(root, 'properties');
  if (propsEl) {
    for (const entry of propsEl.children) {
      if (entry.tag !== 'entry') continue;
      const strings = entry.children.filter((c) => c.tag === 'string');
      if (strings.length >= 2) {
        properties[strings[0].text] = strings[1].text;
      }
    }
  }

  return {
    version,
    baseCurrency,
    securities,
    accounts,
    portfolios,
    transactions,
    taxonomies,
    watchlists,
    dashboards,
    properties,
  };
}
