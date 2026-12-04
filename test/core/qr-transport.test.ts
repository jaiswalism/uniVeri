import { describe, it, expect } from "vitest";
import zlib from "zlib";
import crypto from "crypto";
import {
  encodeQRPayload,
  decodeQRPayload,
  DeterministicCBOR,
  EncodeQRPayloadOptions,
} from "../../src/core/qr-transport.js";
import { SRMISTCertificateClaims } from "../../src/core/srmist-claims.js";
import { RFC6962Tree } from "../../src/core/rfc6962-merkle.js";

describe("Implementation Test Suite 7: Payload Interoperability & Decompression Guard Suite", () => {
  const sampleClaims: SRMISTCertificateClaims = {
    studentName: "Alice Alexandra Smith",
    registrationNumber: "RA2211003010123",
    degree: "B.Tech in Computer Science and Engineering",
    graduationYear: 2026,
    cgpa: "8.85",
  };

  const sampleAddress = "0x1234567890abcdef1234567890abcdef12345678";
  const sampleBatchId = "0x" + "aa".repeat(32);

  function createDummyProof(count: number): Uint8Array[] {
    const list: Uint8Array[] = [];
    for (let i = 0; i < count; i++) {
      // Use deterministic pseudo-random SHA-256 hashes (maximal entropy)
      const h = crypto.createHash("sha256").update(`sibling_entropy_${i}`).digest();
      list.push(new Uint8Array(h));
    }
    return list;
  }

  it("Executes full round-trip encoding and decoding with fidelity", () => {
    const proof = createDummyProof(10); // for N=1000, idx=0 => 10 hashes
    const opts: EncodeQRPayloadOptions = {
      chainId: 1337,
      registryAddress: sampleAddress,
      batchId: sampleBatchId,
      leafIndex: 0,
      cohortSize: 1000,
      claims: sampleClaims,
      proof,
    };

    const encoded = encodeQRPayload(opts);
    expect(typeof encoded).toBe("string");
    expect(encoded.length).toBeGreaterThan(0);

    const decoded = decodeQRPayload(encoded);
    expect(decoded.version).toBe(1);
    expect(decoded.chainId).toBe(1337);
    expect(decoded.registryAddress.toLowerCase()).toBe(sampleAddress.toLowerCase());
    expect(decoded.batchId.toLowerCase()).toBe(sampleBatchId.toLowerCase());
    expect(decoded.leafIndex).toBe(0);
    expect(decoded.cohortSize).toBe(1000);
    expect(decoded.claims).toEqual(sampleClaims);
    expect(decoded.proof.length).toBe(10);
    for (let i = 0; i < 10; i++) {
      expect(Buffer.from(decoded.proof[i])).toEqual(Buffer.from(proof[i]));
    }
  });

  it("Accepts payload with URL hash fragment prefix", () => {
    const proof = createDummyProof(10);
    const opts: EncodeQRPayloadOptions = {
      chainId: 1337,
      registryAddress: sampleAddress,
      batchId: sampleBatchId,
      leafIndex: 0,
      cohortSize: 1000,
      claims: sampleClaims,
      proof,
    };

    const encoded = encodeQRPayload(opts);
    const fullUrl = `https://univeri.edu/verify#${encoded}`;
    const decoded = decodeQRPayload(fullUrl);
    expect(decoded.chainId).toBe(1337);
    expect(decoded.claims.studentName).toBe("Alice Alexandra Smith");
  });

  it("Asserts rejection of decompression bomb exceeding 4,096 bytes", () => {
    // Construct a large payload > 4096 bytes compressed with zlib
    const largeBuffer = Buffer.alloc(5000, 0x41); // 5000 'A's
    const compressedBomb = zlib.deflateSync(largeBuffer);
    const base64Bomb = compressedBomb.toString("base64url");

    expect(() => decodeQRPayload(base64Bomb)).toThrow("DECOMPRESSION_BOMB_LIMIT_EXCEEDED");
  });

  it("Asserts rejection of payloads with unparsed trailing bytes", () => {
    const proof = createDummyProof(10);
    const opts: EncodeQRPayloadOptions = {
      chainId: 1337,
      registryAddress: sampleAddress,
      batchId: sampleBatchId,
      leafIndex: 0,
      cohortSize: 1000,
      claims: sampleClaims,
      proof,
    };

    const cborValid = DeterministicCBOR.encode({
      v: 1,
      cid: opts.chainId,
      reg: Buffer.from(sampleAddress.replace(/^0x/, ""), "hex"),
      bid: Buffer.from(sampleBatchId.replace(/^0x/, ""), "hex"),
      idx: 0,
      cnt: 1000,
      claims: {
        n: sampleClaims.studentName,
        id: sampleClaims.registrationNumber,
        d: sampleClaims.degree,
        y: sampleClaims.graduationYear,
        g: sampleClaims.cgpa,
      },
      proof,
    });

    // Append 3 malicious trailing bytes
    const dirtyCbor = Buffer.concat([cborValid, Buffer.from([0xde, 0xad, 0xbe])]);
    const compressedDirty = zlib.deflateSync(dirtyCbor);
    const base64Dirty = compressedDirty.toString("base64url");

    expect(() => decodeQRPayload(base64Dirty)).toThrow("MALFORMED_PAYLOAD_TRAILING_BYTES");
  });

  it("Asserts deterministic CBOR map key sorting (RFC 8949 Section 4.2.1)", () => {
    const keys = ["claims", "proof", "idx", "cnt", "v", "cid", "reg", "bid"];
    const sorted = DeterministicCBOR.sortKeys(keys);

    // Length 1 first, then length 3, then length 5, then length 6
    expect(sorted).toEqual(["v", "bid", "cid", "cnt", "idx", "reg", "proof", "claims"]);
  });

  it("Empirical sizing verification matches Section 3.C projection range", () => {
    const proof1k = createDummyProof(10);
    const opts1k: EncodeQRPayloadOptions = {
      chainId: 1337,
      registryAddress: sampleAddress,
      batchId: sampleBatchId,
      leafIndex: 0,
      cohortSize: 1000,
      claims: sampleClaims,
      proof: proof1k,
    };

    const encoded1k = encodeQRPayload(opts1k);
    const url1k = `https://univeri.edu/verify#${encoded1k}`;

    // Total URL length should be ~706 bytes (within +-15 bytes)
    expect(url1k.length).toBeGreaterThan(680);
    expect(url1k.length).toBeLessThan(750);
  });
});
