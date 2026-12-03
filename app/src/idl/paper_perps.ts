/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/paper_perps.json`.
 */
export type PaperPerps = {
  "address": "3YiPvueWE6VSDdyxvqhXmJneNQB8U7omAia4gb2J75Cj",
  "metadata": {
    "name": "paperPerps",
    "version": "0.1.0",
    "spec": "0.1.0",
    "description": "Created with Anchor"
  },
  "instructions": [
    {
      "name": "adminSetMark",
      "discriminator": [
        225,
        76,
        243,
        198,
        229,
        137,
        51,
        237
      ],
      "accounts": [
        {
          "name": "market",
          "writable": true
        },
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "market"
          ]
        }
      ],
      "args": [
        {
          "name": "newMark",
          "type": "u64"
        }
      ]
    },
    {
      "name": "cancelNativeStop",
      "discriminator": [
        163,
        173,
        48,
        89,
        4,
        236,
        81,
        241
      ],
      "accounts": [
        {
          "name": "trader"
        },
        {
          "name": "nativeStop",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  116,
                  111,
                  112
                ]
              },
              {
                "kind": "account",
                "path": "trader"
              }
            ]
          }
        },
        {
          "name": "signer",
          "signer": true
        }
      ],
      "args": []
    },
    {
      "name": "crankNativeStop",
      "discriminator": [
        133,
        162,
        184,
        120,
        205,
        89,
        155,
        33
      ],
      "accounts": [
        {
          "name": "market",
          "relations": [
            "trader"
          ]
        },
        {
          "name": "trader",
          "writable": true
        },
        {
          "name": "nativeStop",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  116,
                  111,
                  112
                ]
              },
              {
                "kind": "account",
                "path": "trader"
              }
            ]
          }
        }
      ],
      "args": []
    },
    {
      "name": "delegateTrader",
      "discriminator": [
        3,
        164,
        192,
        106,
        119,
        91,
        122,
        224
      ],
      "accounts": [
        {
          "name": "trader",
          "writable": true
        },
        {
          "name": "authority",
          "signer": true,
          "relations": [
            "trader"
          ]
        }
      ],
      "args": [
        {
          "name": "newPositionAuthority",
          "type": "pubkey"
        }
      ]
    },
    {
      "name": "demoDeposit",
      "discriminator": [
        168,
        89,
        210,
        127,
        32,
        79,
        246,
        190
      ],
      "accounts": [
        {
          "name": "trader",
          "writable": true
        },
        {
          "name": "authority",
          "signer": true,
          "relations": [
            "trader"
          ]
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    },
    {
      "name": "demoMoveMark",
      "discriminator": [
        87,
        186,
        229,
        100,
        61,
        169,
        43,
        192
      ],
      "accounts": [
        {
          "name": "market",
          "writable": true
        }
      ],
      "args": [
        {
          "name": "newMark",
          "type": "u64"
        }
      ]
    },
    {
      "name": "initMarket",
      "discriminator": [
        33,
        253,
        15,
        116,
        89,
        25,
        127,
        236
      ],
      "accounts": [
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              },
              {
                "kind": "arg",
                "path": "symbol"
              }
            ]
          }
        },
        {
          "name": "admin",
          "writable": true,
          "signer": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "symbol",
          "type": {
            "array": [
              "u8",
              8
            ]
          }
        },
        {
          "name": "initialMark",
          "type": "u64"
        },
        {
          "name": "halfSpreadBps",
          "type": "u16"
        },
        {
          "name": "maxMarkMoveBps",
          "type": "u16"
        },
        {
          "name": "maintenanceMarginBps",
          "type": "u16"
        }
      ]
    },
    {
      "name": "placeMarketOrder",
      "discriminator": [
        90,
        118,
        192,
        252,
        192,
        99,
        39,
        145
      ],
      "accounts": [
        {
          "name": "market",
          "relations": [
            "trader"
          ]
        },
        {
          "name": "trader",
          "writable": true
        },
        {
          "name": "signer",
          "signer": true
        }
      ],
      "args": [
        {
          "name": "side",
          "type": "u8"
        },
        {
          "name": "baseLots",
          "type": "u64"
        },
        {
          "name": "limitPrice",
          "type": "u64"
        },
        {
          "name": "reduceOnly",
          "type": "bool"
        }
      ]
    },
    {
      "name": "placeNativeStop",
      "discriminator": [
        173,
        220,
        11,
        216,
        203,
        150,
        184,
        143
      ],
      "accounts": [
        {
          "name": "trader"
        },
        {
          "name": "nativeStop",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  116,
                  111,
                  112
                ]
              },
              {
                "kind": "account",
                "path": "trader"
              }
            ]
          }
        },
        {
          "name": "signer",
          "writable": true,
          "signer": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "triggerPrice",
          "type": "u64"
        },
        {
          "name": "kind",
          "type": "u8"
        },
        {
          "name": "slippageBps",
          "type": "u16"
        }
      ]
    },
    {
      "name": "registerTrader",
      "discriminator": [
        75,
        243,
        224,
        167,
        1,
        5,
        51,
        32
      ],
      "accounts": [
        {
          "name": "market"
        },
        {
          "name": "trader",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  114,
                  97,
                  100,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "authority"
              },
              {
                "kind": "arg",
                "path": "index"
              }
            ]
          }
        },
        {
          "name": "authority",
          "writable": true,
          "signer": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "index",
          "type": "u8"
        }
      ]
    },
    {
      "name": "withdraw",
      "discriminator": [
        183,
        18,
        70,
        156,
        148,
        109,
        161,
        34
      ],
      "accounts": [
        {
          "name": "market",
          "relations": [
            "trader"
          ]
        },
        {
          "name": "trader",
          "writable": true
        },
        {
          "name": "authority",
          "signer": true,
          "relations": [
            "trader"
          ]
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    }
  ],
  "accounts": [
    {
      "name": "market",
      "discriminator": [
        219,
        190,
        213,
        55,
        0,
        227,
        198,
        154
      ]
    },
    {
      "name": "nativeStop",
      "discriminator": [
        114,
        130,
        206,
        36,
        30,
        248,
        73,
        82
      ]
    },
    {
      "name": "trader",
      "discriminator": [
        74,
        133,
        32,
        105,
        47,
        50,
        5,
        238
      ]
    }
  ],
  "events": [
    {
      "name": "fill",
      "discriminator": [
        78,
        225,
        199,
        154,
        86,
        219,
        224,
        169
      ]
    },
    {
      "name": "markUpdated",
      "discriminator": [
        71,
        137,
        62,
        30,
        195,
        146,
        203,
        0
      ]
    }
  ],
  "errors": [
    {
      "code": 6000,
      "name": "unauthorized",
      "msg": "The signer is not authorized for this account"
    },
    {
      "code": 6001,
      "name": "wrongMarket",
      "msg": "The trader belongs to a different market"
    },
    {
      "code": 6002,
      "name": "invalidPrice",
      "msg": "The price must be positive"
    },
    {
      "code": 6003,
      "name": "invalidMarketConfig",
      "msg": "The spread and maintenance margin must be below 10,000 bps"
    },
    {
      "code": 6004,
      "name": "markMoveTooLarge",
      "msg": "The mark move exceeds the market's per-call bound"
    },
    {
      "code": 6005,
      "name": "depositTooLarge",
      "msg": "A deposit cannot exceed 100,000 USDC"
    },
    {
      "code": 6006,
      "name": "insufficientCollateral",
      "msg": "Insufficient collateral"
    },
    {
      "code": 6007,
      "name": "insufficientMargin",
      "msg": "Equity is below the initial margin requirement"
    },
    {
      "code": 6008,
      "name": "invalidSide",
      "msg": "Order side must be 0 (buy) or 1 (sell)"
    },
    {
      "code": 6009,
      "name": "invalidSize",
      "msg": "Order size must be positive"
    },
    {
      "code": 6010,
      "name": "invalidReduceOnly",
      "msg": "Reduce-only orders must oppose the position and fit within its size"
    },
    {
      "code": 6011,
      "name": "limitPriceExceeded",
      "msg": "The fill price is worse than the order's limit"
    },
    {
      "code": 6012,
      "name": "invalidStopKind",
      "msg": "Stop kind must be 1 (stop-loss) or 2 (take-profit)"
    },
    {
      "code": 6013,
      "name": "notTriggered",
      "msg": "The native stop is inactive, flat, or has not reached its trigger"
    },
    {
      "code": 6014,
      "name": "mathOverflow",
      "msg": "The arithmetic result is out of range"
    }
  ],
  "types": [
    {
      "name": "fill",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "trader",
            "type": "pubkey"
          },
          {
            "name": "side",
            "type": "u8"
          },
          {
            "name": "lots",
            "type": "u64"
          },
          {
            "name": "price",
            "type": "u64"
          },
          {
            "name": "remainingBaseLots",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "markUpdated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "market",
            "type": "pubkey"
          },
          {
            "name": "previousMark",
            "type": "u64"
          },
          {
            "name": "newMark",
            "type": "u64"
          },
          {
            "name": "slot",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "market",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "admin",
            "type": "pubkey"
          },
          {
            "name": "symbol",
            "type": {
              "array": [
                "u8",
                8
              ]
            }
          },
          {
            "name": "markPrice",
            "type": "u64"
          },
          {
            "name": "markUpdatedSlot",
            "type": "u64"
          },
          {
            "name": "halfSpreadBps",
            "type": "u16"
          },
          {
            "name": "maxMarkMoveBps",
            "type": "u16"
          },
          {
            "name": "maintenanceMarginBps",
            "type": "u16"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "nativeStop",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "trader",
            "type": "pubkey"
          },
          {
            "name": "triggerPrice",
            "type": "u64"
          },
          {
            "name": "kind",
            "type": "u8"
          },
          {
            "name": "slippageBps",
            "type": "u16"
          },
          {
            "name": "active",
            "type": "bool"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "trader",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "authority",
            "type": "pubkey"
          },
          {
            "name": "positionAuthority",
            "type": "pubkey"
          },
          {
            "name": "market",
            "type": "pubkey"
          },
          {
            "name": "collateral",
            "type": "u64"
          },
          {
            "name": "baseLots",
            "type": "i64"
          },
          {
            "name": "entryPrice",
            "type": "u64"
          },
          {
            "name": "realizedPnl",
            "type": "i64"
          },
          {
            "name": "sequence",
            "type": "u64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    }
  ]
};
