import { ethers } from "ethers";
import { execSync } from "child_process";

const ADDRESS_TO_CONTAINER: Record<string, string> = {
  "0x3b79973376f98755a8e234896c11e6c6244315bd": "besu-node-1",
  "0x627306090abab3a6e1400e9345bc60c78a8bef57": "besu-node-2",
  "0xd6f74e6ecefcb79cf13a10ec745a735602a87341": "besu-node-3",
  "0xb5bfc954cb2d17a2d65f72ba7a1986eba79f2365": "besu-node-4",
};

/**
 * Resolves the sorted QBFT validator list and returns the container for the next block proposer,
 * optionally waiting up to ~2s if the next proposer is besu-node-1 (the pinned RPC gateway).
 */
export async function resolveNextNonGatewayProposer(rpcUrl = "http://127.0.0.1:8545"): Promise<{
  blockNumber: number;
  targetIndex: number;
  proposerAddress: string;
  containerName: string;
}> {
  const provider = new ethers.JsonRpcProvider(rpcUrl);
  const validators: string[] = await provider.send("qbft_getValidatorsByBlockNumber", ["latest"]);
  const N = validators.length || 4;

  for (let attempt = 0; attempt < 6; attempt++) {
    const blockNumber = await provider.getBlockNumber();
    const targetIndex = (blockNumber + 1) % N;
    const proposerAddress = validators[targetIndex]?.toLowerCase() ?? "";
    const containerName = ADDRESS_TO_CONTAINER[proposerAddress] ?? `besu-node-${targetIndex + 1}`;
    if (containerName !== "besu-node-1") {
      return { blockNumber, targetIndex, proposerAddress, containerName };
    }
    await new Promise((r) => setTimeout(r, 350));
  }

  const blockNumber = await provider.getBlockNumber();
  const targetIndex = (blockNumber + 1) % N;
  const proposerAddress = validators[targetIndex]?.toLowerCase() ?? "";
  return {
    blockNumber,
    targetIndex,
    proposerAddress,
    containerName: ADDRESS_TO_CONTAINER[proposerAddress] ?? "besu-node-2",
  };
}

/**
 * Fault D-F2b: QBFT Active Proposer Stop / View-Change Failover
 */
export async function triggerProposerStop(opts: {
  rpcUrl?: string;
  action?: "stop" | "pause";
  resumeAfterMs?: number;
} = {}) {
  const rpcUrl = opts.rpcUrl || "http://127.0.0.1:8545";
  const action = opts.action || "pause";
  const resumeAfterMs = opts.resumeAfterMs ?? 7000;

  const { blockNumber, targetIndex, proposerAddress, containerName } = await resolveNextNonGatewayProposer(rpcUrl);
  console.log(`[Fault D-F2b] Block=${blockNumber}, next proposer idx=${targetIndex} (${proposerAddress}) -> ${containerName}`);

  execSync(`docker ${action} ${containerName}`, { stdio: "inherit" });
  console.log(`[Fault D-F2b] ${containerName} is now ${action}d.`);

  if (resumeAfterMs > 0) {
    await new Promise((r) => setTimeout(r, resumeAfterMs));
    const restoreCmd = action === "pause" ? "unpause" : "start";
    execSync(`docker ${restoreCmd} ${containerName}`, { stdio: "inherit" });
    console.log(`[Fault D-F2b] ${containerName} restored after ${resumeAfterMs}ms.`);
  }

  return { blockNumber, targetIndex, proposerAddress, containerName, action };
}

if (process.argv[1]?.includes("fault-d-f2b-stop-proposer")) {
  triggerProposerStop().catch(console.error);
}
