import { Connection, Keypair } from '@solana/web3.js';
import { TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';
import { DareAcceptService } from '../../src/services/dare-accept-service';
import { DareConfiguration } from '../../src/types/dare';

describe('DareAcceptService', () => {
    it('instantiates service class', () => {
        const connection = new Connection('http://localhost:8899', 'confirmed');
        const wallet = Keypair.generate();
        const config: DareConfiguration = {
            feeRecipient: wallet.publicKey,
            tokenProgram: TOKEN_2022_PROGRAM_ID,
            darePayoutMin: 1n,
            darePayoutMax: 100n
        };

        const service = new DareAcceptService(connection, config, wallet);
        expect(service).toBeDefined();
    });
}); 