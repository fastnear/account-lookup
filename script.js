import "regenerator-runtime";

import * as nearAPI from "near-api-js";
import BN from "bn.js";
import sha256 from "js-sha256";
import { decode } from "bs58";
// Removed Mustache - using template literals instead
const DOES_NOT_EXIST = " doesn't exist";

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Time conversion constants
const NANOSECONDS_IN_MILLISECOND = 1_000_000;
const NANOSECONDS_IN_SECOND = 1_000_000_000;
const SECONDS_IN_MINUTE = 60;
const MINUTES_IN_HOUR = 60;
const HOURS_IN_DAY = 24;

// Network constants
const NETWORK_ID = "mainnet";
const LOCKUP_MASTER_ACCOUNT = "lockup.near";

// Conditional logging based on NODE_ENV
const logger = {
  log: (...args) => {
    if (process.env.NODE_ENV !== 'production') {
      console.log(...args);
    }
  },
  error: (...args) => {
    if (process.env.NODE_ENV !== 'production') {
      console.error(...args);
    }
  },
  warn: (...args) => {
    if (process.env.NODE_ENV !== 'production') {
      console.warn(...args);
    }
  }
};

function accountToLockup(masterAccountId, accountId) {
  return `${sha256(Buffer.from(accountId))
    .toString("hex")
    .slice(0, 40)}.${masterAccountId}`;
}

function prepareAccountId(data) {
  if (data.toLowerCase().endsWith(".near")) {
    return data
      .replace("@", "")
      .replace("https://wallet.near.org/send-money/", "")
      .toLowerCase();
  }
  if (data.length === 64 && !data.startsWith("ed25519:")) {
    return data;
  }
  let publicKey;
  if (data.startsWith("NEAR")) {
    publicKey = decode(data.slice(4)).slice(0, -4);
  } else {
    publicKey = decode(data.replace("ed25519:", ""));
  }
  return publicKey.toString("hex");
}

const readOption = (reader, f, defaultValue) => {
  let x = reader.read_u8();
  return x === 1 ? f() : defaultValue;
};

async function viewLockupState(connection, contractId) {
  const result = await connection.provider.sendJsonRpc("query", {
    request_type: "view_state",
    finality: "final",
    account_id: contractId,
    prefix_base64: "U1RBVEU=",
  });
  let value = Buffer.from(result.values[0].value, "base64");
  let reader = new nearAPI.utils.serialize.BinaryReader(value);
  let owner = reader.read_string();
  let lockupAmount = reader.read_u128().toString();
  let terminationWithdrawnTokens = reader.read_u128().toString();
  let lockupDuration = reader.read_u64().toString();
  let releaseDuration = readOption(
    reader,
    () => reader.read_u64().toString(),
    "0"
  );
  let lockupTimestamp = readOption(
    reader,
    () => reader.read_u64().toString(),
    "0"
  );
  let tiType = reader.read_u8();
  let transferInformation;
  if (tiType === 0) {
    transferInformation = {
      transfers_timestamp: reader.read_u64(),
    };
  } else {
    transferInformation = {
      transfer_poll_account_id: reader.read_string(),
    };
  }
  let vestingType = reader.read_u8();
  let vestingInformation;
  switch (vestingType) {
    case 1:
      vestingInformation = {
        vestingHash: reader.read_array(() => reader.read_u8()),
      };
      break;
    case 2:
      let start = reader.read_u64();
      let cliff = reader.read_u64();
      let end = reader.read_u64();
      vestingInformation = { start, cliff, end };
      break;
    case 3:
      let unvestedAmount = reader.read_u128();
      let terminationStatus = reader.read_u8();
      vestingInformation = { unvestedAmount, terminationStatus };
      break;
    default:
      vestingInformation = { type: "None", description: "No vesting information" };
      break;
  }

  return {
    owner,
    lockupAmount: new BN(lockupAmount),
    terminationWithdrawnTokens: new BN(terminationWithdrawnTokens),
    lockupDuration: new BN(lockupDuration),
    releaseDuration: new BN(releaseDuration),
    lockupTimestamp: new BN(lockupTimestamp),
    transferInformation,
    vestingInformation,
  };
}

// Debug environment variable
logger.log("Environment variable PARCEL_FASTNEAR_API_KEY:", process.env.PARCEL_FASTNEAR_API_KEY ? "Found" : "Not found");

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

