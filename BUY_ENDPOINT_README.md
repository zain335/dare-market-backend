# Buy Endpoint Documentation

This document describes the buy functionality for purchasing tokens from the Solana dare platform's bonding curve.

## Overview

The buy endpoint allows users to purchase tokens from an active dare's bonding curve before someone starts completing the dare. The backend builds unsigned transactions that the frontend can sign and submit.

## Endpoints

### POST `/api/buy/buy`

Creates an unsigned transaction for buying tokens from a dare's bonding curve.

**Request Body:**
```json
{
  "tokenMint": "string",        // Token mint address of the dare
  "buyAmount": "string",        // Amount of tokens to buy (u64 as string)
  "payCap": "string",          // Maximum SOL willing to spend (u64 as string)
  "userPublicKey": "string"    // Buyer's wallet address
}
```

**Example Request:**
```json
{
  "tokenMint": "8XYm1a2b3c4d5e6f7g8h9i0j1k2l3m4n5o6p7q8r9s0t",
  "buyAmount": "1000000",
  "payCap": "2000000000",
  "userPublicKey": "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM"
}
```

**Success Response:**
```json
{
  "success": true,
  "transaction": "base64-encoded-unsigned-transaction",
  "tokenMintAddress": "8XYm1a2b3c4d5e6f7g8h9i0j1k2l3m4n5o6p7q8r9s0t",
  "dareStateAddress": "7Xyz9a8b7c6d5e4f3g2h1i0j9k8l7m6n5o4p3q2r1s0t",
  "userAtaAddress": "6Wxy8z7a6b5c4d3e2f1g0h9i8j7k6l5m4n3o2p1q0r9s",
  "estimatedCosts": {
    "tokensRequested": "1000000",
    "solRequired": 0.15,
    "tradingFee": 0.0075,
    "total": 0.1575
  }
}
```

**Error Response:**
```json
{
  "success": false,
  "error": "Error description"
}
```

### GET `/api/buy/estimate`

Estimates the cost of buying a specified amount of tokens.

**Query Parameters:**
- `tokenMint`: Token mint address
- `buyAmount`: Amount of tokens to buy (u64 as string)

**Example Request:**
```
GET /api/buy/estimate?tokenMint=8XYm1a2b3c4d5e6f7g8h9i0j1k2l3m4n5o6p7q8r9s0t&buyAmount=1000000
```

**Success Response:**
```json
{
  "success": true,
  "tokenMint": "8XYm1a2b3c4d5e6f7g8h9i0j1k2l3m4n5o6p7q8r9s0t",
  "buyAmount": "1000000",
  "estimate": {
    "solRequired": 0.15,
    "tradingFee": 0.0075,
    "total": 0.1575
  }
}
```

### GET `/api/buy/dare/:tokenMint`

Gets dare state information for a specific token mint.

**Example Request:**
```
GET /api/buy/dare/8XYm1a2b3c4d5e6f7g8h9i0j1k2l3m4n5o6p7q8r9s0t
```

**Success Response:**
```json
{
  "success": true,
  "tokenMint": "8XYm1a2b3c4d5e6f7g8h9i0j1k2l3m4n5o6p7q8r9s0t",
  "dareInfo": {
    "dareState": "7Xyz9a8b7c6d5e4f3g2h1i0j9k8l7m6n5o4p3q2r1s0t",
    "tokenProgram": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
    "feeRecipient": "GiUyeaAkjZzBsMr16BW8SS242rh5UzGqF59BM2GT3cs3",
    "tradeFeeBps": 500,
    "isActive": true
  }
}
```

## Key Features

### 1. Bonding Curve Trading
- Tokens are priced according to a bonding curve formula
- Price increases as more tokens are purchased
- Automatic reserve tracking and price calculation

### 2. Slippage Protection
- `payCap` parameter protects against excessive price movement
- Transaction fails if cost exceeds the specified cap
- Frontend should set appropriate slippage tolerance

### 3. Trading Fees
- Configurable trading fees (in basis points)
- Fees automatically calculated and included in estimates
- Paid to the platform's fee recipient

### 4. Migration Threshold
- Large purchases may trigger migration to external exchanges
- Automatic detection when reserves reach migration threshold
- Trade status changes to "MigrationRequired" when triggered

### 5. Multi-Token Program Support
- Supports both SPL Token and Token-2022 programs
- Automatic detection of the correct token program
- Proper ATA derivation for each program type

## Error Handling

Common error scenarios:

1. **Invalid Input:**
   - Zero buy amount or pay cap
   - Invalid public key formats
   - Missing required fields

2. **Dare State Issues:**
   - Non-existent token mint
   - Dare not in tradable state
   - Blocked or banned dares

3. **Slippage Protection:**
   - Transaction created but will fail on-chain if cost exceeds `payCap`
   - Use estimate endpoint to check current prices

4. **Network Issues:**
   - Connection problems to Solana RPC
   - Account fetch failures

## Testing

Run the comprehensive test suite:

```bash
# Run all buy-related tests
npm test -- --testPathPattern=buy

# Run specific test files
npm test tests/services/buy-service.test.ts
npm test tests/routes/buy-routes.test.ts
```

### Test Requirements

**Prerequisites:**
- Local Solana validator running (`solana-test-validator`)
- Program deployed and initialized
- Test wallets with sufficient SOL

**Test Coverage:**
- Input validation
- Cost estimation accuracy
- Transaction creation
- Slippage protection
- Multi-token program support
- Error handling
- HTTP endpoint validation

## Frontend Integration

### 1. Transaction Flow
```typescript
// 1. Get cost estimate
const estimate = await fetch('/api/buy/estimate?tokenMint=...&buyAmount=...');

// 2. Create buy transaction
const response = await fetch('/api/buy/buy', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    tokenMint,
    buyAmount,
    payCap, // Set based on estimate + slippage tolerance
    userPublicKey
  })
});

// 3. Sign and submit transaction
const { transaction } = await response.json();
const signedTransaction = await wallet.signTransaction(
  Transaction.from(Buffer.from(transaction, 'base64'))
);
const signature = await connection.sendRawTransaction(signedTransaction.serialize());
```

### 2. Slippage Handling
```typescript
// Calculate pay cap with 5% slippage tolerance
const slippageTolerance = 0.05;
const payCap = Math.floor(
  estimate.total * (1 + slippageTolerance) * LAMPORTS_PER_SOL
).toString();
```

### 3. Error Handling
```typescript
const response = await fetch('/api/buy/buy', { ... });
const result = await response.json();

if (!result.success) {
  // Handle specific error cases
  if (result.error.includes('not in a tradable state')) {
    // Dare is not active for trading
  } else if (result.error.includes('greater than 0')) {
    // Validation error
  }
  // Show error to user
}
```

## Configuration

The buy service uses the same configuration as the dare service:

```typescript
const config: DareConfiguration = {
  feeRecipient: new PublicKey('...'),
  tokenProgram: TOKEN_2022_PROGRAM_ID,
  darePayoutMin: BigInt(1_000_000_000), // 1 SOL
  darePayoutMax: BigInt(100_000_000_000), // 100 SOL
};
```

## Security Considerations

1. **Backend Validation:** All input validation occurs on the backend
2. **No Private Keys:** Backend never handles user private keys
3. **Slippage Protection:** Built-in protection against price manipulation
4. **Rate Limiting:** Consider implementing rate limiting for production
5. **Input Sanitization:** All public key and numeric inputs are validated

## Performance Notes

- Cost estimation requires on-chain data fetching
- PDA derivation is computationally inexpensive
- Transaction building is fast once account data is retrieved
- Consider caching dare state information for frequently accessed tokens 