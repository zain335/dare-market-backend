import { Connection, PublicKey, SystemProgram, Transaction, Keypair } from '@solana/web3.js';
import { AnchorProvider, Program, Wallet, BN } from '@coral-xyz/anchor';
import path from 'path';

/**
 * One-time initialiser for the DareTokens program configuration PDA on devnet.
 * 
 * This script explicitly uses the devnet program ID to avoid IDL mismatches.
 */

async function main() {
    // Force devnet configuration
    const rpc = process.env.SOLANA_RPC_URL || 'https://api.devnet.solana.com';
    const connection = new Connection(rpc, 'confirmed');
    
    // Explicitly use the devnet program ID
    const PROGRAM_ID = new PublicKey('GdTe7NFrM9y8mZLA7ie3YtTpqWg5RM1s4c8k2yXPDq5H');
    
    // Load owner keypair that will control the config account
    const ownerKeypairPath = path.resolve(__dirname, '../owner.json');
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const ownerSecret: number[] = require(ownerKeypairPath);
    const owner = Keypair.fromSecretKey(new Uint8Array(ownerSecret));
    
    console.log('Owner public key:', owner.publicKey.toBase58());
    console.log('Using program ID:', PROGRAM_ID.toBase58());
    console.log('Using RPC:', rpc);
    
    // Load IDL and construct Anchor Program helper with explicit program ID
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const idl = require('../src/idl/dare_tokens.json');
    const provider = new AnchorProvider(connection, new Wallet(owner), AnchorProvider.defaultOptions());
    
    // Create program with explicit program ID
    const program = new Program(idl, provider);
    
    // Derive configuration PDA
    const CONFIG_PDA_SEED = Buffer.from('DARE.CONFIG');
    const [configPDA] = PublicKey.findProgramAddressSync([CONFIG_PDA_SEED], PROGRAM_ID);
    
    console.log('Configuration PDA will be:', configPDA.toBase58());
    
    const alreadyExists = await connection.getAccountInfo(configPDA);
    if (alreadyExists) {
        console.log('✔ Configuration PDA already exists at', configPDA.toBase58());
        
        // Let's also check the current configuration
        try {
            const configAccount = await (program.account as any).configuration.fetch(configPDA);
            console.log('Current configuration:');
            console.log('  - Enabled:', configAccount.isEnabled);
            console.log('  - Owner:', configAccount.owner.toBase58());
            console.log('  - Fee Recipient:', configAccount.feeRecipient.toBase58());
            console.log('  - Payout Min:', configAccount.darePayoutMin.toString(), 'lamports');
            console.log('  - Payout Max:', configAccount.darePayoutMax.toString(), 'lamports');
            console.log('  - Creation Fee:', configAccount.creationFee.toString(), 'lamports');
        } catch (err) {
            console.log('Could not fetch config details:', err);
        }
        return;
    }
    
    // Check owner balance
    const balance = await connection.getBalance(owner.publicKey);
    console.log('Owner balance:', balance / 1e9, 'SOL');
    
    if (balance < 0.1 * 1e9) {
        console.error('❌ Owner needs at least 0.1 SOL for transaction fees');
        console.log('Owner address:', owner.publicKey.toBase58());
        console.log('Please airdrop some devnet SOL using: solana airdrop 1 ' + owner.publicKey.toBase58() + ' --url devnet');
        return;
    }
    
    // Parameters — tune as desired
    const isEnabled = true;
    const darePayoutMin = new BN(1e9);      // 1 SOL
    const darePayoutMax = new BN(100e9);    // 100 SOL
    const creationFee   = new BN(5e7);      // 0.05 SOL in lamports
    const feeRecipient  = owner.publicKey;  // same as owner for dev
    const { TOKEN_PROGRAM_ID } = require('@solana/spl-token');
    const tokenProgram  = TOKEN_PROGRAM_ID; // classic SPL-Token program
    const v0 = new BN(0);
    const v1 = new BN(0);
    const metadataAuthority = null;         // option<Pubkey>
    const executor = owner.publicKey;       // who can call migrate()
    const ipnsRoot = new Array(65).fill(0); // placeholder bytes
    
    console.log('Initializing configuration with:');
    console.log('  - Fee Recipient:', feeRecipient.toBase58());
    console.log('  - Token Program:', tokenProgram.toBase58());
    console.log('  - Creation Fee:', creationFee.toString(), 'lamports');
    
    const ix = await (program as any).methods
        .init(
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
        )
        .accounts({
            config: configPDA,
            owner: owner.publicKey,
            systemProgram: SystemProgram.programId
        })
        .instruction();
    
    const tx = new Transaction().add(ix);
    tx.feePayer = owner.publicKey;
    tx.recentBlockhash = (await connection.getLatestBlockhash()).blockhash;
    tx.sign(owner);
    
    console.log('Sending initialization transaction...');
    const sig = await connection.sendRawTransaction(tx.serialize());
    console.log('Initialisation tx sent:', sig);
    await connection.confirmTransaction(sig, 'confirmed');
    console.log('✔ Configuration initialised at', configPDA.toBase58());
    
    // Verify the configuration was created
    try {
        const configAccount = await (program.account as any).configuration.fetch(configPDA);
        console.log('\n✔ Configuration verified:');
        console.log('  - Enabled:', configAccount.isEnabled);
        console.log('  - Owner:', configAccount.owner.toBase58());
        console.log('  - Fee Recipient:', configAccount.feeRecipient.toBase58());
    } catch (err) {
        console.log('❌ Could not verify configuration:', err);
    }
}

main().catch(err => {
    console.error('❌ Error:', err);
    process.exit(1);
});
