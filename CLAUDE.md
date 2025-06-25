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