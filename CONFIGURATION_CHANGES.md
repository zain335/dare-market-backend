# Configuration Changes Summary

This document summarizes the changes made to enable easy switching between local Solana node and devnet configurations.

## Files Modified

### 1. Environment Configuration Files Created
- `env.local.example` - Template for local Solana node development
- `env.devnet.example` - Template for devnet development
- `ENVIRONMENT_SETUP.md` - Comprehensive setup guide

### 2. Core Application Files Updated

#### `src/realtime/realtime-server.ts`
- ✅ Added `SOLANA_WS_RPC` support for WebSocket connections
- ✅ Updated `PROGRAM_ID` to use environment variable with devnet default
- ✅ Added automatic WebSocket URL detection and fallback logic

#### `src/indexer/index.ts` 
- ✅ Added `SOLANA_WS_RPC` support for subscriptions
- ✅ Added WebSocket URL detection with HTTP fallback

#### `package.json`
- ✅ Updated scripts to be environment-agnostic
- ✅ Added specific `dev:local` and `dev:devnet` scripts
- ✅ Added specific `start:indexer:local` and `start:indexer:devnet` scripts

## Key Environment Variables

| Variable | Local Value | Devnet Value | Description |
|----------|-------------|--------------|-------------|
| `SOLANA_RPC_URL` | `http://127.0.0.1:8899` | `https://devnet.helius-rpc.com/?api-key=...` | HTTP RPC endpoint |
| `SOLANA_WS_RPC` | `ws://127.0.0.1:8900` | `wss://devnet.helius-rpc.com/?api-key=...` | WebSocket RPC endpoint |
| `PROGRAM_ID` | `GdTe7NFrM9y8mZLA7ie3YtTpqWg5RM1s4c8k2yXPDq5H` | `GdTe7NFrM9y8mZLA7ie3YtTpqWg5RM1s4c8k2yXPDq5H` | Deployed program address |

## Available NPM Scripts

### Development Scripts
```bash
npm run dev              # Uses .env file configuration
npm run dev:local        # Forces local Solana node
npm run dev:devnet       # Forces devnet with program ID override
```

### Indexer Scripts
```bash
npm run start:indexer         # Uses .env file configuration
npm run start:indexer:local   # Forces local Solana node
npm run start:indexer:devnet  # Forces devnet with program ID override
```

## Quick Switch Commands

### Switch to Local Development
```bash
cp env.local.example .env
npm run dev:local
```

### Switch to Devnet Development
```bash
cp env.devnet.example .env
# Edit .env to add your Helius API key
npm run dev:devnet
```

## WebSocket Enhancements

The system now automatically:
- ✅ Detects WebSocket URLs (`ws://` or `wss://`) for subscriptions
- ✅ Falls back to HTTP RPC if WebSocket is unavailable
- ✅ Uses appropriate connection type for realtime server and indexer

## Testing the Configuration

### Local Node Test
1. Start local validator: `solana-test-validator`
2. Run: `npm run dev:local`
3. Verify logs show connection to `http://127.0.0.1:8899`

### Devnet Test
1. Configure `.env` with devnet RPC URLs
2. Run: `npm run dev:devnet`
3. Verify logs show connection to your devnet RPC provider

## Program ID Configuration

The program ID `GdTe7NFrM9y8mZLA7ie3YtTpqWg5RM1s4c8k2yXPDq5H` is now:
- ✅ Consistently used across all components
- ✅ Configurable via `PROGRAM_ID` environment variable
- ✅ Set as default in IDL type definitions

## Migration Benefits

✅ **Easy Environment Switching**: Copy template files to switch contexts
✅ **WebSocket Support**: Improved performance for devnet subscriptions  
✅ **Consistent Configuration**: All components use same environment variables
✅ **Fallback Logic**: Graceful degradation when WebSocket isn't available
✅ **Developer Experience**: Clear scripts and documentation for setup
