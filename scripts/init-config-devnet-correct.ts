import { Connection, PublicKey, SystemProgram, Transaction, Keypair } from '@solana/web3.js';
import { AnchorProvider, Program, Wallet, BN } from '@coral-xyz/anchor';
import path from 'path';

/**
 * Corrected initialization script based on the working test in dareprogram
 */

async function main() {
    // Force devnet configuration
    const rpc = process.env.SOLANA_RPC_URL || 'https://api.devnet.solana.com';
    const connection = new Connection(rpc, 'confirmed');
    
    // Load owner keypair that will control the config account
    const ownerKeypairPath = path.resolve(__dirname, '../owner.json');
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const ownerSecret: number[] = require(ownerKeypairPath);
    const owner = Keypair.fromSecretKey(new Uint8Array(ownerSecret));
    
    console.log('Owner public key:', owner.publicKey.toBase58());
    console.log('Using RPC:', rpc);
    
    // Load IDL and construct Anchor Program helper
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const idl = require('../src/idl/dare_tokens.json');
    const provider = new AnchorProvider(connection, new Wallet(owner), AnchorProvider.defaultOptions());
    const program = new Program(idl, provider);
    
    console.log('Using program ID:', program.programId.toBase58());
    
    // Check owner balance and airdrop if needed
    const balance = await connection.getBalance(owner.publicKey);
    console.log('Owner balance:', balance / 1e9, 'SOL');
    
    if (balance < 0.1 * 1e9) {
        console.log('Requesting airdrop...');
        try {
            const signature = await connection.requestAirdrop(owner.publicKey, 1e9);
            await connection.confirmTransaction(signature, 'confirmed');
            console.log('Airdrop successful');
        } catch (err) {
            console.error('❌ Airdrop failed. Please airdrop manually:');
            console.log('solana airdrop 1 ' + owner.publicKey.toBase58() + ' --url devnet');
            return;
        }
    }
    
    // Parameters based on the working test
    const isEnabled = true;
    const darePayoutMin = new BN(1e9);          // 1 SOL
    const darePayoutMax = new BN(100 * 1e9);    // 100 SOL  
    const creationFee = new BN(5 * 1e9 / 100);  // 0.05 SOL
    const feeRecipient = owner.publicKey;        // fee recipient
    
    // Use TOKEN_2022_PROGRAM_ID as in the test
    const { TOKEN_2022_PROGRAM_ID } = require('@solana/spl-token');
    const tokenProgram = TOKEN_2022_PROGRAM_ID;
    
    // Values from the test
    const v0 = new BN(18739343750);
    const v1 = new BN(0);
    const metadataAuthority = null;
    const executor = owner.publicKey;
    
    // Create 65-byte array for ipnsRoot
    const ipnsRoot = new Array(65).fill(0);
    
    console.log('Initializing configuration with:');
    console.log('  - Fee Recipient:', feeRecipient.toBase58());
    console.log('  - Token Program:', tokenProgram.toBase58());
    console.log('  - Creation Fee:', creationFee.toString(), 'lamports');
    console.log('  - Executor:', executor.toBase58());
    
    try {
        const tx = await program.methods.init(
            isEnabled,
            darePayoutMin,
            darePayoutMax,
            creationFee,
            feeRecipient,
            tokenProgram,
            v0,
            v1,
            metadataAuthority,
            executor,
            ipnsRoot
        ).accounts({
            owner: owner.publicKey
        }).signers([owner]).rpc();
        
        console.log('✔ Initialization transaction successful:', tx);
        
        // Get the config PDA address
        const [configPDA] = PublicKey.findProgramAddressSync(
            [Buffer.from('DARE.CONFIG')], 
            program.programId
        );
        
        console.log('✔ Configuration PDA created at:', configPDA.toBase58());
        
        // Verify the configuration
        try {
            const configAccount = await (program.account as any).configuration.fetch(configPDA);
            console.log('\n✔ Configuration verified:');
            console.log('  - Enabled:', configAccount.isEnabled);
            console.log('  - Owner:', configAccount.owner.toBase58());
            console.log('  - Fee Recipient:', configAccount.feeRecipient.toBase58());
            console.log('  - Token Program:', configAccount.tokenProgram.toBase58());
            console.log('  - Payout Min:', configAccount.darePayoutMin.toString(), 'lamports');
            console.log('  - Payout Max:', configAccount.darePayoutMax.toString(), 'lamports');
            console.log('  - Creation Fee:', configAccount.creationFee.toString(), 'lamports');
            console.log('  - Executor:', configAccount.executor.toBase58());
        } catch (err) {
            console.log('❌ Could not verify configuration:', err);
        }
        
    } catch (error: any) {
        console.error('❌ Initialization failed:', error.message);
        if (error.logs) {
            console.log('Transaction logs:');
            error.logs.forEach((log: string) => console.log('  ', log));
        }
    }
}

main().catch(err => {
    console.error('❌ Error:', err);
    process.exit(1);
});
