import { describe, expect, it } from "vitest";
import {
  conditionProblem,
  decide,
  healthyStretch,
  type CondState,
} from "./change-verify";

const min = 60_000;
const s = (state: CondState["state"]): CondState => ({
  type: "checks_healthy",
  label: "x",
  state,
  detail: "d",
});

describe("change verification", () => {
  it("needs every condition, and fails what isn't met by the deadline", () => {
    expect(decide([], 10, 5).outcome).toBe("pending"); // no conditions: OpsX never verifies
    expect(decide([s("passed"), s("passed")], 10, 100).outcome).toBe(
      "verified",
    );
    expect(decide([s("passed"), s("pending")], 10, 100).outcome).toBe(
      "pending",
    );
    expect(decide([s("passed"), s("failed")], 10, 100).outcome).toBe("failed");
    const late = decide([s("passed"), s("pending")], 200, 100);
    expect(late.outcome).toBe("failed");
    expect(late.states[1]!.detail).toMatch(/Not met before the deadline/);
  });
  it("counts healthy time only from fresh results after the work and the last problem", () => {
    const t0 = 0;
    const now = 60 * min;
    expect(healthyStretch([], t0, 30, now)).toMatchObject({
      ok: false,
      why: "no result since the work",
    });
    // all healthy since the work, newest fresh
    expect(
      healthyStretch(
        [
          { at: 5 * min, condition: "healthy" },
          { at: 58 * min, condition: "healthy" },
        ],
        t0,
        30,
        now,
      ).ok,
    ).toBe(true);
    // a problem 20 min ago: only 20 min healthy
    expect(
      healthyStretch(
        [
          { at: 5 * min, condition: "healthy" },
          { at: 39 * min, condition: "broken" },
          { at: 40 * min, condition: "healthy" },
          { at: 58 * min, condition: "healthy" },
        ],
        t0,
        30,
        now,
      ),
    ).toMatchObject({ ok: false });
    // stale: no result for 30 min is not healthy
    expect(
      healthyStretch(
        [
          { at: 5 * min, condition: "healthy" },
          { at: 30 * min, condition: "healthy" },
        ],
        t0,
        10,
        now,
      ),
    ).toMatchObject({ ok: false, why: "no fresh result" });
    // results before the work don't count
    expect(
      healthyStretch([{ at: -60 * min, condition: "healthy" }], t0, 10, now),
    ).toMatchObject({ ok: false });
    expect(
      healthyStretch(
        [
          { at: 50 * min, condition: "degraded" },
          { at: 59 * min, condition: "degraded" },
        ],
        t0,
        5,
        now,
      ),
    ).toMatchObject({ ok: false, why: "now degraded" });
  });
  it("checks conditions before they are stored", () => {
    const id = "11111111-1111-1111-1111-111111111111";
    expect(
      conditionProblem({ type: "checks_healthy", minutes: 30, items: [id] }),
    ).toBeNull();
    expect(
      conditionProblem({ type: "checks_healthy", minutes: 1, items: [id] }),
    ).toMatch(/5–1440/);
    expect(
      conditionProblem({ type: "no_new_issues", hours: 24, items: [] }),
    ).toMatch(/at least one/);
    expect(conditionProblem({ type: "run_anything" })).toMatch(/Unknown/);
  });
});
