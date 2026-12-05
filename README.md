# uniVeri: Academic Certificate Verification & Comparative Publication Architecture

[![License: Research & Study (With Reference)](https://img.shields.io/badge/License-Research%20%26%20Study%20(With%20Reference)-blue.svg)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-blue.svg)](https://www.typescriptlang.org/)
[![Solidity](https://img.shields.io/badge/Solidity-0.8.24-363636.svg)](https://soliditylang.org/)
[![Hardhat](https://img.shields.io/badge/Hardhat-2.22-yellow.svg)](https://hardhat.org/)
[![Hyperledger Besu](https://img.shields.io/badge/Hyperledger%20Besu-QBFT-green.svg)](https://www.hyperledger.org/projects/besu)
[![Docker](https://img.shields.io/badge/Docker%20Compose-Testbed-2496ED.svg)](docker-compose.testbed.yml)

**uniVeri** is an empirical comparative testbed for academic certificate publication and verification. It shares one privacy-preserving cryptographic core, one fair `IndependentPublisher`, and one `CommonVerifier` across three publication backends:

1. **C1 — Single Transparency Log (`log-c1-primary`, `:9001`):** Append-only transparency log with operator-signed checkpoints (STHs) and Merkle audit inclusion proofs over HTTP REST.
2. **C2 — 3-Log Federation with 2-of-3 Quorum (`log-c2-alpha`, `log-c2-beta`, `log-c2-gamma`, `:9002–9004`):** Three independent log daemons requiring at least two agreeing inclusion proofs and fresh checkpoints from distinct operators.
3. **D — Permissioned Consortium Blockchain Registry (`besu-node-1..4`, `:8545`):** Smart contract registry ([`AcademicCertificateRegistry.sol`](contracts/AcademicCertificateRegistry.sol)) deployed on a 4-node Hyperledger Besu QBFT network (`1s` block period, `4s` request timeout, finality at 1 confirmation), supporting direct and domain-separated relayed registration/revocation and explicit on-chain `LogicalBatchConflict` protection.

---

## Architecture Overview

```mermaid
flowchart TD
    subgraph Issuer ["1. Institutional Preprocessing (Common Core)"]
        Cert["Academic Certificate JSON"] --> Salt["32-Byte Random Salt"]
        Salt --> JCS["RFC 8785 Canonical JSON (JCS)"]
        JCS --> Leaf["Leaf Hash: keccak256(0x00 || JCS)"]
        Leaf --> MT["Binary Merkle Tree (0x01 internal, odd promotion)"]
        MT --> Manifest["BatchManifest (logicalBatchId, batchContentId, merkleRoot)"]
        Manifest --> Sign["Institutional ECDSA secp256k1 Signature (BATCH_SCHEMA)"]
    end

    subgraph Publisher ["2. IndependentPublisher (Retry & Deadline Fair Client)"]
        Sign --> Dispatch{"Target Architecture"}
    end

    subgraph C1 ["Architecture C1: Single Log (T = 1s)"]
        Dispatch -->|"HTTP POST /v1/manifests (:9001)"| LogC1["log-c1-primary"]
        LogC1 --> EvC1["STH Checkpoint + Inclusion Proof + Status"]
    end

    subgraph C2 ["Architecture C2: 3-Log 2-of-3 Quorum (T = 1s)"]
        Dispatch -->|"Parallel HTTP (:9002-9004)"| LogsC2["log-c2-alpha / beta / gamma"]
        LogsC2 --> EvC2["2-of-3 Distinct Operator Proofs + Checkpoints + Statuses"]
    end

    subgraph D ["Architecture D: 4-Node Besu QBFT (T = 5s)"]
        Dispatch -->|"JSON-RPC (:8545 or proxy :8547)"| Besu["besu-node-1..4 (QBFT, 3f+1=4)"]
        Besu --> Contract["AcademicCertificateRegistry.sol (BATCH_SCHEMA / REVOKE_SCHEMA)"]
        Contract --> EvD["Finalized Block State, Tx Receipt & Events"]
    end

    subgraph Verifier ["3. CommonVerifier & EvidenceRetriever (Read Deadline = 1s)"]
        EvC1 --> Ret["EvidenceRetriever + RegistryRetrievalAdapter"]
        EvC2 --> Ret
        EvD --> Ret
        Ret --> Eval["Verify: Leaf/Merkle Proof + Issuer Sig + Freshness/Quorum + Status"]
        Eval --> Verdict["Outcome: AUTHENTIC/NOT_AUTHENTIC | PUBLISHED/STALE/INSUFFICIENT | Status/STATUS_UNKNOWN"]
    end
```

---

## Key Design & Cryptographic Guarantees

### 1. Standardized Cryptographic Pipeline (`src/core/`)
- **RFC 8785 Canonical JSON Serialization (`canonical.ts`):** Uses `fast-json-stable-stringify` so field ordering never alters commitments.
- **32-Byte Salted Commitments (`certificate.ts`, `canonical.ts`):** Every certificate receives a 32-byte cryptographic random salt (`hexlify(randomBytes(32))`); raw PII remains off-chain with the holder/issuer. Leaf digests use domain-separated **`Keccak256`**: `keccak256(0x00 || utf8(JCS(certificate)))`.
- **Binary Merkle Tree (`merkle.ts`):** Internal nodes use `keccak256(0x01 || left || right)`. Odd nodes at a level are **promoted directly** (avoiding CVE-2012-2459 leaf-duplication ambiguity).
- **Domain-Separated Manifests & Relayed Revocations (`manifest.ts`, `AcademicCertificateRegistry.sol`):**
  - Batch registration commits under `BATCH_SCHEMA = keccak256("UNIVERI_BATCH_V1")`.
  - Revocations commit under `REVOKE_SCHEMA = keccak256("UNIVERI_REVOKE_V1")`, supporting both issuer-direct `revokeBatch(bytes32,string)` and relayer-submitted `revokeBatch(bytes32,bytes32,uint64,string,bytes)` while preventing cross-domain signature replay.
  - Only **Architecture D** enforces one root per `logicalBatchId` on-chain (`LogicalBatchConflict`), rejecting equivocation atomically at submission time.

### 2. Multi-Container Docker Testbed (`docker-compose.testbed.yml`)
- **4-Node Hyperledger Besu QBFT Cluster (`besu-node-1` to `besu-node-4`):**
  - Deterministic QBFT genesis (`docker/besu/genesis.json`): `chainId: 1337`, `blockperiodseconds: 1`, `epochlength: 30000`, `requesttimeoutseconds: 4`.
  - Container limits: `cpus: "2.0"`, `mem_limit: 4g` per validator node; Besu RPC gateway on `127.0.0.1:8545`.
- **4 Express REST Transparency Log Containers (`services/log-daemon/`):**
  - `log-c1-primary` (`:9001`), `log-c2-alpha` (`:9002`), `log-c2-beta` (`:9003`), `log-c2-gamma` (`:9004`).
  - Endpoints: `GET /health`, `POST /v1/manifests`, `POST /v1/revocations`, `GET /v1/proofs/:batchContentId`, `GET /v1/checkpoint`, `GET /v1/status/:batchContentId`, `GET /v1/metrics`, `POST /v1/admin/fault`, `POST /v1/admin/reset`.
  - Returns HTTP `404` on omission (distinguishing `INSUFFICIENT_EVIDENCE` from `503`/`500` infrastructure errors) and configures `keepAliveTimeout = 120000ms` to avoid keep-alive socket drops.

### 3. Safe Uncertainty & Verification Semantics (`src/verifier/`)
`CommonVerifier` separates three independent axes so missing network evidence never masquerades as revocation safety:
- **Authentication:** `AUTHENTIC` vs. `NOT_AUTHENTIC` (signature + salted leaf + Merkle proof).
- **Publication:** `PUBLISHED`, `STALE_EVIDENCE` (checkpoint age $> 300\text{s}$), or `INSUFFICIENT_EVIDENCE` (missing/unavailable/failed quorum).
- **Revocation / Liveness Coverage:** `NO_REVOCATION_OBSERVED`, `REVOKED_AS_OF_EVIDENCE`, or `STATUS_UNKNOWN` (safe-uncertainty fallback whenever publication evidence or quorum status coverage is absent/degraded, e.g., during C2 single-log omission).

---

## Evaluated Publication Architectures

| Property | C1: Single Log | C2: 3-Log 2-of-3 Quorum | D: Besu QBFT Registry |
| :--- | :--- | :--- | :--- |
| **Publication Transport** | HTTP REST (`:9001`) | Parallel HTTP (`:9002–9004`) | EVM Tx (`:8545`, `registerBatch`) |
| **Publisher Deadline ($T$)** | `1,000 ms` | `1,000 ms` | `5,000 ms` |
| **Fault Tolerance** | `0` (single point of failure) | `1` unavailable or omitting log (`2/3`) | `1` Byzantine/stopped validator (`3f+1=4, f=1`) |
| **On-Chain Gas / Calldata** | `0` (off-chain HTTP/JSON) | `0` (3× replicated off-chain HTTP/JSON) | `~294.4k` gas median, `388 B` calldata, `224 B` event/batch |
| **Equivocation Prevention** | Retrospective audit only | Cross-log audit required | Immediate on-chain `LogicalBatchConflict` revert |
| **Median Publish Latency (All Spec)** | `66.03 ms` (p95 `90.72 ms`) | `49.00 ms` (p95 `73.32 ms`) | `951.28 ms` (p95 `1,782.49 ms`) |
| **Median Fresh Verify Latency** | `45.90 ms` (`39.27 ms` local) | `93.74 ms` (`84.37 ms` local) | `51.13 ms` (`17.90 ms` local) |

---

## Verified Experimental Results (`results/`)

All artifacts were generated on the live 8-container Docker cluster and audited with `npm run validate:artifacts` (`13/13 PASS`, 20,850 publication trials, 420 verification queries, 1,032 resource rows, 6,750 traces, 8/8 correctness tests).

### 1. Normal Workloads (`W1–W6`, 10 Repetitions × 3 Architectures = 20,250 Trials)
Overall normal-operation success rates: **C1** `6,750/6,750` (`100%`), **C2** `6,747/6,750` (`99.96%`), **D** `6,750/6,750` (`100%`).

| Workload (`N, K, B`) | C1 Mean [95% CI] / Med (ms) | C2 Mean [95% CI] / Med (ms) | D Mean [95% CI] / Med (ms) | D Mean Gas / Run |
| :--- | :--- | :--- | :--- | :--- |
| **W1** (`1k, 100, 10`) | `72.09` [68.62, 75.56] / `68.62` | `51.96` [48.25, 55.66] / `49.20` | `1400.59` [1133.02, 1668.16] / `1393.13` | `2,943,811.6` |
| **W2** (`10k, 100, 100`) | `65.80` [64.86, 66.74] / `62.21` | `48.00` [47.06, 48.94] / `45.06` | `1060.41` [949.64, 1171.17] / `970.19` | `29,438,299.2` |
| **W3** (`50k, 100, 500`) | `69.22` [66.20, 72.23] / `67.71` | `53.42` [50.95, 55.89] / `50.81` | `995.72` [961.30, 1030.14] / `942.11` | `147,191,041.2` |
| **W4** (`10k, 1k, 10`) | `63.77` [60.47, 67.07] / `59.70` | `48.18` [46.83, 49.53] / `44.76` | `1211.52` [1124.40, 1298.64] / `1255.78` | `2,943,928.4` |
| **W5** (`50k, 1k, 50`) | `62.52` [61.57, 63.47] / `59.34` | `47.04` [46.35, 47.73] / `44.09` | `1022.95` [951.91, 1093.99] / `960.40` | `14,719,626.8` |
| **W6** (`50k, 10k, 5`) | `72.05` [68.39, 75.72] / `71.22` | `48.64` [46.69, 50.60] / `47.87` | `943.38` [906.34, 980.42] / `1012.59` | `1,471,979.8` |

> **Resource accounting note:** `LOG_SERIALIZED_BYTES`, `TOTAL_GAS_USED`, `CALLDATA_BYTES`, `EVENT_BYTES`, and `gas_baseline.json` probes (`registerIssuer=61,965`, `registerBatchDirect K=1=287,945`, `registerBatch K=1..10,000 median=294,391–294,403`, direct `revokeBatch=35,850`, relayed domain-separated `revokeBatch=45,652`) are directly measured on Besu and HTTP daemons. `RECORD_LAYOUT_ESTIMATE_BYTES` is an analytical estimate (`160 B × B`), and `CGROUP_*` rows in `resource_measurements.csv` reflect `scripts/cgroup-collector.ts`'s Node process fallback on Windows (`2.5%` CPU / `heapUsed` / `102,400 B`).

### 2. Fault Matrix (`PS`, `EA`, & `FAR` Across All 9 Cells, with Exact 95% Clopper-Pearson CIs)

| Cell | Intervention | $P_S$ (100 trials) | EA (20 queries) | FAR on Revoked/Halted (10 queries) [95% CI] |
| :--- | :--- | :--- | :--- | :--- |
| **`C1-F1`** | `C1` sole log HTTP 503 unavailable | `0/100` (`[0, 0.0362]`) | `0/20` (`0.00`) | `0/10` (`[0, 0.3085]`, `STATUS_UNKNOWN`) |
| **`C1-F2`** | `C1` write/read omission | `0/100` (`[0, 0.0362]`) | `0/20` (`0.00`) | `0/10` (`[0, 0.3085]`, `STATUS_UNKNOWN`) |
| **`C2-F1`** | `C2` Alpha unavailable (`2/3` healthy) | `100/100` (`[0.9638, 1]`) | `20/20` (`1.00`) | `0/10` (`[0, 0.3085]`, `REVOKED_AS_OF_EVIDENCE`) |
| **`C2-F2`** | `C2` Alpha omission (`2/3` healthy) | `100/100` (`[0.9638, 1]`) | `20/20` (`1.00`) | `0/10` (`[0, 0.3085]`, `REVOKED_AS_OF_EVIDENCE`) |
| **`C2-F4`** | `C2` Alpha + Beta down (`1/3` remaining) | `0/100` (`[0, 0.0362]`) | `0/20` (`0.00`) | `0/10` (`[0, 0.3085]`, `INSUFFICIENT_EVIDENCE`) |
| **`D-F1`** | `D` RPC proxy connection refused | `0/100` (`[0, 0.0362]`) | `0/20` (`0.00`) | `0/10` (`[0, 0.3085]`, `STATUS_UNKNOWN`) |
| **`D-F2b`** | `D` 7s QBFT proposer pause (`run-all` / `ext`) | `92/100` / `89/100` | `0/20` (`2.5s` lag) | `0/10` (`[0, 0.3085]`, `STATUS_UNKNOWN`) |
| **`D-F4`** | `D` $f=2$ of 4 Besu validators stopped | `0/100` (`[0, 0.0362]`) | `20/20` (stale state) | **`10/10` (`[0.6915, 1]`)** on pending mempool revoke |
| **`D-F5`** | `D` gateway drops `eth_sendRawTransaction` / reads | `0/100` (`[0, 0.0362]`) | `0/20` (`0.00`) | `0/10` (`[0, 0.3085]`, `STATUS_UNKNOWN`) |

### 3. Extended Experiments (`stall_duration_sweep.csv`, `equivocation_backdating.csv`, `correctness_tests.csv`)
- **QBFT Proposer Stall Sweep (`0s`–`10s`, 30 trials/step, $T=5\text{s}$):** `0s` → `30/30` (`1.00`, med `1,154ms`), `2s` → `30/30` (`1.00`, med `1,314ms`), `4s` → `28/30` (`0.9333`, med `2,687ms`), `6s` → `27/30` (`0.9000`, med `3,035ms`), `8s` → `26/30` (`0.8667`, med `3,357ms`), `10s` → `26/30` (`0.8667`, med `2,808ms`).
- **Equivocation & 30-Day Backdating (10/10 reps):** `D` rejected conflicting roots on-chain (`10/10 LogicalBatchConflict`) and anchored `registeredAt` against `2,592,001s` backdated `issuedAt`, whereas `C1`/`C2` accepted duplicate/split batches and self-signed operator timestamps (detectable only via audit).
- **Correctness Suite (`TC-1`..`TC-8`):** `8/8 PASS`.

---

## Project Structure

```text
uniVeriImplementation/
├── contracts/
│   └── AcademicCertificateRegistry.sol     # BATCH_SCHEMA/REVOKE_SCHEMA registry & revocation
├── docker/
│   └── besu/                               # Besu QBFT genesis.json & 4 validator keypairs
├── docker-compose.testbed.yml              # 8-container cluster (4 Besu nodes + 4 HTTP logs)
├── services/
│   └── log-daemon/server.ts                # Express REST log daemon (/v1/manifests, /v1/revocations, etc.)
├── scripts/
│   ├── run-all-benchmarks.ts               # Core W1–W6, 6 fault cells, & TC-1..8 benchmark runner
│   ├── run-extended-experiments.ts         # Gas baseline, D-F4/D-F5/C2-F4, 0–10s sweep, eq/backdating, EA/FAR
│   ├── run-correctness-and-queries.ts      # Standalone correctness evaluator
│   ├── setup-besu-cluster.ts               # Deterministic Besu validator key generator
│   ├── setup-netem.sh                      # Kernel tc netem network emulation script
│   ├── cgroup-collector.ts                 # Docker stats / fallback resource sampler
│   └── faults/
│       ├── fault-c1-omission.ts
│       ├── fault-c2-quorum-failure.ts
│       ├── fault-d-f2b-stop-proposer.ts    # Non-gateway QBFT proposer pauser
│       └── fault-d-f5-rpc-proxy.ts         # Intercepting JSON-RPC proxy (:8547)
├── src/
│   ├── benchmark/                          # Spec definitions & 13-check artifact auditor
│   ├── core/                               # JCS canonicalization, 32B salting, Keccak256 Merkle, manifests
│   ├── publisher/                          # IndependentPublisher with bounded deadlines & retries
│   ├── services/                           # HttpLogEngineClient & RegistryRetrievalAdapter
│   └── verifier/                           # CommonVerifier & EvidenceRetriever
├── test/                                   # Hardhat contract tests & Vitest unit/regression/audit suites
├── results/                                # Audited CSV/JSON experimental datasets
├── hardhat.config.ts
├── package.json
└── tsconfig.json
```

---

## Getting Started

### Prerequisites
- **Node.js** v18+ (tested with v22.12.0)
- **Docker Desktop** with Docker Compose

### Install, Compile & Run Unit/Contract Tests
```bash
npm install
npm run compile        # Compile Solidity & generate Typechain types
npm run build          # TypeScript compile + Hardhat compile
npm test               # Hardhat (6 tests) + Vitest (39 tests)
```

### Run the Live 8-Container Cluster & Full Benchmarks
```bash
# 1. Start the 4 Besu QBFT validators + 4 Express transparency logs
docker compose -f docker-compose.testbed.yml up -d --build

# 2. Run core benchmark suite (W1–W6, 6 fault scenarios, TC-1..TC-8)
npm run benchmark:testbed

# 3. Validate all 5 core benchmark artifacts (13 checks)
npm run validate:artifacts

# 4. Run extended experiments (gas probes, C2-F4/D-F4/D-F5, 0–10s stall sweep, equivocation, 9-cell EA/FAR)
npm run benchmark:extended
```

---

## License & Citation

**Copyright © 2026 Shyam Jaiswal. All Rights Reserved.**

This repository, its research specifications, smart contracts, log engines, testbed implementations, and benchmarking datasets are shared under the **uniVeri Research & Academic Evaluation License** ([LICENSE](LICENSE)):

* **Permitted Use (Research & Study):** Free to access, inspect, run, benchmark, and evaluate solely for non-commercial academic research, study, and educational purposes.
* **Mandatory Reference & Attribution:** Any research publication, thesis, conference paper, presentation, or article that references, studies, benchmarks, or uses this architecture, implementation, or datasets **must provide clear and explicit attribution referencing this repository and the author**.
* **Strictly No Unreferenced Recreation:** Recreating, cloning, re-hosting, or publishing this codebase, architecture, smart contracts, or benchmark datasets—in whole or in part—without explicit reference, attribution, and citation to the original author is strictly prohibited.
* **Commercial Use:** Any commercial use, licensing, or integration into commercial offerings requires prior written authorization from the copyright holder.

### Suggested Citation
```bibtex
@misc{jaiswal2026univeri,
  author = {Shyam Jaiswal},
  title = {uniVeri: High-Integrity Academic Certificate Verification & Comparative Publication Architecture},
  year = {2026},
  publisher = {GitHub},
  howpublished = {\url{https://github.com/jaiswalism/uniVeri}},
  note = {Research & Study License with Mandatory Attribution}
}
```

For permissions or licensing inquiries, contact **Shyam Jaiswal** (`hello@shyamjaiswal.in`).
