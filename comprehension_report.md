# Stage 6 Comprehension Review Report

**Target:** `design_draft.md` (Lines 1–284)  
**Reviewer:** `egm-comprehension`

---

## What this proposes
This document proposes an EVM-based academic credential issuance and verification architecture that rolls graduation certificates into Merkle tree batches to minimize on-chain transaction costs and avoid storing sensitive student data on-chain. Each diploma (physical parchment or digital PDF) receives a QR code containing the student's canonical certificate claims and a logarithmic Merkle audit proof path. Third-party evaluators use an in-browser web application to locally recalculate the Merkle root from the QR payload, query a Hyperledger Besu read-only RPC gateway via `eth_call`, and visually compare the cryptographically authenticated credential claims against the physical diploma.

## How the existing system works, per this document
The document describes an institutional setup utilizing the `AcademicCertificateRegistry` smart contract deployed on a Hyperledger Besu cluster governed by QBFT consensus. Authorized universities commit graduation batches on-chain, and evaluators query the ledger via JSON-RPC. The baseline system currently commits batch roots and supports batch-level revocation, but lacks an individual credential revocation mechanism and self-contained QR-based client verification tooling.

---

## Prioritized Findings (Blockers -> Major -> Nits)

### 1. Undefined Certificate JSON Canonical Schema - Severity: 🔴 Blocker
* **Affected Scope:** Lines 134–138, Line 20
* **Discrepancy Description**: Section 2 specifies that certificates are canonicalized via RFC 8785 (`JCS(certificate_object)`), but nowhere defines the authoritative JSON schema, property names, casing (e.g. `studentName` vs `student_name`), date formats, or types for the five authenticated fields.
* **Rationale & Recommendation**: JCS is strictly deterministic only when field names and value types are identical. If the issuance pipeline and verifier portal differ by even one key name or whitespace convention, the computed root will fail verification. The design must provide an explicit JSON Schema defining mandatory fields.

### 2. Ambiguity in Contract Lookup Key & Missing Verifier Configuration - Severity: 🔴 Blocker
* **Affected Scope:** Lines 180–186, Line 239, Line 277
* **Discrepancy Description**: The verifier flow indicates the client browser recalculates `merkleRoot` and queries `getBatch(batchContentId)`. It is ambiguous how the client obtains `batchContentId`, the target contract address, and network chain ID if they are omitted from the QR payload.
* **Rationale & Recommendation**: Explicitly specify the QR payload envelope schema or verifier configuration manifest, including `contractAddress`, `chainId`, `batchId`, `claims`, and `proof`.

### 3. State Model Vocabulary Inconsistency - Severity: 🟡 Major
* **Affected Scope:** Lines 99–128
* **Discrepancy Description**: The text table defines Dimension 1 as `[VALID] / [INVALID_PROOF]`, but the accompanying flowchart introduces a third branch: `Unauthorized Issuer`. Similarly, Dimension 3 in the table lists `[PENDING] / [MATCHED] / [MISMATCH]`, whereas the diagram outputs `Inconclusive / Discrepancy`.
* **Rationale & Recommendation**: Unify the state enum naming across the text specification, tables, and Mermaid flowcharts.

### 4. RFC 6962 Odd-Node Specification Divergence - Severity: 🟡 Major
* **Affected Scope:** Lines 148–153
* **Discrepancy Description**: The text claims adherence to RFC 6962 tree folding while describing bottom-up level-order promotion for odd nodes. RFC 6962 Section 2.1 strictly mandates recursive power-of-2 tree decomposition ($k = 2^{\lfloor \log_2(N-1) \rfloor}$), which produces a different root than level promotion.
* **Rationale & Recommendation**: State explicitly whether the tree uses RFC 6962 recursive decomposition or standard binary level-order promotion, and document the exact algorithm.

### 5. Inconsistent Key Revocation Metric (Timestamp vs Block Height) - Severity: 🟡 Major
* **Affected Scope:** Lines 221–224
* **Discrepancy Description**: Line 222 states: "if their commit block timestamp precedes the recorded key revocation block height (`revocationTimestamp`)". It conflates block height (an integer block number) with block timestamp (UNIX epoch seconds).
* **Rationale & Recommendation**: Standardize on either `block.timestamp` or `block.number` consistently.

### 6. Cohort Size Variable Collision ($K$ vs $N$) - Severity: 🟢 Nit
* **Affected Scope:** Line 38 vs Line 148
* **Discrepancy Description**: The document uses $K$ to denote batch size in Goals, but switches to $N$ in the Technical Plan.
* **Rationale & Recommendation**: Standardize on a single mathematical variable ($N$) throughout.

