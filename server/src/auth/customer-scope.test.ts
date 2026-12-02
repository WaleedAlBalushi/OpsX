import { describe, expect, it } from "vitest";
import { allowedCustomers, NOT_DECLARED, NOT_YOURS, scopeProblem } from "./customer-scope";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

describe("customer scope", () => {
  it("doesn't touch users who see every customer", () => {
    expect(scopeProblem(undefined, null, {})).toBeNull();
    expect(scopeProblem({ param: "id" }, null, { id: B })).toBeNull();
    expect(allowedCustomers({ customers: null })).toBeNull();
  });
  it("fails closed for a limited user: an undeclared route is refused", () => {
    expect(scopeProblem(undefined, new Set([A]), {})).toBe(NOT_DECLARED);
    expect(scopeProblem(undefined, new Set(), {})).toBe(NOT_DECLARED);
  });
  it("checks the customer in the address", () => {
    expect(scopeProblem({ param: "id" }, new Set([A]), { id: A.toUpperCase() })).toBeNull();
    expect(scopeProblem({ param: "id" }, new Set([A]), { id: B })).toBe(NOT_YOURS);
    expect(scopeProblem({ param: "id" }, new Set([A]), {})).toBe(NOT_YOURS);
  });
  it("lets declared global and filtered routes through, and hands the handler its list", () => {
    expect(scopeProblem("global", new Set(), {})).toBeNull();
    expect(scopeProblem("filtered", new Set([A]), {})).toBeNull();
    expect(allowedCustomers({ customers: new Set([A]) })).toEqual([A]);
  });
});
