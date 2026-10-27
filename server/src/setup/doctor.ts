import { promises as dns } from "dns";
import { isIP, Socket } from "net";
import * as tls from "tls";

export type CheckState = "ok" | "warn" | "fail" | "skip";
export interface Check {
  name: string;
  state: CheckState;
  detail: string;
  fix?: string;
}

const TIMEOUT_MS = 5000;

export function summarize(checks: Check[]): "ok" | "partial" | "failed" {
  if (checks.some((c) => c.state === "fail")) return "failed";
  if (checks.some((c) => c.state !== "ok")) return "partial";
  return "ok";
}

export function daysUntil(date: Date, now = new Date()): number {
  return Math.floor((date.getTime() - now.getTime()) / 86_400_000);
}

function tcp(host: string, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = new Socket();
    socket.setTimeout(TIMEOUT_MS);
    socket.once("connect", () => (socket.destroy(), resolve()));
    socket.once(
      "timeout",
      () => (socket.destroy(), reject(new Error("timed out"))),
    );
    socket.once("error", (e) => (socket.destroy(), reject(e)));
    socket.connect(port, host);
  });
}

function peerCertificate(
  host: string,
  port: number,
): Promise<{ validTo: Date; authorized: boolean; reason?: string }> {
  return new Promise((resolve, reject) => {
    const socket = tls.connect(
      {
        host,
        port,
        servername: isIP(host) ? undefined : host,
        rejectUnauthorized: false,
        timeout: TIMEOUT_MS,
      },
      () => {
        const cert = socket.getPeerCertificate();
        const result = {
          validTo: new Date(cert.valid_to),
          authorized: socket.authorized,
          reason: socket.authorizationError?.toString(),
        };
        socket.end();
        resolve(result);
      },
    );
    socket.once(
      "timeout",
      () => (socket.destroy(), reject(new Error("timed out"))),
    );
    socket.once("error", reject);
  });
}

// Steps 1–3 run for real. Steps 4–6 need the vendor connector and are reported as skipped — never as passed.
export async function runDoctor(target: {
  host: string;
  port: number;
  useTls: boolean;
  kind: string;
}): Promise<Check[]> {
  const checks: Check[] = [];
  const blocked = (name: string) =>
    checks.push({
      name,
      state: "skip",
      detail: "Not run — fix the step above first.",
    });

  try {
    const { address } = await dns.lookup(target.host);
    checks.push({
      name: "DNS",
      state: "ok",
      detail: `${target.host} → ${address}`,
    });
  } catch {
    checks.push({
      name: "DNS",
      state: "fail",
      detail: `Cannot resolve ${target.host}.`,
      fix: "Check the hostname and the DNS server OpsX uses.",
    });
  }

  if (checks[0].state === "fail") blocked("Network");
  else {
    try {
      await tcp(target.host, target.port);
      checks.push({
        name: "Network",
        state: "ok",
        detail: `Port ${target.port} is open.`,
      });
    } catch (e) {
      checks.push({
        name: "Network",
        state: "fail",
        detail: `Port ${target.port}: ${(e as Error).message}.`,
        fix: "Check the port, the firewall / AWS security group, and that the service is running.",
      });
    }
  }

  if (!target.useTls)
    checks.push({
      name: "TLS",
      state: "warn",
      detail: "TLS is off — traffic is not encrypted.",
      fix: "Turn on TLS for production.",
    });
  else if (checks[1].state !== "ok") blocked("TLS");
  else {
    try {
      const cert = await peerCertificate(target.host, target.port);
      const days = daysUntil(cert.validTo);
      if (days < 0)
        checks.push({
          name: "TLS",
          state: "fail",
          detail: "Certificate has expired.",
          fix: "Renew the certificate.",
        });
      else if (!cert.authorized)
        checks.push({
          name: "TLS",
          state: "warn",
          detail: `Certificate not trusted (${cert.reason ?? "unknown"}), valid ${days} days.`,
          fix: "Use a trusted certificate or add its CA to OpsX.",
        });
      else if (days < 30)
        checks.push({
          name: "TLS",
          state: "warn",
          detail: `Certificate expires in ${days} days.`,
          fix: "Plan the renewal.",
        });
      else
        checks.push({
          name: "TLS",
          state: "ok",
          detail: `Certificate valid ${days} days.`,
        });
    } catch (e) {
      checks.push({
        name: "TLS",
        state: "fail",
        detail: `TLS handshake failed: ${(e as Error).message}.`,
        fix: "Check the port really serves TLS.",
      });
    }
  }

  const pending = `Needs the ${target.kind} connector — not installed yet.`;
  for (const name of ["Login", "Permission", "Test query"])
    checks.push({ name, state: "skip", detail: pending });
  return checks;
}
