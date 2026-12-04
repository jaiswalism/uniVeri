# Goldfish Annotated Review Report: Hardening Pass 2

**Status:** resolved  
**Target:** `design_draft.md` (full file)

## Prioritized Findings & Resolution Log

### [AUDIT-11] Strict One-Generation Supersession & Lineage Revocation [egm-design] - Severity: 🔴 Blocker
* **Affected Scope:** Section 4.2 (`Standardized Revocation Interface`), Section 4.3.B (`Re-issuance Invariants`), Implementation Test Suite 5
* **Discrepancy Description:** Chained supersession could bypass revocation state.
* **Resolution Applied:** Enforced a strict on-chain one-generation supersession invariant (`require(predecessorBatches[oldBatchId] == bytes32(0))`), forbidding re-issuing an already re-issued batch. `isCertificateRevoked` and the client verifier inspect both `oldBatchId` and `newBatchId`. Added acceptance test verifying a pre-quarantine revoked leaf remains revoked post-supersession.

### [AUDIT-16] Complete EIP-712 Re-issuance Authorization Flow [egm-codebase-details] - Severity: 🔴 Blocker
* **Affected Scope:** Section 4.1 (`Solidity Interface`), Section 4.3.B (`EIP-712 Replay-Protected Structured Signature`)
* **Discrepancy Description:** Re-issuance typed signature was underspecified and lacked caller permissions, domain separator, and nonce tracking.
* **Resolution Applied:** Specified governance caller permission (`CONTRACT_ADMIN_ROLE`), EIP-712 domain separator (`AcademicCertificateRegistry` v1), `REISSUE_TYPEHASH` binding `(oldBatchId, newBatchId, merkleRoot, credentialCount, nonce)`, nonce storage (`registrarNonces[newIssuer]++`), and recovery validation against active `newIssuer`.

### [AUDIT-17] Batch Revocation Protection Against Supersession [egm-design] - Severity: 🔴 Blocker
* **Affected Scope:** Section 4.3.B, Implementation Test Suite 5
* **Discrepancy Description:** Contract did not explicitly prevent superseding a batch that had been revoked.
* **Resolution Applied:** Added explicit smart contract guard: `require(!batches[oldBatchId].isRevoked, "Cannot supersede revoked batch")`. Added explicit negative acceptance test.

### [AUDIT-18] De-Authorization Execution Ordering & Historical Suite [egm-implementation-readiness] - Severity: 🟡 Major
* **Affected Scope:** Section 4.3.A, Implementation Test Suite 6
* **Discrepancy Description:** Within-block transaction execution ordering vs. block number comparison ambiguity.
* **Resolution Applied:** Clarified that within-block execution ordering is enforced at commit time via `require(isAuthorizedRegistrar[msg.sender])`. Defined boundary as `deauthorizedAtBlock = block.number + 1`. Added explicit test cases for registrations before, during, and after the deauthorization block.

### [AUDIT-19] Canonical Verifier Flow & Single Authoritative Precedence [egm-structural] - Severity: 🟡 Major
* **Affected Scope:** Section 4.4 (`Canonical Verifier Flow`), Mermaid Flowchart
* **Discrepancy Description:** State machine, prose, and Mermaid flowchart had slight precedence divergences.
* **Resolution Applied:** Reconciled prose, contract interface, and Mermaid flowchart into one authoritative 3-step sequence. Preserved original `batchId` throughout, evaluating existence, root match, batch revocation, supersession lineage, individual revocation across lineage, quarantine cordon, and registrar authorization.
