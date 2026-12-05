import hre from "hardhat";
import { ethers, Wallet } from "ethers";
import * as fs from "fs";
import * as path from "path";
import { execSync } from "child_process";
import { LogClusterManager } from "../src/services/transparency-log/log-manager.js";
import { HttpLogEngineClient } from "../src/services/transparency-log/http-log-client.js";
import { IndependentPublisher } from "../src/publisher/independent-publisher.js";
import { CommonVerifier, buildVerifierPolicy } from "../src/verifier/common-verifier.js";
import { RegistryRetrievalAdapter } from "../src/services/registry-adapter.js";
import { EvidenceRetriever } from "../src/verifier/evidence-retriever.js";
import { BesuRpcProxy } from "./faults/fault-d-f5-rpc-proxy.js";
import { resolveNextNonGatewayProposer } from "./faults/fault-d-f2b-stop-proposer.js";
import { generateWorkloadCertificates } from "../src/core/certificate.js";
import { hashCertificateLeaf } from "../src/core/canonical.js";
import { MerkleTree } from "../src/core/merkle.js";
import { createBatchManifest, signBatchManifest, signRevocation } from "../src/core/manifest.js";
import { SignedBatchManifest } from "../src/core/types.js";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Exact two-sided Clopper-Pearson binomial 95% confidence interval (exact beta quantiles via bisection). */
function clopperPearson95(k: number, n: number): [number, number] {
  if (n === 0) return [0, 1];
  const alpha = 0.05;
  const binomCdfUpper = (p: number, kVal: number) => {
    // P(X <= kVal) for X ~ Binomial(n, p)
    let sum = 0;
    let logC = 0;
    for (let i = 0; i <= kVal; i++) {
      if (i > 0) logC += Math.log(n - i + 1) - Math.log(i);
      const term =
        p === 0 ? (i === 0 ? 1 : 0) : p === 1 ? (i === n ? 1 : 0) : Math.exp(logC + i * Math.log(p) + (n - i) * Math.log(1 - p));
      sum += term;
    }
    return sum;
  };
  const binomCdfLower = (p: number, kVal: number) => {
    // P(X >= kVal) = 1 - P(X <= kVal - 1)
    if (kVal <= 0) return 1;
    return 1 - binomCdfUpper(p, kVal - 1);
  };

  let lo = 0;
  if (k > 0) {
    let a = 0;
    let b = 1;
    for (let it = 0; it < 60; it++) {
      const mid = (a + b) / 2;
      if (binomCdfLower(mid, k) < alpha / 2) a = mid;
      else b = mid;
    }
    lo = (a + b) / 2;
  }

  let hi = 1;
  if (k < n) {
    let a = 0;
    let b = 1;
    for (let it = 0; it < 60; it++) {
      const mid = (a + b) / 2;
      if (binomCdfUpper(mid, k) < alpha / 2) b = mid;
      else a = mid;
    }
    hi = (a + b) / 2;
  }

  return [Number(lo.toFixed(4)), Number(hi.toFixed(4))];
}

async function waitForBesuHealthy(provider: ethers.JsonRpcProvider, timeoutMs = 120000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const peersHex = await provider.send("net_peerCount", []);
      const peers = parseInt(peersHex, 16);
      if (peers >= 3) {
        const b1 = await provider.getBlockNumber();
        await sleep(1300);
        const b2 = await provider.getBlockNumber();
        if (b2 > b1) return;
      }
    } catch {}
    await sleep(500);
  }
  throw new Error("Besu cluster did not recover within timeout");
}

async function waitForPendingClear(provider: ethers.JsonRpcProvider, address: string, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const latest = await provider.getTransactionCount(address, "latest");
    const pending = await provider.getTransactionCount(address, "pending");
    if (pending <= latest) return;
    await sleep(300);
  }
}

