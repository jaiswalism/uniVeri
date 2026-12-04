import { describe, it, expect, beforeEach } from "vitest";
import { ethers } from "ethers";
import {
  QRVerifier,
  TrustedAllowlist,
  IRegistryContractCaller,
  VerificationVerdict,
} from "../../src/verifier/qr-verifier.js";
import {
  SRMISTCertificateClaims,
  validateSRMISTClaims,
  canonicalizeClaims,
  hashClaimsLeaf,
} from "../../src/core/srmist-claims.js";
import { RFC6962Tree } from "../../src/core/rfc6962-merkle.js";
import { encodeQRPayload } from "../../src/core/qr-transport.js";

describe("QRVerifier: End-to-End Verification Pipeline & Allowlist Hardening", () => {
  const sampleClaims: SRMISTCertificateClaims = {
    studentName: "Alice Alexandra Smith",
    registrationNumber: "RA2211003010123",
    degree: "B.Tech in Computer Science and Engineering",
    graduationYear: 2026,
    cgpa: "8.85",
  };

  const sampleAddress = "0x1234567890abcdef1234567890abcdef12345678";
  const sampleBatchId = "0x" + "aa".repeat(32);
  const sampleIssuer = "0x" + "bb".repeat(20);

  const trustedAllowlist: TrustedAllowlist = {
    trustedNetworks: {
      "1337": {
        registryAddress: sampleAddress,
        rpcGatewayUrl: "https://rpc.univeri.edu",
        institutionName: "SRM Institute of Science and Technology",
      },
    },
  };

  it("Implementation Test Suite 8: Network Parameter Allowlist Enforcement", async () => {
    const verifier = new QRVerifier(trustedAllowlist);

    // 1. Untrusted chain ID
    const unallowlistedChainPayload = encodeQRPayload({
      chainId: 9999, // untrusted
      registryAddress: sampleAddress,
      batchId: sampleBatchId,
      leafIndex: 0,
      cohortSize: 1,
      claims: sampleClaims,
      proof: [],
    });

    const mockCaller: IRegistryContractCaller = {
      getBatch: async () => ({
        merkleRoot: "",
        issuer: "",
        registeredAtBlock: 0,
        credentialCount: 0,
        isRevoked: false,
      }),
      isCertificateRevoked: async () => false,
      isRegistrarAuthorized: async () => true,
      getRegistrarInvalidationBlock: async () => 0,
      getRegistrarDeauthorizationBlock: async () => 0,
      getSupersededBatchId: async () => ethers.ZeroHash,
    };

    const verdictUntrustedChain = await verifier.verify(unallowlistedChainPayload, mockCaller);
    expect(verdictUntrustedChain.dimension1Crypto).toBe("INVALID_PROOF");
    expect(verdictUntrustedChain.error).toContain("UNTRUSTED_REGISTRY_CONFIGURATION");
    expect(verdictUntrustedChain.error).toContain("chainId 9999");

    // 2. Untrusted registry address
    const unallowlistedAddressPayload = encodeQRPayload({
      chainId: 1337,
      registryAddress: "0xdeaddeaddeaddeaddeaddeaddeaddeaddeaddead",
      batchId: sampleBatchId,
      leafIndex: 0,
      cohortSize: 1,
      claims: sampleClaims,
      proof: [],
    });

    const verdictUntrustedAddr = await verifier.verify(unallowlistedAddressPayload, mockCaller);
    expect(verdictUntrustedAddr.dimension1Crypto).toBe("INVALID_PROOF");
    expect(verdictUntrustedAddr.error).toContain("UNTRUSTED_REGISTRY_CONFIGURATION");
    expect(verdictUntrustedAddr.error).toContain("registryAddress");
  });

  it("Implementation Test Suite 9: Cross-Environment Canonicalization Compatibility", () => {
    // Assert byte-identical RFC 8785 JCS outputs for SRMIST 10-point CGPA strings
    const testCases: SRMISTCertificateClaims[] = [
      { ...sampleClaims, cgpa: "10.00" },
      { ...sampleClaims, cgpa: "8.85" },
      { ...sampleClaims, cgpa: "9.20" },
      { ...sampleClaims, cgpa: "0.00" },
      { ...sampleClaims, cgpa: "7.50" },
    ];

    for (const tc of testCases) {
      const canonical = canonicalizeClaims(tc);
      const parsed = JSON.parse(canonical);

      // JCS specifies code unit order: cgpa, degree, graduationYear, registrationNumber, studentName
      const expectedKeys = ["cgpa", "degree", "graduationYear", "registrationNumber", "studentName"];
      expect(Object.keys(parsed)).toEqual(expectedKeys);

      // Verify cgpa string representation is preserved exactly without floating point truncation
      expect(parsed.cgpa).toBe(tc.cgpa);
      expect(typeof parsed.cgpa).toBe("string");
      expect(parsed.graduationYear).toBe(tc.graduationYear);
    }
  });

  it("Executes full 3-step verification sequence for active credential", async () => {
    const leaf = hashClaimsLeaf(sampleClaims);
    const tree = new RFC6962Tree([leaf]);
    const proof = tree.getProof(0);

    const qrPayload = encodeQRPayload({
      chainId: 1337,
      registryAddress: sampleAddress,
      batchId: sampleBatchId,
      leafIndex: 0,
      cohortSize: 1,
      claims: sampleClaims,
      proof: proof.proof,
    });

    const mockCaller: IRegistryContractCaller = {
      getBatch: async () => ({
        merkleRoot: tree.getRootHex(),
        issuer: sampleIssuer,
        registeredAtBlock: 100,
        credentialCount: 1,
        isRevoked: false,
      }),
      isCertificateRevoked: async () => false,
      isRegistrarAuthorized: async () => true,
      getRegistrarInvalidationBlock: async () => 0,
      getRegistrarDeauthorizationBlock: async () => 0,
      getSupersededBatchId: async () => ethers.ZeroHash,
    };

    const verifier = new QRVerifier(trustedAllowlist);
    const verdict = await verifier.verify(qrPayload, mockCaller);

    expect(verdict.dimension1Crypto).toBe("VALID");
    expect(verdict.dimension2Ledger).toBe("ACTIVE");
    expect(verdict.dimension3Physical).toBe("PENDING");
    expect(verdict.ledgerDetails?.authorizationSubstatus).toBe("CURRENT_AUTHORIZATION");
    expect(verdict.claims).toEqual(sampleClaims);
  });

  it("Detects BATCH_NOT_FOUND when batch is not registered", async () => {
    const leaf = hashClaimsLeaf(sampleClaims);
    const tree = new RFC6962Tree([leaf]);
    const proof = tree.getProof(0);

    const qrPayload = encodeQRPayload({
      chainId: 1337,
      registryAddress: sampleAddress,
      batchId: sampleBatchId,
      leafIndex: 0,
      cohortSize: 1,
      claims: sampleClaims,
      proof: proof.proof,
    });

    const mockCaller: IRegistryContractCaller = {
      getBatch: async () => ({
        merkleRoot: ethers.ZeroHash,
        issuer: ethers.ZeroAddress,
        registeredAtBlock: 0, // Not registered!
        credentialCount: 0,
        isRevoked: false,
      }),
      isCertificateRevoked: async () => false,
      isRegistrarAuthorized: async () => false,
      getRegistrarInvalidationBlock: async () => 0,
      getRegistrarDeauthorizationBlock: async () => 0,
      getSupersededBatchId: async () => ethers.ZeroHash,
    };

    const verifier = new QRVerifier(trustedAllowlist);
    const verdict = await verifier.verify(qrPayload, mockCaller);

    expect(verdict.dimension1Crypto).toBe("VALID");
    expect(verdict.dimension2Ledger).toBe("BATCH_NOT_FOUND");
    expect(verdict.claims).toEqual(sampleClaims);
  });

  it("Detects BATCH_REVOKED and INDIVIDUALLY_REVOKED correctly", async () => {
    const leaf = hashClaimsLeaf(sampleClaims);
    const tree = new RFC6962Tree([leaf]);
    const proof = tree.getProof(0);

    const qrPayload = encodeQRPayload({
      chainId: 1337,
      registryAddress: sampleAddress,
      batchId: sampleBatchId,
      leafIndex: 0,
      cohortSize: 1,
      claims: sampleClaims,
      proof: proof.proof,
    });

    const verifier = new QRVerifier(trustedAllowlist);

    // Case 1: Batch Revoked
    const batchRevokedCaller: IRegistryContractCaller = {
      getBatch: async () => ({
        merkleRoot: tree.getRootHex(),
        issuer: sampleIssuer,
        registeredAtBlock: 100,
        credentialCount: 1,
        isRevoked: true, // Batch revoked!
      }),
      isCertificateRevoked: async () => false,
      isRegistrarAuthorized: async () => true,
      getRegistrarInvalidationBlock: async () => 0,
      getRegistrarDeauthorizationBlock: async () => 0,
      getSupersededBatchId: async () => ethers.ZeroHash,
    };

    const verdictBatchRevoked = await verifier.verify(qrPayload, batchRevokedCaller);
    expect(verdictBatchRevoked.dimension1Crypto).toBe("VALID");
    expect(verdictBatchRevoked.dimension2Ledger).toBe("BATCH_REVOKED");

    // Case 2: Individual Certificate Revoked
    const certRevokedCaller: IRegistryContractCaller = {
      getBatch: async () => ({
        merkleRoot: tree.getRootHex(),
        issuer: sampleIssuer,
        registeredAtBlock: 100,
        credentialCount: 1,
        isRevoked: false,
      }),
      isCertificateRevoked: async () => true, // Leaf revoked!
      isRegistrarAuthorized: async () => true,
      getRegistrarInvalidationBlock: async () => 0,
      getRegistrarDeauthorizationBlock: async () => 0,
      getSupersededBatchId: async () => ethers.ZeroHash,
    };

    const verdictCertRevoked = await verifier.verify(qrPayload, certRevokedCaller);
    expect(verdictCertRevoked.dimension1Crypto).toBe("VALID");
    expect(verdictCertRevoked.dimension2Ledger).toBe("INDIVIDUALLY_REVOKED");
  });
});

