import { describe, expect, it } from "vitest";
import { randomBytes } from "crypto";
import { proofPublicKey, signProof, verifyProof } from "./proof-signing";

const master = randomBytes(32).toString("base64");

describe("proof signing", () => {
  it("a signed proof verifies; any change to it does not", () => {
    const payload = '{"events":5000,"subject":"opsx_aster/fw1"}';
    const s = signProof(payload, master);
    expect(verifyProof(payload, s.signature, master)).toBe(true);
    expect(
      verifyProof(payload.replace("5000", "8000"), s.signature, master),
    ).toBe(false);
    expect(verifyProof(payload, "not-a-signature", master)).toBe(false);
  });
  it("the key comes from the master key: same key id every time, another master key cannot verify", () => {
    expect(proofPublicKey(master).keyId).toBe(signProof("x", master).keyId);
    expect(proofPublicKey(master).pem).toContain("BEGIN PUBLIC KEY");
    const other = randomBytes(32).toString("base64");
    expect(proofPublicKey(other).keyId).not.toBe(proofPublicKey(master).keyId);
    expect(verifyProof("x", signProof("x", master).signature, other)).toBe(
      false,
    );
  });
});
