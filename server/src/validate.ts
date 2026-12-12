// Reads and checks request fields. A bad value becomes a 400 that names the field.
import { BadRequestException } from "@nestjs/common";

type Body = Record<string, unknown> | undefined;

export function text(
  body: Body,
  key: string,
  opts: { max?: number; optional?: boolean } = {},
): string | null {
  const raw = body?.[key];
  if (raw === undefined || raw === null || raw === "") {
    if (opts.optional) return null;
    throw new BadRequestException(`${key} is required.`);
  }
  if (typeof raw !== "string")
    throw new BadRequestException(`${key} must be text.`);
  const value = raw.trim();
  if (!value && !opts.optional)
    throw new BadRequestException(`${key} is required.`);
  if (value.length > (opts.max ?? 200))
    throw new BadRequestException(`${key} is too long.`);
  return value || null;
}

export function req(body: Body, key: string, max?: number): string {
  return text(body, key, { max }) as string;
}

export function oneOf<T extends string>(
  body: Body,
  key: string,
  allowed: readonly T[],
  fallback?: T,
): T {
  const raw = body?.[key];
  if ((raw === undefined || raw === "") && fallback) return fallback;
  if (typeof raw !== "string" || !allowed.includes(raw as T)) {
    throw new BadRequestException(
      `${key} must be one of: ${allowed.join(", ")}.`,
    );
  }
  return raw as T;
}

export function int(body: Body, key: string, min: number, max: number): number {
  const n = Number(body?.[key]);
  if (!Number.isInteger(n) || n < min || n > max)
    throw new BadRequestException(
      `${key} must be a whole number ${min}–${max}.`,
    );
  return n;
}

export function bool(body: Body, key: string, fallback: boolean): boolean {
  const raw = body?.[key];
  return typeof raw === "boolean" ? raw : fallback;
}

export function uuid(value: string): string {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      value,
    )
  )
    throw new BadRequestException("Invalid id.");
  return value;
}

/** Sign-in name: stored in lower case, 3–32 characters. Same rule as the database (users_username_format). */
export function username(body: Body, key = "username"): string {
  const value = req(body, key, 64).toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(value))
    throw new BadRequestException(
      "A username is 3–32 characters: letters, digits, dot, dash or underscore, starting with a letter or digit.",
    );
  return value;
}

/** An email that may be left out (null). */
export function optionalEmail(body: Body, key = "email"): string | null {
  return text(body, key, { optional: true, max: 254 }) ? email(body, key) : null;
}

export function email(body: Body, key = "email"): string {
  const value = req(body, key, 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))
    throw new BadRequestException("Enter a valid email address.");
  return value;
}
