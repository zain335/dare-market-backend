# Authentication Middleware

## Privy Identity Token Authentication

This middleware verifies Privy identity tokens using the `@privy-io/node` SDK. It fetches full user data including linked accounts (wallets, emails, socials) from Privy's API.

### Configuration

Add these environment variables to your `.env` file:

```bash
PRIVY_APP_ID=your-privy-app-id
PRIVY_APP_SECRET=your-privy-app-secret
```

Get these values from your Privy Dashboard → Settings → API Keys.

**Important:** Make sure to enable identity tokens in your Privy Dashboard → Settings → Login methods.

### Usage

#### Protect a Single Route

```typescript
import { authenticatePrivyToken } from '../middleware/auth-middleware';

router.get('/protected-endpoint', authenticatePrivyToken, (req, res) => {
  // Access full Privy user data
  const userId = req.user?.id;                                              // Privy DID
  const wallets = req.user?.linked_accounts.filter(a => a.type === 'wallet'); // Connected wallets
  const email = req.user?.linked_accounts.find(a => a.type === 'email');     // Email account
  const createdAt = req.user?.created_at;                                   // Account creation date

  res.json({
    message: 'Protected data',
    userId: userId,
    walletCount: wallets?.length || 0
  });
});
```

#### Protect Multiple Routes

```typescript
import { authenticatePrivyToken } from '../middleware/auth-middleware';

// Apply to all routes in this router
router.use(authenticatePrivyToken);

router.get('/profile', (req, res) => {
  res.json({ userId: req.user?.id });
});

router.post('/update', (req, res) => {
  const userId = req.user!.id;
  // ... update logic
});
```

### req.user Structure (Privy User Object)

After successful authentication, `req.user` contains the full Privy User object:

```typescript
{
  id: string;                    // User's Privy DID (e.g., "did:privy:...")
  created_at: number;            // Unix timestamp when user was created
  linked_accounts: Array<{       // All connected accounts
    type: string;                // 'wallet' | 'email' | 'google' | 'twitter' | etc.
    address?: string;            // For wallet type (Ethereum address, Solana pubkey)
    verified_at?: number;        // When this account was verified
    // ... other account-specific fields
  }>;
  mfa_methods?: Array<{          // Multi-factor authentication methods
    type: string;
    // ... MFA details
  }>;
  // ... additional user metadata
}
```

**Common Use Cases:**

```typescript
// Get user's wallet address
const wallet = req.user?.linked_accounts.find(a => a.type === 'wallet');
const walletAddress = wallet?.address;

// Get user's email
const emailAccount = req.user?.linked_accounts.find(a => a.type === 'email');
const email = emailAccount?.address;

// Check if user has verified email
const hasVerifiedEmail = req.user?.linked_accounts.some(
  a => a.type === 'email' && a.verified_at
);
```

### Error Responses

#### Missing Token (401)
```json
{
  "success": false,
  "error": "No identity token provided",
  "code": "NO_TOKEN"
}
```

#### Expired Token (401)
```json
{
  "success": false,
  "error": "Identity token has expired",
  "code": "TOKEN_EXPIRED"
}
```

#### Invalid Token (401)
```json
{
  "success": false,
  "error": "Invalid identity token",
  "code": "INVALID_TOKEN"
}
```

#### Verification Failed (401)
```json
{
  "success": false,
  "error": "Identity token verification failed",
  "code": "VERIFICATION_FAILED"
}
```

#### Configuration Error (500)
```json
{
  "success": false,
  "error": "Authentication not configured",
  "code": "CONFIG_ERROR"
}
```

### Token Sources

The middleware accepts identity tokens from three sources (in order of priority):

1. **Authorization Header** (recommended):
   ```
   Authorization: Bearer <identity-token>
   ```

2. **Cookie** (automatic with Privy frontend):
   ```
   Cookie: privy-id-token=<identity-token>
   ```

3. **Custom Header**:
   ```
   privy-id-token: <identity-token>
   ```

### Frontend Integration

#### React with Privy SDK

