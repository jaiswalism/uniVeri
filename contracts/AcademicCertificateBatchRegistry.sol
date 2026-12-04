// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import "./IAcademicCertificateRegistry.sol";

/**
 * @title AcademicCertificateBatchRegistry
 * @notice Merkle Batch Publication & QR-Based Individual Verification Registry
 * Implements authoritative batch registration, emergency key invalidation quarantine cordons,
 * one-generation supersession, and revocation continuity matching design_draft.md.
 */
contract AcademicCertificateBatchRegistry is IAcademicCertificateRegistry {
    address public owner;

    // Batches storage: batchId => Batch
    mapping(bytes32 => Batch) public batches;

    // Batch-scoped individual certificate revocations: batchId => leafHash => isRevoked
    mapping(bytes32 => mapping(bytes32 => bool)) private _isCertificateRevokedInBatch;

    // One-generation supersession lineage mappings
    mapping(bytes32 => bytes32) public supersededBatches;
    mapping(bytes32 => bytes32) public predecessorBatches;

    // Authorized registrars
    mapping(address => bool) public isAuthorizedRegistrar;

    // De-authorization block boundary (AUDIT-18)
    mapping(address => uint256) public registrarDeauthorizedAtBlock;

    // Emergency invalidation quarantine boundary (AUDIT-11)
    mapping(address => uint256) public registrarInvalidFromBlock;

    // Replay-protected nonce tracking for EIP-712 re-issuance (AUDIT-16)
    mapping(address => uint256) public override registrarNonces;

    // EIP-712 Domain Separator & Typehash
    bytes32 public immutable DOMAIN_SEPARATOR;
    bytes32 public constant REISSUE_TYPEHASH = keccak256(
        "ReissueQuarantinedBatch(bytes32 oldBatchId,bytes32 newBatchId,bytes32 merkleRoot,uint32 credentialCount,uint256 nonce)"
    );

    modifier onlyOwner() {
        require(msg.sender == owner, "Caller is not contract admin / governance");
        _;
    }

    constructor() {
        owner = msg.sender;
        DOMAIN_SEPARATOR = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256(bytes("AcademicCertificateRegistry")),
                keccak256(bytes("1")),
                block.chainid,
                address(this)
            )
        );
    }

    /**
     * @notice Authorizes or de-authorizes an institutional registrar
     */
    function setRegistrarAuthorization(address registrar, bool isAuthorized) external override onlyOwner {
        require(registrar != address(0), "Invalid registrar address");
        if (!isAuthorized) {
            // De-authorization takes effect at subsequent block
            registrarDeauthorizedAtBlock[registrar] = block.number + 1;
        } else {
            registrarDeauthorizedAtBlock[registrar] = 0;
        }
        isAuthorizedRegistrar[registrar] = isAuthorized;
        emit RegistrarAuthorizationChanged(registrar, isAuthorized, isAuthorized ? 0 : block.number + 1);
    }

    /**
     * @notice Emergency invalidation of compromised registrar key
     */
    function emergencyInvalidateRegistrarBatches(
        address registrar,
        uint256 invalidFromBlock,
        string calldata rationale
    ) external override onlyOwner {
        require(registrar != address(0), "Invalid registrar address");
        require(invalidFromBlock <= block.number, "Cannot set future invalidation block");
        require(invalidFromBlock > 0, "Invalidation block must be positive");

        registrarInvalidFromBlock[registrar] = invalidFromBlock;
        isAuthorizedRegistrar[registrar] = false;
        registrarDeauthorizedAtBlock[registrar] = block.number;

        emit RegistrarEmergencyInvalidated(registrar, invalidFromBlock, block.number, rationale);
    }

    /**
     * @notice Registers a new cohort batch commitment
     */
    function registerBatch(
        bytes32 batchId,
        bytes32 merkleRoot,
        uint32 credentialCount,
        bytes calldata registrarSignature
    ) external override {
        require(batchId != bytes32(0), "Invalid batchId");
        require(merkleRoot != bytes32(0), "Invalid merkleRoot");
        require(credentialCount > 0 && credentialCount <= 10000, "Invalid credentialCount (1..10000)");
        require(batches[batchId].registeredAtBlock == 0, "Batch already registered");

        address issuer;
        if (registrarSignature.length > 0) {
            bytes32 digest = keccak256(
                abi.encodePacked(
                    "\x19Ethereum Signed Message:\n32",
                    keccak256(abi.encode(batchId, merkleRoot, credentialCount, block.chainid))
                )
            );
            issuer = recoverSigner(digest, registrarSignature);
            require(issuer != address(0), "Invalid signature");
        } else {
            issuer = msg.sender;
        }

        require(isAuthorizedRegistrar[issuer], "Caller is not an authorized registrar");

        batches[batchId] = Batch({
            merkleRoot: merkleRoot,
            issuer: issuer,
            registeredAtBlock: uint64(block.number),
            credentialCount: credentialCount,
            isRevoked: false
        });

        emit BatchRegistered(batchId, merkleRoot, issuer, credentialCount);
    }

    /**
     * @notice Revokes an entire batch
     */
    function revokeBatch(bytes32 batchId) external override {
        Batch storage record = batches[batchId];
        require(record.registeredAtBlock != 0, "Batch not found");
        require(!record.isRevoked, "Batch already revoked");
        require(record.issuer == msg.sender || msg.sender == owner, "Unauthorized issuer");

        record.isRevoked = true;
        emit BatchRevoked(batchId, record.issuer);
    }

    /**
     * @notice Revokes a single certificate in a batch (Trusted Registrar Model)
     */
    function revokeCertificate(bytes32 batchId, bytes32 leafHash) external override {
        Batch storage record = batches[batchId];
        require(record.registeredAtBlock != 0, "Batch not found");
        require(record.issuer == msg.sender || msg.sender == owner, "Unauthorized issuer");

        _isCertificateRevokedInBatch[batchId][leafHash] = true;
        emit CertificateRevoked(batchId, leafHash, msg.sender);
    }

    /**
     * @notice Revokes a single certificate with cryptographic Merkle inclusion proof (Witnessed Model)
     */
    function revokeCertificateWithProof(
        bytes32 batchId,
        bytes32 leafHash,
        uint32 leafIndex,
        bytes32[] calldata proof
    ) external override {
        Batch storage record = batches[batchId];
        require(record.registeredAtBlock != 0, "Batch not found");
        require(record.issuer == msg.sender || msg.sender == owner, "Unauthorized issuer");

        uint32 count = record.credentialCount;
        require(leafIndex < count, "Leaf index out of bounds");

        bytes32 current = leafHash;
        if (count > 1) {
            uint32 s = count;
            uint32 j = leafIndex;
            uint32 depth = 0;
            uint32 directions = 0;

            while (s > 1) {
                uint32 k = 1;
                while ((k << 1) < s) {
                    k <<= 1;
                }
                if (j < k) {
                    s = k;
                } else {
                    directions |= uint32(1 << depth);
                    j -= k;
                    s -= k;
                }
                depth++;
            }

            require(proof.length == depth, "Proof length mismatch");

            for (uint256 step = 0; step < depth; step++) {
                bool isLeft = ((directions >> (depth - 1 - step)) & 1) == 1;
                bytes32 sibling = proof[step];
                if (isLeft) {
                    current = sha256(abi.encodePacked(uint8(0x01), sibling, current));
                } else {
                    current = sha256(abi.encodePacked(uint8(0x01), current, sibling));
                }
            }
        } else {
            require(proof.length == 0, "Proof length mismatch for singleton");
        }

        require(current == record.merkleRoot, "Invalid Merkle proof");
        _isCertificateRevokedInBatch[batchId][leafHash] = true;
        emit CertificateRevoked(batchId, leafHash, msg.sender);
    }

    /**
     * @notice Re-issues a quarantined batch under a replacement registrar key (AUDIT-11, AUDIT-16, AUDIT-17)
     */
    function reissueQuarantinedBatch(
        bytes32 oldBatchId,
        bytes32 newBatchId,
        bytes32 merkleRoot,
        uint32 credentialCount,
        uint256 nonce,
        bytes calldata newRegistrarSignature
    ) external override onlyOwner {
        // 1. Old Batch Existence
        Batch storage oldBatch = batches[oldBatchId];
        require(oldBatch.registeredAtBlock != 0, "Old batch not found");

        // 2. Strict One-Generation Supersession Invariants (AUDIT-11)
        require(predecessorBatches[oldBatchId] == bytes32(0), "Cannot supersede a reissued batch: max 1 generation");
        require(supersededBatches[oldBatchId] == bytes32(0), "Old batch already superseded");
        require(predecessorBatches[newBatchId] == bytes32(0), "New batch already linked");
        require(supersededBatches[newBatchId] == bytes32(0), "New batch already superseded");
        require(newBatchId != oldBatchId, "Cannot supersede self");

        // 3. Old Batch Quarantine Verification
        address oldIssuer = oldBatch.issuer;
        uint256 invalidBlock = registrarInvalidFromBlock[oldIssuer];
        require(
            invalidBlock != 0 && oldBatch.registeredAtBlock >= invalidBlock,
            "Old batch not quarantined"
        );

        // 4. Batch Revocation Protection (AUDIT-17)
        require(!oldBatch.isRevoked, "Cannot supersede revoked batch");

        // 4. New Batch Uniqueness
        require(batches[newBatchId].registeredAtBlock == 0, "New batch ID already exists");

        // 5. Merkle Root and Count Preservation
        require(merkleRoot == oldBatch.merkleRoot, "Root mismatch: QR invalidation forbidden");
        require(credentialCount == oldBatch.credentialCount, "Count mismatch");

        // 6. EIP-712 Signature Verification (AUDIT-16)
        bytes32 structHash = keccak256(
            abi.encode(REISSUE_TYPEHASH, oldBatchId, newBatchId, merkleRoot, credentialCount, nonce)
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", DOMAIN_SEPARATOR, structHash));
        address recoveredSigner = recoverSigner(digest, newRegistrarSignature);

        require(recoveredSigner != address(0), "Invalid signature");
        require(isAuthorizedRegistrar[recoveredSigner], "New registrar not authorized");
        require(nonce == registrarNonces[recoveredSigner]++, "Invalid nonce");

        // 7. Store new batch
        batches[newBatchId] = Batch({
            merkleRoot: merkleRoot,
            issuer: recoveredSigner,
            registeredAtBlock: uint64(block.number),
            credentialCount: credentialCount,
            isRevoked: false
        });

        // 8. Bidirectional lineage linking
        supersededBatches[oldBatchId] = newBatchId;
        predecessorBatches[newBatchId] = oldBatchId;

        emit BatchReissued(oldBatchId, newBatchId, merkleRoot, recoveredSigner);
    }

    // ==========================================
    // View Functions
    // ==========================================

    function getBatch(bytes32 batchId) external view override returns (Batch memory) {
        return batches[batchId];
    }

    /**
     * @notice Checks certificate revocation with supersession continuity across lineage (AUDIT-11)
     */
    function isCertificateRevoked(bytes32 batchId, bytes32 leafHash) external view override returns (bool) {
        if (_isCertificateRevokedInBatch[batchId][leafHash]) {
            return true;
        }
        bytes32 pred = predecessorBatches[batchId];
        if (pred != bytes32(0) && _isCertificateRevokedInBatch[pred][leafHash]) {
            return true;
        }
        bytes32 succ = supersededBatches[batchId];
        if (succ != bytes32(0) && _isCertificateRevokedInBatch[succ][leafHash]) {
            return true;
        }
        return false;
    }

    function isRegistrarAuthorized(address registrar) external view override returns (bool) {
        return isAuthorizedRegistrar[registrar];
    }

    function getRegistrarInvalidationBlock(address registrar) external view override returns (uint256) {
        return registrarInvalidFromBlock[registrar];
    }

    function getRegistrarDeauthorizationBlock(address registrar) external view override returns (uint256) {
        return registrarDeauthorizedAtBlock[registrar];
    }

    function getSupersededBatchId(bytes32 oldBatchId) external view override returns (bytes32) {
        return supersededBatches[oldBatchId];
    }

    function getPredecessorBatchId(bytes32 newBatchId) external view override returns (bytes32) {
        return predecessorBatches[newBatchId];
    }

    function recoverSigner(bytes32 hash, bytes memory sig) internal pure returns (address) {
        if (sig.length != 65) return address(0);
        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly {
            r := mload(add(sig, 32))
            s := mload(add(sig, 64))
            v := byte(0, mload(add(sig, 96)))
        }
        if (v < 27) v += 27;
        if (v != 27 && v != 28) return address(0);
        return ecrecover(hash, v, r, s);
    }
}