logger.log("Connection options:", options);

async function lookupLockup(near, accountId) {
  const lockupAccountId = accountToLockup(LOCKUP_MASTER_ACCOUNT, accountId);
  try {
    const balanceRes = await near.connection.provider.query({
      request_type: "call_function",
      finality: "final",
      account_id: lockupAccountId,
      method_name: "get_balance",
      args_base64: btoa("{}")
    });
    const lockupAccountBalance = JSON.parse(Buffer.from(balanceRes.result, 'base64').toString());
    const lockupState = await viewLockupState(near.connection, lockupAccountId);
    // Get account state to check code hash
    const accountState = await near.connection.provider.query({
      request_type: "view_account",
      finality: "final",
      account_id: lockupAccountId
    });
    lockupState.hasBrokenTimestamp = [
      "3kVY9qcVRoW3B5498SMX6R3rtSLiCdmBzKs7zcnzDJ7Q",
      "DiC9bKCqUHqoYqUXovAnqugiuntHWnM3cAc7KrgaHTu",
    ].includes(accountState.code_hash);
    return { lockupAccountId, lockupAccountBalance, lockupState };
  } catch (error) {
    logger.log(error);
    return {
      lockupAccountId: `${lockupAccountId}${DOES_NOT_EXIST}`,
      lockupAmount: 0,
    };
  }
}

async function fetchPools(near, masterAccount) {
  logger.log("Fetching validator pools...");

  try {
    const result = await near.connection.provider.sendJsonRpc("validators", [null]);
    logger.log("Got validators result:", result);

    const pools = new Set();
    const stakes = new Map();

    result.current_validators.forEach((validator) => {
      pools.add(validator.account_id);
      stakes.set(validator.account_id, validator.stake);
    });
    result.next_validators.forEach((validator) => pools.add(validator.account_id));
    result.current_proposals.forEach((validator) => pools.add(validator.account_id));

    logger.log(`Found ${pools.size} total pools`);

    // Process all pools in parallel
    const poolPromises = Array.from(pools).map(async (accountId) => {
      try {
        let stake = stakes.get(accountId) ?
          nearAPI.utils.format.formatNearAmount(stakes.get(accountId), 2) : "0";

        try {
          const fee = await near.connection.provider.query({
            request_type: "call_function",
            finality: "final",
            account_id: accountId,
            method_name: "get_reward_fee_fraction",
            args_base64: btoa("{}")
          });

          const feeResult = JSON.parse(Buffer.from(fee.result).toString());
          const feeResult = JSON.parse(Buffer.from(fee.result, 'base64').toString());
          return {
            accountId,
            stake,
            fee: `${(feeResult.numerator * 100) / feeResult.denominator}%`,
          };
        } catch (feeError) {
          console.log(`Failed to fetch fee for ${accountId}:`, feeError.message);
          logger.log(`Failed to fetch fee for ${accountId}:`, feeError.message);
          // Still return the pool without fee info
          return {
            accountId,
            stake,
            fee: "N/A",
          };
        }
      } catch (e) {
        console.error(`Error processing pool ${accountId}:`, e);
        logger.error(`Error processing pool ${accountId}:`, e);
        return null;
      }
    });

    // Wait for all pool fee checks to complete
    const poolResults = await Promise.all(poolPromises);
    
    // Filter out null results
    const poolsWithFee = poolResults.filter(pool => pool !== null);

    console.log(`Finished processing pools. Got ${poolsWithFee.length} pools with data.`);
    return poolsWithFee;

  } catch (error) {
    console.error("Error in fetchPools:", error);
    logger.log(`Finished processing pools. Got ${poolsWithFee.length} pools with data.`);
    return poolsWithFee;

  } catch (error) {
    logger.error("Error in fetchPools:", error);
    throw error;
  }
}

// Simple concurrency limiter
async function limitConcurrency(promises, limit) {
  const results = [];
  const executing = [];
  
  for (const promise of promises) {
    const p = Promise.resolve().then(() => promise());
    results.push(p);
    
    if (limit <= promises.length) {
      const e = p.then(() => executing.splice(executing.indexOf(e), 1));
      executing.push(e);
      
      if (executing.length >= limit) {
        await Promise.race(executing);
      }
    }
  }
  
  return Promise.all(results);
}

