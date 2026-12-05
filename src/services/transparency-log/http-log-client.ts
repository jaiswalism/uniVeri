import {
  LogInclusionProof,
  LogStatusObservation,
  SignedBatchManifest,
  SignedRevocation,
  SignedTreeCheckpoint,
} from "../../core/types.js";
import { LogFailureOptions, LogStorageAccounting } from "./log-engine.js";

/**
 * HttpLogEngineClient: Communicates with standalone Log Daemon over genuine HTTP REST.
 * Matches the TransparencyLogEngine interface so it can be passed to Publisher and Verifier.
 */
export class HttpLogEngineClient {
  public readonly logId: string;
  public readonly baseUrl: string;
  private operatorAddressCache: string | null = null;

  constructor(logId: string, baseUrl: string, operatorAddress?: string) {
    this.logId = logId;
    this.baseUrl = baseUrl.replace(/\/$/, "");
    if (operatorAddress) this.operatorAddressCache = operatorAddress;
  }

  private async safeFetch(url: string, init?: RequestInit): Promise<Response> {
    let lastErr: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const headers = new Headers(init?.headers || {});
        if (attempt > 0) headers.set("Connection", "close");
        return await fetch(url, { ...init, headers });
      } catch (err) {
        lastErr = err;
        if (attempt < 2) await new Promise((r) => setTimeout(r, 15));
      }
    }
    throw lastErr;
  }

  public getOperatorAddress(): string {
    return this.operatorAddressCache || "0x0000000000000000000000000000000000000000";
  }

  public setOperatorAddress(address: string): void {
    this.operatorAddressCache = address;
  }

  public async init(): Promise<void> {
    try {
      const res = await this.safeFetch(`${this.baseUrl}/health`);
      if (res.ok) {
        const data = await res.json();
        if (data.operatorAddress) {
          this.operatorAddressCache = data.operatorAddress;
        }
      }
    } catch {}
  }

  public async submitManifest(signedManifest: SignedBatchManifest): Promise<{
    entryIndex: number;
    acknowledgedAtMs: number;
    omitted: boolean;
  }> {
    const res = await this.safeFetch(`${this.baseUrl}/v1/manifests`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(signedManifest),
    });

    if (res.status === 503) {
      throw new Error(`Log ${this.logId} is currently UNAVAILABLE (HTTP 503) [write path]`);
    }

    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: res.statusText }));
      throw new Error(err.error || `HTTP ${res.status}`);
    }

    return await res.json();
  }

  public async submitRevocation(rev: SignedRevocation): Promise<{ entryIndex: number }> {
    const res = await this.safeFetch(`${this.baseUrl}/v1/revocations`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(rev),
    });
    if (res.status === 503) {
      throw new Error(`Log ${this.logId} is currently UNAVAILABLE (HTTP 503) [write path]`);
    }
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: res.statusText }));
      throw new Error(err.error || `HTTP ${res.status}`);
    }
    return await res.json();
  }

  public async getInclusionProof(batchContentId: string): Promise<LogInclusionProof> {
    const res = await this.safeFetch(`${this.baseUrl}/v1/proofs/${batchContentId}`);
    if (res.status === 503) {
      throw new Error(`Log ${this.logId} is UNAVAILABLE (HTTP 503) [read path]`);
    }
    if (res.status === 404) {
      const err = await res.json().catch(() => ({ error: `Entry with batchContentId ${batchContentId} not found in log ${this.logId}` }));
      throw new Error(err.error || `Entry with batchContentId ${batchContentId} not found in log ${this.logId}`);
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.json();
  }

  public async getLatestCheckpoint(): Promise<SignedTreeCheckpoint> {
    const res = await this.safeFetch(`${this.baseUrl}/v1/checkpoint`);
    if (res.status === 503) {
      throw new Error(`Log ${this.logId} is UNAVAILABLE (HTTP 503) [read path]`);
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.json();
  }

  public async getStatusObservation(batchContentId: string): Promise<LogStatusObservation> {
    const res = await this.safeFetch(`${this.baseUrl}/v1/status/${batchContentId}`);
    if (res.status === 503) {
      throw new Error(`Log ${this.logId} is UNAVAILABLE (HTTP 503) [read path]`);
    }
    if (res.status === 404) {
      const err = await res.json().catch(() => ({ error: `Log ${this.logId} omitted status observation on read path` }));
      throw new Error(err.error || `Log ${this.logId} omitted status observation on read path`);
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.json();
  }

  public async setFailureOptions(options: LogFailureOptions): Promise<void> {
    await this.safeFetch(`${this.baseUrl}/v1/admin/fault`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(options),
    });
  }

  public async clearFailureOptions(): Promise<void> {
    await this.setFailureOptions({});
  }

  public async createCheckpoint(): Promise<SignedTreeCheckpoint> {
    return this.getLatestCheckpoint();
  }

  public async reset(): Promise<void> {
    await this.safeFetch(`${this.baseUrl}/v1/admin/reset`, { method: "POST" });
  }

  public async getStorageAccounting(): Promise<LogStorageAccounting> {
    const res = await this.safeFetch(`${this.baseUrl}/v1/metrics`);
    if (!res.ok) {
      return {
        entryCount: 0,
        checkpointCount: 0,
        entriesSerializedBytes: 0,
        checkpointsSerializedBytes: 0,
        totalSerializedBytes: 0,
      };
    }
    return await res.json();
  }
}
