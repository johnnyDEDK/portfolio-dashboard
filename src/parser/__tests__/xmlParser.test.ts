import { describe, expect, it } from 'vitest';
import { zipSync } from 'fflate';
import { parsePortfolioBinary } from '../portfolioParser';
import { buildPortfolioSnapshot } from '../../domain/engine';

const SAMPLE_XPATH_XML = `<?xml version="1.0" encoding="utf-8"?>
<client>
  <version>70</version>
  <baseCurrency>EUR</baseCurrency>
  <securities>
    <security>
      <uuid>sec-etf-1</uuid>
      <name>MSCI World ETF &amp; Co</name>
      <currencyCode>EUR</currencyCode>
      <isin>IE00B4L5Y983</isin>
      <tickerSymbol>EUNL.DE</tickerSymbol>
      <feed>PP</feed>
      <prices>
        <price t="2025-01-02" v="10000000000"/>
        <price t="2025-06-02" v="11000000000"/>
      </prices>
      <latest t="2025-06-02" v="11000000000"/>
      <isRetired>false</isRetired>
    </security>
    <security>
      <uuid>sec-btc-1</uuid>
      <name>Bitcoin</name>
      <currencyCode>EUR</currencyCode>
      <tickerSymbol>BTC</tickerSymbol>
      <feed>COINGECKO</feed>
      <property type="FEED" name="COINGECKOCOINID">bitcoin</property>
      <prices>
        <price t="2025-06-02" v="8000000000000"/>
      </prices>
      <isRetired>false</isRetired>
    </security>
  </securities>
  <watchlists>
    <watchlist>
      <name>Core</name>
      <securities>
        <security reference="../../../../securities/security"/>
      </securities>
    </watchlist>
  </watchlists>
  <accounts>
    <account>
      <uuid>acc-1</uuid>
      <name>Girokonto</name>
      <currencyCode>EUR</currencyCode>
      <transactions>
        <account-transaction>
          <uuid>tx-dep-1</uuid>
          <date>2025-01-02T09:00</date>
          <currencyCode>EUR</currencyCode>
          <amount>200000</amount>
          <shares>0</shares>
          <type>DEPOSIT</type>
        </account-transaction>
        <account-transaction>
          <uuid>tx-buy-acc-1</uuid>
          <date>2025-01-02T10:00</date>
          <currencyCode>EUR</currencyCode>
          <amount>100500</amount>
          <security reference="../../../../../securities/security"/>
          <crossEntry class="buysell">
            <portfolio>
              <uuid>port-1</uuid>
              <name>Hauptdepot</name>
              <referenceAccount reference="../../../../.."/>
              <transactions>
                <portfolio-transaction>
                  <uuid>tx-buy-port-1</uuid>
                  <date>2025-01-02T10:00</date>
                  <currencyCode>EUR</currencyCode>
                  <amount>100500</amount>
                  <security reference="../../../../../../../../../securities/security"/>
                  <crossEntry class="buysell" reference="../../../.."/>
                  <shares>1000000000</shares>
                  <units>
                    <unit type="FEE">
                      <amount currency="EUR" amount="500"/>
                    </unit>
                  </units>
                  <type>BUY</type>
                </portfolio-transaction>
              </transactions>
              <isRetired>false</isRetired>
            </portfolio>
            <portfolioTransaction reference="../portfolio/transactions/portfolio-transaction"/>
            <account reference="../../../.."/>
            <accountTransaction reference="../.."/>
          </crossEntry>
          <shares>0</shares>
          <type>BUY</type>
        </account-transaction>
        <account-transaction>
          <uuid>tx-div-1</uuid>
          <date>2025-05-15T08:00</date>
          <currencyCode>EUR</currencyCode>
          <amount>2000</amount>
          <security reference="../../../../../securities/security"/>
          <shares>1000000000</shares>
          <units>
            <unit type="TAX">
              <amount currency="EUR" amount="500"/>
            </unit>
          </units>
          <type>DIVIDENDS</type>
        </account-transaction>
        <account-transaction>
          <uuid>tx-xfer-out-1</uuid>
          <date>2025-05-20T08:00</date>
          <currencyCode>EUR</currencyCode>
          <amount>30000</amount>
          <crossEntry class="account-transfer">
            <accountFrom reference="../../../.."/>
            <transactionFrom reference="../.."/>
            <accountTo>
              <uuid>acc-2</uuid>
              <name>Tagesgeld</name>
              <currencyCode>EUR</currencyCode>
              <transactions>
                <account-transaction>
                  <uuid>tx-xfer-in-1</uuid>
                  <date>2025-05-20T08:00</date>
                  <currencyCode>EUR</currencyCode>
                  <amount>30000</amount>
                  <crossEntry class="account-transfer" reference="../../../.."/>
                  <shares>0</shares>
                  <type>TRANSFER_IN</type>
                </account-transaction>
              </transactions>
              <isRetired>false</isRetired>
            </accountTo>
            <transactionTo reference="../accountTo/transactions/account-transaction"/>
          </crossEntry>
          <shares>0</shares>
          <type>TRANSFER_OUT</type>
        </account-transaction>
      </transactions>
      <isRetired>false</isRetired>
    </account>
    <account reference="../account/transactions/account-transaction[4]/crossEntry/accountTo"/>
  </accounts>
  <portfolios>
    <portfolio reference="../../accounts/account/transactions/account-transaction[2]/crossEntry/portfolio"/>
  </portfolios>
  <taxonomies/>
  <dashboards/>
  <properties/>
</client>`;