// Template function for rendering pool results
function renderPoolsTemplate(data) {
  const { result, scannedNotDone, scanned, totalPools } = data;
  
  let html = `<div class='staking-text'>Staking report</div>`;
  
  if (scannedNotDone) {
    html += `
      <p>Scanning pools ${scanned} / ${totalPools}...</p>
      <progress id="file" max="${totalPools}" value="${scanned}"> ${Math.round(scanned/totalPools*100)}% </progress>
    `;
  }
  
  html += `
    <table>
      <tr>
        <td>Pool Name</td>
        <td>Staked from Owner Account</td>
        <td>Staked from Lockup</td>
      </tr>
  `;
  
  if (result && result.length > 0) {
    result.forEach(pool => {
      html += `
        <tr>
          <td>${pool.accountId}</td>
          <td>${pool.directBalance}</td>
          <td>${pool.lockupBalance}</td>
        </tr>
      `;
    });
  }
  
  html += `</table>`;
  return html;
}

async function updateStaking(near, accountId, lookupAccountId) {
  document.getElementById("loader").classList.add("active");
  document.getElementById("error").style.display = "none";

  console.log("Starting updateStaking for:", accountId);
  
  // Use higher concurrency with API key, lower without
  const concurrencyLimit = process.env.PARCEL_FASTNEAR_API_KEY ? 50 : 5;
  console.log(`Using concurrency limit: ${concurrencyLimit}`);

  try {
    let masterAccount = await near.account(accountId);
    console.log("Got master account, fetching pools...");

    let pools = await fetchPools(near, masterAccount);
    console.log("Got pools:", pools.length);
  logger.log("Starting updateStaking for:", accountId);
  
  // Use higher concurrency with API key, lower without
  const concurrencyLimit = process.env.PARCEL_FASTNEAR_API_KEY ? 50 : 5;
  logger.log(`Using concurrency limit: ${concurrencyLimit}`);

  try {
    logger.log("Fetching pools...");

    let pools = await fetchPools(near, null);
    logger.log("Got pools:", pools.length);

    let result = [];
    let processedCount = 0;

    // Create array of functions to process with concurrency limiting
    const balanceTasks = pools.map((pool) => async () => {
      try {
        // Fetch both balances in parallel for each pool
        const balanceChecks = [
          near.connection.provider.query({
            request_type: "call_function",
            finality: "final",
            account_id: pool.accountId,
            method_name: "get_account_total_balance",
            args_base64: btoa(JSON.stringify({ account_id: accountId }))
          }).then(res => JSON.parse(Buffer.from(res.result).toString())).catch(() => "0")
          }).then(res => JSON.parse(Buffer.from(res.result, 'base64').toString())).catch(() => "0")
        ];

        // Add lockup balance check if applicable
        if (lookupAccountId && !lookupAccountId.includes(DOES_NOT_EXIST)) {
          balanceChecks.push(
            near.connection.provider.query({
              request_type: "call_function",
              finality: "final",
              account_id: pool.accountId,
              method_name: "get_account_total_balance",
              args_base64: btoa(JSON.stringify({ account_id: lookupAccountId }))
            }).then(res => JSON.parse(Buffer.from(res.result).toString())).catch((lockupError) => {
              console.log(`Failed to get lockup balance for ${pool.accountId}:`, lockupError.message);
            }).then(res => JSON.parse(Buffer.from(res.result, 'base64').toString())).catch((lockupError) => {
              logger.log(`Failed to get lockup balance for ${pool.accountId}:`, lockupError.message);
              return "0";
            })
          );
        } else {
          balanceChecks.push(Promise.resolve("0"));
        }

        const [directBalance, lockupBalance] = await Promise.all(balanceChecks);
        
        processedCount++;
        console.log(`[${processedCount}/${pools.length}] ${pool.accountId} - Direct: ${directBalance}, Lockup: ${lockupBalance}`);
        logger.log(`[${processedCount}/${pools.length}] ${pool.accountId} - Direct: ${directBalance}, Lockup: ${lockupBalance}`);

        if (directBalance !== "0" || lockupBalance !== "0") {
          return {
            accountId: pool.accountId,
            directBalance: nearAPI.utils.format.formatNearAmount(directBalance, 2),
            lockupBalance: nearAPI.utils.format.formatNearAmount(lockupBalance, 2),
          };
        }
        return null;

      } catch (balanceError) {
        console.error(`Error getting balance for ${pool.accountId}:`, balanceError);
        logger.error(`Error getting balance for ${pool.accountId}:`, balanceError);
        processedCount++;
        return null;
      }
    });

    // Process with concurrency limiting
    const allResults = await limitConcurrency(balanceTasks, concurrencyLimit);
    
    // Filter out null results
    result = allResults.filter(r => r !== null);
    
    logger.log("Finished checking all pools. Final result count:", result.length);

    // Update UI with final results
    document.getElementById("pools").innerHTML = renderPoolsTemplate({
      result,
      scannedNotDone: false,
      scanned: pools.length,
      totalPools: pools.length,
    });

  } catch (error) {
    logger.error("Error in updateStaking:", error);
    document.getElementById("error").style.display = "block";
    document.getElementById("error").textContent = `Error: ${error.message}`;
  } finally {
    document.getElementById("loader").classList.remove("active");
    logger.log("updateStaking completed");
  }
}

