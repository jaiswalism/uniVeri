import { ethers } from "ethers";
import { SRMISTCertificateClaims, canonicalizeClaims, hashClaimsLeaf } from "../core/srmist-claims";
import { RFC6962Tree, getExpectedProofLength } from "../core/rfc6962-merkle";
import { decodeQRPayload, DecodedQRPayload } from "../core/qr-transport";

export type CryptographicProofDimension = "VALID" | "INVALID_PROOF";

export type LedgerStatusDimension =
  | "ACTIVE"
  | "BATCH_REVOKED"
  | "INDIVIDUALLY_REVOKED"
  | "UNAUTHORIZED_ISSUER"
  | "BATCH_NOT_FOUND";

export type PhysicalInspectionDimension = "PENDING" | "MATCHED" | "MISMATCH";

export interface VerificationVerdict {
  dimension1Crypto: CryptographicProofDimension;
  dimension2Ledger: LedgerStatusDimension;
  dimension3Physical: PhysicalInspectionDimension;
  ledgerDetails?: {
    authorizationSubstatus?:
      | "CURRENT_AUTHORIZATION"
      | "HISTORICALLY_VALIDATED"
      | "QUARANTINED_COMPROMISED_KEY"
      | "POST_DEAUTHORIZATION_COMMIT";
    effectiveBatchId: string;
    effectiveIssuer: string;
    isSuperseded: boolean;
    registeredAtBlock: number;
    invalidationBlock?: number;
    deauthorizationBlock?: number;
  };
  claims?: SRMISTCertificateClaims;
  recomputedRootHex?: string;
  error?: string;
}

export interface TrustedNetworkConfig {
  registryAddress: string;
  rpcGatewayUrl: string;
  institutionName: string;
}

export interface TrustedAllowlist {
  trustedNetworks: Record<string, TrustedNetworkConfig>;
}

export interface IRegistryContractCaller {
  getBatch(batchId: string): Promise<{
    merkleRoot: string;
    issuer: string;
    registeredAtBlock: bigint | number;
    credentialCount: number;
    isRevoked: boolean;
  }>;
  isCertificateRevoked(batchId: string, leafHash: string): Promise<boolean>;
  isRegistrarAuthorized(registrar: string): Promise<boolean>;
  getRegistrarInvalidationBlock(registrar: string): Promise<bigint | number>;
  getRegistrarDeauthorizationBlock(registrar: string): Promise<bigint | number>;
  getSupersededBatchId(oldBatchId: string): Promise<string>;
}

/**
 * End-to-end QR Credential Verifier implementing the Authoritative 3-Step Sequence
 */
export class QRVerifier {
  private allowlist: TrustedAllowlist;

  constructor(allowlist: TrustedAllowlist) {
    this.allowlist = allowlist;
  }

  /**
   * Evaluates network parameter allowlist
   */
  public validateNetworkRouting(chainId: number, registryAddress: string): TrustedNetworkConfig {
    const netConfig = this.allowlist.trustedNetworks[chainId.toString()];
    if (!netConfig) {
      throw new Error(`UNTRUSTED_REGISTRY_CONFIGURATION: chainId ${chainId} not in trusted allowlist`);
    }

    if (netConfig.registryAddress.toLowerCase() !== registryAddress.toLowerCase()) {
      throw new Error(
        `UNTRUSTED_REGISTRY_CONFIGURATION: registryAddress ${registryAddress} does not match allowlist (${netConfig.registryAddress})`
      );
    }

    return netConfig;
  }

