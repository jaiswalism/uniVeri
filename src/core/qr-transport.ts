import { deflate, inflate } from "pako";
import { CompactQRClaims, claimsToCompact, compactToClaims, SRMISTCertificateClaims } from "./srmist-claims";
import { getExpectedProofLength } from "./rfc6962-merkle";

export interface DecodedQRPayload {
  version: number;
  chainId: number;
  registryAddress: string; // 0x... hex string (20 bytes)
  batchId: string;         // 0x... hex string (32 bytes)
  leafIndex: number;
  cohortSize: number;
  claims: SRMISTCertificateClaims;
  compactClaims: CompactQRClaims;
  proof: Uint8Array[];     // 32-byte sibling hashes
}

export interface EncodeQRPayloadOptions {
  version?: number;
  chainId: number;
  registryAddress: string;
  batchId: string;
  leafIndex: number;
  cohortSize: number;
  claims: SRMISTCertificateClaims;
  proof: Uint8Array[];
}

const MAX_DECOMPRESSED_BYTES = 4096; // Strict 4KB decompression bomb limit

/**
 * Deterministic CBOR Serializer adhering strictly to RFC 8949 Section 4.2.1
 */
export class DeterministicCBOR {
  private static encodeInt(val: number): Buffer {
    if (val < 0) {
      throw new Error("Negative integers not supported in QR envelope");
    }
    if (val < 24) {
      return Buffer.from([val]);
    } else if (val <= 0xff) {
      return Buffer.from([24, val]);
    } else if (val <= 0xffff) {
      const buf = Buffer.alloc(3);
      buf[0] = 25;
      buf.writeUInt16BE(val, 1);
      return buf;
    } else if (val <= 0xffffffff) {
      const buf = Buffer.alloc(5);
      buf[0] = 26;
      buf.writeUInt32BE(val, 1);
      return buf;
    } else {
      throw new Error("64-bit integers not supported in QR envelope");
    }
  }

  private static encodeText(str: string): Buffer {
    const utf8 = Buffer.from(str, "utf8");
    const len = utf8.length;
    let header: Buffer;
    if (len < 24) {
      header = Buffer.from([0x60 | len]);
    } else if (len <= 0xff) {
      header = Buffer.from([0x78, len]);
    } else if (len <= 0xffff) {
      header = Buffer.alloc(3);
      header[0] = 0x79;
      header.writeUInt16BE(len, 1);
      return Buffer.concat([header, utf8]);
    } else {
      throw new Error("Text string too large for envelope");
    }
    return Buffer.concat([header, utf8]);
  }

  private static encodeByteString(bytes: Uint8Array): Buffer {
    const len = bytes.length;
    let header: Buffer;
    if (len < 24) {
      header = Buffer.from([0x40 | len]);
    } else if (len <= 0xff) {
      header = Buffer.from([0x58, len]);
    } else if (len <= 0xffff) {
      header = Buffer.alloc(3);
      header[0] = 0x59;
      header.writeUInt16BE(len, 1);
    } else {
      throw new Error("Byte string too large for envelope");
    }
    return Buffer.concat([header, Buffer.from(bytes)]);
  }

  /**
   * Sort keys length-first, then lexicographically (RFC 8949 Section 4.2.1)
   */
  public static sortKeys(keys: string[]): string[] {
    return [...keys].sort((a, b) => {
      const lenDiff = Buffer.byteLength(a) - Buffer.byteLength(b);
      if (lenDiff !== 0) return lenDiff;
      return a < b ? -1 : a > b ? 1 : 0;
    });
  }

