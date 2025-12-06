# Dare Acceptance System

This document describes the dare acceptance functionality for the Solana dare system, allowing players to join open dares with support for up to 3 players per dare.

## Overview

The system provides two main acceptance methods:
- **First Accept** (`acceptDare`): For the initial player to accept an open dare
- **Multi Accept** (`acceptDareMulti`): For additional players (2nd and 3rd) to join an already accepted dare

## API Endpoints

### GET /dare/state/:tokenMint

Retrieves the current state of a dare.

**Parameters:**
- `tokenMint` (path): The token mint address of the dare

**Response:**
```json
{
  "success": true,
  "dareState": {
    "creator": "string",
    "payoutAmount": "string",
    "dareStatus": "open|accepted|completed|failed|withdrawn",
    "tradeStatus": "closed|open|migrationRequired|migrated|banned|withdrawn",
    "tokenProgram": "string",
    "createdAt": "string",
    "isBlocked": false,
    "tokenMint": "string",
    "submitters": ["string|null", "string|null", "string|null"],
    "openTimestamp": "string",
    "openDuration": "string",
    "hasExpired": false,
    "availableSlots": 3
  }
}
```

### POST /dare/accept

Accepts a dare (first accept or multi accept).

**Request Body:**
```json
{
  "playerPublicKey": "string",
  "tokenMint": "string",
  "isMultiAccept": false
}
```

**Parameters:**
- `playerPublicKey`: Player's wallet address accepting the dare
- `tokenMint`: Token mint address of the dare to accept
- `isMultiAccept`: `false` for first accept, `true` for additional players (optional, defaults to `false`)

**Response (Success):**
```json
{
  "success": true,
  "transaction": "base64-encoded-transaction",
  "tokenMintAddress": "string",
  "dareStateAddress": "string",
  "playerSlot": 0,
  "dareStatus": "accepted",
  "tradeStatus": "open"
}
```

**Response (Error):**
```json
{
  "success": false,
  "error": "Error message"
}
```

## Business Logic

### First Accept Flow (`isMultiAccept: false`)

1. **Validation Checks:**
   - System is enabled via configuration
   - Dare status is "Open"
   - Dare hasn't expired (current time <= open_timestamp + open_duration)
   - Player public key and token mint are valid

2. **State Changes:**
   - Dare status: "Open" → "Accepted"
   - Trade status: "Closed" → "Open"
   - Player added to `submitters[0]`
   - `DareAccepted` event emitted

### Multi Accept Flow (`isMultiAccept: true`)

1. **Validation Checks:**
   - System is enabled via configuration
   - Dare status is "Accepted" (not "Open")
   - Player hasn't already accepted this dare
   - Available slots exist (less than 3 players)

2. **State Changes:**
   - Player added to next available slot (`submitters[1]` or `submitters[2]`)
   - Dare status remains "Accepted"
   - Trade status remains "Open"
   - `DareAccepted` event emitted

## Player Slots

The system supports up to 3 players per dare:
- **Slot 0**: First player (via `acceptDare`)
- **Slot 1**: Second player (via `acceptDareMulti`)
- **Slot 2**: Third player (via `acceptDareMulti`)

Players are assigned to the next available slot automatically.

## Error Codes

### Validation Errors
- `Invalid player public key format`
- `Invalid token mint address format`
- `isMultiAccept must be a boolean`

### Business Logic Errors
- `Dare not found or invalid state`
- `Dare system is currently disabled`
- `Dare must be in Open status for first accept`
- `Dare must be in Accepted status for multi-accept`
- `Dare has expired and cannot be accepted`
- `Player has already accepted this dare`
- `All player slots are filled`

## Usage Examples

### 1. Check Dare State

```bash
curl -X GET "http://localhost:3000/dare/state/TokenMintAddressHere"
```

### 2. First Player Accepts Dare

```bash
curl -X POST "http://localhost:3000/dare/accept" \
  -H "Content-Type: application/json" \
  -d '{
    "playerPublicKey": "PlayerWalletAddressHere",
    "tokenMint": "TokenMintAddressHere",
    "isMultiAccept": false
  }'
```

### 3. Second Player Joins Dare

```bash
curl -X POST "http://localhost:3000/dare/accept" \
  -H "Content-Type: application/json" \
  -d '{
    "playerPublicKey": "SecondPlayerWalletAddressHere", 
    "tokenMint": "TokenMintAddressHere",
    "isMultiAccept": true
  }'
```

### 4. Third Player Joins Dare

```bash
curl -X POST "http://localhost:3000/dare/accept" \
  -H "Content-Type: application/json" \
  -d '{
    "playerPublicKey": "ThirdPlayerWalletAddressHere",
    "tokenMint": "TokenMintAddressHere", 
    "isMultiAccept": true
  }'
```

## Token Program Compatibility

The system supports both token programs:
- **SPL-Token** (`TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA`)
- **SPL-Token-2022** (`TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb`)

Players can switch between token programs mid-dare, maintaining full compatibility.

## State Transitions

```
Open Dare → [acceptDare()] → Accepted Dare (trade_status: Open)
Accepted Dare → [acceptDareMulti()] → Accepted Dare (additional players)
```

## Events

The system emits `DareAccepted` events with:
- `id`: Token mint public key
- `player`: Accepting player's public key

## Implementation Details

### PDA Derivation
- **Config PDA**: `["DARE.CONFIG"]`
- **Dare State PDA**: `["DARE.STATE", token_mint]`
- **Token Vault PDA**: `["DARE.TOKEN_VAULT", token_mint, dare_state]`

### Account Structure
Required accounts for accept transactions:
- `player` (signer, mutable)
- `config` (PDA)
- `dare_state` (mutable, PDA)
- `dare_creator` (mutable, validated)
- `token_mint`
- `system_program`

### Clock-Based Expiration
Dares expire when: `current_time > open_timestamp + open_duration`

## Testing

The system includes comprehensive tests covering:
- ✅ Single player acceptance
- ✅ Multi-player acceptance (up to 3 players)
- ✅ Expired dare rejection
- ✅ Token program compatibility
- ✅ Error handling for edge cases
- ✅ State transition validation
- ✅ Concurrent acceptance scenarios

## Security Considerations

- All inputs are validated for correct format
- PDA derivation ensures account security
- System can be disabled via configuration
- Player slots are limited to prevent overflow
- Expiration checks prevent stale dare acceptance
- Duplicate player prevention

## Future Enhancements

- Dynamic player limits (configurable max players)
- Time-based player slots (different join windows)
- Player removal/withdrawal functionality
- Enhanced event data for better tracking 