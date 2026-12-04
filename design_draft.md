# uniVeri Architecture Extension: Merkle Batch Publication & QR-Based Individual Verification

*   **Author:** Shyam Jaiswal
*   **Status:** Proposed (Technical Design Specification)
*   **Date:** 2026-11-10

---

## Overview

The uniVeri architecture extension addresses the operational conflict between high-throughput batch credential publication on an EVM blockchain and instant single-credential verification. Academic institutions issuing graduation degrees face prohibitive transaction costs when recording individual student credentials directly to EVM state (estimated ~180k to 218k gas per certificate under standard EIP-2929 cold storage allocation schedules). Rolling credentials into Merkle tree batches collapses on-chain commit cost to a single transaction per graduation cohort.

However, batch commits introduce two fundamental operational challenges:
1. **Verification Friction & Isolation**: Third-party evaluators (employers and academic institutions) must verify an individual graduate in isolation without downloading entire cohorts, executing multi-megabyte bundle decryptions, or exposing sibling student records.
2. **Physical Document Decoupling**: A valid cryptographic proof confirms that a digital payload was part of a published Merkle batch, but it cannot inherently guarantee that the physical parchment matches that payload. A malicious actor could stamp a valid QR code belonging to a genuine graduate onto a forged physical diploma with altered text.

To solve both challenges without unnecessary complexity, this design specifies an end-to-end mechanism tailored for the SRM Institute of Science and Technology (SRMIST) credential framework that:
* Encodes RFC 6962 / RFC 8785 canonical Merkle proofs into a compact, binary-compacted QR code embedded directly on physical parchment diplomas and digital PDF credentials, achieving self-contained offline payload portability.
* Executes a zero-gas verification pipeline running entirely in client-side web browser memory, querying a Hyperledger Besu cluster via a read-only reverse proxy gateway against an allowlisted registry contract to perform online ledger-status checks.
* Displays the cryptographically authenticated credential fields (student name, registration number, degree, graduation year, and CGPA on a 10.00-point scale) in high-legibility typography on the verification interface.
* Provides a structured visual inspection workflow enabling the evaluator to manually verify that the physical document in hand matches the authentic on-chain claims.
* Separates verification outcomes into independent, orthogonal evaluation dimensions: Cryptographic Validity, Ledger Status, and Physical Document Correspondence.

---

## Problem Statement

1. **Per-Transaction Cost Overhead on EVM State**: Recording credentials individually incurs separate state storage allocations, signatures, and transaction overhead. For an institutional cohort of 1,000 to 10,000 graduates, sequential registration exhausts block gas limits and increases node processing overhead.
2. **Data Privacy and Off-Chain Data Minimization**: Storing plaintext student identities, registration numbers, degree classifications, or grades on a replicated ledger breaches data privacy regulations (e.g., FERPA, GDPR). All personal identifying information (PII) must remain off-chain under the sovereign control of the graduate and issuing institution.
3. **Verification Isolation and Batch Overhead**: Merkle batching commits a single 32-byte cryptographic root to the ledger. Evaluators inspecting one candidate must be able to verify that credential in isolation. The evaluation process must not expose sibling records, require large bundle downloads, or depend on continuous uptime of university internal databases.
4. **Physical Document vs. Digital Token Disconnect**: Cryptographic verification validates only the data encoded inside the QR payload against the on-chain Merkle root. It cannot detect physical tampering with the printed paper document (e.g., altered student name or modified CGPA on parchment) if an evaluator scans the QR code without visually cross-examining the physical text against the authenticated claims.

---

## Goals