  /**
   * Encodes the complete envelope into deterministic CBOR
   */
  public static encode(payload: {
    v: number;
    cid: number;
    reg: Uint8Array;
    bid: Uint8Array;
    idx: number;
    cnt: number;
    claims: CompactQRClaims;
    proof: Uint8Array[];
  }): Buffer {
    // 1. Claims Map
    const claimsObj: Record<string, string | number> = {
      n: payload.claims.n,
      id: payload.claims.id,
      d: payload.claims.d,
      y: payload.claims.y,
      g: payload.claims.g,
    };
    const claimsKeys = DeterministicCBOR.sortKeys(Object.keys(claimsObj));
    const claimsParts: Buffer[] = [Buffer.from([0xa0 | claimsKeys.length])];
    for (const k of claimsKeys) {
      claimsParts.push(DeterministicCBOR.encodeText(k));
      const val = claimsObj[k];
      if (typeof val === "string") {
        claimsParts.push(DeterministicCBOR.encodeText(val));
      } else {
        claimsParts.push(DeterministicCBOR.encodeInt(val));
      }
    }
    const claimsBuffer = Buffer.concat(claimsParts);

    // 2. Proof Array
    const proofCount = payload.proof.length;
    let proofHeader: Buffer;
    if (proofCount < 24) {
      proofHeader = Buffer.from([0x80 | proofCount]);
    } else {
      proofHeader = Buffer.from([0x98, proofCount]);
    }
    const proofParts: Buffer[] = [proofHeader];
    for (const sibling of payload.proof) {
      if (sibling.length !== 32) {
        throw new Error("Sibling hash must be strictly 32 bytes");
      }
      proofParts.push(DeterministicCBOR.encodeByteString(sibling));
    }
    const proofBuffer = Buffer.concat(proofParts);

    // 3. Root Map
    // Keys sorted length-first:
    // len 1: "v"
    // len 3: "bid", "cid", "cnt", "idx", "reg"
    // len 5: "proof"
    // len 6: "claims"
    const rootKeys = DeterministicCBOR.sortKeys([
      "v",
      "cid",
      "reg",
      "bid",
      "idx",
      "cnt",
      "claims",
      "proof",
    ]);

    const rootParts: Buffer[] = [Buffer.from([0xa0 | rootKeys.length])];

    for (const key of rootKeys) {
      rootParts.push(DeterministicCBOR.encodeText(key));
      switch (key) {
        case "v":
          rootParts.push(DeterministicCBOR.encodeInt(payload.v));
          break;
        case "bid":
          rootParts.push(DeterministicCBOR.encodeByteString(payload.bid));
          break;
        case "cid":
          rootParts.push(DeterministicCBOR.encodeInt(payload.cid));
          break;
        case "cnt":
          rootParts.push(DeterministicCBOR.encodeInt(payload.cnt));
          break;
        case "idx":
          rootParts.push(DeterministicCBOR.encodeInt(payload.idx));
          break;
        case "reg":
          rootParts.push(DeterministicCBOR.encodeByteString(payload.reg));
          break;
        case "proof":
          rootParts.push(proofBuffer);
          break;
        case "claims":
          rootParts.push(claimsBuffer);
          break;
      }
    }

    return Buffer.concat(rootParts);
  }

