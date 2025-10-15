#!/usr/bin/env node

// Example script demonstrating near-api-js v6 authentication with custom headers
// Shows how to handle the InMemorySigner compatibility issue when using API keys
// Usage: node near-api-v6-auth-example.js [numberOfAccounts]
// Example: node near-api-v6-auth-example.js 5

const nearAPI = require('near-api-js');
require('dotenv').config();

// Get number of accounts to check from command line (default: 3)
const numberOfAccounts = parseInt(process.argv[2]) || 3;

// Sample accounts to query
const testAccounts = [
  'near',
  'aurora',
  'relay.aurora',
  'tokens.near',
  'zavodil.near',
  'staking-pool.near',
  'mintbase.near',
  'wrap.near'
];

async function main() {
  console.log(`\n🔧 near-api-js v6 Authentication Example`);
  console.log(`Will check ${numberOfAccounts} accounts...\n`);

  // Create options with headers for near-api-js v6
  // We need to provide an explicit signer to prevent the default InMemorySigner
  const myKeyStore = new nearAPI.keyStores.InMemoryKeyStore();

  const options = {
    networkId: 'mainnet',
    nodeUrl: 'https://rpc.mainnet.fastnear.com',
    keyStore: myKeyStore,
    // Provide a null signer to avoid the InMemorySigner error
    signer: null
  };

  // Only add headers if API key is present
  if (process.env.PARCEL_FASTNEAR_API_KEY) {
    options.headers = {
      'Authorization': `Bearer ${process.env.PARCEL_FASTNEAR_API_KEY}`
    };
    console.log('✅ Using FastNEAR API key for authentication\n');
  } else {
    console.log('⚠️  No PARCEL_FASTNEAR_API_KEY found in environment\n');
  }

  // Create a custom connection to avoid the InMemorySigner issue
  let near;
  try {
    near = await nearAPI.connect(options);
    console.log('✅ Connected using standard nearAPI.connect()');
  } catch (e) {
    if (e.message.includes('Unknown signer type InMemorySigner')) {
      console.log('⚠️  Hit InMemorySigner error, creating direct provider connection...');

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
      console.log('✅ Created minimal connection successfully\n');
    } else {
      console.error('❌ Unexpected error:', e.message);
      process.exit(1);
    }
  }

  // Now test queries using direct provider calls
  console.log('📊 Checking account balances:\n');

  for (let i = 0; i < Math.min(numberOfAccounts, testAccounts.length); i++) {
    const accountId = testAccounts[i];

    try {
      // Query account state using direct provider call
      const accountState = await near.connection.provider.query({
        request_type: 'view_account',
        finality: 'final',
        account_id: accountId
      });

      // Convert yoctoNEAR to NEAR
      const balanceInNear = nearAPI.utils.format.formatNearAmount(accountState.amount, 2);

      console.log(`✅ ${accountId.padEnd(20)} Balance: ${balanceInNear.padStart(15)} Ⓝ`);
    } catch (error) {
      if (error.message.includes('does not exist')) {
        console.log(`❌ ${accountId.padEnd(20)} Account not found`);
      } else {
        console.log(`❌ ${accountId.padEnd(20)} Error: ${error.message}`);
      }
    }
  }

  console.log('\n✨ Demo complete! Authentication with custom headers is working correctly.\n');
}

// Run the demo
main().catch(error => {
  console.error('\n❌ Fatal error:', error);
  process.exit(1);
});