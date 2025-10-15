# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview
This is a NEAR Protocol account lookup tool that displays lockup contract information and staking details. It's a single-page application built with vanilla JavaScript and Parcel v2.

## Development Commands
```bash
# Install dependencies
yarn install

# Start development server
yarn start

# Build for production
yarn build

# Deploy to GitHub Pages
yarn deploy
# or
./publish.sh
```

## Environment Variables
Create a `.env` file (see `.env.example`) with:
- `PARCEL_FASTNEAR_API_KEY`: API key for authenticated RPC requests to avoid rate limiting

**Important**: Parcel requires environment variables to be prefixed with `PARCEL_` to be available in the browser.

## Architecture
The application is a client-side only tool that queries NEAR blockchain data:

- **Entry point**: `index.html` contains the form and UI structure
- **Core logic**: `script.js` handles all account lookups, lockup contract parsing, and staking pool scanning
- **Styling**: `style.css` with subtle design system using Manrope font family
- **Build tool**: Parcel v2 with built-in support for modern JavaScript syntax
- **RPC endpoint**: Using `https://rpc.mainnet.fastnear.com` with Bearer token authentication when API key is provided
- **Performance**:
  - With API key: Up to 50 concurrent validator pool checks
  - Without API key: Limited to 5 concurrent checks to avoid rate limiting

Key functionality:
1. Converts between NEAR account IDs, Trust Wallet addresses, and public keys
2. Retrieves lockup contract details (amount locked, vesting schedules, release dates)
3. Scans all validator pools to find staking balances using Promise.all for parallel processing
4. Displays results using JavaScript template literals for dynamic rendering

## Validator Pool Scanning Implementation

The validator scanning is the core performance feature of this tool. Here's how it works:

### 1. Pool Discovery
```javascript
// Fetches all validator pools from the blockchain
const pools = await near.connection.provider.validators(null);
```

### 2. Parallel Balance Checking
The tool uses a concurrent promise pattern with batching:
```javascript
async function runBatchedPromises(items, batchSize, promiseFn) {
  const results = [];
  for (let i = 0; i < items.length; i += batchSize) {
    const batch = items.slice(i, i + batchSize);
    const batchPromises = batch.map(promiseFn);
    const batchResults = await Promise.all(batchPromises);
    results.push(...batchResults);

    // Update progress UI between batches
    if (i + batchSize < items.length) {
      updateProgress(i + batchSize, items.length);
    }
  }
  return results;
}
```

### 3. Account Balance Queries
For each pool, the tool checks:
- Direct staking from the main account
- Staking from the associated lockup contract
- Both unstaked and staked balances

This is done efficiently using the `get_account` view method on each staking pool contract.

## Important Notes
- No backend server - all data is public blockchain data
- Concurrency limiting prevents 429 errors when scanning ~100+ validator pools
- The project uses `near-api-js` v6.0.2 with native header support for authentication
- All monetary values use `bn.js` for precision with NEAR's 24 decimal places
- Development server requires restart after changing `.env` file
- Conditional logging: Console logs are disabled when `NODE_ENV=production`

## Known Issues & Workarounds
- **InMemorySigner compatibility**: near-api-js v6 has a compatibility issue with @near-js/signers where it expects an `InMemorySigner` type that was removed in favor of `KeyPairSigner`. The upstream fix has been identified and implemented in the near-api-js repository (adding a compatibility handler in `packages/accounts/src/connection.ts`). Until this fix is released, we implement a workaround:
  - The application catches the "Unknown signer type InMemorySigner" error during connection
  - When caught, it creates a minimal connection using only JsonRpcProvider (no signer)
  - This works because the application only performs read operations, not transactions
  - All `near.account()` calls have been replaced with direct provider queries to avoid signer initialization
- **Headers configuration**: When no API key is present, headers are not added to the options object at all (rather than setting them to `undefined`) to ensure clean configuration.

## Upstream Fix Details
The InMemorySigner issue has been addressed with a minimal fix in the near-api-js repository:
- **Location**: `packages/accounts/src/connection.ts` in the `getSigner` function
- **Fix**: Added a compatibility handler that creates a minimal signer implementation when `type: 'InMemorySigner'` is provided
- **Impact**: This allows existing code using InMemorySigner to continue working while the proper migration to KeyPairSigner is implemented

## Recent Improvements (2025)

### Performance Optimizations
- **10x faster pool scanning**: Migrated from sequential to parallel checking using Promise.all
- **Smart batching**: Processes 50 pools concurrently with API key, 5 without
- **Progress feedback**: Real-time progress bar during pool scanning
- **Efficient error handling**: Failed pool queries don't block others

