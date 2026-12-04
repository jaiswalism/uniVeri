import { getBytes, sha256 } from "ethers";

export interface RFC6962Proof {
  leafIndex: number;
  cohortSize: number;
  leafHash: Uint8Array;
  rootHash: Uint8Array;
  proof: Uint8Array[]; // sibling hashes in bottom-up order (lowest level to root)
}

/**
 * Prepend 0x00 and compute SHA-256 for a leaf payload
 */
export function hashLeafBuffer(payload: Uint8Array): Uint8Array {
  const prefix = new Uint8Array([0x00]);
  const combined = new Uint8Array(prefix.length + payload.length);
  combined.set(prefix, 0);
  combined.set(payload, prefix.length);
  return getBytes(sha256(combined));
}

/**
 * Prepend 0x01 and compute SHA-256 for internal node children
 */
export function hashInternalNodes(left: Uint8Array, right: Uint8Array): Uint8Array {
  const prefix = new Uint8Array([0x01]);
  const combined = new Uint8Array(prefix.length + left.length + right.length);
  combined.set(prefix, 0);
  combined.set(left, prefix.length);
  combined.set(right, prefix.length + left.length);
  return getBytes(sha256(combined));
}

/**
 * Computes exact expected RFC 6962 audit proof length
 */
export function getExpectedProofLength(index: number, size: number): number {
  if (size <= 1) return 0;
  const k = 1 << Math.floor(Math.log2(size - 1));
  if (index < k) {
    return 1 + Math.round(Math.log2(k));
  } else {
    return 1 + getExpectedProofLength(index - k, size - k);
  }
}

/**
 * Computes deterministic sibling directions from top to bottom, then returns bottom-up sequence.
 * "left" means sibling is on the LEFT of the current node.
 * "right" means sibling is on the RIGHT of the current node.
 */
export function getAuditPathDirections(index: number, size: number): Array<"left" | "right"> {
  if (size <= 1) return [];
  if (index < 0 || index >= size) {
    throw new Error(`Leaf index ${index} out of bounds (0..${size - 1})`);
  }

  const directionsTopDown: Array<"left" | "right"> = [];
  let s = size;
  let j = index;

  while (s > 1) {
    const k = 1 << Math.floor(Math.log2(s - 1));
    if (j < k) {
      directionsTopDown.push("right"); // sibling is right subtree root
      s = k;
    } else {
      directionsTopDown.push("left"); // sibling is left subtree root
      j = j - k;
      s = s - k;
    }
  }

  // Reverse so step 0 is at the bottom (immediate leaf sibling)
  return directionsTopDown.reverse();
}

interface RFC6962Node {
  hash: Uint8Array;
  size: number;
  left?: RFC6962Node;
  right?: RFC6962Node;
  leafIndex?: number;
}

/**
 * RFC 6962 Merkle Tree implementation with recursive binary splitting
 */
export class RFC6962Tree {
  private rootNode: RFC6962Node;
  private leaves: Uint8Array[];

  constructor(leafHashes: Uint8Array[]) {
    if (leafHashes.length === 0) {
      throw new Error("RFC 6962 Merkle tree cannot be constructed with zero leaves");
    }
    this.leaves = leafHashes.map((h) => new Uint8Array(h));
    this.rootNode = this.buildSubtree(0, this.leaves.length);
  }

  private buildSubtree(offset: number, size: number): RFC6962Node {
    if (size === 1) {
      return {
        hash: this.leaves[offset],
        size: 1,
        leafIndex: offset,
      };
    }

    const k = 1 << Math.floor(Math.log2(size - 1));
    const left = this.buildSubtree(offset, k);
    const right = this.buildSubtree(offset + k, size - k);
    const nodeHash = hashInternalNodes(left.hash, right.hash);

    return {
      hash: nodeHash,
      size,
      left,
      right,
    };
  }

  public getRoot(): Uint8Array {
    return new Uint8Array(this.rootNode.hash);
  }

  public getRootHex(): string {
    return "0x" + Buffer.from(this.rootNode.hash).toString("hex");
  }

  public getLeafCount(): number {
    return this.leaves.length;
  }

  /**
   * Generates logarithmic audit proof for leaf at index.
   * Siblings returned in bottom-up order (level 0 to top).
   */
  public getProof(leafIndex: number): RFC6962Proof {
    const size = this.leaves.length;
    if (leafIndex < 0 || leafIndex >= size) {
      throw new Error(`Leaf index ${leafIndex} out of bounds (0..${size - 1})`);
    }

    const siblingsTopDown: Uint8Array[] = [];
    let currentNode: RFC6962Node = this.rootNode;
    let s = size;
    let j = leafIndex;

    while (s > 1) {
      const k = 1 << Math.floor(Math.log2(s - 1));
      if (j < k) {
        // target is in left subtree, sibling is right subtree
        siblingsTopDown.push(new Uint8Array(currentNode.right!.hash));
        currentNode = currentNode.left!;
        s = k;
      } else {
        // target is in right subtree, sibling is left subtree
        siblingsTopDown.push(new Uint8Array(currentNode.left!.hash));
        currentNode = currentNode.right!;
        j = j - k;
        s = s - k;
      }
    }

    // Bottom-up order
    const proof = siblingsTopDown.reverse();

    return {
      leafIndex,
      cohortSize: size,
      leafHash: new Uint8Array(this.leaves[leafIndex]),
      rootHash: this.getRoot(),
      proof,
    };
  }

  /**
   * Recomputes Merkle root from leaf hash, index, cohort size, and sibling hashes
   */
  public static computeRoot(
    leafHash: Uint8Array,
    leafIndex: number,
    cohortSize: number,
    proof: Uint8Array[]
  ): Uint8Array {
    if (cohortSize <= 0 || cohortSize > 10000) {
      throw new Error("MALFORMED_PAYLOAD_INDEX_OUT_OF_BOUNDS: cohortSize out of bounds");
    }
    if (leafIndex < 0 || leafIndex >= cohortSize) {
      throw new Error("MALFORMED_PAYLOAD_INDEX_OUT_OF_BOUNDS: leafIndex out of bounds");
    }
    const expectedLen = getExpectedProofLength(leafIndex, cohortSize);
    if (proof.length !== expectedLen) {
      throw new Error(
        `MALFORMED_PAYLOAD_PROOF_LENGTH_MISMATCH: expected ${expectedLen} sibling hashes, got ${proof.length}`
      );
    }
    if (proof.length > 32) {
      throw new Error("Proof length exceeds maximum allowed depth (32)");
    }

    if (cohortSize === 1) {
      return new Uint8Array(leafHash);
    }

    const directions = getAuditPathDirections(leafIndex, cohortSize);
    let current: Uint8Array = leafHash;

    for (let i = 0; i < proof.length; i++) {
      const sibling = proof[i];
      const dir = directions[i];

      if (dir === "left") {
        // sibling is on LEFT
        current = hashInternalNodes(sibling, current);
      } else {
        // sibling is on RIGHT
        current = hashInternalNodes(current, sibling);
      }
    }

    return current;
  }

  /**
   * Verifies proof against expected root
   */
  public static verifyProof(
    expectedRoot: Uint8Array,
    leafHash: Uint8Array,
    leafIndex: number,
    cohortSize: number,
    proof: Uint8Array[]
  ): boolean {
    try {
      const computed = RFC6962Tree.computeRoot(leafHash, leafIndex, cohortSize, proof);
      return Buffer.from(computed).equals(Buffer.from(expectedRoot));
    } catch {
      return false;
    }
  }
}