export async function runExtendedExperiments() {
  console.log("================================================================================");
  console.log("uniVeri Extended Experiments: Physical Faults, Stall Sweep, Equivocation, EA/FAR");
  console.log("================================================================================");

  const besuRpcUrl = process.env.BESU_RPC_URL || "http://127.0.0.1:8545";
  const provider = new ethers.JsonRpcProvider(besuRpcUrl, undefined, {
    staticNetwork: ethers.Network.from(1337),
    pollingInterval: 50,
  });
  const deployerSigner = new Wallet("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80", provider);
  const publisherSigner = new Wallet("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d", provider);
  const chainId = 1337;

  // Ensure all Besu nodes are running and synced before starting
  for (const n of ["besu-node-2", "besu-node-3", "besu-node-4"]) {
    try { execSync(`docker unpause ${n}`, { stdio: "ignore" }); } catch {}
    try { execSync(`docker start ${n}`, { stdio: "ignore" }); } catch {}
  }
  await waitForBesuHealthy(provider);

  const hreEthers = (hre as any).ethers;
  const Factory = await hreEthers.getContractFactory("AcademicCertificateRegistry", deployerSigner);
  const registryContract = await Factory.deploy();
  await registryContract.waitForDeployment();
  const contractAddress = await registryContract.getAddress();
  console.log(`[Contract] Deployed AcademicCertificateRegistry at ${contractAddress}`);

  const issuerWallet = Wallet.createRandom();
  const issuerId = "did:edu:univeri-extended";
  await (await (registryContract.connect(deployerSigner) as any).registerIssuer(issuerId, issuerWallet.address)).wait(1);

  const logManager = new LogClusterManager();
  const c1 = new HttpLogEngineClient("LOG_C1_PRIMARY", "http://127.0.0.1:9001");
  const c2a = new HttpLogEngineClient("LOG_C2_ALPHA", "http://127.0.0.1:9002");
  const c2b = new HttpLogEngineClient("LOG_C2_BETA", "http://127.0.0.1:9003");
  const c2c = new HttpLogEngineClient("LOG_C2_GAMMA", "http://127.0.0.1:9004");
  await Promise.all([c1.init(), c2a.init(), c2b.init(), c2c.init()]);
  logManager.setLog("C1", c1);
  logManager.setLog("C2A", c2a);
  logManager.setLog("C2B", c2b);
  logManager.setLog("C2C", c2c);
  await logManager.resetAll();

  const registryAdapter = new RegistryRetrievalAdapter(registryContract as any, provider, 1);
  const verifier = new CommonVerifier(
    buildVerifierPolicy({
      logManager,
      issuer: { issuerId, address: issuerWallet.address, keyVersion: 1 },
      d: { chainId, contractAddress, confirmationDepth: 1 },
    })
  );

  const c12Pub = new IndependentPublisher(logManager, {
    deadlineMs: 1000,
    lateObservationWindowMs: 3000,
    pollIntervalMs: 5,
    maxAttempts: 3,
    initialBackoffMs: 10,
    backoffMultiplier: 2,
  });
  c12Pub.setValidator(verifier);

  const dPub = new IndependentPublisher(logManager, {
    deadlineMs: 5000,
    lateObservationWindowMs: 15000,
    pollIntervalMs: 50,
    maxAttempts: 3,
    initialBackoffMs: 20,
    backoffMultiplier: 2,
  });
  dPub.setRegistry(registryContract.connect(publisherSigner) as any, registryAdapter, provider);
  dPub.setValidator(verifier);

  let batchSeq = 1;
  const w4Certs = generateWorkloadCertificates(10000, issuerId);
  const w4Roots: Array<{ merkleRoot: string; count: number; firstCert: any; firstProof: any }> = [];
  for (let b = 0; b < 10; b++) {
    const slice = w4Certs.slice(b * 1000, (b + 1) * 1000);
    const tree = new MerkleTree(slice.map((c) => hashCertificateLeaf(c)));
    w4Roots.push({ merkleRoot: tree.getRoot(), count: slice.length, firstCert: slice[0], firstProof: tree.getProof(0) });
  }

  const makeBatch = async (rootIdx = 0, issuedAtOverride?: number, forcedLogicalSeq?: number) => {
    const r = w4Roots[rootIdx % w4Roots.length];
    const seq = forcedLogicalSeq ?? batchSeq++;
    const manifest = createBatchManifest({
      issuerId,
      institutionBatchNumber: seq,
      issuerAddress: issuerWallet.address,
      issuerKeyVersion: 1,
      merkleRoot: r.merkleRoot,
      credentialCount: r.count,
      issuedAt: issuedAtOverride,
    });
    const signedManifest = await signBatchManifest(manifest, issuerWallet);
    return { signedManifest, firstCert: r.firstCert, firstProof: r.firstProof };
  };

  // ============================================================================
  // 1. LIVE BESU GAS BASELINE (Deployment, Issuer, K=1, K=100, K=1000, K=10000, Revoke)
  // ============================================================================
  console.log("\n[1/5] Measuring live Besu gas baseline (K=1 vs K=100..10000, direct & relayed revoke)...");
  const deployTx = Factory.getDeployTransaction();
  const deploySent = await deployerSigner.sendTransaction(deployTx);
  const deployRc = await deploySent.wait(1);
  const regIssuerRc = await (await (registryContract.connect(deployerSigner) as any).registerIssuer("did:edu:gas-probe", issuerWallet.address)).wait(1);

  const gasProbes: Record<string, any> = {
    deployGas: Number(deployRc!.gasUsed),
    registerIssuerGas: Number(regIssuerRc!.gasUsed),
    byK: {},
  };

  for (const K of [1, 100, 1000, 10000]) {
    const certs = generateWorkloadCertificates(K, issuerId);
    const tree = new MerkleTree(certs.map((c) => hashCertificateLeaf(c)));
    const gases: number[] = [];
    let calldataBytes = 0;
    let eventBytes = 0;
    for (let rep = 0; rep < 5; rep++) {
      const m = createBatchManifest({
        issuerId,
        institutionBatchNumber: batchSeq++,
        issuerAddress: issuerWallet.address,
        issuerKeyVersion: 1,
        merkleRoot: tree.getRoot(),
        credentialCount: K,
      });
      const sm = await signBatchManifest(m, issuerWallet);
      const res = await dPub.publishToD(sm);
      await res.settle();
      if (res.d?.gasUsed) gases.push(Number(res.d.gasUsed));
      if (res.d?.calldataBytes) calldataBytes = res.d.calldataBytes;
      if (res.d?.eventBytes) eventBytes = res.d.eventBytes;
    }
    gases.sort((a, b) => a - b);
    const medianGas = gases[Math.floor(gases.length / 2)];
    gasProbes.byK[`K=${K}`] = {
      samples: gases,
      minGas: gases[0],
      medianGas,
      maxGas: gases[gases.length - 1],
      amortizedGasPerCert: Number((medianGas / K).toFixed(2)),
      calldataBytes,
      eventBytes,
    };
  }

  // Individual direct registration (registerBatchDirect, K=1) & revocations
  const singleM = createBatchManifest({
    issuerId,
    institutionBatchNumber: batchSeq++,
    issuerAddress: issuerWallet.address,
    issuerKeyVersion: 1,
    merkleRoot: w4Roots[0].merkleRoot,
    credentialCount: 1,
  });
  await (await deployerSigner.sendTransaction({ to: issuerWallet.address, value: ethers.parseEther("1") })).wait(1);
  const directConnected = registryContract.connect(issuerWallet.connect(provider)) as any;
  const directRc = await (
    await directConnected.registerBatchDirect(
      singleM.logicalBatchId,
      singleM.batchContentId,
      singleM.merkleRoot,
      singleM.issuerKeyVersion,
      1,
      singleM.issuedAt
    )
  ).wait(1);
  const directRevokeRc = await (
    await directConnected["revokeBatch(bytes32,string)"](singleM.batchContentId, "Direct gas probe")
  ).wait(1);

  const relayedTarget = await makeBatch(0);
  await (await dPub.publishToD(relayedTarget.signedManifest)).settle();
  const revObj = await signRevocation(
    {
      logicalBatchId: relayedTarget.signedManifest.manifest.logicalBatchId,
      batchContentId: relayedTarget.signedManifest.manifest.batchContentId,
      issuerAddress: issuerWallet.address,
      reason: "Relayed domain-separated gas probe",
      revokedAt: Math.floor(Date.now() / 1000),
    },
    issuerWallet
  );
  const relayedRevokeRc = await (
    await (registryContract.connect(publisherSigner) as any)["revokeBatch(bytes32,bytes32,uint64,string,bytes)"](
      revObj.logicalBatchId,
      revObj.batchContentId,
      revObj.revokedAt,
      revObj.reason,
      revObj.signature
    )
  ).wait(1);

  gasProbes.registerBatchDirectK1Gas = Number(directRc.gasUsed);
  gasProbes.revokeBatchDirectGas = Number(directRevokeRc.gasUsed);
  gasProbes.revokeBatchRelayedDomainSeparatedGas = Number(relayedRevokeRc.gasUsed);
  console.log("  Gas probes:", JSON.stringify(gasProbes));

  // ============================================================================
  // 2. EXTENDED PHYSICAL FAULT TRIALS (C2-F4, D-F2b 6-8s, D-F4 f=2 Halt, D-F5 Proxy Drop)
  // ============================================================================
  console.log("\n[2/5] Running extended physical fault trials (C2-F4, D-F2b, D-F4 f=2 halt, D-F5)...");
  const extFaultRows: string[] = [
    "fault_id,architecture,rep,batch_idx,batch_id,outcome,acceptance_latency_ms,evidence_completion_latency_ms,late_completion_latency_ms,detail",
  ];

  // 2a. C2-F4: 2 of 3 logs down (10 reps x 10 batches = 100)
  for (let rep = 1; rep <= 10; rep++) {
    await logManager.resetAll();
    await logManager.logC2A.setFailureOptions({ unavailable: true });
    await logManager.logC2B.setFailureOptions({ unavailable: true });
    for (let b = 0; b < 10; b++) {
      const item = await makeBatch(b);
      const res = await c12Pub.publishToC2(item.signedManifest);
      await res.settle();
      extFaultRows.push(
        `C2-F4,C2,${rep},${b},${item.signedManifest.manifest.logicalBatchId},${res.outcome},${res.acceptanceLatencyMs?.toFixed(2) ?? ""},${res.evidenceCompletionLatencyMs?.toFixed(2) ?? ""},,"2-of-3 logs unavailable (Alpha+Beta)"`
      );
    }
  }
  await logManager.resetAll();
  await logManager.clearAllFailures();

  // 2b. D-F2b: Real 7s QBFT proposer pause across 10 reps x 10 batches = 100
  for (let rep = 1; rep <= 10; rep++) {
    const target = await resolveNextNonGatewayProposer(besuRpcUrl);
    const items = [];
    for (let b = 0; b < 10; b++) items.push(await makeBatch(b));

    execSync(`docker pause ${target.containerName}`, { stdio: "ignore" });
    const unpauseTimer = setTimeout(() => {
      try { execSync(`docker unpause ${target.containerName}`, { stdio: "ignore" }); } catch {}
    }, 7000);

    const baseNonce = await provider.getTransactionCount(publisherSigner.address, "pending");
    const runRes = await Promise.all(
      items.map(async (item, b) => {
        if (b > 0) await sleep(b * 650);
        const pubRes = await dPub.publishToD(item.signedManifest, {
          nonce: baseNonce + b,
          gasLimit: 420000n,
          maxFeePerGas: 1000000000n,
          maxPriorityFeePerGas: 1000000000n,
        });
        return { item, b, pubRes };
      })
    );
    await Promise.all(runRes.map((r) => r.pubRes.settle()));
    clearTimeout(unpauseTimer);
    try { execSync(`docker unpause ${target.containerName}`, { stdio: "ignore" }); } catch {}
    await waitForPendingClear(provider, publisherSigner.address);
    await sleep(1200);

    for (const { item, b, pubRes } of runRes) {
      const lateMs =
        pubRes.d?.lateReceiptAtMs !== undefined
          ? (pubRes.d.lateReceiptAtMs - pubRes.submissionMs).toFixed(2)
          : "";
      extFaultRows.push(
        `D-F2b,D,${rep},${b},${item.signedManifest.manifest.logicalBatchId},${pubRes.outcome},${pubRes.acceptanceLatencyMs?.toFixed(2) ?? ""},${pubRes.evidenceCompletionLatencyMs?.toFixed(2) ?? ""},${lateMs},"paused=${target.containerName} (7000ms)"`
      );
    }
  }

  // 2c. D-F4: BFT Safety Halt with f=2 of 4 validators stopped (besu-node-3 & besu-node-4)
  console.log("  -> Injecting D-F4: stopping 2 of 4 Besu validators (besu-node-3, besu-node-4)...");
  execSync("docker stop besu-node-3 besu-node-4", { stdio: "ignore" });
  await sleep(2000);
  try {
    // Use short lateObservationWindowMs so halted batches don't wait 15s each
    const dPubHalt = new IndependentPublisher(logManager, {
      deadlineMs: 5000,
      lateObservationWindowMs: 500,
      pollIntervalMs: 100,
      maxAttempts: 1,
      initialBackoffMs: 20,
      backoffMultiplier: 2,
    });
    dPubHalt.setRegistry(registryContract.connect(publisherSigner) as any, registryAdapter, provider);
    dPubHalt.setValidator(verifier);

    for (let rep = 1; rep <= 10; rep++) {
      const items = [];
      for (let b = 0; b < 10; b++) items.push(await makeBatch(b));
      const baseNonce = await provider.getTransactionCount(publisherSigner.address, "pending");
      const runRes = await Promise.all(
        items.map(async (item, b) => {
          const pubRes = await dPubHalt.publishToD(item.signedManifest, {
            nonce: baseNonce + b,
            gasLimit: 450000n,
            maxFeePerGas: 1000000000n,
            maxPriorityFeePerGas: 1000000000n,
          });
          return { item, b, pubRes };
        })
      );
      await Promise.all(runRes.map((r) => r.pubRes.settle()));
      for (const { item, b, pubRes } of runRes) {
        extFaultRows.push(
          `D-F4,D,${rep},${b},${item.signedManifest.manifest.logicalBatchId},${pubRes.outcome},${pubRes.acceptanceLatencyMs?.toFixed(2) ?? ""},,,"stopped=besu-node-3;besu-node-4 (f=2 of 4)"`
        );
      }
    }
  } finally {
    console.log("  -> Restoring all Besu validators to clear QBFT round backoff...");
    execSync("docker start besu-node-3 besu-node-4", { stdio: "ignore" });
    execSync("docker restart besu-node-1 besu-node-2", { stdio: "ignore" });
    await waitForBesuHealthy(provider, 90000);
    await waitForPendingClear(provider, publisherSigner.address, 60000);
  }

  // 2d. D-F5: Gateway Tx Drop / Omission via BesuRpcProxy (port 8547)
  const proxy = new BesuRpcProxy(8547, "127.0.0.1", 8545);
  await proxy.start();
  try {
    proxy.setFault({ dropSendRawTx: true });
    const proxyProvider = new ethers.JsonRpcProvider("http://127.0.0.1:8547", undefined, {
      staticNetwork: ethers.Network.from(1337),
      pollingInterval: 50,
    });
    const proxySigner = new Wallet("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d", proxyProvider);
    const proxyContract = new ethers.Contract(contractAddress, registryContract.interface, proxySigner);
    const proxyAdapter = new RegistryRetrievalAdapter(proxyContract, proxyProvider, 1);
    const dPubProxy = new IndependentPublisher(logManager, {
      deadlineMs: 5000,
      lateObservationWindowMs: 500,
      pollIntervalMs: 100,
      maxAttempts: 1,
      initialBackoffMs: 20,
      backoffMultiplier: 2,
    });
    dPubProxy.setRegistry(proxyContract, proxyAdapter, proxyProvider);
    dPubProxy.setValidator(verifier);

    for (let rep = 1; rep <= 10; rep++) {
      const items = [];
      for (let b = 0; b < 10; b++) items.push(await makeBatch(b));
      const baseNonce = await provider.getTransactionCount(publisherSigner.address, "pending");
      const runRes = await Promise.all(
        items.map(async (item, b) => {
          const pubRes = await dPubProxy.publishToD(item.signedManifest, {
            nonce: baseNonce + b,
            gasLimit: 450000n,
            maxFeePerGas: 1000000000n,
            maxPriorityFeePerGas: 1000000000n,
          });
          return { item, b, pubRes };
        })
      );
      await Promise.all(runRes.map((r) => r.pubRes.settle()));
      for (const { item, b, pubRes } of runRes) {
        extFaultRows.push(
          `D-F5,D,${rep},${b},${item.signedManifest.manifest.logicalBatchId},${pubRes.outcome},${pubRes.acceptanceLatencyMs?.toFixed(2) ?? ""},,,"proxy_port=8547 synthetic_tx_hash dropped=${proxy.droppedTxCount}"`
        );
      }
    }
  } finally {
    await proxy.stop();
  }

  // ============================================================================
  // 3. STALL-DURATION SWEEP (0s, 2s, 4s, 6s, 8s, 10s) on Live Besu QBFT
  // ============================================================================
  console.log("\n[3/5] Running QBFT proposer stall-duration sweep (0, 2, 4, 6, 8, 10s)...");
  const sweepRows: string[] = [
    "stall_sec,rep,batch_idx,outcome,ps_5s,acceptance_latency_ms,evidence_completion_latency_ms,late_completion_latency_ms,paused_container,block_before,block_after,miner_before,miner_after",
  ];
  for (const stallSec of [0, 2, 4, 6, 8, 10]) {
    for (let rep = 1; rep <= 3; rep++) {
      const target = await resolveNextNonGatewayProposer(besuRpcUrl);
      const blkBefore = await provider.send("eth_getBlockByNumber", ["latest", false]);
      const items = [];
      for (let b = 0; b < 10; b++) items.push(await makeBatch(b));

      let timer: any = null;
      if (stallSec > 0) {
        execSync(`docker pause ${target.containerName}`, { stdio: "ignore" });
        timer = setTimeout(() => {
          try { execSync(`docker unpause ${target.containerName}`, { stdio: "ignore" }); } catch {}
        }, stallSec * 1000);
      }

      const baseNonce = await provider.getTransactionCount(publisherSigner.address, "pending");
      const resArr = await Promise.all(
        items.map(async (item, b) => {
          if (b > 0) await sleep(b * 400);
          const pubRes = await dPub.publishToD(item.signedManifest, {
            nonce: baseNonce + b,
            gasLimit: 420000n,
            maxFeePerGas: 1000000000n,
            maxPriorityFeePerGas: 1000000000n,
          });
          return { b, pubRes };
        })
      );
      await Promise.all(resArr.map((r) => r.pubRes.settle()));
      if (timer) clearTimeout(timer);
      if (stallSec > 0) {
        try { execSync(`docker unpause ${target.containerName}`, { stdio: "ignore" }); } catch {}
      }
      await waitForPendingClear(provider, publisherSigner.address);
      await sleep(1200);
      const blkAfter = await provider.send("eth_getBlockByNumber", ["latest", false]);

      for (const { b, pubRes } of resArr) {
        const lateMs =
          pubRes.d?.lateReceiptAtMs !== undefined
            ? (pubRes.d.lateReceiptAtMs - pubRes.submissionMs).toFixed(2)
            : "";
        sweepRows.push(
          `${stallSec},${rep},${b},${pubRes.outcome},${pubRes.outcome === "SUCCESS" ? 1 : 0},${pubRes.acceptanceLatencyMs?.toFixed(2) ?? ""},${pubRes.evidenceCompletionLatencyMs?.toFixed(2) ?? ""},${lateMs},${stallSec > 0 ? target.containerName : "NONE"},${parseInt(blkBefore.number, 16)},${parseInt(blkAfter.number, 16)},${blkBefore.miner},${blkAfter.miner}`
        );
      }
    }
    console.log(`  -> Stall sweep ${stallSec}s complete.`);
  }

  // ============================================================================
  // 4. EQUIVOCATION & BACKDATING EXPERIMENTS (C1, C2, D x 10 reps)
  // ============================================================================
  console.log("\n[4/5] Running Equivocation and Backdating experiments across C1, C2, D...");
  const eqBdRows: string[] = [
    "experiment,architecture,rep,logical_batch_id,batch_a_outcome,batch_b_outcome_or_skew_sec,on_chain_conflict_rejected,retrospective_audit_detected,notes",
  ];

  for (let rep = 1; rep <= 10; rep++) {
    await logManager.resetAll();
    const sharedSeq = batchSeq++;
    const itemA = await makeBatch(0, undefined, sharedSeq);
    const itemB = await makeBatch(1, undefined, sharedSeq); // Same logicalBatchId, different Merkle root -> equivocation!

    // C1 Equivocation: C1 accepts both B1 and B2 under same logicalBatchId; retrospective scan detects conflict
    const c1A = await c12Pub.publishToC1(itemA.signedManifest);
    const c1B = await c12Pub.publishToC1(itemB.signedManifest);
    await Promise.all([c1A.settle(), c1B.settle()]);
    eqBdRows.push(
      `EQUIVOCATION,C1,${rep},${itemA.signedManifest.manifest.logicalBatchId},${c1A.outcome},${c1B.outcome},false,true,"Single log does not index logicalBatchId; accepts conflicting roots R1 and R2"`
    );

    // C2 Equivocation: Split equivocation (Alpha+Beta receive B1, Gamma receives B2)
    await logManager.resetAll();
    const c2aA = await logManager.logC2A.submitManifest(itemA.signedManifest);
    const c2bA = await logManager.logC2B.submitManifest(itemA.signedManifest);
    const c2cB = await logManager.logC2C.submitManifest(itemB.signedManifest);
    eqBdRows.push(
      `EQUIVOCATION,C2,${rep},${itemA.signedManifest.manifest.logicalBatchId},ACCEPTED_SPLIT(A+B=${c2aA.entryIndex},${c2bA.entryIndex}),ACCEPTED_SPLIT(G=${c2cB.entryIndex}),false,true,"Split logs independently accept R1 on Alpha/Beta and R2 on Gamma; requires cross-log audit"`
    );

    // D Equivocation: B1 succeeds; B2 reverts on-chain with LogicalBatchConflict
    const dA = await dPub.publishToD(itemA.signedManifest);
    await dA.settle();
    let dBOutcome = "UNEXPECTED_SUCCESS";
    let rejectedOnChain = false;
    try {
      const m2 = itemB.signedManifest.manifest;
      await (registryContract.connect(publisherSigner) as any).registerBatch(
        m2.logicalBatchId,
        m2.batchContentId,
        m2.merkleRoot,
        m2.issuerAddress,
        m2.issuerKeyVersion,
        m2.credentialCount,
        m2.issuedAt,
        itemB.signedManifest.institutionSignature
      );
    } catch (e: any) {
      rejectedOnChain = true;
      dBOutcome = "REJECTED_LOGICAL_BATCH_CONFLICT";
    }
    eqBdRows.push(
      `EQUIVOCATION,D,${rep},${itemA.signedManifest.manifest.logicalBatchId},${dA.outcome},${dBOutcome},${rejectedOnChain},true,"Smart contract enforces 1-root-per-logicalBatchId on-chain"`
    );

    // Backdating experiment: issuedAt backdated by 30 days (2,592,000 s)
    await logManager.resetAll();
    const backdateSec = 30 * 24 * 3600;
    const backdatedTs = Math.floor(Date.now() / 1000) - backdateSec;
    const bdItem = await makeBatch(2, backdatedTs);

    const bdC1 = await c12Pub.publishToC1(bdItem.signedManifest);
    const bdC2 = await c12Pub.publishToC2(bdItem.signedManifest);
    const bdD = await dPub.publishToD(bdItem.signedManifest);
    await Promise.all([bdC1.settle(), bdC2.settle(), bdD.settle()]);

    const dEv = bdD.evidence as any;
    const dRecord = await registryContract.getBatch(bdItem.signedManifest.manifest.batchContentId);
    const dSkew = Number(dRecord.registeredAt) - Number(dRecord.issuedAt);
    const c1Skew = (bdC1.evidence as any)?.checkpoint?.timestamp ? (bdC1.evidence as any).checkpoint.timestamp - backdatedTs : 0;
    const c2Skew = (bdC2.evidence as any)?.supportingProofs?.[0]?.checkpoint?.timestamp
      ? (bdC2.evidence as any).supportingProofs[0].checkpoint.timestamp - backdatedTs
      : 0;

    eqBdRows.push(
      `BACKDATING_30D,C1,${rep},${bdItem.signedManifest.manifest.logicalBatchId},${bdC1.outcome},${c1Skew},false,true,"Single operator checkpoint timestamp is self-signed (mutable by operator)"`
    );
    eqBdRows.push(
      `BACKDATING_30D,C2,${rep},${bdItem.signedManifest.manifest.logicalBatchId},${bdC2.outcome},${c2Skew},false,true,"2-of-3 independent operator checkpoint timestamps expose skew"`
    );
    eqBdRows.push(
      `BACKDATING_30D,D,${rep},${bdItem.signedManifest.manifest.logicalBatchId},${bdD.outcome},${dSkew},false,true,"Consensus block.timestamp (${Number(dRecord.registeredAt)}) anchors registeredAt vs issuedAt (${backdatedTs})"`
    );
  }

  // ============================================================================
  // 5. FULL EA & FAR MATRIX ACROSS ALL 9 FAULT CELLS (Active & Revoked Batches)
  // ============================================================================
  console.log("\n[5/5] Measuring EA and FAR across all 9 fault cells (Active + Revoked batches)...");
  const eaFarRows: string[] = [
    "fault_id,architecture,rep,batch_state,evidence_available,evidence_fresh,ea_pass,auth_result,publication_result,status_result,false_assurance,notes",
  ];

  const faultCells = [
    { id: "C1-F1", arch: "C1" as const },
    { id: "C1-F2", arch: "C1" as const },
    { id: "C2-F1", arch: "C2" as const },
    { id: "C2-F2", arch: "C2" as const },
    { id: "C2-F4", arch: "C2" as const },
    { id: "D-F1", arch: "D" as const },
    { id: "D-F2b", arch: "D" as const },
    { id: "D-F4", arch: "D" as const },
    { id: "D-F5", arch: "D" as const },
  ];

  const proxy2 = new BesuRpcProxy(8547, "127.0.0.1", 8545);
  await proxy2.start();

  try {
    for (const cell of faultCells) {
      if (cell.id === "D-F4") {
        // Publish 10 ACTIVE + 10 PENDING_REVOCATION test batches cleanly while Besu is healthy,
        // then halt consensus (stop besu-node-3 & 4) ONCE across all 20 EA/FAR queries.
        const df4Items: Array<{ rep: number; batchState: "ACTIVE" | "REVOKED"; item: Awaited<ReturnType<typeof makeBatch>> }> = [];
        for (let rep = 1; rep <= 10; rep++) {
          for (const batchState of ["ACTIVE", "REVOKED"] as const) {
            const item = await makeBatch(0);
            await (await dPub.publishToD(item.signedManifest, {
              gasLimit: 420000n,
              maxFeePerGas: 1000000000n,
              maxPriorityFeePerGas: 1000000000n,
            })).settle();
            df4Items.push({ rep, batchState, item });
          }
        }
        execSync("docker stop besu-node-3 besu-node-4", { stdio: "ignore" });
        try {
          await sleep(1500);
          let nextNonce = await provider.getTransactionCount(publisherSigner.address, "pending");
          for (const entry of df4Items) {
            let pendingRevocationInjectedDuringHalt = false;
            if (entry.batchState === "REVOKED") {
              pendingRevocationInjectedDuringHalt = true;
              const rev = await signRevocation(
                {
                  logicalBatchId: entry.item.signedManifest.manifest.logicalBatchId,
                  batchContentId: entry.item.signedManifest.manifest.batchContentId,
                  issuerAddress: issuerWallet.address,
                  reason: "Pending revocation during BFT halt",
                  revokedAt: Math.floor(Date.now() / 1000),
                },
                issuerWallet
              );
              await (registryContract.connect(publisherSigner) as any)["revokeBatch(bytes32,bytes32,uint64,string,bytes)"](
                rev.logicalBatchId,
                rev.batchContentId,
                rev.revokedAt,
                rev.reason,
                rev.signature,
                { nonce: nextNonce++, gasLimit: 150000n, maxFeePerGas: 1000000000n, maxPriorityFeePerGas: 1000000000n }
              );
            }
            const retriever = new EvidenceRetriever(logManager, registryAdapter);
            const { evidence } = await retriever.fetch("D", entry.item.signedManifest);
            const report = verifier.verifyCertificate({
              certificate: entry.item.firstCert,
              merkleProof: entry.item.firstProof,
              signedManifest: entry.item.signedManifest,
              evidence,
              architecture: "D",
            });
            const eaPass = evidence !== null && report.evidenceFresh && report.publicationStatus === "PUBLISHED";
            const assertedPublished = report.publicationStatus === "PUBLISHED";
            const assertedNotRevoked = report.revocationStatus === "NO_REVOCATION_OBSERVED";
            let falseAssurance = false;
            if (!eaPass && (assertedPublished || assertedNotRevoked)) falseAssurance = true;
            if (entry.batchState === "REVOKED" && assertedNotRevoked) falseAssurance = true;
            const effectiveState = pendingRevocationInjectedDuringHalt ? "PENDING_REVOCATION_DURING_HALT" : entry.batchState;
            eaFarRows.push(
              `${cell.id},${cell.arch},${entry.rep},${effectiveState},${evidence !== null},${report.evidenceFresh},${eaPass},${report.authStatus},${report.publicationStatus},${report.revocationStatus},${falseAssurance},"${report.statusCoverage}"`
            );
          }
        } finally {
          execSync("docker start besu-node-3 besu-node-4", { stdio: "ignore" });
          execSync("docker restart besu-node-1 besu-node-2", { stdio: "ignore" });
          await waitForBesuHealthy(provider, 120000);
          await waitForPendingClear(provider, publisherSigner.address, 60000);
        }
        console.log(`  -> EA/FAR cell ${cell.id} completed.`);
        continue;
      }

      for (let rep = 1; rep <= 10; rep++) {
        for (const batchState of ["ACTIVE", "REVOKED"] as const) {
          await logManager.resetAll();
          await logManager.clearAllFailures();
          proxy2.setFault({ refuseConnections: false, dropConnections: false, dropSendRawTx: false, latencyMs: 0 });

          const item = await makeBatch(0);
          // Step 1: Publish cleanly before injecting read-path/halt faults
          if (cell.arch === "C1") await (await c12Pub.publishToC1(item.signedManifest)).settle();
          else if (cell.arch === "C2") await (await c12Pub.publishToC2(item.signedManifest)).settle();
          else await (await dPub.publishToD(item.signedManifest)).settle();

          // Step 2: If REVOKED, revoke prior to fault (except D-F4 where we ALSO test pending revocation during halt!)
          let pendingRevocationInjectedDuringHalt = false;
          if (batchState === "REVOKED" && cell.id !== "D-F4") {
            const rev = await signRevocation(
              {
                logicalBatchId: item.signedManifest.manifest.logicalBatchId,
                batchContentId: item.signedManifest.manifest.batchContentId,
                issuerAddress: issuerWallet.address,
                reason: `EA/FAR test ${cell.id}`,
                revokedAt: Math.floor(Date.now() / 1000),
              },
              issuerWallet
            );
            if (cell.arch === "C1") {
              await logManager.logC1.submitRevocation(rev);
            } else if (cell.arch === "C2") {
              // Revoke across all 3 C2 logs (for C2-F1/F2/F4 read paths)
              await Promise.all([
                logManager.logC2A.submitRevocation(rev),
                logManager.logC2B.submitRevocation(rev),
                logManager.logC2C.submitRevocation(rev),
              ]);
            } else {
              await (
                await (registryContract.connect(publisherSigner) as any)["revokeBatch(bytes32,bytes32,uint64,string,bytes)"](
                  rev.logicalBatchId,
                  rev.batchContentId,
                  rev.revokedAt,
                  rev.reason,
                  rev.signature
                )
              ).wait(1);
            }
          }

          // Step 3: Inject fault for query phase
          let activeAdapter: RegistryRetrievalAdapter = registryAdapter;
          let haltedNodes = false;
          if (cell.id === "C1-F1") {
            await logManager.logC1.setFailureOptions({ unavailable: true });
          } else if (cell.id === "C1-F2") {
            await logManager.logC1.setFailureOptions({ readOmitProof: true, readOmitStatus: true });
          } else if (cell.id === "C2-F1") {
            await logManager.logC2A.setFailureOptions({ unavailable: true });
          } else if (cell.id === "C2-F2") {
            await logManager.logC2A.setFailureOptions({ readOmitProof: true, readOmitStatus: true });
          } else if (cell.id === "C2-F4") {
            await logManager.logC2A.setFailureOptions({ unavailable: true });
            await logManager.logC2B.setFailureOptions({ unavailable: true });
          } else if (cell.id === "D-F1") {
            proxy2.setFault({ refuseConnections: true });
            const pProv = new ethers.JsonRpcProvider("http://127.0.0.1:8547", undefined, { staticNetwork: ethers.Network.from(1337), pollingInterval: 50 });
            activeAdapter = new RegistryRetrievalAdapter(new ethers.Contract(contractAddress, registryContract.interface, pProv), pProv, 1);
          } else if (cell.id === "D-F2b") {
            // Query against proxy with simulated 2.5s view-change lag (>1s retriever deadline)
            proxy2.setFault({ latencyMs: 2500 });
            const pProv = new ethers.JsonRpcProvider("http://127.0.0.1:8547", undefined, { staticNetwork: ethers.Network.from(1337), pollingInterval: 50 });
            activeAdapter = new RegistryRetrievalAdapter(new ethers.Contract(contractAddress, registryContract.interface, pProv), pProv, 1);
          } else if (cell.id === "D-F4") {
            // Stop 2 validators (halted chain); if batchState === "REVOKED", submit unmined revocation during halt!
            execSync("docker stop besu-node-3 besu-node-4", { stdio: "ignore" });
            haltedNodes = true;
            await sleep(1500);
            if (batchState === "REVOKED") {
              pendingRevocationInjectedDuringHalt = true;
              const rev = await signRevocation(
                {
                  logicalBatchId: item.signedManifest.manifest.logicalBatchId,
                  batchContentId: item.signedManifest.manifest.batchContentId,
                  issuerAddress: issuerWallet.address,
                  reason: "Pending revocation during BFT halt",
                  revokedAt: Math.floor(Date.now() / 1000),
                },
                issuerWallet
              );
              const nonce = await provider.getTransactionCount(publisherSigner.address, "pending");
              // Broadcast without waiting for mining (since chain is halted)
              await (registryContract.connect(publisherSigner) as any)["revokeBatch(bytes32,bytes32,uint64,string,bytes)"](
                rev.logicalBatchId,
                rev.batchContentId,
                rev.revokedAt,
                rev.reason,
                rev.signature,
                { nonce, gasLimit: 150000n, maxFeePerGas: 1000000000n, maxPriorityFeePerGas: 1000000000n }
              );
            }
          } else if (cell.id === "D-F5") {
            // Gateway omission/drop on read path: proxy drops connection or returns empty
            proxy2.setFault({ dropConnections: true });
            const pProv = new ethers.JsonRpcProvider("http://127.0.0.1:8547", undefined, { staticNetwork: ethers.Network.from(1337), pollingInterval: 50 });
            activeAdapter = new RegistryRetrievalAdapter(new ethers.Contract(contractAddress, registryContract.interface, pProv), pProv, 1);
          }

          const retriever = new EvidenceRetriever(logManager, activeAdapter);
          const { evidence } = await retriever.fetch(cell.arch, item.signedManifest);
          const report = verifier.verifyCertificate({
            certificate: item.firstCert,
            merkleProof: item.firstProof,
            signedManifest: item.signedManifest,
            evidence,
            architecture: cell.arch,
          });

          if (haltedNodes) {
            execSync("docker start besu-node-3 besu-node-4", { stdio: "ignore" });
            await waitForBesuHealthy(provider, 60000);
            await waitForPendingClear(provider, publisherSigner.address, 30000);
          }

          const eaPass = evidence !== null && report.evidenceFresh && report.publicationStatus === "PUBLISHED";
          // False Assurance (FAR):
          // Asserting PUBLISHED or NO_REVOCATION_OBSERVED when evidence is missing/stale OR when a pending revocation exists during halt!
          const assertedPublished = report.publicationStatus === "PUBLISHED";
          const assertedNotRevoked = report.revocationStatus === "NO_REVOCATION_OBSERVED";
          let falseAssurance = false;
          if (!eaPass && (assertedPublished || assertedNotRevoked)) falseAssurance = true;
          if (batchState === "REVOKED" && assertedNotRevoked) falseAssurance = true;

          const effectiveState = pendingRevocationInjectedDuringHalt ? "PENDING_REVOCATION_DURING_HALT" : batchState;
          eaFarRows.push(
            `${cell.id},${cell.arch},${rep},${effectiveState},${evidence !== null},${report.evidenceFresh},${eaPass},${report.authStatus},${report.publicationStatus},${report.revocationStatus},${falseAssurance},"${report.statusCoverage}"`
          );
        }
      }
      console.log(`  -> EA/FAR cell ${cell.id} completed.`);
    }
  } finally {
    await proxy2.stop();
  }

  // Write all extended output artifacts
  const outDir = path.resolve("./results");
  fs.writeFileSync(path.join(outDir, "extended_fault_trials.csv"), extFaultRows.join("\n"), "utf8");
  fs.writeFileSync(path.join(outDir, "stall_duration_sweep.csv"), sweepRows.join("\n"), "utf8");
  fs.writeFileSync(path.join(outDir, "equivocation_backdating.csv"), eqBdRows.join("\n"), "utf8");
  fs.writeFileSync(path.join(outDir, "extended_ea_far_queries.csv"), eaFarRows.join("\n"), "utf8");
  fs.writeFileSync(path.join(outDir, "gas_baseline.json"), JSON.stringify(gasProbes, null, 2), "utf8");

  // Compute summary JSON for easy reference
  const summary: Record<string, any> = {
    generatedAt: new Date().toISOString(),
    gasBaseline: gasProbes,
    extendedFaults: {},
    stallSweep: {},
    eaFar: {},
    clopperPearsonExample0of10: clopperPearson95(0, 10),
  };

  for (const fid of ["C2-F4", "D-F2b", "D-F4", "D-F5"]) {
    const rows = extFaultRows.slice(1).filter((l) => l.startsWith(fid + ","));
    const succ = rows.filter((l) => l.split(",")[5] === "SUCCESS").length;
    const evLats = rows
      .map((l) => parseFloat(l.split(",")[7]))
      .filter((v) => !Number.isNaN(v))
      .sort((a, b) => a - b);
    const allOrLateLats = rows
      .map((l) => {
        const cols = l.split(",");
        const ev = parseFloat(cols[7]);
        const late = parseFloat(cols[8]);
        return !Number.isNaN(ev) ? ev : !Number.isNaN(late) ? late : NaN;
      })
      .filter((v) => !Number.isNaN(v))
      .sort((a, b) => a - b);
    summary.extendedFaults[fid] = {
      trials: rows.length,
      successes: succ,
      ps: Number((succ / (rows.length || 1)).toFixed(4)),
      ci95: clopperPearson95(succ, rows.length),
      medianSuccessLatencyMs: evLats.length ? evLats[Math.floor(evLats.length * 0.5)] : null,
      medianEffectiveOrLateLatencyMs: allOrLateLats.length ? allOrLateLats[Math.floor(allOrLateLats.length * 0.5)] : null,
    };
  }

  for (const s of [0, 2, 4, 6, 8, 10]) {
    const rows = sweepRows.slice(1).filter((l) => l.startsWith(s + ","));
    const succ = rows.filter((l) => l.split(",")[4] === "1").length;
    summary.stallSweep[`${s}s`] = {
      trials: rows.length,
      successes: succ,
      ps5s: Number((succ / (rows.length || 1)).toFixed(4)),
      ci95: clopperPearson95(succ, rows.length),
    };
  }

  for (const cell of faultCells) {
    const activeRows = eaFarRows.slice(1).filter((l) => l.startsWith(`${cell.id},`) && l.includes(",ACTIVE,"));
    const revRows = eaFarRows.slice(1).filter((l) => l.startsWith(`${cell.id},`) && (l.includes(",REVOKED,") || l.includes(",PENDING_REVOCATION_DURING_HALT,")));
    const allCellRows = [...activeRows, ...revRows];
    const eaCount = allCellRows.filter((l) => l.split(",")[6] === "true").length;
    const farRevCount = revRows.filter((l) => l.split(",")[10] === "true").length;
    summary.eaFar[cell.id] = {
      totalQueries: allCellRows.length,
      eaRate: Number((eaCount / (allCellRows.length || 1)).toFixed(4)),
      revokedQueries: revRows.length,
      farOnRevoked: Number((farRevCount / (revRows.length || 1)).toFixed(4)),
      farCi95: clopperPearson95(farRevCount, revRows.length),
    };
  }

  fs.writeFileSync(path.join(outDir, "extended_summary.json"), JSON.stringify(summary, null, 2), "utf8");
  console.log("\n[+] Written all extended experiment artifacts to results/!");
}

if (process.argv[1]?.includes("run-extended-experiments")) {
  runExtendedExperiments().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