  /**
   * Decodes deterministic CBOR buffer and enforces zero trailing bytes
   */
  public static decode(buf: Buffer): any {
    let offset = 0;

    function readUint(): number {
      if (offset >= buf.length) throw new Error("Unexpected end of CBOR buffer");
      const initial = buf[offset++];
      const major = initial >> 5;
      const additional = initial & 0x1f;

      if (major !== 0) {
        throw new Error(`Expected unsigned integer major type 0, got major ${major}`);
      }

      if (additional < 24) {
        return additional;
      } else if (additional === 24) {
        if (offset >= buf.length) throw new Error("Unexpected end reading uint8");
        return buf[offset++];
      } else if (additional === 25) {
        if (offset + 2 > buf.length) throw new Error("Unexpected end reading uint16");
        const val = buf.readUInt16BE(offset);
        offset += 2;
        return val;
      } else if (additional === 26) {
        if (offset + 4 > buf.length) throw new Error("Unexpected end reading uint32");
        const val = buf.readUInt32BE(offset);
        offset += 4;
        return val;
      } else {
        throw new Error(`Unsupported uint additional info: ${additional}`);
      }
    }

    function readByteString(): Uint8Array {
      if (offset >= buf.length) throw new Error("Unexpected end of CBOR buffer");
      const initial = buf[offset++];
      const major = initial >> 5;
      const additional = initial & 0x1f;

      if (major !== 2) {
        throw new Error(`Expected byte string major type 2, got major ${major}`);
      }

      let len = 0;
      if (additional < 24) {
        len = additional;
      } else if (additional === 24) {
        len = buf[offset++];
      } else if (additional === 25) {
        len = buf.readUInt16BE(offset);
        offset += 2;
      } else {
        throw new Error("Unsupported byte string length encoding");
      }

      if (offset + len > buf.length) throw new Error("Byte string length exceeds buffer");
      const slice = buf.subarray(offset, offset + len);
      offset += len;
      return new Uint8Array(slice);
    }

    function readTextString(): string {
      if (offset >= buf.length) throw new Error("Unexpected end of CBOR buffer");
      const initial = buf[offset++];
      const major = initial >> 5;
      const additional = initial & 0x1f;

      if (major !== 3) {
        throw new Error(`Expected text string major type 3, got major ${major}`);
      }

      let len = 0;
      if (additional < 24) {
        len = additional;
      } else if (additional === 24) {
        len = buf[offset++];
      } else if (additional === 25) {
        len = buf.readUInt16BE(offset);
        offset += 2;
      } else {
        throw new Error("Unsupported text string length encoding");
      }

      if (offset + len > buf.length) throw new Error("Text string length exceeds buffer");
      const str = buf.toString("utf8", offset, offset + len);
      offset += len;
      return str;
    }

    function readArray(): any[] {
      if (offset >= buf.length) throw new Error("Unexpected end of CBOR buffer");
      const initial = buf[offset++];
      const major = initial >> 5;
      const additional = initial & 0x1f;

      if (major !== 4) {
        throw new Error(`Expected array major type 4, got major ${major}`);
      }

      let count = 0;
      if (additional < 24) {
        count = additional;
      } else if (additional === 24) {
        count = buf[offset++];
      } else {
        throw new Error("Unsupported array count encoding");
      }

      const arr: any[] = [];
      for (let i = 0; i < count; i++) {
        // Items in proof array are byte strings
        arr.push(readByteString());
      }
      return arr;
    }

    function readMap(): Record<string, any> {
      if (offset >= buf.length) throw new Error("Unexpected end of CBOR buffer");
      const initial = buf[offset++];
      const major = initial >> 5;
      const additional = initial & 0x1f;

      if (major !== 5) {
        throw new Error(`Expected map major type 5, got major ${major}`);
      }

      let pairCount = 0;
      if (additional < 24) {
        pairCount = additional;
      } else if (additional === 24) {
        pairCount = buf[offset++];
      } else {
        throw new Error("Unsupported map pair count encoding");
      }

      const map: Record<string, any> = {};
      for (let i = 0; i < pairCount; i++) {
        const key = readTextString();
        // Determine value type based on key or major type
        const nextByte = buf[offset];
        const nextMajor = nextByte >> 5;
        if (nextMajor === 0) {
          map[key] = readUint();
        } else if (nextMajor === 2) {
          map[key] = readByteString();
        } else if (nextMajor === 3) {
          map[key] = readTextString();
        } else if (nextMajor === 4) {
          map[key] = readArray();
        } else if (nextMajor === 5) {
          map[key] = readMap();
        } else {
          throw new Error(`Unexpected major type ${nextMajor} for key ${key}`);
        }
      }
      return map;
    }

    const result = readMap();

    // Invariant: Zero trailing unparsed bytes
    if (offset !== buf.length) {
      throw new Error(`MALFORMED_PAYLOAD_TRAILING_BYTES: unparsed ${buf.length - offset} bytes remaining`);
    }

    return result;
  }
}

/**
 * Encodes payload into URL-ready string:
 * Deterministic CBOR -> RFC 1950 zlib-DEFLATE -> Base64URL
 */
export function encodeQRPayload(opts: EncodeQRPayloadOptions): string {
  const version = opts.version ?? 1;
  const compactClaims = claimsToCompact(opts.claims);

  const regClean = opts.registryAddress.toLowerCase().replace(/^0x/, "");
  if (regClean.length !== 40) {
    throw new Error("Registry address must be a 20-byte hex string (40 hex chars)");
  }
  const regBytes = Buffer.from(regClean, "hex");

  const bidClean = opts.batchId.toLowerCase().replace(/^0x/, "");
  if (bidClean.length !== 64) {
    throw new Error("Batch ID must be a 32-byte hex string (64 hex chars)");
  }
  const bidBytes = Buffer.from(bidClean, "hex");

  const cborBuffer = DeterministicCBOR.encode({
    v: version,
    cid: opts.chainId,
    reg: new Uint8Array(regBytes),
    bid: new Uint8Array(bidBytes),
    idx: opts.leafIndex,
    cnt: opts.cohortSize,
    claims: compactClaims,
    proof: opts.proof,
  });

  // RFC 1950 zlib wrapper (includes Adler-32 checksum)
  const compressed = deflate(cborBuffer, { level: 6 });

  // Base64URL without padding
  return toBase64Url(compressed);
}

