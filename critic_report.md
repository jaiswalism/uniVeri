# Stage 7 Critic Review Report

**Target:** `design_draft.md` (Lines 1–284)  
**Standard:** `elephant-goldfish-model/resources/document_standards/feature-spec-standard.md`  
**Reviewers:** `egm-design`, `egm-structural`, `egm-style`

---

## Reviewer Status

| Reviewer | Status |
| :--- | :--- |
| `egm-design` | completed |
| `egm-structural` | completed |
| `egm-style` | completed |

---

## Prioritized Findings (Blockers -> Major -> Nits)

### 1. QR Byte Capacity & Base64URL Encoding Miscalculation - Severity: 🔴 Blocker
* **Reviewer Lens:** `egm-design`
* **Affected Scope:** Lines 202–208
* **Discrepancy Description**: The claim that ~800 Base64URL characters fit into QR Version 14 (73x73 modules) under Error Correction Level L is mathematically flawed. The 1,064-character capacity applies strictly to uppercase Alphanumeric Mode. Lowercase letters and URL characters force 8-bit Byte Mode, where Version 14-L holds only 362 bytes. An 800-byte string requires at least Version 20 (97x97 modules). Furthermore, Level L (7% recovery) is fragile for physical parchment diplomas subject to folding and environmental fading.
* **Rationale & Recommendation**: Abandon plain uncompressed Base64URL JSON in the hash fragment. Use CBOR (RFC 8949) with compressed binary sibling hashes and DEFLATE compression. This compresses the payload to ~280–350 bytes, enabling QR Version 7–8 (45x45 to 49x49 modules) at Error Correction Level M (15%) or Q (25%).

### 2. Missing Explicit Payload Envelope Schema & Contract Parameter Binding - Severity: 🔴 Blocker
* **Reviewer Lens:** `egm-design`, `egm-structural`
* **Affected Scope:** Lines 180–187, Lines 239–246, Lines 275–278
* **Discrepancy Description**: The QR payload schema is defined only as "JCS certificate JSON + path". It omits `contractAddress`, `chainId`, and `batchId`. The client browser cannot execute `eth_call: getBatch` without knowing the batch lookup key, and without chain ID binding, proofs from testnets or forks can be replayed against production.
* **Rationale & Recommendation**: Define a formal payload envelope schema containing `reg` (registry contract address), `cid` (EVM chain ID), `bid` (batch content ID), `claims` (canonical certificate fields), and `proof` (ordered sibling hashes and direction bitmask). Specify exact Solidity contract interfaces (`getBatch`, `isCertificateRevokedInBatch`).

### 3. Missing Dedicated "Risks & Mitigations" and "Alternatives Considered" Top-Level Sections - Severity: 🔴 Blocker
* **Reviewer Lens:** `egm-structural`
* **Affected Scope:** Document Root / Missing Top-Level Sections
* **Discrepancy Description**: In non-compliance with the Feature Specification Standard, the document lacks dedicated top-level `## Risks & Mitigations` and `## Alternatives Considered` sections. Architectural trade-offs are currently fragmented across sub-sections.
* **Rationale & Recommendation**: Add top-level `## Risks & Mitigations` (covering RPC downtime, camera distortion, network partition, and key compromise) and `## Alternatives Considered` (evaluating W3C VC/DID vs Merkle, on-chain individual registration vs Merkle batching, SHA-256 vs keccak256, and server-side verification vs client-side browser execution).

### 4. Cross-Registrar Revocation Authorization Vulnerability - Severity: 🟡 Major
* **Reviewer Lens:** `egm-design`
* **Affected Scope:** Lines 164–175, Lines 215–220
* **Discrepancy Description**: Flat mapping `isCertificateRevoked[leafHash]` allows any authorized university registrar to revoke certificate leaves issued by other institutions in a consortium or multi-departmental deployment.
* **Rationale & Recommendation**: Scope individual revocation by batch: `mapping(bytes32 => mapping(bytes32 => bool)) public isLeafRevokedInBatch`, requiring `msg.sender == batches[batchId].issuer` or requiring on-chain Merkle proof verification at revocation time.