const SAMPLE_ID_XML = `<?xml version="1.0" encoding="utf-8"?>
<client id="1">
  <version>70</version>
  <baseCurrency>EUR</baseCurrency>
  <securities id="2">
    <security id="3">
      <uuid>sec-id-1</uuid>
      <name>Allianz SE</name>
      <currencyCode>EUR</currencyCode>
      <isin>DE0008404005</isin>
      <tickerSymbol>ALV.DE</tickerSymbol>
      <prices id="4">
        <price t="2025-02-01" v="30000000000"/>
        <price t="2025-03-01" v="33000000000"/>
      </prices>
      <isRetired>false</isRetired>
    </security>
  </securities>
  <accounts id="5">
    <account id="6">
      <uuid>acc-id-1</uuid>
      <name>Cash</name>
      <currencyCode>EUR</currencyCode>
      <transactions id="7">
        <account-transaction id="8">
          <uuid>tx-id-dep</uuid>
          <date>2025-02-01T00:00</date>
          <currencyCode>EUR</currencyCode>
          <amount>100000</amount>
          <shares>0</shares>
          <type>DEPOSIT</type>
        </account-transaction>
        <account-transaction id="9">
          <uuid>tx-id-buy-acc</uuid>
          <date>2025-02-01T10:00</date>
          <currencyCode>EUR</currencyCode>
          <amount>60000</amount>
          <security reference="3"/>
          <crossEntry class="buysell" id="10">
            <portfolio id="11">
              <uuid>port-id-1</uuid>
              <name>Depot</name>
              <referenceAccount reference="6"/>
              <transactions id="12">
                <portfolio-transaction id="13">
                  <uuid>tx-id-buy-port</uuid>
                  <date>2025-02-01T10:00</date>
                  <currencyCode>EUR</currencyCode>
                  <amount>60000</amount>
                  <security reference="3"/>
                  <crossEntry class="buysell" reference="10"/>
                  <shares>200000000</shares>
                  <type>BUY</type>
                </portfolio-transaction>
              </transactions>
              <isRetired>false</isRetired>
            </portfolio>
            <portfolioTransaction reference="13"/>
            <account reference="6"/>
            <accountTransaction reference="9"/>
          </crossEntry>
          <shares>0</shares>
          <type>BUY</type>
        </account-transaction>
      </transactions>
      <isRetired>false</isRetired>
    </account>
  </accounts>
  <portfolios id="14">
    <portfolio reference="11"/>
  </portfolios>
</client>`;

