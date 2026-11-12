import { describe, expect, it } from "vitest";
import { policyDocument } from "./policy";
describe("committed Stockholm lab policy", () => {
  it("matches the generator (regenerate deploy/aws/OpsX-EC2-Role-policy.json when collectors change)", async () => {
    const { readFileSync } = await import("node:fs");
    const { billingPolicy } = await import("./billing");
    const want = policyDocument([], ["eu-north-1"]);
    want.Statement.push(...(billingPolicy().Statement as never[]));
    const file = JSON.parse(
      readFileSync(
        `${__dirname}/../../../deploy/aws/OpsX-EC2-Role-policy.json`,
        "utf8",
      ),
    );
    expect(file).toEqual(want);
  });
});
