import { query } from "../db";
import { adapterOf } from "./registry";
import type { Enrollment } from "./types";

/** Creates missing step rows and leaves existing ones alone, so a repeated run continues where it was. */
export async function ensureSteps(e: Enrollment): Promise<void> {
  const steps = adapterOf(e.provider)?.steps(e) ?? [];
  for (const [i, s] of steps.entries())
    await query(
      `INSERT INTO enrollment_steps (enrollment_id, key, stage, title, position) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (enrollment_id, key) DO UPDATE SET stage = EXCLUDED.stage, title = EXCLUDED.title, position = EXCLUDED.position`,
      [e.id, s.key, s.stage, s.title, i],
    );
}