function getStartLockupTimestamp(lockupState) {
  const phase2Time = new BN("1602614338293769340");
  let lockupTimestamp = BN.max(
    phase2Time.add(lockupState.lockupDuration),
    lockupState.lockupTimestamp
  );
  return lockupState.hasBrokenTimestamp ? phase2Time : lockupTimestamp;
}

const saturatingSub = (a, b) => {
  let res = a.sub(b);
  return res.gte(new BN(0)) ? res : new BN(0);
};

async function getLockedTokenAmount(lockupState) {
  const phase2Time = new BN("1602614338293769340");
  let now = new BN((new Date().getTime() * NANOSECONDS_IN_MILLISECOND).toString());
  if (now.lte(phase2Time)) {
    return saturatingSub(
      lockupState.lockupAmount,
      lockupState.terminationWithdrawnTokens
    );
  }

  let lockupTimestamp = BN.max(
    phase2Time.add(lockupState.lockupDuration),
    lockupState.lockupTimestamp
  );
  let blockTimestamp = now;
  if (blockTimestamp.lt(lockupTimestamp)) {
    return saturatingSub(
      lockupState.lockupAmount,
      lockupState.terminationWithdrawnTokens
    );
  }

  let unreleasedAmount;
  if (lockupState.releaseDuration) {
    let startTimestamp = getStartLockupTimestamp(lockupState);
    let endTimestamp = startTimestamp.add(lockupState.releaseDuration);
    if (endTimestamp.lt(blockTimestamp)) {
      unreleasedAmount = new BN(0);
    } else {
      let timeLeft = endTimestamp.sub(blockTimestamp);
      unreleasedAmount = lockupState.lockupAmount
        .mul(timeLeft)
        .div(lockupState.releaseDuration);
    }
  } else {
    unreleasedAmount = new BN(0);
  }

  let unvestedAmount;
  if (lockupState.vestingInformation) {
    if (lockupState.vestingInformation.unvestedAmount) {
      unvestedAmount = lockupState.vestingInformation.unvestedAmount;
    } else if (lockupState.vestingInformation.start) {
      if (blockTimestamp.lt(lockupState.vestingInformation.cliff)) {
        unvestedAmount = lockupState.lockupAmount;
      } else if (blockTimestamp.gte(lockupState.vestingInformation.end)) {
        unvestedAmount = new BN(0);
      } else {
        let timeLeft = lockupState.vestingInformation.end.sub(blockTimestamp);
        let totalTime = lockupState.vestingInformation.end.sub(
          lockupState.vestingInformation.start
        );
        unvestedAmount = lockupState.lockupAmount.mul(timeLeft).div(totalTime);
      }
    }
  }
  if (unvestedAmount === undefined) {
    unvestedAmount = new BN(0);
  }

  return BN.max(
    saturatingSub(unreleasedAmount, lockupState.terminationWithdrawnTokens),
    unvestedAmount
  );
}

