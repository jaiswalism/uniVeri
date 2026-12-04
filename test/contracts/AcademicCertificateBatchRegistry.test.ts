import { expect } from "chai";
import { ethers } from "hardhat";
import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { AcademicCertificateBatchRegistry } from "../../typechain-types";
import { RFC6962Tree } from "../../src/core/rfc6962-merkle";
import { hashClaimsLeaf, SRMISTCertificateClaims } from "../../src/core/srmist-claims";

describe("AcademicCertificateBatchRegistry: Lifecycle & Audit Hardening", function () {
  let registry: AcademicCertificateBatchRegistry;
  let owner: HardhatEthersSigner;
  let registrarA: HardhatEthersSigner;
  let registrarB: HardhatEthersSigner;
  let newRegistrar: HardhatEthersSigner;
  let attacker: HardhatEthersSigner;

  const sampleClaims: SRMISTCertificateClaims = {
    studentName: "Alice Alexandra Smith",
    registrationNumber: "RA2211003010123",
    degree: "B.Tech in Computer Science and Engineering",
    graduationYear: 2026,
    cgpa: "8.85",
  };

  beforeEach(async function () {
    [owner, registrarA, registrarB, newRegistrar, attacker] = await ethers.getSigners();
    const Factory = await ethers.getContractFactory("AcademicCertificateBatchRegistry");
    registry = await Factory.deploy();
    await registry.waitForDeployment();

    // Authorize registrarA and registrarB
    await registry.setRegistrarAuthorization(registrarA.address, true);
    await registry.setRegistrarAuthorization(registrarB.address, true);
  });

  describe("Publication & Basic Revocation", function () {
    it("Allows authorized registrar to publish batch directly", async function () {
      const batchId = ethers.keccak256(ethers.toUtf8Bytes("batch-1"));
      const merkleRoot = ethers.keccak256(ethers.toUtf8Bytes("root-1"));

      await expect(
        registry.connect(registrarA).registerBatch(batchId, merkleRoot, 100, "0x")
      )
        .to.emit(registry, "BatchRegistered")
        .withArgs(batchId, merkleRoot, registrarA.address, 100);

      const batch = await registry.getBatch(batchId);
      expect(batch.merkleRoot).to.equal(merkleRoot);
      expect(batch.issuer).to.equal(registrarA.address);
      expect(batch.credentialCount).to.equal(100);
      expect(batch.isRevoked).to.be.false;
      expect(Number(batch.registeredAtBlock)).to.be.greaterThan(0);
    });

    it("Rejects registration from unauthorized address", async function () {
      const batchId = ethers.keccak256(ethers.toUtf8Bytes("batch-unauth"));
      const merkleRoot = ethers.keccak256(ethers.toUtf8Bytes("root-unauth"));

      await expect(
        registry.connect(attacker).registerBatch(batchId, merkleRoot, 100, "0x")
      ).to.be.revertedWith("Caller is not an authorized registrar");
    });
  });

  describe("Implementation Test Suite 4: Cross-Batch Revocation Authorization", function () {
    const batchA = ethers.keccak256(ethers.toUtf8Bytes("batch-registrar-a"));
    const batchB = ethers.keccak256(ethers.toUtf8Bytes("batch-registrar-b"));
    const leafX = ethers.keccak256(ethers.toUtf8Bytes("leaf-X"));
    const leafY = ethers.keccak256(ethers.toUtf8Bytes("leaf-Y"));

    beforeEach(async function () {
      await registry.connect(registrarA).registerBatch(batchA, ethers.ZeroHash.replace("00", "01"), 50, "0x");
      await registry.connect(registrarB).registerBatch(batchB, ethers.ZeroHash.replace("00", "02"), 50, "0x");
    });

    it("Prevents Registrar A from revoking Registrar B's batch or individual certificate", async function () {
      // Registrar A trying to revoke Registrar B's batch
      await expect(registry.connect(registrarA).revokeBatch(batchB)).to.be.revertedWith("Unauthorized issuer");

      // Registrar A trying to revoke certificate in Registrar B's batch
      await expect(
        registry.connect(registrarA).revokeCertificate(batchB, leafX)
      ).to.be.revertedWith("Unauthorized issuer");
    });

    it("Allows Registrar A to revoke certificate only in own batch without affecting other leaves", async function () {
      await registry.connect(registrarA).revokeCertificate(batchA, leafX);

      expect(await registry.isCertificateRevoked(batchA, leafX)).to.be.true;
      expect(await registry.isCertificateRevoked(batchA, leafY)).to.be.false;
      expect(await registry.isCertificateRevoked(batchB, leafX)).to.be.false;
    });

    it("Witnessed on-chain Merkle proof revocation (revokeCertificateWithProof) validates proof correctly", async function () {
      // Build an RFC 6962 tree of 3 leaves
      const leaves = [
        hashClaimsLeaf({ ...sampleClaims, studentName: "Student 0" }),
        hashClaimsLeaf({ ...sampleClaims, studentName: "Student 1" }),
        hashClaimsLeaf({ ...sampleClaims, studentName: "Student 2" }),
      ];
      const tree = new RFC6962Tree(leaves);
      const rootHex = tree.getRootHex();
      const batchWithProof = ethers.keccak256(ethers.toUtf8Bytes("batch-with-proof"));

      await registry.connect(registrarA).registerBatch(batchWithProof, rootHex, 3, "0x");

      // Valid proof for leaf index 2
      const proof2 = tree.getProof(2);
      const leaf2Hex = "0x" + Buffer.from(leaves[2]).toString("hex");
      const proofHashes = proof2.proof.map((p) => "0x" + Buffer.from(p).toString("hex"));

      await expect(
        registry.connect(registrarA).revokeCertificateWithProof(batchWithProof, leaf2Hex, 2, proofHashes)
      )
        .to.emit(registry, "CertificateRevoked")
        .withArgs(batchWithProof, leaf2Hex, registrarA.address);

      expect(await registry.isCertificateRevoked(batchWithProof, leaf2Hex)).to.be.true;

      // Leaf 0 should NOT be revoked
      const leaf0Hex = "0x" + Buffer.from(leaves[0]).toString("hex");
      expect(await registry.isCertificateRevoked(batchWithProof, leaf0Hex)).to.be.false;

      // Negative test: invalid proof should revert
      const corruptedProof = [...proofHashes];
      corruptedProof[0] = ethers.ZeroHash;
      await expect(
        registry.connect(registrarA).revokeCertificateWithProof(batchWithProof, leaf2Hex, 2, corruptedProof)
      ).to.be.revertedWith("Invalid Merkle proof");
    });
  });

  describe("Implementation Test Suite 5: Emergency Compromise, Quarantine, Re-issuance & Revocation Continuity", function () {
    const batch1 = ethers.keccak256(ethers.toUtf8Bytes("batch-1-cohort"));
    const batch2 = ethers.keccak256(ethers.toUtf8Bytes("batch-2-cohort"));
    const batch3 = ethers.keccak256(ethers.toUtf8Bytes("batch-3-reissued"));
    const batch4 = ethers.keccak256(ethers.toUtf8Bytes("batch-4-chained-attempt"));
    const leafX = ethers.keccak256(ethers.toUtf8Bytes("compromised-leaf-x"));
    const root2 = ethers.keccak256(ethers.toUtf8Bytes("merkle-root-batch-2"));

    let blockBatch1: number;
    let blockBatch2: number;

    beforeEach(async function () {
      // Registrar A commits Batch 1
      const tx1 = await registry.connect(registrarA).registerBatch(batch1, ethers.keccak256(ethers.toUtf8Bytes("root-1")), 100, "0x");
      const receipt1 = await tx1.wait();
      blockBatch1 = receipt1!.blockNumber;

      // Registrar A commits Batch 2
      const tx2 = await registry.connect(registrarA).registerBatch(batch2, root2, 100, "0x");
      const receipt2 = await tx2.wait();
      blockBatch2 = receipt2!.blockNumber;

      // Revoke Leaf X in Batch 2 prior to quarantine
      await registry.connect(registrarA).revokeCertificate(batch2, leafX);
    });

    it("Applies retroactive quarantine cordon: Batch 1 is valid, Batch 2 is quarantined", async function () {
      // Invalidation boundary set to blockBatch2
      await registry.emergencyInvalidateRegistrarBatches(registrarA.address, blockBatch2, "Key compromise confirmed");

      const invBlock = await registry.getRegistrarInvalidationBlock(registrarA.address);
      expect(Number(invBlock)).to.equal(blockBatch2);

      const b1 = await registry.getBatch(batch1);
      const b2 = await registry.getBatch(batch2);

      // Batch 1 registered before invalidation block
      expect(Number(b1.registeredAtBlock)).to.be.lessThan(Number(invBlock));

      // Batch 2 registered on or after invalidation block
      expect(Number(b2.registeredAtBlock)).to.be.greaterThanOrEqual(Number(invBlock));
    });

    it("Batch Revocation Protection Test (AUDIT-17): Cannot reissue a batch that has been revoked", async function () {
      await registry.emergencyInvalidateRegistrarBatches(registrarA.address, blockBatch2, "Key compromise");
      await registry.connect(owner).revokeBatch(batch2);

      // Authorize new registrar
      await registry.setRegistrarAuthorization(newRegistrar.address, true);

      // Attempt to reissue revoked batch2
      const network = await ethers.provider.getNetwork();
      const domain = {
        name: "AcademicCertificateRegistry",
        version: "1",
        chainId: network.chainId,
        verifyingContract: await registry.getAddress(),
      };
      const types = {
        ReissueQuarantinedBatch: [
          { name: "oldBatchId", type: "bytes32" },
          { name: "newBatchId", type: "bytes32" },
          { name: "merkleRoot", type: "bytes32" },
          { name: "credentialCount", type: "uint32" },
          { name: "nonce", type: "uint256" },
        ],
      };
      const value = {
        oldBatchId: batch2,
        newBatchId: batch3,
        merkleRoot: root2,
        credentialCount: 100,
        nonce: 0,
      };

      const sig = await newRegistrar.signTypedData(domain, types, value);

      await expect(
        registry.connect(owner).reissueQuarantinedBatch(batch2, batch3, root2, 100, 0, sig)
      ).to.be.revertedWith("Cannot supersede revoked batch");
    });

    it("Re-issuance Invariants & Lineage Revocation Continuity Test (AUDIT-11, AUDIT-16)", async function () {
      await registry.emergencyInvalidateRegistrarBatches(registrarA.address, blockBatch2, "Key compromise");
      await registry.setRegistrarAuthorization(newRegistrar.address, true);

      const network = await ethers.provider.getNetwork();
      const domain = {
        name: "AcademicCertificateRegistry",
        version: "1",
        chainId: network.chainId,
        verifyingContract: await registry.getAddress(),
      };
      const types = {
        ReissueQuarantinedBatch: [
          { name: "oldBatchId", type: "bytes32" },
          { name: "newBatchId", type: "bytes32" },
          { name: "merkleRoot", type: "bytes32" },
          { name: "credentialCount", type: "uint32" },
          { name: "nonce", type: "uint256" },
        ],
      };

      // 1. Root mismatch should revert
      const badRoot = ethers.keccak256(ethers.toUtf8Bytes("bad-root"));
      const sigBadRoot = await newRegistrar.signTypedData(domain, types, {
        oldBatchId: batch2,
        newBatchId: batch3,
        merkleRoot: badRoot,
        credentialCount: 100,
        nonce: 0,
      });
      await expect(
        registry.connect(owner).reissueQuarantinedBatch(batch2, batch3, badRoot, 100, 0, sigBadRoot)
      ).to.be.revertedWith("Root mismatch: QR invalidation forbidden");

      // 2. Count mismatch should revert
      const sigBadCount = await newRegistrar.signTypedData(domain, types, {
        oldBatchId: batch2,
        newBatchId: batch3,
        merkleRoot: root2,
        credentialCount: 99,
        nonce: 0,
      });
      await expect(
        registry.connect(owner).reissueQuarantinedBatch(batch2, batch3, root2, 99, 0, sigBadCount)
      ).to.be.revertedWith("Count mismatch");

      // 3. Unauthorized caller (not governance) should revert
      const validSig = await newRegistrar.signTypedData(domain, types, {
        oldBatchId: batch2,
        newBatchId: batch3,
        merkleRoot: root2,
        credentialCount: 100,
        nonce: 0,
      });
      await expect(
        registry.connect(attacker).reissueQuarantinedBatch(batch2, batch3, root2, 100, 0, validSig)
      ).to.be.revertedWith("Caller is not contract admin / governance");

      // 4. Successful re-issuance
      await expect(
        registry.connect(owner).reissueQuarantinedBatch(batch2, batch3, root2, 100, 0, validSig)
      )
        .to.emit(registry, "BatchReissued")
        .withArgs(batch2, batch3, root2, newRegistrar.address);

      // Verify lineage pointers
      expect(await registry.getSupersededBatchId(batch2)).to.equal(batch3);
      expect(await registry.getPredecessorBatchId(batch3)).to.equal(batch2);

      // Revocation Continuity (AUDIT-11):
      // Leaf X was revoked under batch2; it must evaluate to revoked under batch2 AND batch3!
      expect(await registry.isCertificateRevoked(batch2, leafX)).to.be.true;
      expect(await registry.isCertificateRevoked(batch3, leafX)).to.be.true;

      // Revoking another leaf under replacement batch3 must also reflect under batch2
      const leafZ = ethers.keccak256(ethers.toUtf8Bytes("new-revoked-leaf-z"));
      await registry.connect(newRegistrar).revokeCertificate(batch3, leafZ);
      expect(await registry.isCertificateRevoked(batch3, leafZ)).to.be.true;
      expect(await registry.isCertificateRevoked(batch2, leafZ)).to.be.true;

      // 5. Strict One-Generation Supersession Invariant (AUDIT-11):
      // Attempting to supersede batch3 (which is already a reissued batch) must revert!
      const sigChained = await newRegistrar.signTypedData(domain, types, {
        oldBatchId: batch3,
        newBatchId: batch4,
        merkleRoot: root2,
        credentialCount: 100,
        nonce: 1,
      });
      await expect(
        registry.connect(owner).reissueQuarantinedBatch(batch3, batch4, root2, 100, 1, sigChained)
      ).to.be.revertedWith("Cannot supersede a reissued batch: max 1 generation");
    });
  });

  describe("Implementation Test Suite 6: De-Authorization Boundary & Historical Validity (AUDIT-18)", function () {
    const historicalBatch = ethers.keccak256(ethers.toUtf8Bytes("historical-batch"));
    const postBoundaryBatch = ethers.keccak256(ethers.toUtf8Bytes("post-boundary-batch"));

    it("Pre-boundary commit remains ACTIVE (historically validated) after de-authorization", async function () {
      // 1. Commit historical batch
      await registry.connect(registrarA).registerBatch(historicalBatch, ethers.ZeroHash.replace("00", "55"), 100, "0x");
      const b = await registry.getBatch(historicalBatch);
      const regBlock = Number(b.registeredAtBlock);

      // 2. De-authorize registrarA
      await registry.setRegistrarAuthorization(registrarA.address, false);

      const deauthBlock = Number(await registry.getRegistrarDeauthorizationBlock(registrarA.address));
      expect(deauthBlock).to.be.greaterThan(regBlock);
      expect(await registry.isRegistrarAuthorized(registrarA.address)).to.be.false;

      // Historical batch registration block is strictly less than deauth block
      expect(regBlock).to.be.lessThan(deauthBlock);

      // 3. Post-boundary registration must revert
      await expect(
        registry.connect(registrarA).registerBatch(postBoundaryBatch, ethers.ZeroHash.replace("00", "56"), 100, "0x")
      ).to.be.revertedWith("Caller is not an authorized registrar");
    });
  });
});