function toBase64Url(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64url");
  }
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(str: string): Uint8Array {
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(str, "base64url"));
  }
  let base64 = str.replace(/-/g, "+").replace(/_/g, "/");
  while (base64.length % 4) {
    base64 += "=";
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Decodes URL hash payload:
 * Base64URL -> RFC 1950 zlib-INFLATE (with 4KB bomb guard) -> Deterministic CBOR -> Invariant verification
 */
export function decodeQRPayload(base64url: string): DecodedQRPayload {
  if (!base64url || typeof base64url !== "string") {
    throw new Error("Payload must be a non-empty base64url string");
  }

  // Strip optional URL prefix / hash
  const hashIdx = base64url.indexOf("#");
  const rawPayload = hashIdx >= 0 ? base64url.substring(hashIdx + 1) : base64url;

  const compressed = fromBase64Url(rawPayload);
  if (compressed.length === 0) {
    throw new Error("MALFORMED_PAYLOAD_EMPTY");
  }

  // Decompress with strict 4KB maximum decompressed size limit
  let decompressed: Uint8Array;
  try {
    decompressed = inflate(compressed);
  } catch (err: any) {
    throw new Error(`DECOMPRESSION_ERROR: ${err.message}`);
  }

  if (decompressed.length > MAX_DECOMPRESSED_BYTES) {
    throw new Error("DECOMPRESSION_BOMB_LIMIT_EXCEEDED: decompressed stream exceeded 4KB");
  }

  // Decode CBOR
  const raw = DeterministicCBOR.decode(Buffer.from(decompressed));

  // Validate required envelope fields
  if (typeof raw.v !== "number" || raw.v !== 1) {
    throw new Error(`UNSUPPORTED_ENVELOPE_VERSION: ${raw.v}`);
  }

  if (typeof raw.cid !== "number" || raw.cid < 1 || raw.cid > 0xffffffff) {
    throw new Error("MALFORMED_PAYLOAD_INVALID_CHAIN_ID");
  }

  if (!raw.reg || raw.reg.length !== 20) {
    throw new Error("MALFORMED_PAYLOAD_INVALID_REGISTRY_ADDRESS");
  }

  if (!raw.bid || raw.bid.length !== 32) {
    throw new Error("MALFORMED_PAYLOAD_INVALID_BATCH_ID");
  }

  if (typeof raw.cnt !== "number" || raw.cnt < 1 || raw.cnt > 10000 || !Number.isInteger(raw.cnt)) {
    throw new Error("MALFORMED_PAYLOAD_INDEX_OUT_OF_BOUNDS: cohortSize must be integer in 1..10000");
  }

  if (typeof raw.idx !== "number" || raw.idx < 0 || raw.idx >= raw.cnt || !Number.isInteger(raw.idx)) {
    throw new Error("MALFORMED_PAYLOAD_INDEX_OUT_OF_BOUNDS: leafIndex must be integer in 0..cohortSize-1");
  }

  if (!raw.proof || !Array.isArray(raw.proof)) {
    throw new Error("MALFORMED_PAYLOAD_INVALID_PROOF");
  }

  const expectedProofLen = getExpectedProofLength(raw.idx, raw.cnt);
  if (raw.proof.length !== expectedProofLen) {
    throw new Error(
      `MALFORMED_PAYLOAD_PROOF_LENGTH_MISMATCH: expected ${expectedProofLen}, got ${raw.proof.length}`
    );
  }

  if (raw.proof.length > 32) {
    throw new Error("Proof depth exceeds maximum allowed (32)");
  }

  // Validate compact claims
  const compactClaims: CompactQRClaims = {
    n: raw.claims.n,
    id: raw.claims.id,
    d: raw.claims.d,
    y: raw.claims.y,
    g: raw.claims.g,
  };
  const claims = compactToClaims(compactClaims);

  return {
    version: raw.v,
    chainId: raw.cid,
    registryAddress: "0x" + Buffer.from(raw.reg).toString("hex"),
    batchId: "0x" + Buffer.from(raw.bid).toString("hex"),
    leafIndex: raw.idx,
    cohortSize: raw.cnt,
    claims,
    compactClaims,
    proof: raw.proof.map((p: Uint8Array) => new Uint8Array(p)),
  };
}