function formatVestingInfo(info) {
  if (!info.hasOwnProperty("start")) {
    if (info.type === "None") {
      return info.description || "No vesting";
    } else if (info.vestingHash) {
      return "Vesting hash: " + Buffer.from(info.vestingHash).toString('hex').slice(0, 8) + "...";
    } else if (info.unvestedAmount !== undefined) {
      return `Unvested amount: ${nearAPI.utils.format.formatNearAmount(info.unvestedAmount.toString(), 2)} Ⓝ`;
    }
    return "Vesting information unavailable";
  }
  const start = new Date(info.start.divn(NANOSECONDS_IN_MILLISECOND).toNumber());
  const cliff = new Date(info.cliff.divn(NANOSECONDS_IN_MILLISECOND).toNumber());
  const end = new Date(info.end.divn(NANOSECONDS_IN_MILLISECOND).toNumber());
  return `from ${start} until ${end} with cliff at ${cliff}`;
}

// Template function for rendering main account info
function renderMainTemplate(data) {
  const {
    accountId,
    lockupAccountId,
    ownerAccountBalance,
    lockedAmount,
    liquidAmount,
    totalAmount,
    lockupReleaseStartDate,
    lockupState
  } = data;

  return `
    <div class="root"><div class="sc-TFwJa eWVEKc App"><div class="ui container sc-jAaTju gkFlhh">
        <div>
          <div class="grid">
            <div class="grid-title">Account ID</div>
            <div class="grid-value">${accountId}</div>
          </div>
          <div class="grid">
            <div class="grid-title">Lockup account ID</div>
            <div class="grid-value">${lockupAccountId}</div>
          </div>
          <div class="grid">
            <div class="grid-title">Owner account balance</div>
            <div class="grid-value">${ownerAccountBalance} Ⓝ</div>
          </div>
          <div class="grid">
            <div class="grid-title">Locked amount</div>
            <div class="grid-value">${lockedAmount} Ⓝ</div>
          </div>
          <div class="grid">
            <div class="grid-title">Liquid amount</div>
            <div class="grid-value">${liquidAmount} Ⓝ</div>
          </div>
          <div class="grid">
            <div class="grid-title">Total amount</div>
            <div class="grid-value">${totalAmount} Ⓝ</div>
          </div>
          ${lockupState ? `
            <div class="grid">
              <div class="grid-title">Lockup release start date</div>
              <div class="grid-value">${lockupReleaseStartDate}</div>
            </div>
            <div class="grid">
              <div class="grid-title">Lockup release duration (days)</div>
              <div class="grid-value">${lockupState.releaseDuration || 0}</div>
            </div>
            <div class="grid">
              <div class="grid-title">Lockup vesting information</div>
              <div class="grid-value">${lockupState.vestingInformation}</div>
            </div>
          ` : ''}
        </div>
      </div></div></div>
  `;
}

