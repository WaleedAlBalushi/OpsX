import { describe, expect, it } from "vitest";
import { optionalEmail, username } from "../validate";
import { setupAllowed } from "./credentials";

// First-admin setup needs nothing typed on localhost, and the one-time link everywhere else.
describe("setupAllowed", () => {
  const token = "0123456789abcdef0123456789abcdef";
  const local = { bind: "127.0.0.1", host: "localhost:15180", forwardedFor: "172.18.0.1", token: "", expected: token };

  it("allows localhost and tunnels without a token", () => {
    expect(setupAllowed(local)).toBe(true);
    expect(setupAllowed({ ...local, host: "127.0.0.1:5180" })).toBe(true);
    expect(setupAllowed({ ...local, forwardedFor: undefined })).toBe(true);
  });

  it("refuses a port bound to the network, even when the browser says localhost", () => {
    expect(setupAllowed({ ...local, bind: "0.0.0.0" })).toBe(false);
    expect(setupAllowed({ ...local, bind: "" })).toBe(false);
  });

  it("refuses another host name (public proxy, DNS rebinding) and a second proxy", () => {
    expect(setupAllowed({ ...local, host: "opsx.example.org" })).toBe(false);
    expect(setupAllowed({ ...local, host: "localhost.evil.example" })).toBe(false);
    expect(setupAllowed({ ...local, host: undefined })).toBe(false);
    expect(setupAllowed({ ...local, forwardedFor: "203.0.113.9, 172.18.0.1" })).toBe(false);
    expect(setupAllowed({ ...local, forwardedFor: ["203.0.113.9", "172.18.0.1"] })).toBe(false);
  });

  it("accepts only the exact token from anywhere, and an unset token opens nothing", () => {
    const remote = { ...local, bind: "0.0.0.0", host: "opsx.example.org" };
    expect(setupAllowed({ ...remote, token })).toBe(true);
    expect(setupAllowed({ ...remote, token: "nope" })).toBe(false);
    expect(setupAllowed({ ...remote, token: "", expected: "" })).toBe(false);
  });
});

describe("usernames", () => {
  it("are stored in lower case and follow the database rule", () => {
    expect(username({ username: " Waleed.Soc " })).toBe("waleed.soc");
    for (const bad of ["ab", "a b", "me@lab.io", ".dot", "x".repeat(33), "", "é-user"]) expect(() => username({ username: bad })).toThrow();
  });
  it("email may be left out, but a given one must be valid", () => {
    expect(optionalEmail({})).toBeNull();
    expect(optionalEmail({ email: "" })).toBeNull();
    expect(optionalEmail({ email: "A@Lab.io" })).toBe("a@lab.io");
    expect(() => optionalEmail({ email: "nope" })).toThrow();
  });
});