  /**
   * Executes authoritative verification sequence
   */
  public async verify(
    qrPayloadOrUrl: string,
    contractCaller: IRegistryContractCaller
  ): Promise<VerificationVerdict> {
    // Decode transport envelope
    let payload: DecodedQRPayload;
    try {
      payload = decodeQRPayload(qrPayloadOrUrl);
    } catch (err: any) {
      return {
        dimension1Crypto: "INVALID_PROOF",
        dimension2Ledger: "BATCH_NOT_FOUND",
        dimension3Physical: "PENDING",
        error: `TRANSPORT_DECODING_ERROR: ${err.message}`,
      };
    }

    // Step 0: Validate Network Routing parameters against allowlist
    try {
      this.validateNetworkRouting(payload.chainId, payload.registryAddress);
    } catch (err: any) {
      return {
        dimension1Crypto: "INVALID_PROOF",
        dimension2Ledger: "BATCH_NOT_FOUND",
        dimension3Physical: "PENDING",
        error: err.message,
      };
    }

    // ==========================================
    // Step 1: Local Cryptographic Pre-Checks
    // ==========================================
    let leafHashBytes: Uint8Array;
    let computedRootBytes: Uint8Array;
    let computedRootHex: string;
    let leafHashHex: string;

    try {
      // 1. Boundary Guards
      if (payload.cohortSize < 1 || payload.cohortSize > 10000) {
        throw new Error("MALFORMED_PAYLOAD_INDEX_OUT_OF_BOUNDS: cohortSize out of range");
      }
      if (payload.leafIndex < 0 || payload.leafIndex >= payload.cohortSize) {
        throw new Error("MALFORMED_PAYLOAD_INDEX_OUT_OF_BOUNDS: leafIndex out of range");
      }

      // 2. Exact Proof Length Enforcement
      const expectedProofLen = getExpectedProofLength(payload.leafIndex, payload.cohortSize);
      if (payload.proof.length !== expectedProofLen) {
        throw new Error(
          `MALFORMED_PAYLOAD_PROOF_LENGTH_MISMATCH: expected ${expectedProofLen}, got ${payload.proof.length}`
        );
      }

      // 3. Local Leaf & Root Recalculation
      leafHashBytes = hashClaimsLeaf(payload.claims);
      leafHashHex = "0x" + Buffer.from(leafHashBytes).toString("hex");

      computedRootBytes = RFC6962Tree.computeRoot(
        leafHashBytes,
        payload.leafIndex,
        payload.cohortSize,
        payload.proof
      );
      computedRootHex = "0x" + Buffer.from(computedRootBytes).toString("hex").toLowerCase();
    } catch (err: any) {
      return {
        dimension1Crypto: "INVALID_PROOF",
        dimension2Ledger: "BATCH_NOT_FOUND",
        dimension3Physical: "PENDING",
        error: err.message,
      };
    }

    // ==========================================
    // Step 2: Online Ledger Query (eth_call)
    // ==========================================
    const originalBatchId = payload.batchId.toLowerCase();
    const batch = await contractCaller.getBatch(originalBatchId);

    // 1. Existence Check
    const regBlock = Number(batch.registeredAtBlock);
    if (regBlock === 0) {
      return {
        dimension1Crypto: "VALID",
        dimension2Ledger: "BATCH_NOT_FOUND",
        dimension3Physical: "PENDING",
        recomputedRootHex: computedRootHex,
        claims: payload.claims,
      };
    }

    // 2. Merkle Root Validation
    const contractRoot = batch.merkleRoot.toLowerCase();
    if (contractRoot !== computedRootHex) {
      return {
        dimension1Crypto: "INVALID_PROOF",
        dimension2Ledger: batch.isRevoked ? "BATCH_REVOKED" : "ACTIVE",
        dimension3Physical: "PENDING",
        recomputedRootHex: computedRootHex,
        claims: payload.claims,
        error: `Merkle root mismatch: expected ${contractRoot}, computed ${computedRootHex}`,
      };
    }

    // 3. Batch Revocation Check
    if (batch.isRevoked) {
      return {
        dimension1Crypto: "VALID",
        dimension2Ledger: "BATCH_REVOKED",
        dimension3Physical: "PENDING",
        recomputedRootHex: computedRootHex,
        claims: payload.claims,
      };
    }

    // 4. Lineage & Supersession Resolution
    let effectiveBatchId = originalBatchId;
    let effectiveBatch = batch;
    let isSuperseded = false;

    const supersededId = (await contractCaller.getSupersededBatchId(originalBatchId)).toLowerCase();
    const zeroBytes32 = "0x" + "00".repeat(32);

    if (supersededId !== zeroBytes32 && supersededId !== "") {
      isSuperseded = true;
      const newBatch = await contractCaller.getBatch(supersededId);

      // Verify new batch existence, root preservation, and count preservation
      if (Number(newBatch.registeredAtBlock) === 0) {
        throw new Error("SUPERSEDED_BATCH_NOT_FOUND: linked replacement batch does not exist");
      }
      if (newBatch.merkleRoot.toLowerCase() !== computedRootHex) {
        throw new Error("SUPERSEDED_BATCH_ROOT_MISMATCH: replacement batch root mutated");
      }
      if (newBatch.credentialCount !== payload.cohortSize) {
        throw new Error("SUPERSEDED_BATCH_COUNT_MISMATCH: replacement batch count mutated");
      }

      // Check if replacement batch is revoked
      if (newBatch.isRevoked) {
        return {
          dimension1Crypto: "VALID",
          dimension2Ledger: "BATCH_REVOKED",
          dimension3Physical: "PENDING",
          recomputedRootHex: computedRootHex,
          claims: payload.claims,
        };
      }

      // Revocation Continuity Invariant: inspect both oldBatchId and newBatchId
      const isRevokedOld = await contractCaller.isCertificateRevoked(originalBatchId, leafHashHex);
      const isRevokedNew = await contractCaller.isCertificateRevoked(supersededId, leafHashHex);
      if (isRevokedOld || isRevokedNew) {
        return {
          dimension1Crypto: "VALID",
          dimension2Ledger: "INDIVIDUALLY_REVOKED",
          dimension3Physical: "PENDING",
          recomputedRootHex: computedRootHex,
          claims: payload.claims,
        };
      }

      effectiveBatchId = supersededId;
      effectiveBatch = newBatch;
    } else {
      // Not superseded: check individual revocation in current batch
      const isRevoked = await contractCaller.isCertificateRevoked(originalBatchId, leafHashHex);
      if (isRevoked) {
        return {
          dimension1Crypto: "VALID",
          dimension2Ledger: "INDIVIDUALLY_REVOKED",
          dimension3Physical: "PENDING",
          recomputedRootHex: computedRootHex,
          claims: payload.claims,
        };
      }
    }

    // 5. Emergency Invalidation & Quarantine Cordon Check
    const effectiveIssuer = effectiveBatch.issuer.toLowerCase();
    const invalidationBlock = Number(await contractCaller.getRegistrarInvalidationBlock(effectiveIssuer));
    const effectiveRegBlock = Number(effectiveBatch.registeredAtBlock);

    if (invalidationBlock > 0 && effectiveRegBlock >= invalidationBlock) {
      return {
        dimension1Crypto: "VALID",
        dimension2Ledger: "UNAUTHORIZED_ISSUER",
        dimension3Physical: "PENDING",
        recomputedRootHex: computedRootHex,
        claims: payload.claims,
        ledgerDetails: {
          authorizationSubstatus: "QUARANTINED_COMPROMISED_KEY",
          effectiveBatchId,
          effectiveIssuer,
          isSuperseded,
          registeredAtBlock: effectiveRegBlock,
          invalidationBlock,
        },
      };
    }

    // 6. Registrar Authorization Status
    const isAuth = await contractCaller.isRegistrarAuthorized(effectiveIssuer);
    if (isAuth) {
      return {
        dimension1Crypto: "VALID",
        dimension2Ledger: "ACTIVE",
        dimension3Physical: "PENDING",
        recomputedRootHex: computedRootHex,
        claims: payload.claims,
        ledgerDetails: {
          authorizationSubstatus: "CURRENT_AUTHORIZATION",
          effectiveBatchId,
          effectiveIssuer,
          isSuperseded,
          registeredAtBlock: effectiveRegBlock,
        },
      };
    }

    // Historical validity check (AUDIT-18)
    const deauthBlock = Number(await contractCaller.getRegistrarDeauthorizationBlock(effectiveIssuer));
    if (deauthBlock > 0 && effectiveRegBlock < deauthBlock) {
      return {
        dimension1Crypto: "VALID",
        dimension2Ledger: "ACTIVE",
        dimension3Physical: "PENDING",
        recomputedRootHex: computedRootHex,
        claims: payload.claims,
        ledgerDetails: {
          authorizationSubstatus: "HISTORICALLY_VALIDATED",
          effectiveBatchId,
          effectiveIssuer,
          isSuperseded,
          registeredAtBlock: effectiveRegBlock,
          deauthorizationBlock: deauthBlock,
        },
      };
    }

    return {
      dimension1Crypto: "VALID",
      dimension2Ledger: "UNAUTHORIZED_ISSUER",
      dimension3Physical: "PENDING",
      recomputedRootHex: computedRootHex,
      claims: payload.claims,
      ledgerDetails: {
        authorizationSubstatus: "POST_DEAUTHORIZATION_COMMIT",
        effectiveBatchId,
        effectiveIssuer,
        isSuperseded,
        registeredAtBlock: effectiveRegBlock,
        deauthorizationBlock: deauthBlock,
      },
    };
  }
}

