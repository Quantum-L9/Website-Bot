// L9_META: layer=test_support, role=e2e_replay_qap_seo_bot_proxy, status=active, version=1.0.0
//
// Loopback proxy in front of the unchanged SEO-Bot replay server
// (seo-bot-replay-server.ts) for the five-route QAP replay
// (tests/e2e-replay/qap-replay.test.ts). It adds two things the plain server
// does not have, without changing it:
//
//   1. Fault injection: a planned response (status + body, served `times`
//      times) answers a matching request INSTEAD of the recording, so a test
//      can make SEO-Bot return a 502 once, or a typed 422, exactly as the real
//      service would. Faults are recorded fixtures too
//      (fixtures/replay-qap/faults/*.json); nothing here invents a body.
//   2. Request capture: every request is recorded with its parsed JSON body,
//      so a test can assert what the client sent (call counts per endpoint,
//      `run_ref`, routes) and whether a resumed run re-bought anything.
//
// The proxy forwards method, path, headers and body byte-for-byte and returns
// the upstream status, headers and body unchanged.

import { readFileSync } from "node:fs";
import { createServer, request as httpRequest, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { startSeoBotReplayServer } from "./seo-bot-replay-server.js";

/** A recorded SEO-Bot failure response, served instead of the recording. */
export interface PlannedFault {
  method: string;
  path: string;
  status: number;
  body: unknown;
  /** How many matching requests it answers before the recording takes over. */
  times: number;
}

export interface CapturedRequest {
  method: string;
  path: string;
  status: number;
  /** "fault" when a planned fault answered, "replay" when the recording did. */
  answeredBy: "fault" | "replay";
  authorized: boolean;
  body: unknown;
}

export interface QapSeoBotProxy {
  url: string;
  requests: CapturedRequest[];
  /** Number of requests to `path` that reached SEO-Bot (faulted or not). */
  count(path: string): number;
  close(): Promise<void>;
}

export function loadFault(file: string, times = 1): PlannedFault {
  const fault = JSON.parse(readFileSync(file, "utf-8")) as Omit<PlannedFault, "times">;
  return { ...fault, times };
}

async function readBody(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

function parse(raw: Buffer): unknown {
  if (raw.length === 0) return undefined;
  try {
    return JSON.parse(raw.toString("utf-8")) as unknown;
  } catch {
    return raw.toString("utf-8");
  }
}

export async function startQapSeoBotProxy(
  fixturesDir: string,
  apiKey: string,
  faults: PlannedFault[] = [],
): Promise<QapSeoBotProxy> {
  const upstream = await startSeoBotReplayServer(fixturesDir, apiKey);
  const target = new URL(upstream.url);
  const plan = faults.map((fault) => ({ ...fault }));
  const requests: CapturedRequest[] = [];

  const server = createServer((request, response) => {
    void (async () => {
      const raw = await readBody(request);
      const path = request.url ?? "";
      const authorized = request.headers.authorization === `Bearer ${apiKey}`;
      const fault = plan.find(
        (candidate) =>
          candidate.times > 0 && candidate.method === request.method && candidate.path === path,
      );
      if (fault) {
        fault.times -= 1;
        requests.push({
          method: request.method ?? "",
          path,
          status: fault.status,
          answeredBy: "fault",
          authorized,
          body: parse(raw),
        });
        response.writeHead(fault.status, { "content-type": "application/json" });
        response.end(JSON.stringify(fault.body));
        return;
      }
      const upstreamResponse = await new Promise<IncomingMessage>((resolve, reject) => {
        const forward = httpRequest(
          {
            host: target.hostname,
            port: target.port,
            method: request.method,
            path,
            headers: { ...request.headers, host: target.host },
          },
          resolve,
        );
        forward.on("error", reject);
        forward.end(raw);
      });
      const upstreamBody = await readBody(upstreamResponse);
      requests.push({
        method: request.method ?? "",
        path,
        status: upstreamResponse.statusCode ?? 0,
        answeredBy: "replay",
        authorized,
        body: parse(raw),
      });
      response.writeHead(upstreamResponse.statusCode ?? 502, upstreamResponse.headers);
      response.end(upstreamBody);
    })().catch((error: unknown) => {
      response.writeHead(500, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: `qap proxy: ${String(error)}` }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    count: (path) => requests.filter((entry) => entry.path === path).length,
    close: async () => {
      await new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => (error ? reject(error) : resolve()));
      });
      await upstream.close();
    },
  };
}