### 5. Absence of Network & Transport Error States in Verification Model - Severity: 🟡 Major
* **Reviewer Lens:** `egm-design`
* **Affected Scope:** Lines 100–128
* **Discrepancy Description**: The 3-dimensional state machine assumes deterministic on-chain query responses. It provides no terminal states for infrastructure failures (`NETWORK_TIMEOUT`, `RPC_UNAVAILABLE`, `NODE_DESYNC`).
* **Rationale & Recommendation**: Introduce an explicit transport dimension: `Transport / Network State: [CONNECTED | GATEWAY_OFFLINE | NODE_DESYNC]` so verifiers distinguish between cryptographic invalidity and network connectivity dropouts.

### 6. Evaluator Privacy Leak via Reverse Proxy Access Logs - Severity: 🟡 Major
* **Reviewer Lens:** `egm-design`
* **Affected Scope:** Lines 249–254
* **Discrepancy Description**: While stripping `X-Forwarded-For` protects downstream nodes, the reverse proxy terminating HTTPS logs client IP addresses and request bodies containing `isCertificateRevoked(leafHash)`, allowing proxy operators to correlate evaluator IP with the specific graduate being audited.
* **Rationale & Recommendation**: Mandate zero-logging (`access_log off;`) for RPC inspection payloads at the gateway, or query revocation status via batch-level Bloom filters or k-anonymity padded batch requests.

### 7. Conflation of OCR Read Failures with Document Forgery - Severity: 🟡 Major
* **Reviewer Lens:** `egm-design`
* **Affected Scope:** Lines 125–128
* **Discrepancy Description**: The state model maps both optical degradation (calligraphy, paper curvature, glare) and actual text forgery into `Inconclusive / Discrepancy`, leading evaluators to misinterpret poor lighting as fraud.
* **Rationale & Recommendation**: Separate Layer 3 outcomes into `OCR_INCONCLUSIVE` (confidence score below threshold; prompts visual check without alarm) and `FIELD_MISMATCH` (high-confidence extraction contradicting authenticated claims; flags specific fields).

### 8. Uncalibrated Offline Verification Claims & Terminology Drifts - Severity: 🟡 Major
* **Reviewer Lens:** `egm-style`
* **Affected Scope:** Line 39 vs Lines 249–250, Line 63, Line 188
* **Discrepancy Description**: The text claims "100% offline self-containment" and "directly to an EVM RPC node", while the architecture requires internet connectivity to query a reverse proxy gateway.
* **Rationale & Recommendation**: Calibrate claims to "zero external payload hosting dependencies" and "via a read-only reverse proxy gateway".

### 9. Lingering Open Questions vs Resolved Technical Choices - Severity: 🟡 Major
* **Reviewer Lens:** `egm-structural`
* **Affected Scope:** Lines 61–68 vs Lines 94–255
* **Discrepancy Description**: Questions 1, 2, and 4 are listed as open questions despite being resolved in subsequent sections.
* **Rationale & Recommendation**: Remove resolved questions from the Open Questions section and integrate their resolutions as explicit architectural decisions.

### 10. Floating-Point CGPA Serialization Ambiguity - Severity: 🟢 Nit
* **Reviewer Lens:** `egm-design`
* **Affected Scope:** Lines 136–139
* **Discrepancy Description**: Floating-point numbers (`3.8` vs `3.80`) can cause JSON canonicalization mismatches across runtimes.
* **Rationale & Recommendation**: Store CGPA as a scaled fixed-point integer (e.g., `cgpa_basis_points: 380` for 3.80) or fixed decimal string.

### 11. Stylistic Polish & Consistency - Severity: 🟢 Nit
* **Reviewer Lens:** `egm-style`, `egm-structural`
* **Affected Scope:** Section headers, markdown dividers, actor naming
* **Discrepancy Description**: Inconsistent horizontal rule formatting (`---` vs 80 dashes), noun-verb repetition ("blocks block execution"), and alternating actor titles (`Recruiter`, `Employer`, `Evaluator`).
* **Rationale & Recommendation**: Standardize on `---`, refine awkward prose, and use `Evaluator` as the canonical role actor throughout.

