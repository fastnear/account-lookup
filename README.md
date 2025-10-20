# NEAR Account Lookup Tool

A simple web tool to look up NEAR lockup contracts and find where accounts are staking.

## What it does

1. **Looks up lockup contracts** - Enter any NEAR account to find its associated lockup contract and vesting details
2. **Finds staking positions** - Automatically scans ALL validator pools (~100+) to see where the account is delegating
3. **Shows balances** - Displays locked amounts, vesting schedules, and staking balances

## How the validator scanning works

When you search for an account, the tool:

1. Fetches a list of all active validator pools from the blockchain
2. Checks each pool in parallel to see if your account has staked there
3. Shows any pools where you have a balance (both from main account and lockup contract)

The parallel checking is the secret sauce - instead of checking pools one-by-one (which would take forever), it uses `Promise.all` to check up to 50 pools simultaneously.

## Quick Start

```bash
# Install dependencies
yarn

# Start dev server (opens at localhost:1234)
yarn start
```

## Performance Tips

Create a `.env` file with a FastNEAR API key to avoid rate limits:

```
PARCEL_FASTNEAR_API_KEY=your_api_key_here
```

With an API key: Scans 50 pools at once (fast!)
Without: Limited to 5 at a time (slower but still works)

## near-api-js v6 Authentication with Headers

We encountered an interesting compatibility issue with near-api-js v6 and the InMemorySigner. Here's how we handle API key authentication with FastNEAR.

**Try it yourself**: Run the example script to see the authentication approach in action:
```bash
# Check 3 accounts (default)
node scripts/near-api-v6-auth-example.js

# Check 5 accounts
node scripts/near-api-v6-auth-example.js 5
```

```javascript
// Create options with headers for near-api-js v6
// We need to provide an explicit signer to prevent the default InMemorySigner
const myKeyStore = new nearAPI.keyStores.InMemoryKeyStore();

const options = {
  networkId: NETWORK_ID,
  nodeUrl: "https://rpc.mainnet.fastnear.com",
  keyStore: myKeyStore,
  // Provide a null signer to avoid the InMemorySigner error
  signer: null
};

// Only add headers if API key is present
if (process.env.PARCEL_FASTNEAR_API_KEY) {
  options.headers = {
    "Authorization": `Bearer ${process.env.PARCEL_FASTNEAR_API_KEY}`
  };
}

// Create a custom connection to avoid the InMemorySigner issue
let near;
try {
  near = await nearAPI.connect(options);
} catch (e) {
  if (e.message.includes("Unknown signer type InMemorySigner")) {
    logger.log("Working around InMemorySigner issue, creating minimal connection");
    // Create a minimal Near instance with just the provider
    const provider = new nearAPI.providers.JsonRpcProvider({
      url: options.nodeUrl,
      headers: options.headers
    });
    const connection = new nearAPI.Connection(
      options.networkId,
      provider,
      null // no signer needed for read-only operations
    );
    near = { connection };
  } else {
    throw e;
  }
}

// Now all queries use direct provider calls instead of account methods:
const accountState = await near.connection.provider.query({
  request_type: "view_account",
  finality: "final",
  account_id: accountId
});
```

This approach enables:
- ✅ API key authentication with custom headers
- ✅ Read-only blockchain queries without a signer
- ✅ Compatibility with near-api-js v6 despite the InMemorySigner removal

**Why this approach is needed**: near-api-js v6 has a bug where it still internally references `InMemorySigner` even though the type was removed. This only affects the initial connection - once you have a provider instance, all queries work perfectly.

**Note on deprecation warnings**: You may see warnings about `connect` and `Connection` being deprecated. These can be safely ignored for now - the library still uses these internally, and the authentication approach continues to function correctly.

## Tech Stack

- Vanilla JavaScript (no frameworks)
- Parcel bundler
- near-api-js for blockchain queries

That's it! Simple tool, does one thing well.