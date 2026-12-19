// @opsx/assurance: the SOC rules, pure (no I/O). Ported from main 0d33fee with their tests.
// Expectation + evidence → result (checks), result → state words (states), open alarms → situations,
// past cases (known), licence usage explanation (investigate), KPIs, lab scenario judging, baselines,
// and the notification text. Storage, schedules and sending live in apps/worker and apps/api.
export * from "./checks";
export * from "./states";
export * from "./baseline";
export * from "./situations";
export * from "./known";
export * from "./investigate";
export * from "./kpis";
export * from "./lab";
export * from "./notify-format";