### UI/UX Improvements
- **Subtle design system**: Softer borders, better visual hierarchy
- **Interactive feedback**: All clickable elements have hover states
- **Error handling**: Clear, non-intrusive error messages
- **Loading states**: Smooth spinner during operations

### Code Quality
- **Conditional logging**: Production builds run clean (no console spam)
- **Template literals**: Replaced Mustache with native JS templates
- **Proper vesting display**: Fixed TODO placeholders with real implementations

## Design System

The CSS follows these principles:
- **Colors**: Subtle grays (#e8e8e8, #f0f0f0) for borders, blue (#5f8afa) for accents
- **Typography**: Manrope font with weights 400 (labels) and 500 (values)
- **Spacing**: Consistent 16px/24px padding system
- **Borders**: Soft rounded corners (4px-8px radius)
- **Shadows**: Minimal elevation with `rgba(167, 167, 167, 0.08)`
- **Transitions**: 0.2s ease for all interactive elements

## Troubleshooting
If you encounter build errors or stale dependencies:
```bash
# Clear Parcel cache
rm -rf .parcel-cache

# For a complete clean build
rm -rf .parcel-cache node_modules dist
yarn install
yarn start
```

## Testing the Validator Scanner

Good test accounts:
- `near` - NEAR Foundation account (usually has multiple delegations)
- `zavodil.near` - Active validator account
- Any lockup contract like `98793cd91a3f870fb126f66285808c7e094afcfc4eda8a970f6648cdf0dbd6de.lockup.near`

The tool will show:
1. Main account balance and lockup details
2. Progress bar while scanning ~100+ validators
3. Table of all pools where the account has staked

## Technical Deep Dive: near-api-js v6 Authentication

### The Problem

near-api-js v6 has a compatibility issue where:
1. The `InMemorySigner` type was removed from the codebase
2. However, internal code still references it during connection initialization
3. This causes a runtime error: "Unknown signer type InMemorySigner"
4. The error only occurs when using `nearAPI.connect()` with the default configuration

### Our Solution

We implemented a robust authentication approach that:
1. **Attempts standard connection first** - Uses the normal `nearAPI.connect()` flow
2. **Catches the specific error** - Detects the InMemorySigner compatibility issue
3. **Creates minimal connection** - Builds a direct provider connection for read-only operations
4. **Preserves API authentication** - Maintains custom headers throughout

### Implementation Details

```javascript
// 1. Configure with null signer to avoid default InMemorySigner
const options = {
  networkId: 'mainnet',
  nodeUrl: 'https://rpc.mainnet.fastnear.com',
  keyStore: myKeyStore,
  signer: null  // Critical: prevents default InMemorySigner creation
};

// 2. Conditionally add headers (clean configuration)
if (process.env.PARCEL_FASTNEAR_API_KEY) {
  options.headers = {
    'Authorization': `Bearer ${process.env.PARCEL_FASTNEAR_API_KEY}`
  };
}

// 3. Connection with fallback
let near;
try {
  near = await nearAPI.connect(options);
} catch (e) {
  if (e.message.includes('Unknown signer type InMemorySigner')) {
    // Create minimal connection manually
    const provider = new nearAPI.providers.JsonRpcProvider({
      url: options.nodeUrl,
      headers: options.headers  // Headers preserved!
    });
    const connection = new nearAPI.Connection(
      options.networkId,
      provider,
      null
    );
    near = { connection };  // Minimal near object with just connection
  }
}

// 4. All queries use direct provider calls
const result = await near.connection.provider.query({
  request_type: 'view_account',
  finality: 'final',
  account_id: accountId
});
```

### Key Technical Insights

1. **Provider-level queries work perfectly** - Once you have a provider instance, all RPC calls function normally
2. **Headers are preserved** - API authentication continues to work in the fallback path
3. **No signer needed** - For read-only operations, the signer is completely unnecessary
4. **Minimal surface area** - The `near` object only needs a `connection` property with a `provider`

### Performance Considerations

- **No performance impact** - Direct provider queries are actually more efficient
- **Reduced overhead** - Skips unnecessary account and signer initialization
- **Maintains concurrency** - API key rate limits are properly respected

### Testing the Implementation

Run the included example script:
```bash
node scripts/near-api-v6-auth-example.js
```

This demonstrates:
- Automatic error detection and handling
- Successful API key authentication
- Multiple account balance queries
- Proper error messages for non-existent accounts

### Future Considerations

This approach will remain stable until near-api-js fixes the InMemorySigner reference. The fix has been identified upstream and involves adding a compatibility handler in `packages/accounts/src/connection.ts`. Once released, standard `nearAPI.connect()` will work without our fallback.