// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

interface IAcademicCertificateRegistry {
    struct Batch {
        bytes32 merkleRoot;
        address issuer;
        uint64 registeredAtBlock;
        uint32 credentialCount;
        bool isRevoked;
    }

    event BatchRegistered(
        bytes32 indexed batchId,
        bytes32 indexed merkleRoot,
        address indexed issuer,
        uint32 credentialCount
    );

    event BatchRevoked(bytes32 indexed batchId, address indexed issuer);
    event CertificateRevoked(bytes32 indexed batchId, bytes32 indexed leafHash, address indexed issuer);
    event RegistrarAuthorizationChanged(address indexed registrar, bool isAuthorized, uint256 effectiveBlock);
    event RegistrarEmergencyInvalidated(
        address indexed registrar,
        uint256 indexed invalidFromBlock,
        uint256 discoveryBlock,
        string rationale
    );
    event BatchReissued(
        bytes32 indexed oldBatchId,
        bytes32 indexed newBatchId,
        bytes32 merkleRoot,
        address indexed newIssuer
    );

    // Publication
    function registerBatch(
        bytes32 batchId,
        bytes32 merkleRoot,
        uint32 credentialCount,
        bytes calldata registrarSignature
    ) external;

    // Batch Revocation
    function revokeBatch(bytes32 batchId) external;

    // Individual Revocation (Trusted Registrar Model)
    function revokeCertificate(bytes32 batchId, bytes32 leafHash) external;

    // Individual Revocation (Cryptographically Witnessed Model)
    function revokeCertificateWithProof(
        bytes32 batchId,
        bytes32 leafHash,
        uint32 leafIndex,
        bytes32[] calldata proof
    ) external;

    // Governance & Emergency Key Management
    function setRegistrarAuthorization(address registrar, bool isAuthorized) external;
    function emergencyInvalidateRegistrarBatches(
        address registrar,
        uint256 invalidFromBlock,
        string calldata rationale
    ) external;
    function reissueQuarantinedBatch(
        bytes32 oldBatchId,
        bytes32 newBatchId,
        bytes32 merkleRoot,
        uint32 credentialCount,
        uint256 nonce,
        bytes calldata newRegistrarSignature
    ) external;

    // Standard Verification Views (Read-Only eth_call)
    function getBatch(bytes32 batchId) external view returns (Batch memory);
    function isCertificateRevoked(bytes32 batchId, bytes32 leafHash) external view returns (bool);
    function isRegistrarAuthorized(address registrar) external view returns (bool);
    function getRegistrarInvalidationBlock(address registrar) external view returns (uint256);
    function getRegistrarDeauthorizationBlock(address registrar) external view returns (uint256);
    function getSupersededBatchId(bytes32 oldBatchId) external view returns (bytes32);
    function getPredecessorBatchId(bytes32 newBatchId) external view returns (bytes32);
    function registrarNonces(address registrar) external view returns (uint256);
}

