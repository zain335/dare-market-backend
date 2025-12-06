import { FireblocksSDK } from 'fireblocks-sdk';

export interface IFireblocksClient {
  getVaultAccountsWithPageInfo(params: { namePrefix: string }): Promise<any>;
  createVaultAccount(name: string): Promise<{ id: string }>;
  getDepositAddresses(vaultId: string, assetId: string): Promise<any[]>;
  generateNewAddress(vaultId: string, assetId: string, description?: string): Promise<{ address: string; tag?: string }>;

  addAssetToVault(vaultId: string, assetId: string): Promise<void>;
}

export class RealFireblocksClient implements IFireblocksClient {
  private readonly sdk: FireblocksSDK;

  constructor(apiKey: string, secretKeyPem: string, baseUrl?: string) {
    this.sdk = new FireblocksSDK(secretKeyPem, apiKey, baseUrl);

    // Debug helper: surface Fireblocks HTTP error payloads in tests/console
    const axiosInst = (this.sdk as any).axiosInstance;
    if (axiosInst?.interceptors) {
      axiosInst.interceptors.response.use(
        (r: any) => r,
        (err: any) => {
          // eslint-disable-next-line no-console
          console.error('Fireblocks HTTP error:', err.response?.status, err.response?.data);
          return Promise.reject(err);
        }
      );
    }
  }

  static fromEnv(): RealFireblocksClient {
    const apiKey = process.env.FIREBLOCKS_API_KEY ?? '';
    const secretKeyPath = process.env.FIREBLOCKS_SECRET_KEY_PATH ?? '';
    if (!apiKey || !secretKeyPath) {
      throw new Error('FIREBLOCKS_API_KEY and FIREBLOCKS_SECRET_KEY_PATH must be set');
    }
    const fs = require('fs');
    const secretKey = fs.readFileSync(secretKeyPath, 'utf8');

    const env = (process.env.FIREBLOCKS_ENV ?? '').toLowerCase();
    const baseUrl = env === 'sandbox' ? 'https://sandbox-api.fireblocks.io' : undefined;
    return new RealFireblocksClient(apiKey, secretKey, baseUrl);
  }

  getVaultAccountsWithPageInfo(params: { namePrefix: string }) {
    return this.sdk.getVaultAccountsWithPageInfo(params);
  }
  createVaultAccount(name: string) {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-return
    return this.sdk.createVaultAccount(name);
  }
  getDepositAddresses(vaultId: string, assetId: string) {
    return this.sdk.getDepositAddresses(vaultId, assetId);
  }
  generateNewAddress(vaultId: string, assetId: string, description = 'dare-topup') {
    return (this.sdk as any).generateNewAddress(vaultId, assetId, description);
  }

  async addAssetToVault(vaultId: string, assetId: string): Promise<void> {
    const sdkAny: any = this.sdk as any;
    if (sdkAny.vaults?.createVaultAccountAsset) {
      await sdkAny.vaults.createVaultAccountAsset({ vaultAccountId: vaultId, assetId });
      return;
    }
    if (sdkAny.createVaultAccountAsset) {
      await sdkAny.createVaultAccountAsset({ vaultAccountId: vaultId, assetId });
      return;
    }
    if (sdkAny.createVaultAsset) {
      await sdkAny.createVaultAsset(vaultId, assetId);
      return;
    }
    throw new Error('Fireblocks SDK: no suitable method to add asset');
  }
} 