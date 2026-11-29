import protobuf from 'protobufjs';

/**
 * Protobuf reflection schema matching Portfolio Performance's official `proto/client.proto`.
 * Using static JSON descriptors avoids `eval`/CSP issues and works in both browser and Node/Vitest.
 */
const CLIENT_PROTO_JSON = {
  nested: {
    google: {
      nested: {
        protobuf: {
          nested: {
            Timestamp: {
              fields: {
                seconds: { type: 'int64', id: 1 },
                nanos: { type: 'int32', id: 2 },
              },
            },
            NullValue: {
              values: {
                NULL_VALUE: 0,
              },
            },
            Any: {
              fields: {
                type_url: { type: 'string', id: 1 },
                value: { type: 'bytes', id: 2 },
              },
            },
          },
        },
      },
    },
    name: {
      nested: {
        abuchen: {
          nested: {
            portfolio: {
              nested: {
                PDecimalValue: {
                  fields: {
                    scale: { type: 'uint32', id: 1 },
                    precision: { type: 'uint32', id: 2 },
                    value: { type: 'bytes', id: 3 },
                  },
                },
                PLocalDateTime: {
                  fields: {
                    epochDay: { type: 'int64', id: 1 },
                    secondOfDay: { type: 'int32', id: 2 },
                  },
                },
                PAnyValue: {
                  oneofs: {
                    kind: {
                      oneof: ['null', 'string', 'int32', 'int64', 'double', 'bool', 'map'],
                    },
                  },
                  fields: {
                    null: { type: 'google.protobuf.NullValue', id: 1 },
                    string: { type: 'string', id: 2 },
                    int32: { type: 'int32', id: 3 },
                    int64: { type: 'int64', id: 4 },
                    double: { type: 'double', id: 5 },
                    bool: { type: 'bool', id: 6 },
                    map: { type: 'PMap', id: 7 },
                  },
                },
                PKeyValue: {
                  fields: {
                    key: { type: 'string', id: 1 },
                    value: { type: 'PAnyValue', id: 2 },
                  },
                },
                PMap: {
                  fields: {
                    entries: { rule: 'repeated', type: 'PKeyValue', id: 1 },
                  },
                },
                PHistoricalPrice: {
                  fields: {
                    date: { type: 'int64', id: 1 },
                    close: { type: 'int64', id: 2 },
                  },
                },
                PFullHistoricalPrice: {
                  fields: {
                    date: { type: 'int64', id: 1 },
                    close: { type: 'int64', id: 2 },
                    high: { type: 'int64', id: 3 },
                    low: { type: 'int64', id: 4 },
                    volume: { type: 'int64', id: 5 },
                  },
                },
                PSecurityEvent: {
                  nested: {
                    Type: {
                      values: {
                        STOCK_SPLIT: 0,
                        NOTE: 1,
                        DIVIDEND_PAYMENT: 2,
                      },
                    },
                  },
                  fields: {
                    type: { type: 'Type', id: 1 },
                    date: { type: 'int64', id: 2 },
                    details: { type: 'string', id: 3 },
                    data: { rule: 'repeated', type: 'PAnyValue', id: 4 },
                    source: { type: 'string', id: 5 },
                  },
                },
                PSecurity: {
                  fields: {
                    uuid: { type: 'string', id: 1 },
                    onlineId: { type: 'string', id: 2 },
                    name: { type: 'string', id: 3 },
                    currencyCode: { type: 'string', id: 4 },
                    targetCurrencyCode: { type: 'string', id: 5 },
                    note: { type: 'string', id: 6 },
                    isin: { type: 'string', id: 7 },
                    tickerSymbol: { type: 'string', id: 8 },
                    wkn: { type: 'string', id: 9 },
                    calendar: { type: 'string', id: 10 },
                    feed: { type: 'string', id: 11 },
                    feedURL: { type: 'string', id: 12 },
                    prices: { rule: 'repeated', type: 'PHistoricalPrice', id: 13 },
                    latestFeed: { type: 'string', id: 14 },
                    latestFeedURL: { type: 'string', id: 15 },
                    latest: { type: 'PFullHistoricalPrice', id: 16 },
                    attributes: { rule: 'repeated', type: 'PKeyValue', id: 17 },
                    events: { rule: 'repeated', type: 'PSecurityEvent', id: 18 },
                    properties: { rule: 'repeated', type: 'PKeyValue', id: 19 },
                    isRetired: { type: 'bool', id: 20 },
                    updatedAt: { type: 'google.protobuf.Timestamp', id: 21 },
                  },
                },
                PWatchlist: {
                  fields: {
                    name: { type: 'string', id: 1 },
                    securities: { rule: 'repeated', type: 'string', id: 2 },
                  },
                },
                PAccount: {
                  fields: {
                    uuid: { type: 'string', id: 1 },
                    name: { type: 'string', id: 2 },
                    currencyCode: { type: 'string', id: 3 },
                    note: { type: 'string', id: 4 },
                    isRetired: { type: 'bool', id: 5 },
                    attributes: { rule: 'repeated', type: 'PKeyValue', id: 6 },
                    updatedAt: { type: 'google.protobuf.Timestamp', id: 7 },
                  },
                },
                PPortfolio: {
                  fields: {
                    uuid: { type: 'string', id: 1 },
                    name: { type: 'string', id: 2 },
                    note: { type: 'string', id: 3 },
                    isRetired: { type: 'bool', id: 4 },
                    referenceAccount: { type: 'string', id: 5 },
                    attributes: { rule: 'repeated', type: 'PKeyValue', id: 6 },
                    updatedAt: { type: 'google.protobuf.Timestamp', id: 7 },
                  },
                },
                PTransactionUnit: {
                  nested: {
                    Type: {
                      values: {
                        GROSS_VALUE: 0,
                        TAX: 1,
                        FEE: 2,
                      },
                    },
                  },
                  fields: {
                    type: { type: 'Type', id: 1 },
                    amount: { type: 'int64', id: 2 },
                    currencyCode: { type: 'string', id: 3 },
                    fxAmount: { type: 'int64', id: 4 },
                    fxCurrencyCode: { type: 'string', id: 5 },
                    fxRateToBase: { type: 'PDecimalValue', id: 6 },
                  },
                },
                PTransaction: {
                  nested: {
                    Type: {
                      values: {
                        PURCHASE: 0,
                        SALE: 1,
                        INBOUND_DELIVERY: 2,
                        OUTBOUND_DELIVERY: 3,
                        SECURITY_TRANSFER: 4,
                        CASH_TRANSFER: 5,
                        DEPOSIT: 6,
                        REMOVAL: 7,
                        DIVIDEND: 8,
                        INTEREST: 9,
                        INTEREST_CHARGE: 10,
                        TAX: 11,
                        TAX_REFUND: 12,
                        FEE: 13,
                        FEE_REFUND: 14,
                      },
                    },
                  },
                  fields: {
                    uuid: { type: 'string', id: 1 },
                    type: { type: 'Type', id: 2 },
                    account: { type: 'string', id: 3 },
                    portfolio: { type: 'string', id: 4 },
                    otherAccount: { type: 'string', id: 5 },
                    otherPortfolio: { type: 'string', id: 6 },
                    otherUuid: { type: 'string', id: 7 },
                    otherUpdatedAt: { type: 'google.protobuf.Timestamp', id: 8 },
                    date: { type: 'google.protobuf.Timestamp', id: 9 },
                    currencyCode: { type: 'string', id: 10 },
                    amount: { type: 'int64', id: 11 },
                    shares: { type: 'int64', id: 12 },
                    note: { type: 'string', id: 13 },
                    security: { type: 'string', id: 14 },
                    units: { rule: 'repeated', type: 'PTransactionUnit', id: 15 },
                    updatedAt: { type: 'google.protobuf.Timestamp', id: 16 },
                    source: { type: 'string', id: 17 },
                    exDate: { type: 'PLocalDateTime', id: 18 },
                  },
                },
                PInvestmentPlan: {
                  nested: {
                    Type: {
                      values: {
                        PURCHASE_OR_DELIVERY: 0,
                        DEPOSIT: 1,
                        REMOVAL: 2,
                        INTEREST: 3,
                      },
                    },
                  },
                  fields: {
                    name: { type: 'string', id: 1 },
                    note: { type: 'string', id: 2 },
                    security: { type: 'string', id: 3 },
                    portfolio: { type: 'string', id: 4 },
                    account: { type: 'string', id: 5 },
                    attributes: { rule: 'repeated', type: 'PKeyValue', id: 6 },
                    autoGenerate: { type: 'bool', id: 7 },
                    date: { type: 'int64', id: 8 },
                    interval: { type: 'int32', id: 9 },
                    amount: { type: 'int64', id: 10 },
                    fees: { type: 'int64', id: 11 },
                    transactions: { rule: 'repeated', type: 'string', id: 12 },
                    taxes: { type: 'int64', id: 13 },
                    type: { type: 'Type', id: 14 },
                  },
                },
                PTaxonomy: {
                  nested: {
                    Assignment: {
                      fields: {
                        investmentVehicle: { type: 'string', id: 1 },
                        weight: { type: 'int32', id: 2 },
                        rank: { type: 'int32', id: 3 },
                        data: { rule: 'repeated', type: 'PKeyValue', id: 4 },
                      },
                    },
                    Classification: {
                      fields: {
                        id: { type: 'string', id: 1 },
                        parentId: { type: 'string', id: 2 },
                        name: { type: 'string', id: 3 },
                        note: { type: 'string', id: 4 },
                        color: { type: 'string', id: 5 },
                        weight: { type: 'int32', id: 6 },
                        rank: { type: 'int32', id: 7 },
                        data: { rule: 'repeated', type: 'PKeyValue', id: 8 },
                        assignments: { rule: 'repeated', type: 'PTaxonomy.Assignment', id: 9 },
                      },
                    },
                  },
                  fields: {
                    id: { type: 'string', id: 1 },
                    name: { type: 'string', id: 2 },
                    source: { type: 'string', id: 3 },
                    dimensions: { rule: 'repeated', type: 'string', id: 4 },
                    classifications: { rule: 'repeated', type: 'PTaxonomy.Classification', id: 5 },
                  },
                },
                PDashboard: {
                  nested: {
                    Widget: {
                      fields: {
                        type: { type: 'string', id: 1 },
                        label: { type: 'string', id: 2 },
                        configuration: { keyType: 'string', type: 'string', id: 3 },
                      },
                    },
                    Column: {
                      fields: {
                        weight: { type: 'int32', id: 1 },
                        widgets: { rule: 'repeated', type: 'Widget', id: 2 },
                      },
                    },
                  },
                  fields: {
                    name: { type: 'string', id: 1 },
                    configuration: { keyType: 'string', type: 'string', id: 2 },
                    columns: { rule: 'repeated', type: 'Column', id: 3 },
                    id: { type: 'string', id: 4 },
                  },
                },
                PBookmark: {
                  fields: {
                    label: { type: 'string', id: 1 },
                    pattern: { type: 'string', id: 2 },
                  },
                },
                PAttributeType: {
                  fields: {
                    id: { type: 'string', id: 1 },
                    name: { type: 'string', id: 2 },
                    columnLabel: { type: 'string', id: 3 },
                    source: { type: 'string', id: 4 },
                    target: { type: 'string', id: 5 },
                    type: { type: 'string', id: 6 },
                    converterClass: { type: 'string', id: 7 },
                    properties: { type: 'PMap', id: 8 },
                  },
                },
                PConfigurationSet: {
                  fields: {
                    key: { type: 'string', id: 1 },
                    uuid: { type: 'string', id: 2 },
                    name: { type: 'string', id: 3 },
                    data: { type: 'string', id: 4 },
                  },
                },
                PSettings: {
                  fields: {
                    bookmarks: { rule: 'repeated', type: 'PBookmark', id: 1 },
                    attributeTypes: { rule: 'repeated', type: 'PAttributeType', id: 2 },
                    configurationSets: { rule: 'repeated', type: 'PConfigurationSet', id: 3 },
                  },
                },
                PClient: {
                  fields: {
                    version: { type: 'int32', id: 1 },
                    securities: { rule: 'repeated', type: 'PSecurity', id: 2 },
                    accounts: { rule: 'repeated', type: 'PAccount', id: 3 },
                    portfolios: { rule: 'repeated', type: 'PPortfolio', id: 4 },
                    transactions: { rule: 'repeated', type: 'PTransaction', id: 5 },
                    plans: { rule: 'repeated', type: 'PInvestmentPlan', id: 6 },
                    watchlists: { rule: 'repeated', type: 'PWatchlist', id: 7 },
                    taxonomies: { rule: 'repeated', type: 'PTaxonomy', id: 8 },
                    dashboards: { rule: 'repeated', type: 'PDashboard', id: 9 },
                    properties: { keyType: 'string', type: 'string', id: 10 },
                    settings: { type: 'PSettings', id: 11 },
                    baseCurrency: { type: 'string', id: 12 },
                    extensions: { rule: 'repeated', type: 'google.protobuf.Any', id: 99 },
                  },
                },
                PExchangeRate: {
                  fields: {
                    date: { type: 'int64', id: 1 },
                    value: { type: 'PDecimalValue', id: 2 },
                  },
                },
                PExchangeRateTimeSeries: {
                  fields: {
                    baseCurrency: { type: 'string', id: 1 },
                    termCurrency: { type: 'string', id: 2 },
                    exchangeRates: { rule: 'repeated', type: 'PExchangeRate', id: 3 },
                  },
                },
                PECBData: {
                  fields: {
                    lastModified: { type: 'int64', id: 1 },
                    series: { rule: 'repeated', type: 'PExchangeRateTimeSeries', id: 2 },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
};

let cachedRoot: protobuf.Root | null = null;

export function getPortfolioProtoRoot(): protobuf.Root {
  if (!cachedRoot) {
    cachedRoot = protobuf.Root.fromJSON(CLIENT_PROTO_JSON);
  }
  return cachedRoot;
}

export function getPClientType(): protobuf.Type {
  return getPortfolioProtoRoot().lookupType('name.abuchen.portfolio.PClient');
}

export function getPECBDataType(): protobuf.Type {
  return getPortfolioProtoRoot().lookupType('name.abuchen.portfolio.PECBData');
}

export function getPExchangeRateTimeSeriesType(): protobuf.Type {
  return getPortfolioProtoRoot().lookupType('name.abuchen.portfolio.PExchangeRateTimeSeries');
}
