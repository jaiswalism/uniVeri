import http from "http";
import { keccak256 } from "ethers";

/**
 * Fault D-F1 / D-F5: RPC Proxy Outage / Transaction Drop
 * An intercepting HTTP JSON-RPC proxy running between the client and Besu.
 * Supports programmable faults:
 *  - refuseConnections: refuses HTTP connections (503) -> D-F1
 *  - dropConnections: immediately destroys client socket (ECONNRESET) -> D-F1
 *  - dropSendRawTx: intercepts eth_sendRawTransaction, returns synthetic txHash, and discards payload -> D-F5
 *  - latencyMs: injects configurable latency before forwarding
 */
export class BesuRpcProxy {
  private server: http.Server | null = null;
  public droppedTxCount = 0;
  public faultState = {
    dropConnections: false,
    refuseConnections: false,
    dropSendRawTx: false,
    latencyMs: 0,
  };

  constructor(
    public readonly proxyPort: number = 8547,
    public readonly targetHost: string = "127.0.0.1",
    public readonly targetPort: number = 8545
  ) {}

  public start(): Promise<void> {
    return new Promise((resolve) => {
      this.server = http.createServer((req, res) => {
        if (this.faultState.refuseConnections) {
          res.writeHead(503, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "RPC proxy: service unavailable (controlled fault D-F1)" }));
          return;
        }

        if (this.faultState.dropConnections) {
          req.socket.destroy();
          return;
        }

        const chunks: Buffer[] = [];
        req.on("data", (chunk: Buffer) => chunks.push(chunk));
        req.on("end", () => {
          const rawBody = Buffer.concat(chunks);

          if (this.faultState.dropSendRawTx && req.method === "POST") {
            try {
              const parsed = JSON.parse(rawBody.toString("utf8"));
              const items = Array.isArray(parsed) ? parsed : [parsed];
              const hasSendRaw = items.some((it: any) => it?.method === "eth_sendRawTransaction");
              if (hasSendRaw) {
                const respondSynthetic = (item: any) => {
                  if (item?.method === "eth_sendRawTransaction") {
                    this.droppedTxCount++;
                    const rawTx = item?.params?.[0] || "0x00";
                    const syntheticHash = keccak256(rawTx);
                    return { jsonrpc: "2.0", id: item.id ?? 1, result: syntheticHash };
                  }
                  return { jsonrpc: "2.0", id: item?.id ?? 1, result: null };
                };
                const payload = Array.isArray(parsed) ? items.map(respondSynthetic) : respondSynthetic(parsed);
                res.writeHead(200, { "Content-Type": "application/json" });
                res.end(JSON.stringify(payload));
                return;
              }
            } catch {
              // Fall through to normal forwarding on non-JSON bodies
            }
          }

          const forward = () => {
            const headers = { ...req.headers };
            headers["content-length"] = String(rawBody.length);
            const proxyReq = http.request(
              {
                host: this.targetHost,
                port: this.targetPort,
                path: req.url,
                method: req.method,
                headers,
              },
              (proxyRes) => {
                res.writeHead(proxyRes.statusCode || 200, proxyRes.headers);
                proxyRes.pipe(res, { end: true });
              }
            );

            proxyReq.on("error", (err) => {
              res.writeHead(502, { "Content-Type": "application/json" });
              res.end(JSON.stringify({ error: "Proxy forwarding error: " + err.message }));
            });

            proxyReq.write(rawBody);
            proxyReq.end();
          };

          if (this.faultState.latencyMs > 0) {
            setTimeout(forward, this.faultState.latencyMs);
          } else {
            forward();
          }
        });
      });

      this.server.listen(this.proxyPort, "0.0.0.0", () => {
        console.log(`[Fault Proxy] Listening on port ${this.proxyPort} -> Target ${this.targetHost}:${this.targetPort}`);
        resolve();
      });
    });
  }

  public setFault(fault: Partial<typeof this.faultState>) {
    Object.assign(this.faultState, fault);
  }

  public stop(): Promise<void> {
    return new Promise((resolve) => {
      if (this.server) {
        this.server.close(() => resolve());
      } else {
        resolve();
      }
    });
  }
}

if (process.argv[1]?.includes("fault-d-f5-rpc-proxy")) {
  const proxy = new BesuRpcProxy();
  proxy.start().then(() => {
    console.log("Press Ctrl+C to terminate proxy.");
  });
}