async function lookup() {
  logger.log("Starting lookup...");

  const inputAccountId = document.querySelector("#account").value;
  logger.log("Input account ID:", inputAccountId);

  window.location.hash = inputAccountId;

  try {
    const near = await nearAPI.connect(options);
    console.log("Connected to NEAR");

    let accountId = prepareAccountId(inputAccountId);
    console.log("Prepared account ID:", accountId);

    let lockupAccountId = "",
      lockupAccountBalance = 0,
      ownerAccountBalance = 0,
      lockupReleaseStartTimestamp = new BN(0),
      lockupState = null,
      lockedAmount = 0;

    document.getElementById("pools").innerHTML = "";

    try {
      console.log("Getting account state...");
      let account = await near.account(accountId);
      let state = await account.state();
      ownerAccountBalance = state.amount;
      console.log("Owner account balance:", ownerAccountBalance);

      console.log("Looking up lockup...");
      ({ lockupAccountId, lockupAccountBalance, lockupState } = await lookupLockup(near, accountId));
      console.log("Lockup account ID:", lockupAccountId);
      console.log("Lockup account balance:", lockupAccountBalance);

      if (lockupState) {
        console.log("Processing lockup state...");
        lockupReleaseStartTimestamp = getStartLockupTimestamp(lockupState);
        lockedAmount = await getLockedTokenAmount(lockupState);
        lockupState.releaseDuration = lockupState.releaseDuration
          .div(new BN("1000000000"))
          .divn(60)
          .divn(60)
          .divn(24)
          .toString(10);
        lockupState.vestingInformation = formatVestingInfo(lockupState.vestingInformation);
      }

      console.log("Rendering template...");
      document.getElementById("output").innerHTML = renderMainTemplate({
        accountId,
        lockupAccountId,
        ownerAccountBalance: nearAPI.utils.format.formatNearAmount(ownerAccountBalance, 2),
        lockedAmount: nearAPI.utils.format.formatNearAmount(lockedAmount.toString(), 2),
        liquidAmount: nearAPI.utils.format.formatNearAmount(
          new BN(lockupAccountBalance).sub(new BN(lockedAmount)).toString(),
          2
        ),
        totalAmount: nearAPI.utils.format.formatNearAmount(
          new BN(ownerAccountBalance).add(new BN(lockupAccountBalance)).toString(),
          2
        ),
        lockupReleaseStartDate: new Date(lockupReleaseStartTimestamp.divn(1000000).toNumber()),
        lockupState,
      });

      console.log("Starting staking update...");
      await updateStaking(near, accountId, lockupAccountId);

    } catch (error) {
      console.error("Error in main lookup process:", error);
      document.getElementById("error").style.display = "block";
      document.getElementById("error").textContent = `Error: ${error.message}`;
      document.getElementById("loader").classList.remove("active");
    }

  } catch (connectionError) {
    console.error("Failed to connect to NEAR:", connectionError);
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
    logger.log("Connected to NEAR");

    let accountId = prepareAccountId(inputAccountId);
    logger.log("Prepared account ID:", accountId);

    let lockupAccountId = "",
      lockupAccountBalance = 0,
      ownerAccountBalance = 0,
      lockupReleaseStartTimestamp = new BN(0),
      lockupState = null,
      lockedAmount = 0;

    document.getElementById("pools").innerHTML = "";

    try {
      logger.log("Getting account state...");
      const accountState = await near.connection.provider.query({
        request_type: "view_account",
        finality: "final",
        account_id: accountId
      });
      ownerAccountBalance = accountState.amount;
      logger.log("Owner account balance:", ownerAccountBalance);

      logger.log("Looking up lockup...");
      ({ lockupAccountId, lockupAccountBalance, lockupState } = await lookupLockup(near, accountId));
      logger.log("Lockup account ID:", lockupAccountId);
      logger.log("Lockup account balance:", lockupAccountBalance);

      if (lockupState) {
        logger.log("Processing lockup state...");
        lockupReleaseStartTimestamp = getStartLockupTimestamp(lockupState);
        lockedAmount = await getLockedTokenAmount(lockupState);
        lockupState.releaseDuration = lockupState.releaseDuration
          .div(new BN(NANOSECONDS_IN_SECOND))
          .divn(SECONDS_IN_MINUTE)
          .divn(MINUTES_IN_HOUR)
          .divn(HOURS_IN_DAY)
          .toString(10);
        lockupState.vestingInformation = formatVestingInfo(lockupState.vestingInformation);
      }

      logger.log("Rendering template...");
      document.getElementById("output").innerHTML = renderMainTemplate({
        accountId,
        lockupAccountId,
        ownerAccountBalance: nearAPI.utils.format.formatNearAmount(ownerAccountBalance, 2),
        lockedAmount: nearAPI.utils.format.formatNearAmount(lockedAmount.toString(), 2),
        liquidAmount: nearAPI.utils.format.formatNearAmount(
          new BN(lockupAccountBalance).sub(new BN(lockedAmount)).toString(),
          2
        ),
        totalAmount: nearAPI.utils.format.formatNearAmount(
          new BN(ownerAccountBalance).add(new BN(lockupAccountBalance)).toString(),
          2
        ),
        lockupReleaseStartDate: new Date(lockupReleaseStartTimestamp.divn(NANOSECONDS_IN_MILLISECOND).toNumber()),
        lockupState,
      });

      logger.log("Starting staking update...");
      await updateStaking(near, accountId, lockupAccountId);

    } catch (error) {
      logger.error("Error in main lookup process:", error);
      document.getElementById("error").style.display = "block";
      document.getElementById("error").textContent = `Error: ${error.message}`;
      document.getElementById("loader").classList.remove("active");
    }

  } catch (connectionError) {
    logger.error("Failed to connect to NEAR:", connectionError);
    document.getElementById("error").style.display = "block";
    document.getElementById("error").textContent = `Connection Error: ${connectionError.message}`;
    document.getElementById("loader").classList.remove("active");
  }
}

window.nearAPI = nearAPI;
window.lookup = lookup;

window.onload = () => {
  if (window.location.hash) {
    document.querySelector("#account").value = window.location.hash.slice(1);
    lookup();
  }
};