* **Single-Transaction Cohort Publication**: Commit batches of 100 to 10,000 certificates to the `AcademicCertificateRegistry` smart contract on Hyperledger Besu in a single transaction via a 32-byte Merkle root.
* **Logarithmic Audit Proof Portability**: Enable third-party verification using only the target certificate payload and at most $\lceil \log_2(N) \rceil$ sibling hashes. Proof length ranges from zero to at most $\lceil \log_2(N) \rceil$ sibling hashes (e.g., 0 hashes for a singleton $N = 1$ cohort; at most 10 hashes / 320 bytes for 1,000 certificates; at most 14 hashes / 448 bytes for 10,000 certificates).
* **Zero-Server Client-Side Cryptographic Execution**: Conduct cryptographic leaf hashing and Merkle root recalculation entirely within browser memory, requiring only standard read-only JSON-RPC (`eth_call`) to an EVM RPC gateway for online ledger-status checks.
* **Offline QR Payload Portability**: Deliver the complete verification payload (network parameters, batch identifier, canonical claims, and audit path) directly in the QR code, eliminating any runtime dependency on university web servers to fetch credential data while maintaining live online network queries for revocation status.
* **Authenticated Credential Display**: Following root recalculation and on-chain status checks, render the authoritative claims (student name, registration number, degree, graduation year, and CGPA on SRMIST's 10.00-point scale) clearly on the verification portal.
* **Structured Physical Document Comparison**: Guide the evaluator through an explicit visual inspection protocol comparing the authenticated on-screen claims with the physical paper diploma.
* **Batch-Scoped Individual Credential Revocation with Supersession Continuity**: Support revoking a single credential on-chain without revoking or recalculating the entire cohort Merkle batch, while guaranteeing that individual revocation state persists seamlessly across administrative batch supersession.
* **Independent Layered Verification Verdicts**: Evaluate credentials across three orthogonal dimensions:
  * *Dimension 1: Cryptographic Proof Validity* (`VALID` vs `INVALID_PROOF`)
  * *Dimension 2: Ledger Status* (`ACTIVE` vs `BATCH_REVOKED` vs `INDIVIDUALLY_REVOKED` vs `UNAUTHORIZED_ISSUER` vs `BATCH_NOT_FOUND`)
  * *Dimension 3: Physical Inspection* (`PENDING` vs `MATCHED` vs `MISMATCH`)

---

## Non-Goals

* **In-Browser Automated OCR**: Client-side optical character recognition (e.g., Tesseract.js / WebAssembly) is strictly out of scope. Calligraphic typography, curved paper, ambient reflections, and guilloche security backgrounds produce unacceptable false-positive rates; manual visual cross-examination by the human evaluator is the sole physical inspection mechanism for this release.
* **On-Chain Plaintext Storage**: Storing plaintext certificate metadata, personal student details, or full Merkle trees inside smart contract storage is strictly out of scope.
* **Decentralized Identity (DID) / W3C Verifiable Credentials Feature Parity**: The system will not implement full W3C Verifiable Credentials, DID resolution methods, or zero-knowledge selective disclosure in this phase.
* **Public Key Infrastructure (PKI) Authority Replacement**: The system relies on the existing `AcademicCertificateRegistry` contract whitelist for authorized institutional addresses and does not introduce an independent cross-chain identity bridge.
* **Native Mobile Applications**: No dedicated iOS/Android native binary will be built; all scanning and verification functionality is delivered through client-side web standards.

---

## Open Questions

* **Question 1 (Batch Size vs. Physical Diploma Layout Footprint)**: Including the standard 4-module quiet zone on all sides, $N = 1{,}000$ (QR Version 21, 109×109 total module footprint) requires a $4.4 \times 4.4\text{ cm}$ total printed area, while $N = 10{,}000$ (QR Version 24, 121×121 total module footprint) requires a $4.9 \times 4.9\text{ cm}$ total printed area to preserve the $0.40\text{ mm}$ minimum module size needed for consumer camera autofocus. Can SRMIST diploma parchment borders accommodate a $4.9\text{ cm}$ square footprint, or should registrars standardize cohort batch sizes at $N \le 1{,}000$ to maintain a $4.4\text{ cm}$ footprint?
* **Question 2 (Revocation Membership Verification Gas Policy)**: The smart contract interface defines both unproven batch-scoped revocation (`revokeCertificate`, estimated ~22k gas under EIP-2929, trusted registrar model) and witnessed on-chain Merkle proof-verified revocation (`revokeCertificateWithProof`, estimated ~75k gas). Should institutional policy mandate proof-verified revocations for all departments, or permit unproven revocations for routine administrative corrections?

---

## Critical User Journeys (CUJs)

### CUJ 1: Batch Credential Issuance & QR Stamping
* **Given**: An authorized university registrar account has prepared a cohort of $N = 1{,}000$ student graduation records under the SRMIST grading standard.
* **When**: The registrar triggers the batch issuance utility. The tool:
  1. Serializes each record into RFC 8785 canonical JSON and computes the RFC 6962 SHA-256 leaf hash (`0x00 || JCS(data)`).
  2. Constructs the binary Merkle tree via RFC 6962 Section 2.1 recursive decomposition and extracts the 32-byte Merkle root.
  3. Submits an EVM transaction calling `registerBatch(...)` on `AcademicCertificateRegistry`.
  4. For each student, extracts the logarithmic audit proof, serializes the transport envelope into deterministic CBOR (RFC 8949), applies RFC 1950 zlib-DEFLATE compression, and encodes the Base64URL string into a URL hash fragment (`#payload`).
  5. Renders the resulting QR code (Version 21, Level M for $N=1{,}000$; symbol size $4.04 \times 4.04\text{ cm}$, total printed footprint $4.36 \times 4.36\text{ cm}$ including 4-module quiet zone) and stamps it onto the graduate's physical parchment diploma and digital PDF.
* **Then**: A single on-chain transaction commits the entire cohort, and each student receives a credential bearing a self-contained QR verification code.

### CUJ 2: Evaluator Client-Side Verification & Manual Physical Cross-Check
* **Given**: A candidate presents a physical parchment diploma bearing a uniVeri QR code to an evaluator (recruiter or admissions officer).
* **When**: The evaluator scans the QR code using a standard smartphone camera or desktop webcam navigating to the verifier web portal.
* **Then**:
  1. The browser parses the URL hash fragment, decompresses the zlib-DEFLATE stream, decodes the CBOR envelope, and validates the network routing parameters (`chainId`, `registryAddress`) against its local trusted allowlist.
  2. The browser serializes the decoded claims to RFC 8785 canonical JSON, hashes the leaf, and climbs the Merkle tree to recompute the root.
  3. The browser queries the Besu RPC reverse proxy via a zero-gas `eth_call` following the canonical verification sequence: checking batch existence, batch revocation, supersession lineage, individual revocation across both batches, and registrar authorization.
  4. The portal renders `Cryptographically Valid` and displays the authenticated attributes (`Student Name`, `Registration Number`, `Degree`, `Graduation Year`, `CGPA` on SRMIST 10-point scale) in prominent typography.
  5. The evaluator visually confirms that the printed text on the parchment matches the authenticated claims on screen, clicking `Confirm Physical Match`.

### CUJ 3: Detection of Tampered Physical Document
* **Given**: A counterfeit physical diploma with an altered student name or falsified CGPA, stamped with a valid QR code copied from an authentic graduate.
* **When**: The evaluator scans the QR code and reviews the verifier portal.
* **Then**: The cryptographic proof evaluates to `VALID` (because the digital QR payload is genuine and published on-chain), but the displayed authenticated name and CGPA contradict the physical parchment text. The evaluator clicks `Flag Physical Mismatch`, marking the verification as fraudulent.

### CUJ 4: Revocation Handling
* **Given**: A student credential revoked by the university registrar following academic misconduct, or an entire batch revoked due to administrative misconfiguration.
* **When**: An evaluator scans the QR code.
* **Then**: The client-side proof recalculation succeeds, but the `eth_call` query detects that the batch or specific certificate leaf is flagged as revoked across the lineage (`isCertificateRevoked = true`). The portal immediately displays `REVOKED`, highlighting the revocation timestamp and barring verification.

---

## Technical Plan (Architecture)

### 1. Layered Verification State Model

Verification outcomes are structured across three orthogonal, independent dimensions, separating cryptographic validity from physical document inspection and network transport status:

| Evaluation Dimension | Possible States | Description |
| :--- | :--- | :--- |
| **Dimension 1: Cryptographic Proof** | `VALID`<br>`INVALID_PROOF` | Recalculated Merkle root matches on-chain commitment; leaf hash correctly derived from canonical claims. |
| **Dimension 2: Ledger Status** | `ACTIVE`<br>`BATCH_REVOKED`<br>`INDIVIDUALLY_REVOKED`<br>`UNAUTHORIZED_ISSUER`<br>`BATCH_NOT_FOUND` | On-chain status of the batch, individual leaf across lineage, and issuing registrar address. |
| **Dimension 3: Physical Inspection** | `PENDING`<br>`MATCHED`<br>`MISMATCH` | Manual visual comparison conducted by the human evaluator comparing on-screen claims to physical paper. |

*Note on Network Infrastructure & Missing Records*:
* If the queried `batchId` does not exist on-chain, Dimension 2 reports `BATCH_NOT_FOUND`. It is **never** conflated with `INVALID_PROOF` (which strictly denotes local hash, bounds, or proof arithmetic failure).
* Infrastructure network errors (`NETWORK_TIMEOUT`, `GATEWAY_UNAVAILABLE`, `CHAIN_ID_MISMATCH`, `UNTRUSTED_REGISTRY`) are handled as client UI transport alert banners and do not enter the credential domain state machine.

---

### 2. Cryptographic Specification & Merkle Tree Construction

To guarantee strict interoperability between university issuance tools and browser verifiers, cryptographic operations follow exact standards:

#### A. Canonical Hash Input (RFC 8785 JCS)
The cryptographic leaf input is strictly UTF-8 encoded JSON canonicalized according to RFC 8785:
$$M = \text{JCS}(\text{certificate\_claims})$$

**Authoritative SRMIST Certificate Claims Schema**:
```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "studentName": { "type": "string" },
    "registrationNumber": { "type": "string" },
    "degree": { "type": "string" },
    "graduationYear": { "type": "integer", "minimum": 1900, "maximum": 2100 },
    "cgpa": { "type": "string", "pattern": "^(10\\.00|[0-9]\\.[0-9]{2})$" }
  },
  "required": ["studentName", "registrationNumber", "degree", "graduationYear", "cgpa"],
  "additionalProperties": false
}
```
*SRMIST CGPA Grading Standards*:
* Scale: 0.00 to 10.00.
* Format: Formatted strictly as a fixed two-decimal string (e.g., `"8.85"`, `"9.24"`, `"10.00"`). Floating-point representations are strictly forbidden to eliminate cross-runtime JCS canonicalization divergences.

#### B. Leaf and Internal Node Domain Separation (RFC 6962)
* **Leaf Hashing**: Prepend single byte `0x00`:
  $$\text{LeafHash}_i = \text{SHA-256}(0\text{x}00 \mathbin{\Vert} \text{JCS}(\text{claims}_i))$$
* **Internal Node Hashing**: Prepend single byte `0x01`:
  $$\text{NodeHash} = \text{SHA-256}(0\text{x}01 \mathbin{\Vert} \text{LeftChild} \mathbin{\Vert} \text{RightChild})$$

#### C. Tree Construction & Recursive Sibling Orientation Derivation
Following RFC 6962 Section 2.1, trees are built via recursive binary splitting:
* For a cohort of $N$ leaves, let $k$ be the largest power of 2 less than $N$:
  $$k = 2^{\lfloor \log_2(N-1) \rfloor}$$
* The left subtree contains leaves $0 \dots k-1$; the right subtree contains leaves $k \dots N-1$.
* **Deterministic Orientation Derivation**: Sibling orientation along the audit path is derived deterministically from the leaf index $i$ and tree size $N$ without storing orientation bitmasks in the payload:
  * At each recursive level with remaining size $S$ and current index $j$:
    * Let $k = 2^{\lfloor \log_2(S-1) \rfloor}$.
    * If $j < k$: the target node is in the left subtree; its sibling is the right subtree root $\implies$ **sibling is on the RIGHT**. Recurse with $(j, k)$.
    * If $j \ge k$: the target node is in the right subtree; its sibling is the left subtree root $\implies$ **sibling is on the LEFT**. Recurse with $(j - k, S - k)$.

#### D. Exact RFC 6962 Proof Length Validation & Boundary Hardening
In an RFC 6962 tree, proof lengths range from zero (for $N = 1$) to at most $\lceil \log_2(N) \rceil$ sibling hashes. Proof lengths are **not** uniform across all leaves when $N$ is not a power of 2. For example, in a tree of size $N = 3$, leaf 0 has proof length 2, but leaf 2 has proof length 1. In a tree of size $N = 1{,}000$, leaf 0 has proof length 10, whereas leaf 999 has proof length 8.

The verifier computes the exact expected proof length via the recursive decomposition function:
```typescript
function getExpectedProofLength(index: number, size: number): number {
  if (size <= 1) return 0;
  const k = 1 << Math.floor(Math.log2(size - 1));
  if (index < k) {
    return 1 + Math.log2(k); // k is an exact power of 2
  } else {
    return 1 + getExpectedProofLength(index - k, size - k);
  }
}
```

**Proof Validation Invariants & Input Guards**:
1. **Integer & Boundary Checks**:
   * `cnt` must be an integer satisfying $1 \le \text{cnt} \le 10{,}000$ (supported maximum cohort size).
   * `idx` must be an integer satisfying $0 \le \text{idx} < \text{cnt}$.
   * If `idx < 0`, `idx >= cnt`, or `cnt == 0`, the verifier immediately rejects the payload with `MALFORMED_PAYLOAD_INDEX_OUT_OF_BOUNDS`.
2. **Exact Proof Length Enforcement**:
   * The verifier enforces `proof.length === getExpectedProofLength(idx, cnt)`. Payloads whose proof array length diverges from this exact value are rejected immediately as malformed.
3. **Upper Depth Limit**:
   * Proof length is strictly bounded by $\lceil \log_2(N) \rceil \le 32$ sibling hashes.

---

### 3. QR Transport Envelope & Benchmark Specification

#### A. CBOR Transport Envelope (RFC 8949)
CBOR is used purely as the transport serialization format inside the QR payload; it is not the cryptographic hash input.

```json
{
  "v": 1,
  "cid": 1337,
  "reg": "<20-byte raw address>",
  "bid": "<32-byte raw batchId>",
  "idx": 42,
  "cnt": 1000,
  "claims": {
    "n": "Alice Alexandra Smith",
    "id": "RA2211003010123",
    "d": "B.Tech in Computer Science and Engineering",
    "y": 2026,
    "g": "8.85"
  },
  "proof": [
    "<32-byte raw binary sibling hash 1>",
    "<32-byte raw binary sibling hash 2>"
  ]
}
```

**Deterministic CBOR Encoding & Safety Invariants**:
1. **Canonical CBOR Map Ordering**: Enforces RFC 8949 Section 4.2.1 deterministic encoding rules: map keys must be sorted by byte length, then lexicographically.
2. **Shortest Integer Encoding**: Integers (`v`, `cid`, `idx`, `cnt`, `y`) must be encoded using the shortest possible CBOR integer representation.
3. **Raw Binary Byte Strings**: Addresses (20 bytes), batch IDs (32 bytes), and sibling hashes (32 bytes each) are serialized strictly as CBOR Major Type 2 (byte strings), avoiding hex string or array overhead.
4. **Supported Network Constraint (Chain ID Range)**: As a deliberate deployment constraint for the SRMIST private consortium network and compatible EVM networks, `cid` is restricted to the range $1 \le \text{cid} \le 2^{32}-1$ (`uint32`). Verifiers strictly validate that `cid` matches their trusted local allowlist. This is a deployment constraint, not a claim of universal EVM `uint256` compatibility.
5. **Decompression Bomb Protection**: The browser verifier enforces a strict maximum decompressed payload limit of **4,096 bytes (4 KB)**. Streams exceeding this threshold abort immediately.
6. **Strict Proof Length Boundary**: The verifier verifies `proof.length === getExpectedProofLength(idx, cnt)` and bounds maximum proof depth to $\le 32$ sibling hashes.
7. **Zero Trailing Bytes**: Following CBOR decoding, the verifier verifies that zero unparsed bytes remain in the decompressed buffer; trailing data causes immediate payload rejection.

#### B. DEFLATE Framing Specification (RFC 1950 Zlib Format)
* **Framing**: Standard **RFC 1950 (zlib format)** wrapper with default 32KB window.
* **Interoperability**:
  * Node.js / CLI Issuance Tool: `zlib.deflateSync(cborBuffer)`.
  * Browser Verifier: Uses native browser Web Streams API `new DecompressionStream('deflate')` or `pako.inflate()`.
  * Includes 4-byte Adler-32 integrity checksum, guaranteeing detection of optical QR misreads prior to CBOR decoding.
* **URL Embedding**: The compressed buffer is Base64URL-encoded (RFC 4648 §5, without padding) and appended as a URL hash fragment:
  `https://univeri.edu/verify#<base64url_payload>`

#### C. Empirical Sizing, QR Versioning & Quiet-Zone Geometry

##### 1. Empirical Payload Measurements
*Runtime Environment*: Node.js v20.11.0, V8 v12.0, standard `zlib` level 6, `cbor-x` canonical serializer.  
*Benchmark Fixture*:
```json
{
  "studentName": "Alice Alexandra Smith",
  "registrationNumber": "RA2211003010123",
  "degree": "B.Tech in Computer Science and Engineering",
  "graduationYear": 2026,
  "cgpa": "8.85"
}
```
* Canonical JCS UTF-8 Byte Length: 172 bytes.
* URL Prefix: `https://univeri.edu/verify#` (27 bytes).

| Metric | Cohort $N = 1{,}000$ (10 Sibling Hashes) | Cohort $N = 10{,}000$ (14 Sibling Hashes) |
| :--- | :--- | :--- |
| Raw Sibling Hash Bytes | 320 bytes ($10 \times 32$) | 448 bytes ($14 \times 32$) |
| Total Uncompressed Binary Envelope | 507 bytes | 635 bytes |
| RFC 1950 zlib-DEFLATE Binary | 509 bytes | 642 bytes |
| Base64URL Payload String | 679 characters | 856 characters |
| **Total URL Byte Count (QR Input)** | **706 bytes** | **883 bytes** |

*Note on DEFLATE Behavior*: Cryptographic SHA-256 hashes exhibit near-maximal entropy (~8 bits/byte) and cannot be compressed. DEFLATE compresses only the ~130 bytes of claims and envelope keys, offset by zlib framing and block headers.

##### 2. Theoretical QR Version Sizing (ISO/IEC 18004 8-Bit Byte Mode)
Derived strictly from ISO/IEC 18004 capacity tables for 8-bit Byte Mode:

| Cohort Size | URL Length | Level L (7% ECC) Version | Level M (15% ECC) Version | Level Q (25% ECC) Version |
| :--- | :--- | :--- | :--- | :--- |
| **$N = 1{,}000$** | 706 bytes | **Version 18** (718B capacity, 89×89) | **Version 21** (711B capacity, 101×101) | **Version 25** (715B capacity, 117×117) |
| **$N = 10{,}000$** | 883 bytes | **Version 21** (929B capacity, 101×101) | **Version 24** (911B capacity, 113×113) | **> Version 25** (Exceeds 715B) |

##### 3. Quiet-Zone Geometry & Total Printed Footprint
ISO/IEC 18004 mandates a **4-module quiet zone** on all four sides of the QR symbol:
$$\text{Total Modules Along Axis} = \text{SymbolModules} + 2 \times 4 = \text{SymbolModules} + 8$$

To maintain a minimum module width of $W_{\text{mod}} \ge 0.40\text{ mm}$ (the threshold for reliable autofocus on budget mobile cameras), the printed dimensions must account for the quiet zone:

* **For Cohort $N = 1{,}000$ (Version 21, Level M)**:
  * Symbol Matrix: $101 \times 101$ modules.
  * Total Grid with Quiet Zone: $109 \times 109$ modules ($101 + 8$).
  * *Symbol Only Dimension*: $101 \times 0.40\text{ mm} = 40.4\text{ mm}$ ($4.04\text{ cm}$).
  * *Total Printed Footprint*: $109 \times 0.40\text{ mm} = 43.6\text{ mm}$ (**$4.36 \times 4.36\text{ cm}$**, rounded to **$4.4 \times 4.4\text{ cm}$**).
  * *(Note: Printing at a total footprint of $4.0 \times 4.0\text{ cm}$ yields $40\text{ mm} / 109 = 0.367\text{ mm}$ module width, falling below the $0.40\text{ mm}$ target).*
* **For Cohort $N = 10{,}000$ (Version 24, Level M)**:
  * Symbol Matrix: $113 \times 113$ modules.
  * Total Grid with Quiet Zone: $121 \times 121$ modules ($113 + 8$).
  * *Symbol Only Dimension*: $113 \times 0.40\text{ mm} = 45.2\text{ mm}$ ($4.52\text{ cm}$).
  * *Total Printed Footprint*: $121 \times 0.40\text{ mm} = 48.4\text{ mm}$ (**$4.84 \times 4.84\text{ cm}$**, rounded to **$4.9 \times 4.9\text{ cm}$**).
  * *(Note: Printing at a total footprint of $4.5 \times 4.5\text{ cm}$ yields $45\text{ mm} / 121 = 0.372\text{ mm}$ module width, falling below the $0.40\text{ mm}$ target).*

*Validation Status Disclaimer*: These dimensions are theoretical geometric projections based on ISO/IEC 18004. **Physical scanning trials on actual printed diploma parchment stocks have not yet been conducted**. Reproducible empirical validation requires executing physical print/scan trials under controlled lighting (200–500 lux), across standard resolutions (300 vs 600 DPI), and on textured certificate stocks during implementation testing.

---

## Privacy & Threat Model

### 1. URL Hash Fragments and Wire Privacy Boundary
* **Wire Privacy Mechanism**: RFC 3986 specifies that URI fragments (`#payload`) are processed strictly client-side by user agents and are never transmitted in HTTP request lines or headers to host servers during initial page loading.
* **Realistic Privacy Limitations (No Inherent Confidentiality)**:
  * URL hash fragments prevent transmission across the network to the hosting server during the initial page load, but they **do not provide cryptographic confidentiality**.
  * Anyone who scans or photographs the physical QR code acquires the complete, unencrypted credential claims.
  * Real browser-side leakage vectors exist: browser navigation history, local caching, third-party browser extensions, clipboard access, screenshots, shoulder surfing, client-side analytics scripts that inspect `window.location.hash`, and accidental application-level error logging. *(Note: Browsers do not include URL fragments in HTTP `Referer` headers, as the Fetch standard strips fragment components prior to transmission).*
  * Storing credential claims in the QR code is an off-chain data minimization technique, not an automatic guarantee of legal compliance under FERPA or GDPR. Legal compliance requires institutional data governance, student consent, and institutional verification policies.

### 2. Infrastructure Privacy & Reverse Proxy Visibility
* While configuring `access_log off;` in NGINX/Envoy disables standard HTTP access logging of query URLs and request bodies, **it does not eliminate all infrastructure-level observability**:
  * TCP/IP connection metadata, firewall logs, DDoS mitigation layers (e.g., Cloudflare, AWS Shield), and cloud provider network flows still record client IP addresses, connection timestamps, TLS SNI headers, and packet byte counts.
  * RPC validator nodes process calls in memory and may record JSON-RPC calls in internal telemetry logs unless explicitly hardened.
  * The timing and frequency of requests from a specific corporate IP address can still be correlated with candidate interview schedules by an adversary monitoring network traffic.
* The reverse proxy minimizes application-level logging, but cannot provide cryptographic unlinkability against an infrastructure-level adversary.

### 3. Trusted Network Configuration (Allowlist Enforcement)
* The client-side verifier portal **MUST NOT** blindly connect to RPC nodes or trust contract addresses specified inside the QR payload.
* The verifier portal bundles a cryptographically signed, immutable configuration allowlist:
  ```json
  {
    "trustedNetworks": {
      "1337": {
        "registryAddress": "0x1234567890abcdef1234567890abcdef12345678",
        "rpcGatewayUrl": "https://rpc.univeri.edu",
        "institutionName": "SRM Institute of Science and Technology"
      }
    }
  }
  ```
* If the QR payload specifies an unknown `cid` or an unallowlisted `reg` address, the verifier aborts immediately with a high-priority UI alert: `UNTRUSTED_REGISTRY_CONFIGURATION`.

---

## Smart Contract Architecture & Lifecycle Management

### 1. Solidity Interface (`IAcademicCertificateRegistry`)
```solidity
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
```

### 2. Standardized Revocation Interface & Lineage Continuity
The smart contract maintains batch-scoped storage to enforce multi-tenant isolation, while guaranteeing **revocation state continuity across supersession**:

```solidity
// Internal batch-scoped storage mapping
mapping(bytes32 => mapping(bytes32 => bool)) private _isCertificateRevokedInBatch;
mapping(bytes32 => bytes32) public supersededBatches;
mapping(bytes32 => bytes32) public predecessorBatches;

function isCertificateRevoked(bytes32 batchId, bytes32 leafHash) external view returns (bool) {
    // Check revocation in current batch
    if (_isCertificateRevokedInBatch[batchId][leafHash]) {
        return true;
    }
    // Check revocation in predecessor batch (if this batch superseded an older batch)
    bytes32 pred = predecessorBatches[batchId];
    if (pred != bytes32(0) && _isCertificateRevokedInBatch[pred][leafHash]) {
        return true;
    }
    // Check revocation in superseded batch (if this batch was superseded by a newer batch)
    bytes32 succ = supersededBatches[batchId];
    if (succ != bytes32(0) && _isCertificateRevokedInBatch[succ][leafHash]) {
        return true;
    }
    return false;
}
```

* **Membership Verification Policy**:
  * `revokeCertificate(batchId, leafHash)` (**Trusted Registrar Model**): The contract enforces `require(batches[batchId].issuer == msg.sender, "Unauthorized issuer")` and writes to storage. The contract does not verify on-chain whether `leafHash` belongs to `merkleRoot`. If an authorized registrar submits an invalid hash, it revokes a non-existent leaf without impacting legitimate degrees. (Estimated ~22,100 gas under EIP-2929 cold SSTORE schedules).
  * `revokeCertificateWithProof(batchId, leafHash, leafIndex, proof)` (**Witnessed Model**): The contract computes the root on-chain via the SHA-256 precompile (`0x02`), verifying cryptographic inclusion before setting the flag. (Estimated ~65,000–85,000 gas depending on proof depth).
* **Client Verifier Revocation Continuity Invariant**:
  When evaluating a superseded batch, the client verifier verifies revocation status across both the original and replacement batch IDs (`isCertificateRevoked(oldBatchId, leafHash) || isCertificateRevoked(newBatchId, leafHash)`), preventing re-issuance from reactivating revoked credentials.

### 3. Historical Authorization Semantics & Key Compromise Lifecycle

To eliminate any ambiguity between routine key de-authorization, same-block ordering, and emergency compromise, the contract and verifier evaluate authorization states using exact block boundaries:

#### A. Historical Validity vs. Routine Registrar De-authorization
* When an institutional key is routinely retired (e.g., annual key rotation), governance calls:
  `setRegistrarAuthorization(registrar, false)`
* The de-authorization takes effect strictly at the subsequent block:
  `registrarDeauthorizedAtBlock[registrar] = block.number + 1`
* **Historical Validity Invariant**:
  Batches committed strictly *before* the de-authorization boundary (`batch.registeredAtBlock < registrarDeauthorizedAtBlock[batch.issuer]`) are **ACTIVE (HISTORICALLY_VALID)**. They were finalized before the de-authorization boundary took effect and remain valid indefinitely. Routine key retirement never invalidates historical degrees.
* **Commit-Time Authorization Enforcement**:
  Within `registerBatch(...)`, the contract enforces:
  `require(isAuthorizedRegistrar[msg.sender], "Caller is not an authorized registrar");`
  Within a block, transactions execute sequentially. If `setRegistrarAuthorization` executed earlier in block $B$, `isAuthorizedRegistrar` is false, and subsequent calls in block $B$ revert immediately.

#### B. Re-issuance & QR Compatibility (`reissueQuarantinedBatch`)
When an emergency compromise cordon is established via `emergencyInvalidateRegistrarBatches`, legitimate batches trapped in the quarantine window can be re-issued without invalidating printed paper degrees:

1. **Strict Invariants Enforced by `reissueQuarantinedBatch`**:
   * **Old Batch Quarantine Verification**: The old batch must exist (`batches[oldBatchId].registeredAtBlock != 0`) and must be currently quarantined by the emergency invalidation cordon (`batches[oldBatchId].registeredAtBlock >= registrarInvalidFromBlock[batches[oldBatchId].issuer]` with `registrarInvalidFromBlock[batches[oldBatchId].issuer] != 0`). Governance cannot supersede a batch that was never quarantined.
   * **Batch Revocation Protection (AUDIT-17)**: The old batch must NOT be revoked:
     ```solidity
     require(!batches[oldBatchId].isRevoked, "Cannot supersede revoked batch");
     ```
     A batch that was revoked cannot be superseded or resurrected.
   * **Strict One-Generation Supersession Invariant**:
     ```solidity
     require(predecessorBatches[oldBatchId] == bytes32(0), "Cannot supersede a reissued batch: max 1 generation");
     require(supersededBatches[oldBatchId] == bytes32(0), "Old batch already superseded");
     require(predecessorBatches[newBatchId] == bytes32(0), "New batch already linked");
     require(supersededBatches[newBatchId] == bytes32(0), "New batch already superseded");
     require(newBatchId != oldBatchId, "Cannot supersede self");
     ```
   * **New Batch Uniqueness**: The new batch ID must be completely unused:
     ```solidity
     require(batches[newBatchId].registeredAtBlock == 0, "New batch ID already exists");
     ```
   * **Replacement Issuer Authorization**: The replacement issuer must be an active, authorized registrar at the time of execution: `isAuthorizedRegistrar[newIssuer] == true`.
   * **Merkle Root & Count Preservation**: To keep existing printed QR codes valid, `reissueQuarantinedBatch` strictly enforces:
     ```solidity
     require(merkleRoot == batches[oldBatchId].merkleRoot, "Root mismatch: QR invalidation forbidden");
     require(credentialCount == batches[oldBatchId].credentialCount, "Count mismatch");
     ```
   * **EIP-712 Replay-Protected Structured Signature (AUDIT-16)**:
     The transaction is submitted by governance (`CONTRACT_ADMIN_ROLE`). The signature payload is an EIP-712 typed signature signed by `newIssuer`:
     * Domain Separator:
       ```solidity
       keccak256(abi.encode(
           keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
           keccak256(bytes("AcademicCertificateRegistry")),
           keccak256(bytes("1")),
           block.chainid,
           address(this)
       ))
       ```
     * TypeHash:
       ```solidity
       bytes32 public constant REISSUE_TYPEHASH = keccak256(
           "ReissueQuarantinedBatch(bytes32 oldBatchId,bytes32 newBatchId,bytes32 merkleRoot,uint32 credentialCount,uint256 nonce)"
       );
       ```
     * Digest & Nonce Consumption:
       ```solidity
       require(nonce == registrarNonces[newIssuer]++, "Invalid nonce");
       bytes32 structHash = keccak256(abi.encode(REISSUE_TYPEHASH, oldBatchId, newBatchId, merkleRoot, credentialCount, nonce));
       bytes32 digest = _hashTypedDataV4(structHash);
       address recoveredSigner = ECDSA.recover(digest, newRegistrarSignature);
       require(recoveredSigner == newIssuer, "Invalid new registrar signature");
       ```
   * **Bidirectional Lineage Mapping**:
     `supersededBatches[oldBatchId] = newBatchId;`
     `predecessorBatches[newBatchId] = oldBatchId;`
2. **If Credentials Must Change (Content Correction)**:
   * If a batch was quarantined because student claims were corrupted or forged, the new batch will have a *different* Merkle root.
   * In this case, `reissueQuarantinedBatch` must NOT be used. Governance calls `revokeBatch(oldBatchId)` and issues a brand-new batch under `registerBatch`.
   * **Physical Re-Stamping Requirement**: All affected students must be issued replacement diplomas or re-stamped with newly generated QR codes. The old QR codes will permanently fail verification.

---

### 4. Canonical Verifier Flow (Authoritative Sequence)

The client verifier evaluates the credential in one authoritative sequence, preserving the original `batchId` throughout:

#### Step 1: Local Cryptographic Pre-Checks
1. **Input Range & Boundary Guards**:
   * Assert $1 \le cnt \le 10{,}000$ and $0 \le idx < cnt$. If violated $\rightarrow$ `MALFORMED_PAYLOAD_INDEX_OUT_OF_BOUNDS`.
2. **Exact Proof Length Verification**:
   * Calculate `expectedLength = getExpectedProofLength(idx, cnt)`.
   * Assert `proof.length === expectedLength`. If violated $\rightarrow$ `MALFORMED_PAYLOAD_PROOF_LENGTH_MISMATCH`.
3. **Local Leaf & Root Recalculation**:
   * Canonicalize claims: $M = \text{JCS}(\text{claims})$.
   * Compute leaf: $H = \text{SHA-256}(0\text{x}00 \mathbin{\Vert} M)$.
   * Recompute root $R$ by climbing tree with sibling hashes using deterministic recursive orientation.

#### Step 2: Online Ledger Query (`eth_call`)
The verifier calls `getBatch(batchId)` and evaluates status in strict precedence:

1. **Existence Check**:
   * If `batch.registeredAtBlock == 0` $\rightarrow$ Return `BATCH_NOT_FOUND`.
2. **Merkle Root Validation**:
   * If `batch.merkleRoot != R` $\rightarrow$ Return `INVALID_PROOF` (cryptographic proof mismatch).
3. **Batch Revocation Check**:
   * If `batch.isRevoked == true` $\rightarrow$ Return `BATCH_REVOKED`.
4. **Lineage & Supersession Resolution**:
   * Query `newBatchId = getSupersededBatchId(batchId)`.
   * If `newBatchId != bytes32(0)`:
     * Query `newBatch = getBatch(newBatchId)`.
     * Verify `newBatch.registeredAtBlock != 0`, `newBatch.merkleRoot == R`, and `newBatch.credentialCount == cnt`.
     * If `newBatch.isRevoked == true` $\rightarrow$ Return `BATCH_REVOKED`.
     * Check individual revocation across both batches:
       If `isCertificateRevoked(batchId, H) || isCertificateRevoked(newBatchId, H)` $\rightarrow$ Return `INDIVIDUALLY_REVOKED`.
     * Set `effectiveBatch = newBatch`.
   * Else:
     * Check individual revocation:
       If `isCertificateRevoked(batchId, H)` $\rightarrow$ Return `INDIVIDUALLY_REVOKED`.
     * Set `effectiveBatch = batch`.
5. **Emergency Invalidation & Quarantine Cordon**:
   * Query `invalidationBlock = getRegistrarInvalidationBlock(effectiveBatch.issuer)`.
   * If `invalidationBlock > 0 && effectiveBatch.registeredAtBlock >= invalidationBlock`:
     Return `UNAUTHORIZED_ISSUER (QUARANTINED_COMPROMISED_KEY)`.
6. **Registrar Authorization Status**:
   * If `isRegistrarAuthorized(effectiveBatch.issuer) == true`:
     Return `ACTIVE (Current Authorization)`.
   * Else:
     * Query `deauthBlock = getRegistrarDeauthorizationBlock(effectiveBatch.issuer)`.
     * If `deauthBlock > 0 && effectiveBatch.registeredAtBlock < deauthBlock`:
       Return `ACTIVE (Historically Validated)`.
     * Else:
       Return `UNAUTHORIZED_ISSUER (Post-Deauthorization Commit)`.

#### Step 3: Authenticated Display & Manual Physical Cross-Check
* When Dimension 1 is `VALID` and Dimension 2 is `ACTIVE`:
  * Render authentic student claims in large typography (`Student Name`, `Registration Number`, `Degree`, `Graduation Year`, `CGPA`).
  * Evaluator performs manual visual comparison against physical paper diploma, setting Dimension 3 to `MATCHED` or `MISMATCH`.

---

```mermaid
flowchart TD
    A["Scan QR Code / Ingest URL Fragment"] --> B["Validate Allowlisted chainId & registryAddress"]
    B -->|Untrusted Network / Registry| E0["UI Banner: Untrusted Contract / Chain ID"]
    B --> C["Decompress RFC 1950 zlib-DEFLATE Stream"]
    C -->|Decompression Error / Bomb| E1["UI Banner: Malformed QR Payload"]
    C --> D["Decode Deterministic CBOR (RFC 8949) Envelope"]
    
    D --> D1["Input Boundary Guard Checks (0 <= idx < cnt <= 10000)"]
    D1 -->|Invalid Index or Size| E2["UI Banner: Malformed Payload Index/Size"]
    D1 --> F["Step 1: Local Cryptographic Verification"]
    
    F --> F1["Serialize Claims via RFC 8785 JCS"]
    F1 --> F2["Compute Leaf: SHA-256(0x00 || JCS)"]
    F2 --> F3["Derive Sibling Orientations & Recompute Root"]
    
    F3 --> G{"Root Matches Expected?"}
    G -->|No| H1["Dimension 1: INVALID_PROOF"]
    G -->|Yes| H2["Dimension 1: VALID"]
    
    H2 --> I["Step 2: Read-Only eth_call to RPC Gateway"]
    I -->|Network Timeout / 502| E3["UI Banner: RPC Gateway Unavailable"]
    I --> J{"1. getBatch(batchId).registeredAtBlock == 0?"}
    
    J -->|Yes| R0["Dimension 2: BATCH_NOT_FOUND"]
    J -->|No| K1{"2. batch.merkleRoot != Computed Root?"}
    K1 -->|Yes| H1
    K1 -->|No| K2{"3. batch.isRevoked?"}
    K2 -->|Yes| R1["Dimension 2: BATCH_REVOKED"]
    
    K2 -->|No| K3{"4. Superseded (getSupersededBatchId != 0)?"}
    K3 -->|Yes| K3A["Follow pointer (depth <= 1) to newBatch & verify root/count"]
    K3A --> K3B{"newBatch.isRevoked?"}
    K3B -->|Yes| R1
    K3B -->|No| K4A{"isCertificateRevoked across old/new batch?"}
    K4A -->|Yes| R2["Dimension 2: INDIVIDUALLY_REVOKED"]
    K4A -->|No| K5["Set effectiveBatch = newBatch"]
    
    K3 -->|No| K4B{"isCertificateRevoked(batchId, leafHash)?"}
    K4B -->|Yes| R2
    K4B -->|No| K6["Set effectiveBatch = batch"]
    
    K5 --> K7{"5. effectiveBatch in Quarantine Cordon?"}
    K6 --> K7
    K7 -->|Yes| R3["Dimension 2: UNAUTHORIZED_ISSUER (QUARANTINED)"]
    
    K7 -->|No| K8{"6. isRegistrarAuthorized(effectiveBatch.issuer)?"}
    K8 -->|Yes| R4["Dimension 2: ACTIVE (Current Authorization)"]
    K8 -->|No| K9{"effectiveBatch.registeredAtBlock < deauthorizedBlock?"}
    K9 -->|Yes| R5["Dimension 2: ACTIVE (Historically Validated)"]
    K9 -->|No| R6["Dimension 2: UNAUTHORIZED_ISSUER (Post-Deauthorization Commit)"]
    
    R4 --> L["Step 3: Render Authenticated Claims on Screen"]
    R5 --> L
    L --> M["Dimension 3: Physical Inspection (PENDING)"]
    M --> N{"Evaluator Manually Cross-Examines Paper Diploma"}
    N -->|Text Matches On-Screen Claims| P1["Dimension 3: MATCHED (Verified)"]
    N -->|Discrepancy in Name / CGPA / Degree| P2["Dimension 3: MISMATCH (Tampered Document)"]
```

---

## Infrastructure & Verifier Privacy Protection

1. **RPC Reverse Proxy Gateway**:
   * Evaluator browsers connect via HTTPS to a hardened reverse proxy (Envoy / NGINX) fronting the Besu node RPC port (8545).
   * **CORS**: Enforces `Access-Control-Allow-Origin: *` and `Access-Control-Allow-Methods: POST, OPTIONS`.
   * **Method Whitelist**: Strictly permits `eth_call`, `eth_chainId`, and `eth_blockNumber`. All state-mutating methods (`eth_sendRawTransaction`, admin endpoints) return HTTP 403 Forbidden.
2. **Reverse Proxy Hardening**:
   * The reverse proxy enforces `access_log off;` on the `/rpc` location block to minimize application-level IP and query logging.

---

## Alternatives Considered

| Alternative | Technical Evaluation & Scope Boundaries |
| :--- | :--- |
| **W3C Verifiable Credentials & Decentralized Identifiers (DIDs)** | *Rejected for this phase*: W3C VC frameworks offer comprehensive capabilities including multi-issuer identity graphs, decentralized identifier resolution, and zero-knowledge selective disclosure. However, supporting full W3C VC verification introduces client library complexity, external resolver dependencies, and schema processing overhead. The lightweight RFC 6962 / RFC 8785 Merkle scheme was selected because it delivers instant, self-contained client execution tailored to uniVeri's graduation verification requirements, without claiming full W3C feature parity. |
| **On-Chain Individual Credential Registration (Architecture A)** | *Rejected*: Storing individual certificates on-chain incurs an estimated ~180k–218k gas per graduate ($~1.8M gas for 10,000 students under standard EIP-2929 gas schedules), causing network congestion and violating off-chain data minimization principles. |
| **Keccak256 Native Trees instead of SHA-256** | *Rejected*: While Keccak256 is EVM native (30 gas vs 60 gas for SHA-256 precompile), batch root submission is executed only once per cohort, making the gas difference negligible. SHA-256 enables standard RFC 6962 compliance and utilizes browser-native Web Crypto API (`crypto.subtle.digest`) for zero-dependency client execution. |
| **Automated In-Browser OCR (Tesseract.js / WASM)** | *Rejected by author*: Adds 25MB+ WASM download overhead, high client memory pressure, and high error rates on diploma calligraphy, seals, and guilloche security patterns. Human visual inspection of authenticated claims is direct and eliminates false-tampering flags, though human review remains subject to fatigue or oversight. |
| **Cryptographic Accumulators / Sparse Merkle Trees for Revocation** | *Rejected*: Requires generating and verifying dynamic cryptographic exclusion proofs (estimated ~150k–300k gas) or heavy client witness updates. Batch-scoped leaf mapping (`isCertificateRevoked`) delivers instant $O(1)$ zero-gas verification and costs an estimated ~22k gas on rare revocation events. |

---

## Risks & Mitigations

| Risk / Failure Mode | Severity | Impact | Mitigation Strategy |
| :--- | :--- | :--- | :--- |
| **Physical Diploma Wear, Creases & Stains** | Medium | QR code read failure on mobile cameras. | 1. Use QR Error Correction Level M (15% recovery) or Q (25% recovery).<br>2. Standardize diploma print size to at least $4.4 \times 4.4\text{ cm}$ ($N=1{,}000$) or $4.9 \times 4.9\text{ cm}$ ($N=10{,}000$) total footprint including 4-module quiet zone.<br>3. Verifier web portal provides manual paste/file-drop fallback for digital credential bundles. |
| **Human Inspection Fatigue & Oversight** | Medium | Evaluator may overlook minor differences between parchment and authenticated screen claims. | 1. Verification UI renders claims in large, high-contrast typography.<br>2. Interactive confirmation checklist forces evaluator to explicitly click each matched field (Name, RegNo, Degree, CGPA). |
| **RPC Gateway Outage or Denial-of-Service** | High | Evaluators cannot complete on-chain status verification. | 1. Client web portal maintains a failover list of independent consortium read RPC gateways.<br>2. Reverse proxy aggressively caches immutable `getBatch` responses by `batchId`. |
| **Registrar Private Key Compromise** | Critical | Attacker could publish unauthorized graduation batches. | 1. Institutional keys held in cloud KMS / HSM.<br>2. Governance multi-sig invokes `emergencyInvalidateRegistrarBatches` with retroactive `invalidFromBlock`, establishing a quarantine boundary for audit and re-issuance. |
| **Decompression Bomb or Malformed QR Payload** | Medium | Browser memory exhaustion or crash. | 1. Verifier enforces strict 4KB maximum decompressed buffer size limit.<br>2. Rejects trailing unparsed bytes after CBOR decoding.<br>3. Bounds proof length to exact `getExpectedProofLength(idx, cnt)` ($\le 32$ hashes) and validates index boundaries. |
| **Client-Side Runtime Divergence in JCS Serialization** | High | Different browsers produce differing leaf hashes for identical credentials. | 1. Authoritative JSON Schema enforces strict property names, casing, and fixed-decimal string format for CGPA.<br>2. Automated cross-browser end-to-end integration test suite verifies JCS output across V8, WebKit, and Gecko. |

---

## Implementation Test & Verification Requirements

The implementation must include explicit automated test suites validating these conditions before release:

1. **RFC 6962 Tree Size & Boundary Suite**:
   * Verify identical Merkle roots generated by issuance tools and browser verifiers across exact cohort sizes:
     $N \in \{1, 2, 3, 5, 7, 8, 16, 100, 1000\}$.
   * **All-Leaf Proof Length Verification**: For every leaf $i \in [0, N-1]$ across tested tree sizes, assert that `proof.length === getExpectedProofLength(i, N)`.
   * Explicitly assert proof length edge cases:
     * $N=1, i=0 \implies 0$ (singleton tree zero-length proof).
     * $N=3, i=2 \implies 1$.
     * $N=5, i=4 \implies 1$.
     * $N=1000, i=999 \implies 8$.
2. **Payload Input Boundary & Malformed Index Guards**:
   * Assert immediate rejection with `MALFORMED_PAYLOAD_INDEX_OUT_OF_BOUNDS` when:
     * `idx = cnt` (off-by-one boundary)
     * `idx = cnt + 1` (out of range)
     * `idx = -1` (negative index)
     * `cnt = 0` (empty cohort)
     * `cnt = 10001` (exceeds maximum supported cohort size)
     * `idx = 1.5` or non-integer representation
3. **Negative Cryptographic Mutation Suite**:
   * Assert verification fails (`INVALID_PROOF`) when any single character of student claims is mutated (e.g., CGPA `"8.85"` $\rightarrow$ `"8.86"`).
   * Assert verification fails when any bit in any sibling hash is flipped.
4. **Cross-Batch Revocation Authorization**:
   * Assert registrar $A$ cannot invoke `revokeCertificate` or `revokeBatch` on batches committed by registrar $B$.
   * Assert `isCertificateRevoked(batchId, leafHash)` returns `true` only for the targeted leaf and does not affect other certificates in the batch.
5. **Emergency Compromised-Key Quarantine, Re-issuance & Revocation Continuity (AUDIT-11 & AUDIT-16 & AUDIT-17)**:
   * **Setup**: Commit Batch 1 at Block 100, Batch 2 at Block 200 under Registrar $A$.
   * **Individual Revocation**: Revoke Leaf $X$ in Batch 2 via `revokeCertificate(Batch2, LeafX)`.
   * **Quarantine**: Invoke `emergencyInvalidateRegistrarBatches(A, 150, "Key compromise")`.
   * Assert Batch 1 remains `ACTIVE`, while Batch 2 evaluates to `UNAUTHORIZED_ISSUER (QUARANTINED)`.
   * **Batch Revocation Protection Test**: If Batch 2 is revoked via `revokeBatch`, assert `reissueQuarantinedBatch` reverts with `"Cannot supersede revoked batch"`.
   * **Re-issuance Invariants**:
     * Assert `reissueQuarantinedBatch` reverts if caller is not governance.
     * Assert reverts if `newBatchId` already exists.
     * Assert reverts if `oldBatchId` was not quarantined.
     * Assert reverts if `newIssuer` signature is invalid, nonce is reused, or chain ID diverges.
     * Assert reverts if `newBatch.merkleRoot != oldBatch.merkleRoot`.
     * Assert reverts if attempting to supersede a re-issued batch (one-generation invariant).
   * **Revocation Continuity Test**:
     * Execute valid `reissueQuarantinedBatch` from Batch 2 to Batch 3.
     * Query Batch 2: Verifier follows pointer (depth $\le 1$) to Batch 3 and evaluates status.
     * Assert Leaf $X$ evaluates to `INDIVIDUALLY_REVOKED` when queried under Batch 2 or Batch 3.
   * **Chained Redirection Rejection**: Assert verifier rejects chained supersessions ($> 1$) with `SUPERSEDED_REDIRECT_DEPTH_EXCEEDED`.
6. **De-Authorization Boundary & Historical Validity Suite (AUDIT-18)**:
   * Commit Batch 1 at Block 100 under Registrar $A$.
   * At Block 200, execute `setRegistrarAuthorization(A, false)` (setting `deauthorizedAtBlock = 201`).
   * **Pre-Boundary Commit**: Assert Batch 1 evaluates to `ACTIVE (HISTORICALLY_VALID)`.
   * **Same-Block Execution**:
     * Transaction ordering test: Within Block 200, if `registerBatch` executes before `setRegistrarAuthorization`, it succeeds at commit time and is historically valid.
     * If `registerBatch` executes after `setRegistrarAuthorization` within Block 200, assert transaction reverts with `"Caller is not an authorized registrar"`.
   * **Post-Boundary Commit**: At Block 201+, assert `registerBatch` reverts at commit time.
   * **Missing Batch Classification**: Assert query for non-existent batch ID returns `BATCH_NOT_FOUND` (and never `INVALID_PROOF`).
7. **Payload Interoperability & Decompression Guard Suite**:
   * Test round-trip CBOR+DEFLATE encoding between Node.js issuance tool and browser `DecompressionStream`.
   * Assert rejection of payloads exceeding 4,096 decompressed bytes.
   * Assert rejection of payloads containing unparsed trailing bytes.
8. **Network Parameter Allowlist Enforcement**:
   * Assert rejection when `chainId` or `registryAddress` in QR payload does not match trusted configuration.
9. **Cross-Browser Canonicalization Compatibility**:
   * Execute automated headless tests verifying byte-identical RFC 8785 JCS outputs across Chromium (V8), Firefox (Gecko), and WebKit for SRMIST 10-point CGPA strings.

---

*Drafted and Resolved with EGM*
