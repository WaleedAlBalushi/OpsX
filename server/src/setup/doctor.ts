// The Connection Doctor: checks a connection step by step and names the first step that fails, with a fix.
import { promises as dns } from "dns";
import { isIP, Socket } from "net";
import * as tls from "tls";
import type { Via } from "../connectors/http";
import { splunkChecks } from "../connectors/splunk";

export type CheckState = "ok" | "warn" | "fail" | "skip";
export interface Check {
  name: string;
  state: CheckState;
  detail: string;
  fix?: string;
  // A command for the fix, run by a person on that server; the page shows it with a copy button.
  command?: string;
  // Evidence: where and how the step looked (shown under the step), e.g. "Splunk 01 · | tstats …".
  query?: string;
  // TLS step only: SHA-256 fingerprint of the presented certificate, so an admin can pin it.
  fingerprint?: string;
  // Investigation steps: a real finding that cannot explain this problem (e.g. a red IOWait for a silent source).
  offPath?: boolean;
}

export interface DoctorTarget {
  host: string;
  port: number;
  useTls: boolean;
  kind: string;
  username: string | null;
  secret: string | null;
  tlsFingerprint: string | null;
  via?: Via;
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

export async function peerCertificate(
  host: string,
  port: number,
  via?: Via,
): Promise<{
  validTo: Date;
  authorized: boolean;
  reason?: string;
  fingerprint: string;
}> {
  const through = await via?.();
  return new Promise((resolve, reject) => {
    const socket = tls.connect(
      {
        host,
        port,
        servername: isIP(host) ? undefined : host,
        rejectUnauthorized: false,
        timeout: TIMEOUT_MS,
        ...(through && { socket: through }),
      },
      () => {
        const cert = socket.getPeerCertificate();
        const result = {
          validTo: new Date(cert.valid_to),
          authorized: socket.authorized,
          reason: socket.authorizationError?.toString(),
          fingerprint: cert.fingerprint256,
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

const VERIFY_FINGERPRINT =
  "On the server itself run: openssl s_client -connect 127.0.0.1:<port> </dev/null 2>/dev/null | openssl x509 -noout -fingerprint -sha256";

// Steps 1–3 run for real. Steps 4–6 run through the vendor connector; kinds without one are reported as skipped — never as passed.
export async function runDoctor(target: DoctorTarget): Promise<Check[]> {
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
      if (target.via) (await target.via()).destroy();
      else await tcp(target.host, target.port);
      checks.push({
        name: "Network",
        state: "ok",
        detail: target.via
          ? `Reached through SSH; port ${target.port} needn't be open on the network.`
          : `Port ${target.port} is open.`,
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
      const cert = await peerCertificate(target.host, target.port, target.via);
      const days = daysUntil(cert.validTo);
      if (days < 0)
        checks.push({
          name: "TLS",
          state: "fail",
          detail: "Certificate has expired.",
          fix: "Renew the certificate.",
        });
      else if (
        target.tlsFingerprint &&
        cert.fingerprint !== target.tlsFingerprint
      )
        checks.push({
          name: "TLS",
          state: "fail",
          detail: "Certificate changed since an admin trusted it.",
          fix: "If the certificate was renewed on purpose, forget the old one and trust the new one after checking it. Otherwise treat this as possible interception.",
          fingerprint: cert.fingerprint,
        });
      else if (target.tlsFingerprint)
        checks.push({
          name: "TLS",
          state: days < 30 ? "warn" : "ok",
          detail: `Trusted certificate (pinned), valid ${days} days.`,
          ...(days < 30 && {
            fix: "Plan the renewal, then trust the new certificate.",
          }),
        });
      else if (!cert.authorized)
        checks.push({
          name: "TLS",
          state: "warn",
          detail: `Certificate not trusted (${cert.reason ?? "unknown"}), valid ${days} days.`,
          fix: `Compare the fingerprint below with the server's own, then trust it. ${VERIFY_FINGERPRINT.replace("<port>", String(target.port))}`,
          fingerprint: cert.fingerprint,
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

  const later = ["Login", "Permission", "Test query"];
  if (target.kind !== "splunk") {
    const pending = `Needs the ${target.kind} connector — not installed yet.`;
    for (const name of later)
      checks.push({ name, state: "skip", detail: pending });
  } else if (checks[1].state !== "ok") later.forEach(blocked);
  else
    checks.push(
      ...(await splunkChecks({
        host: target.host,
        port: target.port,
        useTls: target.useTls,
        tlsFingerprint: target.tlsFingerprint,
        via: target.via,
        username: target.username,
        token: target.secret,
      })),
    );
  return checks;
}