describe('XML Portfolio Performance Parser', () => {
  it('parses XPath-relative PP XML with inline crossEntry definitions and calculates exact snapshot', () => {
    const bytes = new TextEncoder().encode(SAMPLE_XPATH_XML);
    const client = parsePortfolioBinary(bytes);

    expect(client.version).toBe(70);
    expect(client.baseCurrency).toBe('EUR');
    expect(client.securities.length).toBe(2);
    expect(client.securities[0].name).toBe('MSCI World ETF & Co');
    expect(client.securities[1].coinGeckoId).toBe('bitcoin');
    expect(client.accounts.length).toBe(2);
    expect(client.portfolios.length).toBe(1);
    expect(client.portfolios[0].referenceAccountUuid).toBe('acc-1');
    expect(client.watchlists[0].securityUuids).toEqual(['sec-etf-1']);

    // Deduplicated transactions: 1 DEPOSIT + 1 PURCHASE (merged buysell) + 1 DIVIDEND + 1 CASH_TRANSFER (merged transfer) = 4
    expect(client.transactions.length).toBe(4);
    const buyTx = client.transactions.find((t) => t.type === 'PURCHASE');
    expect(buyTx).toBeDefined();
    expect(buyTx!.portfolioUuid).toBe('port-1');
    expect(buyTx!.accountUuid).toBe('acc-1');
    expect(buyTx!.shares).toBeCloseTo(10, 6);
    expect(buyTx!.amount).toBeCloseTo(1005, 4);
    expect(buyTx!.units[0].type).toBe('FEE');
    expect(buyTx!.units[0].amount).toBeCloseTo(5, 4);

    // End-to-end engine check
    const snap = buildPortfolioSnapshot(client);
    const perf = snap.getPerformance('ALL');
    // Cash: +2000 deposit -1005 buy +20 dividend = 1015 total across acc-1 (715) & acc-2 (300)
    expect(perf.cashValue).toBeCloseTo(1015, 2);
    // Securities: 10 shares * 110 EUR = 1100 EUR
    expect(perf.securitiesValue).toBeCloseTo(1100, 2);
    expect(perf.totalValue).toBeCloseTo(2115, 2);
    expect(perf.dividendsTotal).toBeCloseTo(20, 2);
    expect(perf.feesTotal).toBeCloseTo(5, 2);
    expect(perf.taxesTotal).toBeCloseTo(5, 2);
  });

  it('parses ID-referenced PP XML (Save As -> XML with id attributes)', () => {
    const bytes = new TextEncoder().encode(SAMPLE_ID_XML);
    const client = parsePortfolioBinary(bytes);

    expect(client.securities.length).toBe(1);
    expect(client.accounts.length).toBe(1);
    expect(client.portfolios.length).toBe(1);
    expect(client.transactions.length).toBe(2); // DEPOSIT + merged PURCHASE

    const snap = buildPortfolioSnapshot(client);
    const perf = snap.getPerformance('ALL');
    // Cash: 1000 - 600 = 400; Securities: 2 * 330 = 660; Total = 1060
    expect(perf.cashValue).toBeCloseTo(400, 2);
    expect(perf.securitiesValue).toBeCloseTo(660, 2);
    expect(perf.totalValue).toBeCloseTo(1060, 2);
  });

  it('parses ZIP-compressed XML files automatically', () => {
    const zipped = zipSync({
      'data.xml': new TextEncoder().encode(SAMPLE_ID_XML),
    });
    const client = parsePortfolioBinary(zipped);
    expect(client.securities[0].isin).toBe('DE0008404005');
    expect(client.transactions.length).toBe(2);
  });
});