```typescript
import { usePrivy } from '@privy-io/react-auth';

const MyComponent = () => {
  const { getAccessToken } = usePrivy();

  const callAPI = async () => {
    try {
      // Get identity token from Privy
      const idToken = await getAccessToken();

      const response = await fetch('https://your-api.com/api/protected-endpoint', {
        headers: {
          'Authorization': `Bearer ${idToken}`,
          'Content-Type': 'application/json'
        }
      });

      if (response.status === 401) {
        const error = await response.json();

        // Handle expired token
        if (error.code === 'TOKEN_EXPIRED') {
          console.log('Token expired, re-authenticating...');
          // Privy SDK will handle token refresh automatically
          const newToken = await getAccessToken();
          // Retry request with new token
        }
      }

      return await response.json();
    } catch (error) {
      console.error('API call failed:', error);
    }
  };

  return <button onClick={callAPI}>Call Protected API</button>;
};
```

#### Alternative: Using Cookie (Automatic)

If your frontend uses Privy's session cookies, the middleware will automatically read the `privy-id-token` cookie:

```typescript
// No Authorization header needed if cookie is present
const response = await fetch('https://your-api.com/api/protected-endpoint', {
  credentials: 'include', // Include cookies in request
  headers: {
    'Content-Type': 'application/json'
  }
});
```

### Testing

#### With Valid Identity Token
```bash
curl -H "Authorization: Bearer <valid-identity-token>" \
     -H "Content-Type: application/json" \
     https://your-api.com/api/protected-endpoint
```

#### Without Token
```bash
curl https://your-api.com/api/protected-endpoint
# Expected: 401 {"success": false, "error": "No identity token provided", "code": "NO_TOKEN"}
```

#### With Expired Token
```bash
curl -H "Authorization: Bearer <expired-identity-token>" \
     https://your-api.com/api/protected-endpoint
# Expected: 401 {"success": false, "error": "Identity token has expired", "code": "TOKEN_EXPIRED"}
```

#### Using Custom Header
```bash
curl -H "privy-id-token: <identity-token>" \
     -H "Content-Type: application/json" \
     https://your-api.com/api/protected-endpoint
```

### Getting an Identity Token

To get an identity token for testing:

1. **From Privy Dashboard**: Not available - identity tokens are only issued to authenticated users
2. **From Frontend**: Use `getAccessToken()` from `@privy-io/react-auth`
3. **For Testing**: Use a tool like Postman with Privy authentication, or implement a test endpoint that returns the token after login

### Security Features

- ✅ Cryptographic verification via Privy SDK
- ✅ Automatic token validation (signature, expiration, audience)
- ✅ Full user data fetching from Privy API
- ✅ Multiple token source support (header, cookie, custom header)
- ✅ Descriptive error codes for client-side handling
- ✅ Opt-in per route (apply globally or selectively)
- ✅ Full TypeScript support with Privy User type
- ✅ Singleton client pattern for efficiency

---

## Wallet Validation Middleware

### Overview

The `validateWalletOwnership` middleware ensures that a wallet address from route parameters belongs to the authenticated user's **embedded Privy wallets** on the Solana blockchain.

This is useful for protecting endpoints where users should only access their own wallet data.

### Prerequisites

- **Must be used AFTER** `authenticatePrivyToken` middleware (requires `req.user`)
- Route must have a `:wallet` parameter

### What Qualifies as an "Embedded Wallet"?

The middleware validates that the wallet matches these criteria from `req.user.linked_accounts`:

```typescript
{
  type: 'wallet',
  chain_type: 'solana',           // Only Solana wallets
  wallet_client: 'privy',         // Managed by Privy
  connector_type: 'embedded',     // Embedded wallets (not external)
  address: '<wallet-address>',
  // ... other fields
}
```

**Excluded**: External wallets (Phantom, Solflare, etc.) even if connected to the same user.

### Usage

#### Protect a Single Route