/**
 * Live EVM implementation of IRegistryContractCaller using ethers.js
 */
export class EthersRegistryCaller implements IRegistryContractCaller {
  private contract: any;

  constructor(contractAddress: string, providerOrSigner: any) {
    const abi = [
      "function getBatch(bytes32 batchId) external view returns (tuple(bytes32 merkleRoot, address issuer, uint64 registeredAtBlock, uint32 credentialCount, bool isRevoked))",
      "function isCertificateRevoked(bytes32 batchId, bytes32 leafHash) external view returns (bool)",
      "function isRegistrarAuthorized(address registrar) external view returns (bool)",
      "function getRegistrarInvalidationBlock(address registrar) external view returns (uint256)",
      "function getRegistrarDeauthorizationBlock(address registrar) external view returns (uint256)",
      "function getSupersededBatchId(bytes32 oldBatchId) external view returns (bytes32)",
    ];
    this.contract = new ethers.Contract(contractAddress, abi, providerOrSigner);
  }

  async getBatch(batchId: string) {
    const b = await this.contract.getBatch(batchId);
    return {
      merkleRoot: b.merkleRoot,
      issuer: b.issuer,
      registeredAtBlock: b.registeredAtBlock,
      credentialCount: Number(b.credentialCount),
      isRevoked: b.isRevoked,
    };
  }

  async isCertificateRevoked(batchId: string, leafHash: string) {
    return await this.contract.isCertificateRevoked(batchId, leafHash);
  }

  async isRegistrarAuthorized(registrar: string) {
    return await this.contract.isRegistrarAuthorized(registrar);
  }

  async getRegistrarInvalidationBlock(registrar: string) {
    return await this.contract.getRegistrarInvalidationBlock(registrar);
  }

  async getRegistrarDeauthorizationBlock(registrar: string) {
    return await this.contract.getRegistrarDeauthorizationBlock(registrar);
  }

  async getSupersededBatchId(oldBatchId: string) {
    return await this.contract.getSupersededBatchId(oldBatchId);
  }
}
