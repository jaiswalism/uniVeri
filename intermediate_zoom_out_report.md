# Stage 8 Intermediate Zoom Out Review Report

**Target:** `design_draft.md` (Lines 1–284)  
**Perspective:** Skeptical Architect (Simplicity, Anti-YAGNI, Minimal Architecture)  
**Reviewer:** `egm-zoom-out`  
**User Mandate:** Focus exclusively on the new target plan to be implemented. Discard legacy codebase constraints.

---

## 1. Executive Architectural Assessment
The core design effectively solves the primary objective: drastically lowering EVM credential publication costs via Merkle batching while preserving privacy and enabling client-side, zero-gas verification. However, iterative reviews have introduced complexity risks that must be pruned before implementation.

---

## 2. Guardrails Against Creeping Complexity

### A. In-Browser OCR: Move to Explicit Non-Goal
* **The Complexity Trap:** Client-side OCR (Tesseract.js / WebAssembly) introduces a heavy ~25MB dependency, high memory footprint, and high error rates on calligraphy, Gothic fonts, and guilloche security patterns. Building heuristics to separate optical distortion from fraud is an unnecessary maintenance burden.
* **Pragmatic Architecture:** The evaluator holds the physical certificate and views the screen. Rendering authenticated fields (`Student Name`, `Registration No`, `Degree`, `Class/CGPA`, `Graduation Year`) in clear typography enables human visual verification in seconds with zero false-positive error rates.
* **Verdict:** Move OCR to `## Non-Goals`. Layer 3 becomes **Authenticated Credential Display & Visual Inspection**.

### B. QR Compaction: Simplest Viable Solution (CBOR + DEFLATE)
* **The Density Blocker:** Plain JSON in Base64URL exceeds QR Byte Mode limits for Version 14-L (max 362 bytes) and requires Version 20+ (97x97 modules), which is unreadable on crumpled parchment.
* **Minimal Architecture:**
  1. Compact Claims: Short keys (`n`, `id`, `d`, `y`, `g`) in CBOR (RFC 8949).
  2. Binary Proof Path: 32-byte concatenated raw sibling hashes with a 2-byte direction bitmask.
  3. Compression: Standard DEFLATE (RFC 1951) via `pako` or browser-native `DecompressionStream`.
  4. Transport: Base64URL in URL hash fragment (`#<compressed_payload>`).
  * **Result:** Payload compresses to **~280–320 bytes**, fitting cleanly into **QR Version 7–8 (45x45 to 49x49 modules) at Error Correction Level M (15%)**.

### C. Individual Revocation: Clean Batch-Scoped Storage
* **The Trap:** Cryptographic accumulators require heavy witness updates; flat mapping allows cross-tenant revocation attacks.
* **Minimal Scoped Architecture:**
  * State: `mapping(bytes32 => mapping(bytes32 => bool)) public isLeafRevoked;` (keyed by `batchId` then `leafHash`).
  * Enforce authorization: `require(batches[batchId].issuer == msg.sender)`.
  * Single read call: `eth_call: isLeafRevoked(batchId, leafHash)`. Zero gas verification, ~22k gas per revocation event, strict multi-tenant authorization.

---

## 3. Prioritized Findings

### 🔴 Blocker
1. **QR Binary Envelope Specification Missing**: Formalize envelope schema (`v`, `cid`, `reg`, `bid`, `claims`, `proof`) with CBOR+DEFLATE encoding.

### 🟡 Major
2. **Prune OCR into Non-Goals**: Strip OCR from core architecture and simplify Layer 3 to visual inspection.
3. **Scope Individual Revocation by Batch**: Enforce `isLeafRevoked[batchId][leafHash]` restricted to `batches[batchId].issuer`.
4. **Complete Standard Document Sections**: Add `## Alternatives Considered` and `## Risks & Mitigations`.

### 🟢 Nit
5. **Prune Stale Open Questions**: Remove Questions 1, 2, and 4 which are resolved by architectural decisions.
6. **Mandate Fixed-Decimal CGPA Representation**: Avoid floating-point JSON ambiguities by using fixed-decimal string or integer basis points.

