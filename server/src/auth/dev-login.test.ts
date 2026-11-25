import { afterEach, describe, expect, it } from "vitest";
import { devAutoLoginEmail } from "./dev-login";

// The temporary sign-in switch must be off by default and refuse to work beyond localhost.
describe("devAutoLoginEmail", () => {
  const saved = { email: process.env.OPSX_DEV_AUTO_LOGIN, bind: process.env.OPSX_BIND };
  afterEach(() => {
    process.env.OPSX_DEV_AUTO_LOGIN = saved.email;
    process.env.OPSX_BIND = saved.bind;
    if (saved.email === undefined) delete process.env.OPSX_DEV_AUTO_LOGIN;
    if (saved.bind === undefined) delete process.env.OPSX_BIND;
  });

  it("is off when the setting is empty", () => {
    process.env.OPSX_DEV_AUTO_LOGIN = "";
    expect(devAutoLoginEmail()).toBeNull();
  });

  it("names the user when bound to localhost", () => {
    process.env.OPSX_DEV_AUTO_LOGIN = " Owner@Example.org ";
    process.env.OPSX_BIND = "127.0.0.1";
    expect(devAutoLoginEmail()).toBe("owner@example.org");
  });

  it("refuses when the port is bound beyond localhost", () => {
    process.env.OPSX_DEV_AUTO_LOGIN = "owner@example.org";
    process.env.OPSX_BIND = "0.0.0.0";
    expect(devAutoLoginEmail()).toBeNull();
  });
});
