import { ec2Port } from "@opsx/operations";

// Kept out of activities.ts: Temporal registers every function that module exports as an activity.

export type PortFactory = typeof ec2Port;
let factory: PortFactory = ec2Port;

export const portFactory = (): PortFactory => factory;

/** Test hook: integration tests run the operation activities against a fake EC2 (never set in the product). */
export function usePortFactoryForTests(f: PortFactory | null): void {
  factory = f ?? ec2Port;
}

export const sessionName = (number: string | number): string => `opsx-op-${number}`;
