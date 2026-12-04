# Consolidated Review Report: uniVeri Architecture Extension

**Target Document:** [`design_draft.md`](file:///e:/Smart%20Contracts/uniVeriImplementation/design_draft.md)  
**Evaluation Flow:** EGM Uninterrupted Goldfish Review Protocol (Stages 5, 6, 7, 8)  
**User Mandate:** Evaluated exclusively against the forward-looking target plan to be implemented (legacy codebase constraints discarded).

---

## Executive Summary

The Goldfish Review Protocol completed an exhaustive, multi-lens review across 7 specialized reviewer personas:
* **Stage 5 (Initial Zoom Out)**: `egm-zoom-out`, `egm-inventive-catalyst`
* **Stage 6 (Comprehension Test)**: `egm-comprehension`
* **Stage 7 (Critic Review)**: `egm-design`, `egm-structural`, `egm-style`
* **Stage 8 (Intermediate Zoom Out)**: `egm-zoom-out`

The architectural core—collapsing EVM storage costs via RFC 6962 Merkle batching while preserving FERPA/GDPR compliance and enabling zero-gas client-side verification—is validated as technically sound and highly economically advantageous. 

The review surfaced critical fixes required prior to implementation: mathematical miscalculations in QR byte capacities under Byte Mode, missing envelope parameters (`chainId`, `contractAddress`, `batchId`), an authorization hole in individual revocation, and creeping complexity around in-browser OCR.

---

## Consolidated Action Items by Priority

### 🔴 Blockers (Must resolve before detailed implementation)

#### [BLK-1] Formalize QR Binary Compaction & Envelope Schema
* **Source Findings**: Stage 5 (Findings 2 & 5), Stage 6 (Finding 2), Stage 7 (Findings 1 & 2), Stage 8 (Finding 1)
* **Problem**: Uncompressed JSON in Base64URL requires ~800 bytes. In QR 8-bit Byte Mode, Version 14-L holds only 362 bytes; fitting ~800 bytes requires Version 20+ (97x97 modules), which cannot be reliably scanned from paper credentials. Furthermore, the payload omitted `contractAddress`, `chainId`, and `batchId`, preventing client `eth_call` queries and risking cross-chain replay.
* **Consolidated Resolution**:
  1. Define a strict binary payload envelope schema:
     ```json
     {
       "v": 1,
       "cid": 1337,
       "reg": "0x1234567890abcdef1234567890abcdef12345678",
       "bid": "0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890",
       "claims": {
         "n": "Alice Smith",
         "id": "REG-2026-9812",
         "d": "B.S. Computer Science",
         "y": 2026,
         "g": "3.85"
       },
       "proof": {
         "mask": 341,
         "siblings": ["0x..."]
       }
     }
     ```
  2. Encode the envelope using CBOR (RFC 8949) with 32-byte raw binary hashes and a 2-byte direction bitmask.
  3. Apply standard DEFLATE compression (RFC 1951) via `pako` / `DecompressionStream`.
  4. Encode the compressed buffer to Base64URL and embed it into the URL hash fragment (`https://verify.univeri.edu/#<payload>`).
  * **Outcome**: Compresses payload to **~280–320 bytes**, fitting into **QR Version 7–8 (45x45 to 49x49 modules) at Error Correction Level M (15%)**.

#### [BLK-2] Batch-Scoped Individual Revocation & Authorization
* **Source Findings**: Stage 5 (Findings 1 & 3), Stage 7 (Finding 4), Stage 8 (Finding 3)
* **Problem**: Storing revocations in a flat global mapping `mapping(bytes32 => bool) isCertificateRevoked` keyed solely by `leafHash` allows any registered university registrar to revoke certificate leaves issued by other institutions.
* **Consolidated Resolution**:
  * Scope revocation by batch in the smart contract:
    ```solidity
    mapping(bytes32 => mapping(bytes32 => bool)) public isLeafRevokedInBatch;

    function revokeCertificate(bytes32 batchId, bytes32 leafHash) external {
        require(batches[batchId].issuer == msg.sender, "Unauthorized issuer");
        require(!batches[batchId].isRevoked, "Batch already revoked");
        isLeafRevokedInBatch[batchId][leafHash] = true;
        emit CertificateRevoked(batchId, leafHash);
    }
    ```
  * Client verification checks both `!batches[batchId].isRevoked` and `!isLeafRevokedInBatch[batchId][leafHash]` via read-only `eth_call`.

#### [BLK-3] Canonical Certificate JSON Schema & Fixed-Decimal CGPA
* **Source Findings**: Stage 6 (Finding 1), Stage 7 (Finding 10), Stage 8 (Finding 6)
* **Problem**: Deterministic RFC 8785 canonicalization (JCS) requires exact property names, casing, and value types. Floating-point numbers (`3.8` vs `3.80`) cause cross-runtime hashing divergences.
* **Consolidated Resolution**:
  * Specify the authoritative JSON Schema defining property names (`studentName`, `registrationNumber`, `degree`, `graduationYear`, `cgpa`).
  * Mandate CGPA as either a fixed two-decimal string (e.g. `"3.85"`) or integer basis points (`385`).

#### [BLK-4] Add Mandatory Top-Level Structural Sections
* **Source Findings**: Stage 7 (Findings 3 & 8), Stage 8 (Finding 4)
* **Problem**: In non-compliance with the Feature Specification Standard, the document lacked dedicated top-level `## Alternatives Considered` and `## Risks & Mitigations` sections.
* **Consolidated Resolution**:
  * Add `## Alternatives Considered`: Document technical trade-offs rejecting W3C DIDs (heavy resolver overhead), On-Chain Leaf Storage (high gas), Floating-Point Tokens, and Cryptographic Accumulators (proof complexity).
  * Add `## Risks & Mitigations`: Document failure modes for RPC reverse proxy downtime, mobile camera focus degradation, and compromised registrar keys.

---

### 🟡 Major (Important architectural refinements)

#### [MAJ-1] Prune In-Browser OCR into Non-Goals
* **Source Findings**: Stage 5 (Finding 4), Stage 7 (Finding 7), Stage 8 (Finding 2)
* **Problem**: Client-side OCR via Tesseract.js WASM introduces ~25MB+ of bundle bloat, high client CPU/memory usage, and high failure rates on calligraphy and guilloche diploma backgrounds. Conflating OCR scan failures with counterfeit documents creates severe user friction.
* **Consolidated Resolution**:
  * Move automated in-browser OCR to `## Non-Goals` as an exploratory out-of-scope item.
  * Simplify Layer 3 purely to: **Authenticated Credential Display & Visual Inspection**, rendering the 5 authoritative fields on-screen for 3-second manual cross-examination against the physical certificate.

#### [MAJ-2] Unify Verification State Space & Network Transport Handling
* **Source Findings**: Stage 6 (Finding 3), Stage 7 (Finding 5)
* **Problem**: The state model had vocabulary mismatches between tables and diagrams, and lacked error handling for transport dropouts (`RPC_UNAVAILABLE`, `NETWORK_TIMEOUT`).
* **Consolidated Resolution**:
  * Harmonize domain status enums:
    * `ProofValidity`: `[VALID | INVALID_PROOF]`
    * `RevocationStatus`: `[ACTIVE | BATCH_REVOKED | INDIVIDUALLY_REVOKED]`
    * `IssuerStatus`: `[AUTHORIZED | REVOKED | UNREGISTERED]`
    * `PhysicalInspection`: `[PENDING | MATCHED | MISMATCH]`
  * Separate infrastructure network errors (handled as client UI alert banners) from intrinsic cryptographic validation verdicts.

#### [MAJ-3] Reverse Proxy Operational Privacy (Zero-Logging)
* **Source Findings**: Stage 5 (Finding 7), Stage 7 (Finding 6)
* **Problem**: A reverse proxy terminating HTTPS can log client IPs alongside `isLeafRevoked` request bodies, tracking evaluator queries.
* **Consolidated Resolution**:
  * Enforce zero-logging (`access_log off;`) on the reverse proxy for RPC payload paths.
  * Enable multi-node public RPC endpoint failover lists in the client verifier.

#### [MAJ-4] Precise Registrar Key Revocation & Invalidation Logic
* **Source Findings**: Stage 6 (Finding 5), Stage 7 (Finding 6)
* **Problem**: Conflation between block timestamp and block height, and inability to handle backdated key compromise.
* **Consolidated Resolution**:
  * Standardize strictly on integer `block.number`.
  * Support administrative key revocation with retroactive block boundaries: `revokeRegistrar(address registrar, uint256 invalidFromBlock)`.

---

### 🟢 Nits (Clarity, Polish & Precision)

#### [NIT-1] Prune Stale Open Questions
* **Source Findings**: Stage 7 (Finding 9), Stage 8 (Finding 5)
* **Consolidated Resolution**: Remove Questions 1, 2, and 4 from Open Questions since their technical resolutions are finalized in the architecture.

#### [NIT-2] Harmonize Terminology & Formatting
* **Source Findings**: Stage 6 (Finding 6), Stage 7 (Finding 11)
* **Consolidated Resolution**: Standardize on mathematical variable $N$ for cohort size, use `Evaluator` as the canonical role actor throughout, calibrate "100% offline" claims to "zero external payload hosting dependencies", and use standard Markdown `---` dividers.

---

## Traceability Matrix

| Raw Finding | Stage & Lens | Consolidated Item | Status |
| :--- | :--- | :--- | :--- |
| QR Alphanumeric vs Byte Mode Capacity | Stage 7 (`egm-design`) | **[BLK-1]** | Consolidate into CBOR+DEFLATE QR spec |
| Missing `cid`, `reg`, `bid` in Payload | Stage 5 (`egm-zoom-out`), Stage 7 (`egm-design`) | **[BLK-1]** | Include envelope fields in payload |
| Unbounded Global Leaf Revocation | Stage 5 (`egm-zoom-out`, `egm-inventive-catalyst`), Stage 7 (`egm-design`) | **[BLK-2]** | Scope mapping to `isLeafRevokedInBatch` |
| Undefined JCS JSON Schema & Float GPA | Stage 6 (`egm-comprehension`), Stage 7 (`egm-design`) | **[BLK-3]** | Formalize schema & fixed-decimal CGPA |
| Missing "Alternatives" & "Risks" Sections | Stage 7 (`egm-structural`), Stage 8 (`egm-zoom-out`) | **[BLK-4]** | Add top-level sections |
| Client-Side OCR Scope Bloat (YAGNI) | Stage 5 (`egm-zoom-out`), Stage 8 (`egm-zoom-out`) | **[MAJ-1]** | Move OCR to Non-Goals |
| Verification State Vocabulary Mismatch | Stage 6 (`egm-comprehension`), Stage 7 (`egm-design`) | **[MAJ-2]** | Harmonize enums across prose & diagrams |
| Reverse Proxy Evaluator IP Logging | Stage 7 (`egm-design`) | **[MAJ-3]** | Enforce `access_log off;` & RPC failover |
| Block Timestamp vs Block Height Collision | Stage 6 (`egm-comprehension`), Stage 7 (`egm-design`) | **[MAJ-4]** | Standardize on `block.number` |
| Lingering Resolved Open Questions | Stage 7 (`egm-structural`), Stage 8 (`egm-zoom-out`) | **[NIT-1]** | Remove resolved open questions |
| Offline Scope & Heading Formatting Nits | Stage 7 (`egm-style`, `egm-structural`) | **[NIT-2]** | Standardize styling, actor naming, and rules |

