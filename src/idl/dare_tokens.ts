/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/dare_tokens.json`.
 */
export type DareTokens = {
  address: "GdTe7NFrM9y8mZLA7ie3YtTpqWg5RM1s4c8k2yXPDq5H";
  metadata: {
    name: "dareTokens";
    version: "0.1.0";
    spec: "0.1.0";
    description: "Created with Anchor";
  };
  instructions: [
    {
      name: "acceptDareTokenless";
      discriminator: [240, 111, 119, 197, 217, 101, 105, 4];
      accounts: [
        {
          name: "player";
          writable: true;
          signer: true;
        },
        {
          name: "config";
          pda: {
            seeds: [
              {
                kind: "const";
                value: [68, 65, 82, 69, 46, 67, 79, 78, 70, 73, 71];
              }
            ];
          };
        },
        {
          name: "dareState";
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [68, 65, 82, 69, 46, 83, 84, 65, 84, 69];
              },
              {
                kind: "account";
                path: "tokenMint";
              }
            ];
          };
        },
        {
          name: "tokenMint";
        },
        {
          name: "dareCreator";
          writable: true;
        },
        {
          name: "systemProgram";
          address: "11111111111111111111111111111111";
        }
      ];
      args: [];
    },
    {
      name: "acceptDareTokenlessMulti";
      discriminator: [191, 107, 220, 194, 179, 214, 212, 144];
      accounts: [
        {
          name: "player";
          writable: true;
          signer: true;
        },
        {
          name: "config";
          pda: {
            seeds: [
              {
                kind: "const";
                value: [68, 65, 82, 69, 46, 67, 79, 78, 70, 73, 71];
              }
            ];
          };
        },
        {
          name: "dareState";
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [68, 65, 82, 69, 46, 83, 84, 65, 84, 69];
              },
              {
                kind: "account";
                path: "tokenMint";
              }
            ];
          };
        },
        {
          name: "tokenMint";
        },
        {
          name: "dareCreator";
          writable: true;
        },
        {
          name: "systemProgram";
          address: "11111111111111111111111111111111";
        }
      ];
      args: [];
    },
    {
      name: "banActive";
      discriminator: [137, 37, 33, 26, 186, 65, 214, 202];
      accounts: [
        {
          name: "moderator";
          writable: true;
          signer: true;
        },
        {
          name: "config";
          pda: {
            seeds: [
              {
                kind: "const";
                value: [68, 65, 82, 69, 46, 67, 79, 78, 70, 73, 71];
              }
            ];
          };
        },
        {
          name: "dareState";
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [68, 65, 82, 69, 46, 83, 84, 65, 84, 69];
              },
              {
                kind: "account";
                path: "tokenMint";
              }
            ];
          };
        },
        {
          name: "feeRecipient";
          writable: true;
        },
        {
          name: "dareCreator";
          writable: true;
        },
        {
          name: "moderatorConfig";
          pda: {
            seeds: [
              {
                kind: "const";
                value: [68, 65, 82, 69, 46, 77, 79, 68, 69, 82, 65, 84, 79, 82];
              },
              {
                kind: "account";
                path: "moderator";
              }
            ];
          };
        },
        {
          name: "tokenMint";
        },
        {
          name: "systemProgram";
          address: "11111111111111111111111111111111";
        }
      ];
      args: [
        {
          name: "banSell";
          type: "bool";
        }
      ];
    },
    {
      name: "completeDareTokenless";
      discriminator: [255, 53, 232, 130, 159, 229, 34, 107];
      accounts: [
        {
          name: "moderator";
          writable: true;
          signer: true;
        },
        {
          name: "config";
          pda: {
            seeds: [
              {
                kind: "const";
                value: [68, 65, 82, 69, 46, 67, 79, 78, 70, 73, 71];
              }
            ];
          };
        },
        {
          name: "dareState";
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [68, 65, 82, 69, 46, 83, 84, 65, 84, 69];
              },
              {
                kind: "account";
                path: "tokenMint";
              }
            ];
          };
        },
        {
          name: "dareCreator";
          writable: true;
        },
        {
          name: "player";
          writable: true;
        },
        {
          name: "feeRecipient";
          writable: true;
        },
        {
          name: "moderatorConfig";
          optional: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [68, 65, 82, 69, 46, 77, 79, 68, 69, 82, 65, 84, 79, 82];
              },
              {
                kind: "account";
                path: "moderator";
              }
            ];
          };
        },
        {
          name: "tokenMint";
        },
        {
          name: "systemProgram";
          address: "11111111111111111111111111111111";
        }
      ];
      args: [
        {
          name: "isSuccessful";
          type: "bool";
        }
      ];
    },
    {
      name: "createDareTokenless";
      discriminator: [178, 3, 186, 144, 236, 210, 156, 98];
      accounts: [
        {
          name: "user";
          writable: true;
          signer: true;
        },
        {
          name: "config";
          pda: {
            seeds: [
              {
                kind: "const";
                value: [68, 65, 82, 69, 46, 67, 79, 78, 70, 73, 71];
              }
            ];
          };
        },
        {
          name: "dareState";
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [68, 65, 82, 69, 46, 83, 84, 65, 84, 69];
              },
              {
                kind: "account";
                path: "tokenMint";
              }
            ];
          };
        },
        {
          name: "feeRecipient";
          writable: true;
        },
        {
          name: "tokenMint";
          writable: true;
          signer: true;
        },
        {
          name: "systemProgram";
          address: "11111111111111111111111111111111";
        },
        {
          name: "rent";
          address: "SysvarRent111111111111111111111111111111111";
        }
      ];
      args: [
        {
          name: "dareCid";
          type: {
            array: ["u8", 65];
          };
        },
        {
          name: "payout";
          type: "u64";
        },
        {
          name: "openDuration";
          type: "u64";
        },
        {
          name: "isStreamOnly";
          type: "bool";
        }
      ];
    },
    {
      name: "failDare";
      discriminator: [238, 244, 182, 64, 67, 164, 92, 54];
      accounts: [
        {
          name: "creator";
          writable: true;
          signer: true;
        },
        {
          name: "config";
          pda: {
            seeds: [
              {
                kind: "const";
                value: [68, 65, 82, 69, 46, 67, 79, 78, 70, 73, 71];
              }
            ];
          };
        },
        {
          name: "dareState";
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [68, 65, 82, 69, 46, 83, 84, 65, 84, 69];
              },
              {
                kind: "account";
                path: "tokenMint";
              }
            ];
          };
        },
        {
          name: "tokenMint";
        },
        {
          name: "feeRecipient";
          writable: true;
        },
        {
          name: "systemProgram";
          address: "11111111111111111111111111111111";
        }
      ];
      args: [];
    },
    {
      name: "failDareByTime";
      discriminator: [148, 255, 167, 37, 138, 128, 101, 117];
      accounts: [
        {
          name: "user";
          signer: true;
        },
        {
          name: "config";
          pda: {
            seeds: [
              {
                kind: "const";
                value: [68, 65, 82, 69, 46, 67, 79, 78, 70, 73, 71];
              }
            ];
          };
        },
        {
          name: "dareState";
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [68, 65, 82, 69, 46, 83, 84, 65, 84, 69];
              },
              {
                kind: "account";
                path: "tokenMint";
              }
            ];
          };
        },
        {
          name: "tokenMint";
        },
        {
          name: "feeRecipient";
          writable: true;
        },
        {
          name: "creator";
          writable: true;
        },
        {
          name: "systemProgram";
          address: "11111111111111111111111111111111";
        }
      ];
      args: [];
    },
    {
      name: "init";
      discriminator: [220, 59, 207, 236, 108, 250, 47, 100];
      accounts: [
        {
          name: "config";
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [68, 65, 82, 69, 46, 67, 79, 78, 70, 73, 71];
              }
            ];
          };
        },
        {
          name: "owner";
          writable: true;
          signer: true;
        },
        {
          name: "systemProgram";
          address: "11111111111111111111111111111111";
        }
      ];
      args: [
        {
          name: "isEnabled";
          type: "bool";
        },
        {
          name: "darePayoutMin";
          type: "u64";
        },
        {
          name: "darePayoutMax";
          type: "u64";
        },
        {
          name: "creationFee";
          type: "u64";
        },
        {
          name: "feeRecipient";
          type: "pubkey";
        },
        {
          name: "tokenProgram";
          type: "pubkey";
        },
        {
          name: "v0";
          type: "u64";
        },
        {
          name: "v1";
          type: "u64";
        },
        {
          name: "metadataAuthority";
          type: {
            option: "pubkey";
          };
        },
        {
          name: "executor";
          type: "pubkey";
        },
        {
          name: "ipnsRoot";
          type: {
            array: ["u8", 65];
          };
        }
      ];
    },
    {
      name: "moderateInitial";
      discriminator: [118, 163, 81, 185, 109, 195, 251, 219];
      accounts: [
        {
          name: "moderator";
          writable: true;
          signer: true;
        },
        {
          name: "config";
          pda: {
            seeds: [
              {
                kind: "const";
                value: [68, 65, 82, 69, 46, 67, 79, 78, 70, 73, 71];
              }
            ];
          };
        },
        {
          name: "dareState";
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [68, 65, 82, 69, 46, 83, 84, 65, 84, 69];
              },
              {
                kind: "account";
                path: "tokenMint";
              }
            ];
          };
        },
        {
          name: "feeRecipient";
          writable: true;
        },
        {
          name: "dareCreator";
          writable: true;
        },
        {
          name: "moderatorConfig";
          pda: {
            seeds: [
              {
                kind: "const";
                value: [68, 65, 82, 69, 46, 77, 79, 68, 69, 82, 65, 84, 79, 82];
              },
              {
                kind: "account";
                path: "moderator";
              }
            ];
          };
        },
        {
          name: "tokenMint";
        },
        {
          name: "systemProgram";
          address: "11111111111111111111111111111111";
        }
      ];
      args: [
        {
          name: "block";
          type: "bool";
        }
      ];
    },
    {
      name: "setOptions";
      discriminator: [119, 75, 102, 176, 198, 10, 126, 94];
      accounts: [
        {
          name: "owner";
          writable: true;
          signer: true;
        },
        {
          name: "config";
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [68, 65, 82, 69, 46, 67, 79, 78, 70, 73, 71];
              }
            ];
          };
        },
        {
          name: "systemProgram";
          address: "11111111111111111111111111111111";
        }
      ];
      args: [
        {
          name: "owner";
          type: {
            option: "pubkey";
          };
        },
        {
          name: "isEnabled";
          type: {
            option: "bool";
          };
        },
        {
          name: "darePayoutMin";
          type: {
            option: "u64";
          };
        },
        {
          name: "darePayoutMax";
          type: {
            option: "u64";
          };
        },
        {
          name: "creationFee";
          type: {
            option: "u64";
          };
        },
        {
          name: "feeRecipient";
          type: {
            option: "pubkey";
          };
        },
        {
          name: "tokenProgram";
          type: {
            option: "pubkey";
          };
        },
        {
          name: "v0";
          type: {
            option: "u64";
          };
        },
        {
          name: "v1";
          type: {
            option: "u64";
          };
        },
        {
          name: "tokenPlayerPayout";
          type: {
            option: "u64";
          };
        },
        {
          name: "tokenCreatorPayout";
          type: {
            option: "u64";
          };
        },
        {
          name: "metadataAuthority";
          type: {
            option: "pubkey";
          };
        },
        {
          name: "migrationThreshold";
          type: {
            option: "u64";
          };
        },
        {
          name: "migrationFee";
          type: {
            option: "u64";
          };
        },
        {
          name: "executor";
          type: {
            option: "pubkey";
          };
        },
        {
          name: "ipnsRoot";
          type: {
            option: {
              array: ["u8", 65];
            };
          };
        },
        {
          name: "failGracePeriod";
          type: {
            option: "u64";
          };
        },
        {
          name: "failFee";
          type: {
            option: "u64";
          };
        },
        {
          name: "tradeFeeBps";
          type: {
            option: "u64";
          };
        },
        {
          name: "tokenlessFeeBps";
          type: {
            option: "u64";
          };
        },
        {
          name: "waiveCreationFeeForTokenless";
          type: {
            option: "bool";
          };
        },
        {
          name: "tokenlessDaresEnabled";
          type: {
            option: "bool";
          };
        }
      ];
    },
    {
      name: "switchBanToFailed";
      discriminator: [79, 237, 62, 69, 112, 40, 185, 54];
      accounts: [
        {
          name: "moderator";
          writable: true;
          signer: true;
        },
        {
          name: "config";
          pda: {
            seeds: [
              {
                kind: "const";
                value: [68, 65, 82, 69, 46, 67, 79, 78, 70, 73, 71];
              }
            ];
          };
        },
        {
          name: "dareState";
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [68, 65, 82, 69, 46, 83, 84, 65, 84, 69];
              },
              {
                kind: "account";
                path: "tokenMint";
              }
            ];
          };
        },
        {
          name: "feeRecipient";
          writable: true;
        },
        {
          name: "dareCreator";
          writable: true;
        },
        {
          name: "moderatorConfig";
          pda: {
            seeds: [
              {
                kind: "const";
                value: [68, 65, 82, 69, 46, 77, 79, 68, 69, 82, 65, 84, 79, 82];
              },
              {
                kind: "account";
                path: "moderator";
              }
            ];
          };
        },
        {
          name: "tokenMint";
        },
        {
          name: "systemProgram";
          address: "11111111111111111111111111111111";
        }
      ];
      args: [
        {
          name: "immediate";
          type: "bool";
        }
      ];
    },
    {
      name: "unbanActive";
      discriminator: [235, 166, 15, 68, 93, 178, 182, 128];
      accounts: [
        {
          name: "moderator";
          writable: true;
          signer: true;
        },
        {
          name: "config";
          pda: {
            seeds: [
              {
                kind: "const";
                value: [68, 65, 82, 69, 46, 67, 79, 78, 70, 73, 71];
              }
            ];
          };
        },
        {
          name: "dareState";
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [68, 65, 82, 69, 46, 83, 84, 65, 84, 69];
              },
              {
                kind: "account";
                path: "tokenMint";
              }
            ];
          };
        },
        {
          name: "feeRecipient";
          writable: true;
        },
        {
          name: "dareCreator";
          writable: true;
        },
        {
          name: "moderatorConfig";
          pda: {
            seeds: [
              {
                kind: "const";
                value: [68, 65, 82, 69, 46, 77, 79, 68, 69, 82, 65, 84, 79, 82];
              },
              {
                kind: "account";
                path: "moderator";
              }
            ];
          };
        },
        {
          name: "tokenMint";
        },
        {
          name: "systemProgram";
          address: "11111111111111111111111111111111";
        }
      ];
      args: [];
    },
    {
      name: "updateModerator";
      discriminator: [15, 66, 150, 135, 118, 57, 185, 6];
      accounts: [
        {
          name: "owner";
          writable: true;
          signer: true;
        },
        {
          name: "moderator";
        },
        {
          name: "config";
          pda: {
            seeds: [
              {
                kind: "const";
                value: [68, 65, 82, 69, 46, 67, 79, 78, 70, 73, 71];
              }
            ];
          };
        },
        {
          name: "moderatorConfig";
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [68, 65, 82, 69, 46, 77, 79, 68, 69, 82, 65, 84, 79, 82];
              },
              {
                kind: "account";
                path: "moderator";
              }
            ];
          };
        },
        {
          name: "systemProgram";
          address: "11111111111111111111111111111111";
        }
      ];
      args: [
        {
          name: "enableModerator";
          type: "bool";
        }
      ];
    },
    {
      name: "withdrawFromDare";
      discriminator: [186, 58, 175, 197, 160, 146, 131, 71];
      accounts: [
        {
          name: "owner";
          writable: true;
          signer: true;
        },
        {
          name: "config";
          pda: {
            seeds: [
              {
                kind: "const";
                value: [68, 65, 82, 69, 46, 67, 79, 78, 70, 73, 71];
              }
            ];
          };
        },
        {
          name: "tokenMint";
          writable: true;
        },
        {
          name: "dareState";
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [68, 65, 82, 69, 46, 83, 84, 65, 84, 69];
              },
              {
                kind: "account";
                path: "tokenMint";
              }
            ];
          };
        },
        {
          name: "systemProgram";
          address: "11111111111111111111111111111111";
        },
        {
          name: "rent";
          address: "SysvarRent111111111111111111111111111111111";
        }
      ];
      args: [];
    }
  ];
  accounts: [
    {
      name: "configuration";
      discriminator: [192, 79, 172, 30, 21, 173, 25, 43];
    },
    {
      name: "dare";
      discriminator: [99, 27, 218, 204, 253, 181, 17, 54];
    },
    {
      name: "moderatorState";
      discriminator: [221, 176, 233, 238, 167, 113, 102, 128];
    }
  ];
  events: [
    {
      name: "dareAccepted";
      discriminator: [242, 176, 174, 53, 211, 70, 156, 216];
    },
    {
      name: "dareBan";
      discriminator: [224, 235, 65, 15, 90, 254, 183, 101];
    },
    {
      name: "dareBanFailed";
      discriminator: [178, 13, 171, 74, 18, 249, 135, 60];
    },
    {
      name: "dareCompleted";
      discriminator: [175, 243, 236, 212, 189, 73, 46, 104];
    },
    {
      name: "dareCreated";
      discriminator: [17, 94, 30, 185, 188, 205, 166, 8];
    },
    {
      name: "dareFailed";
      discriminator: [73, 219, 199, 5, 20, 71, 189, 147];
    },
    {
      name: "dareModerated";
      discriminator: [210, 31, 25, 183, 215, 30, 157, 139];
    },
    {
      name: "darePlayerFailed";
      discriminator: [82, 70, 188, 84, 233, 190, 76, 235];
    },
    {
      name: "dareWithdraw";
      discriminator: [21, 211, 204, 223, 55, 13, 26, 160];
    },
    {
      name: "moderatorUpdate";
      discriminator: [203, 136, 233, 95, 215, 58, 108, 223];
    }
  ];
  errors: [
    {
      code: 6000;
      name: "alreadyInitialized";
      msg: "Dare program already initilaized";
    },
    {
      code: 6001;
      name: "notInitialized";
      msg: "Dare program not yet initialized";
    },
    {
      code: 6002;
      name: "notEnabled";
      msg: "Dare program disabled";
    },
    {
      code: 6003;
      name: "unsupportedOperation";
      msg: "This operation unsuported";
    },
    {
      code: 6004;
      name: "wrongDareSatus";
      msg: "Dare is in unexpected state";
    },
    {
      code: 6005;
      name: "moderatorIsDisabled";
      msg: "Moderator is not allowed";
    },
    {
      code: 6006;
      name: "dareBlocked";
      msg: "Dare is blocked";
    },
    {
      code: 6007;
      name: "dareUnblocked";
      msg: "Dare is not blocked";
    },
    {
      code: 6008;
      name: "dareTradeBannedNoRecovery";
      msg: "Dare trade state is unrecoverable";
    },
    {
      code: 6009;
      name: "mathOverflow";
      msg: "Math error";
    },
    {
      code: 6010;
      name: "dareFailedByExpiration";
      msg: "Dare has failed by time out";
    },
    {
      code: 6011;
      name: "dareNotFailedByExpiration";
      msg: "Dare has not yet failed by time out";
    },
    {
      code: 6012;
      name: "tooManyPlayers";
      msg: "Dare already has joined 3 players";
    },
    {
      code: 6013;
      name: "incorrectDarePlayerAccount";
      msg: "Dare player account is not matching any player";
    },
    {
      code: 6014;
      name: "darePayoutTooSmall";
      msg: "Dare payout too small";
    },
    {
      code: 6015;
      name: "darePayoutTooBig";
      msg: "Dare payout too big";
    },
    {
      code: 6016;
      name: "dareOpenDurationOutOfRange";
      msg: "Dare open timeframe is too big";
    },
    {
      code: 6017;
      name: "darePayoutMinLessMaxContraint";
      msg: "Dare payout edges should follow min <= max";
    },
    {
      code: 6018;
      name: "ipnsContrain";
      msg: "Ipns reference must be equal to 65 bytes";
    },
    {
      code: 6019;
      name: "withdrawIsNotAllowed";
      msg: "Withdraw constraints not satisfied";
    },
    {
      code: 6020;
      name: "wrongInstructionForDareType";
      msg: "Wrong instruction for this dare type (use tokenless or tokenized variant)";
    },
    {
      code: 6021;
      name: "configurationMigrationRequired";
      msg: "Configuration migration required - call upgrade_configuration first";
    },
    {
      code: 6022;
      name: "tokenlessDaresDisabled";
      msg: "Tokenless dare creation is currently disabled";
    }
  ];
  types: [
    {
      name: "configuration";
      type: {
        kind: "struct";
        fields: [
          {
            name: "initialized";
            type: "bool";
          },
          {
            name: "owner";
            type: "pubkey";
          },
          {
            name: "isEnabled";
            type: "bool";
          },
          {
            name: "darePayoutMin";
            type: "u64";
          },
          {
            name: "darePayoutMax";
            type: "u64";
          },
          {
            name: "creationFee";
            type: "u64";
          },
          {
            name: "feeRecipient";
            type: "pubkey";
          },
          {
            name: "tokenProgram";
            type: "pubkey";
          },
          {
            name: "v0";
            type: "u64";
          },
          {
            name: "v1";
            type: "u64";
          },
          {
            name: "tokenPlayerPayout";
            type: "u64";
          },
          {
            name: "tokenCreatorPayout";
            type: "u64";
          },
          {
            name: "metadataAuthority";
            type: {
              option: "pubkey";
            };
          },
          {
            name: "migrationThreshold";
            type: "u64";
          },
          {
            name: "migrationFee";
            type: "u64";
          },
          {
            name: "executor";
            type: "pubkey";
          },
          {
            name: "ipnsRoot";
            type: {
              array: ["u8", 65];
            };
          },
          {
            name: "failGracePeriod";
            type: "u64";
          },
          {
            name: "failFee";
            type: "u64";
          },
          {
            name: "tradeFeeBps";
            type: "u64";
          },
          {
            name: "tokenlessFeeBps";
            type: "u64";
          },
          {
            name: "waiveCreationFeeForTokenless";
            type: "bool";
          },
          {
            name: "tokenlessDaresEnabled";
            type: "bool";
          }
        ];
      };
    },
    {
      name: "dare";
      type: {
        kind: "struct";
        fields: [
          {
            name: "creator";
            type: "pubkey";
          },
          {
            name: "payoutAmount";
            type: "u64";
          },
          {
            name: "dareStatus";
            type: {
              defined: {
                name: "dareStatus";
              };
            };
          },
          {
            name: "tradeStatus";
            type: {
              defined: {
                name: "dareTradeStatus";
              };
            };
          },
          {
            name: "tokenProgram";
            type: "pubkey";
          },
          {
            name: "createdAt";
            type: "u64";
          },
          {
            name: "isBlocked";
            type: "bool";
          },
          {
            name: "dareCid";
            type: {
              array: ["u8", 65];
            };
          },
          {
            name: "tokenMint";
            type: "pubkey";
          },
          {
            name: "v0";
            type: "u64";
          },
          {
            name: "v1";
            type: "u64";
          },
          {
            name: "reserve0";
            type: "u64";
          },
          {
            name: "reserve1";
            type: "u64";
          },
          {
            name: "submitters";
            type: {
              array: [
                {
                  option: "pubkey";
                },
                3
              ];
            };
          },
          {
            name: "tokenPlayerPayout";
            type: "u64";
          },
          {
            name: "tokenCreatorPayout";
            type: "u64";
          },
          {
            name: "migrationThreshold";
            type: "u64";
          },
          {
            name: "migrationFee";
            type: "u64";
          },
          {
            name: "openTimestamp";
            type: "u64";
          },
          {
            name: "successTime";
            type: "u64";
          },
          {
            name: "failTs";
            type: {
              option: "u64";
            };
          },
          {
            name: "oldTradeStatus";
            type: {
              option: {
                defined: {
                  name: "dareTradeStatus";
                };
              };
            };
          },
          {
            name: "openDuration";
            type: "u64";
          },
          {
            name: "isStreamOnly";
            type: "bool";
          },
          {
            name: "isTokenless";
            type: "bool";
          }
        ];
      };
    },
    {
      name: "dareAccepted";
      type: {
        kind: "struct";
        fields: [
          {
            name: "id";
            type: "pubkey";
          },
          {
            name: "player";
            type: "pubkey";
          }
        ];
      };
    },
    {
      name: "dareBan";
      type: {
        kind: "struct";
        fields: [
          {
            name: "id";
            type: "pubkey";
          },
          {
            name: "moderator";
            type: "pubkey";
          },
          {
            name: "newStatus";
            type: {
              defined: {
                name: "dareStatus";
              };
            };
          },
          {
            name: "newTradeStatus";
            type: {
              defined: {
                name: "dareTradeStatus";
              };
            };
          },
          {
            name: "isBan";
            type: "bool";
          },
          {
            name: "banSell";
            type: "bool";
          }
        ];
      };
    },
    {
      name: "dareBanFailed";
      type: {
        kind: "struct";
        fields: [
          {
            name: "id";
            type: "pubkey";
          },
          {
            name: "moderator";
            type: "pubkey";
          },
          {
            name: "immediate";
            type: "bool";
          }
        ];
      };
    },
    {
      name: "dareCompleted";
      type: {
        kind: "struct";
        fields: [
          {
            name: "id";
            type: "pubkey";
          },
          {
            name: "player";
            type: "pubkey";
          }
        ];
      };
    },
    {
      name: "dareCreated";
      type: {
        kind: "struct";
        fields: [
          {
            name: "id";
            type: "pubkey";
          },
          {
            name: "creator";
            type: "pubkey";
          },
          {
            name: "payout";
            type: "u64";
          },
          {
            name: "timestamp";
            type: "u64";
          }
        ];
      };
    },
    {
      name: "dareFailed";
      type: {
        kind: "struct";
        fields: [
          {
            name: "id";
            type: "pubkey";
          },
          {
            name: "failTs";
            type: "u64";
          },
          {
            name: "byCreator";
            type: "bool";
          }
        ];
      };
    },
    {
      name: "dareModerated";
      type: {
        kind: "struct";
        fields: [
          {
            name: "id";
            type: "pubkey";
          },
          {
            name: "moderator";
            type: "pubkey";
          },
          {
            name: "newStatus";
            type: {
              defined: {
                name: "dareStatus";
              };
            };
          },
          {
            name: "isBlock";
            type: "bool";
          }
        ];
      };
    },
    {
      name: "darePlayerFailed";
      type: {
        kind: "struct";
        fields: [
          {
            name: "id";
            type: "pubkey";
          },
          {
            name: "player";
            type: "pubkey";
          },
          {
            name: "dareState";
            type: {
              defined: {
                name: "dareStatus";
              };
            };
          }
        ];
      };
    },
    {
      name: "dareStatus";
      type: {
        kind: "enum";
        variants: [
          {
            name: "unverified";
          },
          {
            name: "censored";
          },
          {
            name: "open";
          },
          {
            name: "accepted";
          },
          {
            name: "completed";
          },
          {
            name: "failed";
          },
          {
            name: "withdrawn";
          }
        ];
      };
    },
    {
      name: "dareTradeStatus";
      type: {
        kind: "enum";
        variants: [
          {
            name: "closed";
          },
          {
            name: "open";
          },
          {
            name: "migrationRequired";
          },
          {
            name: "migrated";
          },
          {
            name: "banned";
          },
          {
            name: "withdrawn";
          },
          {
            name: "tokenless";
          }
        ];
      };
    },
    {
      name: "dareWithdraw";
      type: {
        kind: "struct";
        fields: [
          {
            name: "id";
            type: "pubkey";
          }
        ];
      };
    },
    {
      name: "moderatorState";
      type: {
        kind: "struct";
        fields: [
          {
            name: "isEnabled";
            type: "bool";
          }
        ];
      };
    },
    {
      name: "moderatorUpdate";
      type: {
        kind: "struct";
        fields: [
          {
            name: "moderator";
            type: "pubkey";
          },
          {
            name: "enabled";
            type: "bool";
          }
        ];
      };
    }
  ];
};
