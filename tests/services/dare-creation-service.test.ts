import { Connection, Keypair } from '@solana/web3.js';
import { DareCreationService } from '../../src/services/dare-creation-service';
import { DareConfiguration } from '../../src/types/dare';
import { TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';

/**
 * NOTE: This test purposely stops before actually submitting the transaction to
 * a live Solana cluster.  It focuses on ensuring that the service builds a
 * transaction payload with the expected shape using only in-memory keypairs so
 * it can run in CI without additional infrastructure.
 */
describe('DareCreationService', () => {
    const connection = new Connection('http://localhost:8899', 'confirmed');
    const wallet = Keypair.generate();

    const config: DareConfiguration = {
        feeRecipient: wallet.publicKey,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        darePayoutMin: 1n,
        darePayoutMax: 100n
    };

    const service = new DareCreationService(connection, config, wallet);

    it('builds a dare creation transaction', async () => {
        const response = await service.createDareTransaction({
            creatorPublicKey: wallet.publicKey.toString(),
            ipfsCid: 'Q'.repeat(65),
            payoutSol: 1,
            openDurationHours: 1
        });

        expect(response.success).toBe(true);
        expect(response.transaction).toBeDefined();
        expect(response.mintAddress).toBeDefined();
    });
}); 