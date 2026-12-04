import { getBytes, sha256, toUtf8Bytes } from "ethers";
import { canonicalizeJson } from "./canonical";

export interface SRMISTCertificateClaims {
  studentName: string;
  registrationNumber: string;
  degree: string;
  graduationYear: number;
  cgpa: string;
}

export interface CompactQRClaims {
  n: string;
  id: string;
  d: string;
  y: number;
  g: string;
}

const CGPA_REGEX = /^(10\.00|[0-9]\.[0-9]{2})$/;

/**
 * Validates claims against authoritative SRMIST Certificate Claims Schema
 */
export function validateSRMISTClaims(claims: any): SRMISTCertificateClaims {
  if (!claims || typeof claims !== "object" || Array.isArray(claims)) {
    throw new Error("SRMIST claims must be a non-null object");
  }

  const allowedKeys = new Set(["studentName", "registrationNumber", "degree", "graduationYear", "cgpa"]);
  const actualKeys = Object.keys(claims);

  for (const key of actualKeys) {
    if (!allowedKeys.has(key)) {
      throw new Error(`Additional property not permitted in SRMIST claims: ${key}`);
    }
  }

  for (const requiredKey of allowedKeys) {
    if (!(requiredKey in claims)) {
      throw new Error(`Missing required property in SRMIST claims: ${requiredKey}`);
    }
  }

  if (typeof claims.studentName !== "string" || claims.studentName.trim().length === 0) {
    throw new Error("studentName must be a non-empty string");
  }

  if (typeof claims.registrationNumber !== "string" || claims.registrationNumber.trim().length === 0) {
    throw new Error("registrationNumber must be a non-empty string");
  }

  if (typeof claims.degree !== "string" || claims.degree.trim().length === 0) {
    throw new Error("degree must be a non-empty string");
  }

  if (
    typeof claims.graduationYear !== "number" ||
    !Number.isInteger(claims.graduationYear) ||
    claims.graduationYear < 1900 ||
    claims.graduationYear > 2100
  ) {
    throw new Error("graduationYear must be an integer between 1900 and 2100");
  }

  if (typeof claims.cgpa !== "string" || !CGPA_REGEX.test(claims.cgpa)) {
    throw new Error(`cgpa must be a fixed two-decimal string between 0.00 and 10.00 (got '${claims.cgpa}')`);
  }

  return {
    studentName: claims.studentName,
    registrationNumber: claims.registrationNumber,
    degree: claims.degree,
    graduationYear: claims.graduationYear,
    cgpa: claims.cgpa,
  };
}

/**
 * Converts verbose SRMIST claims to compact QR claims
 */
export function claimsToCompact(claims: SRMISTCertificateClaims): CompactQRClaims {
  return {
    n: claims.studentName,
    id: claims.registrationNumber,
    d: claims.degree,
    y: claims.graduationYear,
    g: claims.cgpa,
  };
}

/**
 * Converts compact QR claims to verbose SRMIST claims
 */
export function compactToClaims(compact: CompactQRClaims): SRMISTCertificateClaims {
  if (!compact || typeof compact !== "object") {
    throw new Error("Compact claims must be an object");
  }
  return validateSRMISTClaims({
    studentName: compact.n,
    registrationNumber: compact.id,
    degree: compact.d,
    graduationYear: compact.y,
    cgpa: compact.g,
  });
}

/**
 * Computes canonical JCS string according to RFC 8785
 */
export function canonicalizeClaims(claims: SRMISTCertificateClaims): string {
  const validated = validateSRMISTClaims(claims);
  return canonicalizeJson(validated);
}

/**
 * Computes RFC 6962 SHA-256 leaf hash for claims:
 * LeafHash = SHA-256(0x00 || JCS(claims))
 */
export function hashClaimsLeaf(claims: SRMISTCertificateClaims): Uint8Array {
  const jcsUtf8 = toUtf8Bytes(canonicalizeClaims(claims));
  const prefix = new Uint8Array([0x00]);
  const combined = new Uint8Array(prefix.length + jcsUtf8.length);
  combined.set(prefix, 0);
  combined.set(jcsUtf8, prefix.length);
  return getBytes(sha256(combined));
}
