import { Keypair } from '@solana/web3.js';
import fs from 'fs';
import path from 'path';

// Usage: ts-node generate-moderator-wallet.ts <name>
// <name> will be used as the filename (<name>.json) and for log output.

(async () => {
    try {
        const name = process.argv[2] || 'moderator';
        const keypair = Keypair.generate();

        // Persist secret key (array of numbers) next to this script
        const outPath = path.resolve(__dirname, `${name}.json`);
        fs.writeFileSync(outPath, JSON.stringify(Array.from(keypair.secretKey)));

        console.log(`✔ Wallet generated for '${name}'`);
        console.log(`   Public key: ${keypair.publicKey.toBase58()}`);
        console.log(`   Secret key saved to: ${outPath}`);
    } catch (err) {
        console.error('Failed to generate wallet:', err);
        process.exit(1);
    }
})(); 