```typescript
import { authenticatePrivyToken } from '../middleware/auth-middleware';
import { validateWalletOwnership } from '../middleware/wallet-validation-middleware';

// Both auth and wallet validation
router.get('/profile/:wallet',
  authenticatePrivyToken,      // Step 1: Verify identity token
  validateWalletOwnership,     // Step 2: Verify wallet ownership
  (req, res) => {
    const { wallet } = req.params;
    // wallet is guaranteed to be user's embedded Privy wallet
    res.json({ wallet, userId: req.user?.id });
  }
);
```

#### Protect Multiple Routes with Wallet Param

```typescript
import { authenticatePrivyToken } from '../middleware/auth-middleware';
import { validateWalletOwnership } from '../middleware/wallet-validation-middleware';

const walletRouter = express.Router({ mergeParams: true });

// Apply to all routes in this router
walletRouter.use(authenticatePrivyToken);
walletRouter.use(validateWalletOwnership);

walletRouter.get('/profile/:wallet', (req, res) => {
  res.json({ message: 'Wallet authorized' });
});

walletRouter.post('/settings/:wallet', (req, res) => {
  // Update wallet settings
});

app.use('/api/wallet', walletRouter);
```

### Error Responses

#### Missing req.user (401)
```json
{
  "success": false,
  "error": "Unauthorized wallet"
}
```
**Cause**: `authenticatePrivyToken` middleware not applied before this middleware.

#### Missing :wallet Parameter (400)
```json
{
  "success": false,
  "error": "Wallet parameter required"
}
```
**Cause**: Route doesn't have `:wallet` in the path.

#### Wallet Not Authorized (401)
```json
{
  "success": false,
  "error": "Unauthorized wallet"
}
```
**Cause**: The wallet address doesn't match any of the user's embedded Privy Solana wallets.

**Common Reasons**:
- User trying to access another user's wallet
- Wallet is an external wallet (not Privy-managed)
- Wallet is on a different chain (Ethereum, Polygon, etc.)
- Wallet address typo or case mismatch

### Testing

#### With Authorized Wallet

```bash
# Step 1: Get identity token and user's embedded wallet address
# (From your frontend or Privy Dashboard)

# Step 2: Make request with user's embedded wallet
curl -H "Authorization: Bearer <identity-token>" \
     https://your-api.com/api/profile/2KYqfxWByHmAaMusM1MFunnQcgvtUrZc9EPZ8iLEaQ5S

# Expected: 200 OK (if wallet belongs to user)
```

#### With Unauthorized Wallet

```bash
# Using someone else's wallet address
curl -H "Authorization: Bearer <identity-token>" \
     https://your-api.com/api/profile/SomeOtherWalletAddress123

# Expected: 401 {"success": false, "error": "Unauthorized wallet"}
```

#### Without Authentication

```bash
curl https://your-api.com/api/profile/2KYqfxWByHmAaMusM1MFunnQcgvtUrZc9EPZ8iLEaQ5S

# Expected: 401 (from authenticatePrivyToken middleware)
```

### How It Works

1. **Extract Wallet**: Gets wallet address from `req.params.wallet`
2. **Filter Accounts**: Filters `req.user.linked_accounts` for:
   - `type === 'wallet'`
   - `chain_type === 'solana'`
   - `wallet_client === 'privy'`
   - `connector_type === 'embedded'`
3. **Match Address**: Checks if any filtered wallet's `address` matches (case-insensitive)
4. **Authorize**: Returns 401 if no match, calls `next()` if authorized

### Logging

The middleware logs all validation attempts:

```
[WALLET_VALIDATION] User did:privy:abc123 has 12 embedded Solana wallets
[WALLET_VALIDATION] Authorized: User did:privy:abc123 accessing wallet 2KYqfx...
```

Failed attempts are logged as warnings:

```
[WALLET_VALIDATION] Unauthorized wallet access attempt: User did:privy:abc123 tried to access wallet BadWallet123
```

### Security Considerations

- ✅ Case-insensitive address matching (prevents bypass via case changes)
- ✅ Only validates Privy-managed embedded wallets (excludes external)
- ✅ Requires authentication first (no wallet check without identity verification)
- ✅ Comprehensive logging for security audits
- ✅ No information leakage (same error for missing wallet or wrong user)
