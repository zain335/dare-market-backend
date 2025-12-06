# Environment Setup Guide

This guide explains how to configure the darebackend to work with either a local Solana node or Solana devnet.

## Quick Start

### For Local Development (Local Solana Node)

1. Copy the local environment template:
   ```bash
   cp env.local.example .env
   ```

2. Start your local Solana test validator:
   ```bash
   solana-test-validator
   ```

3. Run the development server:
   ```bash
   npm run dev:local
   ```

### For Devnet Development

1. Copy the devnet environment template:
   ```bash
   cp env.devnet.example .env
   ```

2. Update the `.env` file with your Helius API key or other devnet RPC provider:
   ```bash
   SOLANA_RPC_URL=https://devnet.helius-rpc.com/?api-key=YOUR_API_KEY
   SOLANA_WS_RPC=wss://devnet.helius-rpc.com/?api-key=YOUR_API_KEY
   ```

3. Run the development server:
   ```bash
   npm run dev:devnet
   ```

## Environment Variables

### Required Variables

- `PROGRAM_ID`: The deployed dare_tokens program ID
  - Devnet: `GdTe7NFrM9y8mZLA7ie3YtTpqWg5RM1s4c8k2yXPDq5H`
  - Local: Same program ID if you've deployed it locally

- `SOLANA_RPC_URL`: HTTP RPC endpoint
  - Local: `http://127.0.0.1:8899`
  - Devnet: Your RPC provider URL (e.g., Helius, Alchemy, QuickNode)

- `SOLANA_WS_RPC`: WebSocket RPC endpoint (optional, falls back to HTTP)
  - Local: `ws://127.0.0.1:8900`
  - Devnet: Your WebSocket RPC provider URL

### Configuration Variables

- `FEE_RECIPIENT_ADDRESS`: Address that receives fees
- `TOKEN_PROGRAM_ADDRESS`: SPL Token program address
- `DARE_PAYOUT_MIN`: Minimum dare payout in lamports
- `DARE_PAYOUT_MAX`: Maximum dare payout in lamports

## Available Scripts

### Development Scripts

- `npm run dev`: Uses environment variables from `.env` file
- `npm run dev:local`: Forces local Solana node configuration
- `npm run dev:devnet`: Uses devnet with program ID override

### Indexer Scripts

- `npm run start:indexer`: Uses environment variables from `.env` file
- `npm run start:indexer:local`: Forces local Solana node configuration
- `npm run start:indexer:devnet`: Uses devnet with program ID override

### Production Scripts

- `npm run build`: Compile TypeScript to JavaScript
- `npm run start`: Run the compiled application

## Testing

Tests are configured to use a local Solana test validator by default. Make sure you have a local validator running when running tests:

```bash
npm test
```

## WebSocket Configuration

The realtime server automatically detects WebSocket URLs and uses them for Solana subscriptions when available. If `SOLANA_WS_RPC` is not provided or doesn't start with `ws://` or `wss://`, it falls back to using the HTTP RPC URL.

## Switching Between Environments

To easily switch between local and devnet:

1. Keep both `.env.local` and `.env.devnet` files
2. Copy the desired one to `.env`:
   ```bash
   # Switch to local
   cp env.local.example .env
   
   # Switch to devnet
   cp env.devnet.example .env
   ```
3. Restart your development server

## Troubleshooting

### Common Issues

1. **Program not found**: Ensure `PROGRAM_ID` matches your deployed program
2. **RPC connection errors**: Verify your RPC URLs are correct and accessible
3. **WebSocket connection failures**: Check that your WebSocket RPC URL is correct, or remove `SOLANA_WS_RPC` to use HTTP only

### Verifying Configuration

Check that your program is deployed correctly:

```bash
# For devnet
solana program show GdTe7NFrM9y8mZLA7ie3YtTpqWg5RM1s4c8k2yXPDq5H --url devnet

# For local
solana program show GdTe7NFrM9y8mZLA7ie3YtTpqWg5RM1s4c8k2yXPDq5H --url localhost
```
