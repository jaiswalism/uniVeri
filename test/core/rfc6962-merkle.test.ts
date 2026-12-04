import { describe, it, expect } from "vitest";
import crypto from "crypto";
import {
  RFC6962Tree,
  getExpectedProofLength,
  getAuditPathDirections,
} from "../../src/core/rfc6962-merkle.js";
import {
  validateSRMISTClaims,
  canonicalizeClaims,
  hashClaimsLeaf,
  SRMISTCertificateClaims,
} from "../../src/core/srmist-claims.js";

describe("Implementation Test Suite 1: RFC 6962 Tree Size & Boundary Suite", () => {
  const sampleClaimTemplate: SRMISTCertificateClaims = {
    studentName: "Alice Alexandra Smith",
    registrationNumber: "RA2211003010123",
    degree: "B.Tech in Computer Science and Engineering",
    graduationYear: 2026,
    cgpa: "8.85",
  };

  function generateSampleLeaves(count: number): Uint8Array[] {
    const leaves: Uint8Array[] = [];
    for (let i = 0; i < count; i++) {
      const claims: SRMISTCertificateClaims = {
        ...sampleClaimTemplate,
        studentName: `Student ${i}`,
        registrationNumber: `RA221100301${i.toString().padStart(4, "0")}`,
        cgpa: (7.0 + (i % 300) / 100).toFixed(2),
      };
      leaves.push(hashClaimsLeaf(claims));
    }
    return leaves;
  }

  const testCohortSizes = [1, 2, 3, 5, 7, 8, 16, 100, 1000];

  for (const n of testCohortSizes) {
    it(`Constructs tree of size N=${n} and validates all leaves' proofs and lengths`, () => {
      const leaves = generateSampleLeaves(n);
      const tree = new RFC6962Tree(leaves);
      const root = tree.getRoot();

      expect(tree.getLeafCount()).toBe(n);

      for (let i = 0; i < n; i++) {
        const expectedLen = getExpectedProofLength(i, n);
        const proofObj = tree.getProof(i);

        expect(proofObj.proof.length).toBe(expectedLen);
        expect(proofObj.leafIndex).toBe(i);
        expect(proofObj.cohortSize).toBe(n);

        const verified = RFC6962Tree.verifyProof(root, leaves[i], i, n, proofObj.proof);
        expect(verified).toBe(true);
      }
    });
  }

  it("Explicitly verifies exact proof length edge cases from design specification", () => {
    // N=1, i=0 => 0
    expect(getExpectedProofLength(0, 1)).toBe(0);

    // N=3, i=2 => 1
    expect(getExpectedProofLength(2, 3)).toBe(1);

    // N=5, i=4 => 1
    expect(getExpectedProofLength(4, 5)).toBe(1);

    // N=1000, i=999 => 8
    expect(getExpectedProofLength(999, 1000)).toBe(8);

    // N=1000, i=0 => 10
    expect(getExpectedProofLength(0, 1000)).toBe(10);
  });

  it("Suite 2 & 3: Input Boundary Guards and Cryptographic Mutation Rejection", () => {
    const n = 10;
    const leaves = generateSampleLeaves(n);
    const tree = new RFC6962Tree(leaves);
    const root = tree.getRoot();
    const proof0 = tree.getProof(0);

    // Negative index
    expect(() => RFC6962Tree.computeRoot(leaves[0], -1, n, proof0.proof)).toThrow(
      "MALFORMED_PAYLOAD_INDEX_OUT_OF_BOUNDS"
    );

    // Index equal to cnt (off-by-one)
    expect(() => RFC6962Tree.computeRoot(leaves[0], n, n, proof0.proof)).toThrow(
      "MALFORMED_PAYLOAD_INDEX_OUT_OF_BOUNDS"
    );

    // Index > cnt
    expect(() => RFC6962Tree.computeRoot(leaves[0], n + 1, n, proof0.proof)).toThrow(
      "MALFORMED_PAYLOAD_INDEX_OUT_OF_BOUNDS"
    );

    // cnt = 0
    expect(() => RFC6962Tree.computeRoot(leaves[0], 0, 0, proof0.proof)).toThrow(
      "MALFORMED_PAYLOAD_INDEX_OUT_OF_BOUNDS"
    );

    // cnt > 10000
    expect(() => RFC6962Tree.computeRoot(leaves[0], 0, 10001, proof0.proof)).toThrow(
      "MALFORMED_PAYLOAD_INDEX_OUT_OF_BOUNDS"
    );

    // Truncated proof length
    expect(() => RFC6962Tree.computeRoot(leaves[0], 0, n, proof0.proof.slice(1))).toThrow(
      "MALFORMED_PAYLOAD_PROOF_LENGTH_MISMATCH"
    );

    // Bit-flipped sibling hash
    const mutatedProof = proof0.proof.map((p) => new Uint8Array(p));
    mutatedProof[0][0] ^= 0x01; // flip 1 bit
    const computedRootWithFlippedBit = RFC6962Tree.computeRoot(leaves[0], 0, n, mutatedProof);
    expect(Buffer.from(computedRootWithFlippedBit).equals(Buffer.from(root))).toBe(false);

    // Mutated claim
    const mutatedClaims: SRMISTCertificateClaims = {
      ...sampleClaimTemplate,
      cgpa: "8.86", // was 8.85
    };
    const mutatedLeaf = hashClaimsLeaf(mutatedClaims);
    const verifiedMutated = RFC6962Tree.verifyProof(root, mutatedLeaf, 0, n, proof0.proof);
    expect(verifiedMutated).toBe(false);
  });
});

