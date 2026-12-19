import { ArgumentsHost, Catch, HttpException, HttpStatus, type ExceptionFilter } from "@nestjs/common";
import type { Problem, Stage } from "@opsx/contracts";
import type { Response } from "express";
import { z } from "zod";

// Every error leaves the API as RFC 9457 problem details with an OpsX kind (docs/02-architecture.md §5).

export class ProblemError extends HttpException {
  constructor(problem: Problem) {
    super(problem, problem.status);
  }
}

export const problems = {
  invalid: (detail: string, issues?: Problem["issues"]) =>
    new ProblemError({ status: 400, title: "Invalid request", kind: "invalid", detail, issues }),
  unauthorized: (detail = "Sign in required.") =>
    new ProblemError({ status: 401, title: "Not signed in", kind: "unauthorized", detail }),
  forbidden: (detail = "Your role does not allow this.", stage?: Stage) =>
    new ProblemError({ status: 403, title: "Not allowed", kind: "forbidden", detail, stage }),
  notFound: (what = "That item") =>
    new ProblemError({
      status: 404,
      title: "Not found",
      kind: "not_found",
      detail: `${what} doesn't exist or isn't visible to you.`,
    }),
  conflict: (detail: string) => new ProblemError({ status: 409, title: "Conflict", kind: "conflict", detail }),
  rateLimited: (detail: string) =>
    new ProblemError({ status: 429, title: "Too many attempts", kind: "rate_limited", detail }),
  unavailable: (detail: string) => new ProblemError({ status: 503, title: "Unavailable", kind: "unavailable", detail }),
};

/** Parses a body with a contract schema; a failure becomes a 400 with one message per field. */
export function parse<S extends z.ZodType>(schema: S, body: unknown): z.infer<S> {
  const r = schema.safeParse(body ?? {});
  if (r.success) return r.data;
  throw problems.invalid(
    "Some fields need attention.",
    r.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
  );
}

interface PgError {
  code?: string;
  constraint?: string;
}

@Catch()
export class ProblemFilter implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    let p: Problem;
    if (error instanceof ProblemError) p = error.getResponse() as Problem;
    else if (error instanceof HttpException) {
      const s = error.getStatus();
      p = {
        status: s,
        title: s === 404 ? "Not found" : "Request failed",
        kind: s === 404 ? "not_found" : s === 403 ? "forbidden" : s === 401 ? "unauthorized" : "invalid",
        detail: error.message,
      };
    } else if ((error as PgError)?.code === "23505")
      p = { status: 409, title: "Conflict", kind: "conflict", detail: "An item with the same name already exists." };
    else if ((error as PgError)?.code === "42501")
      // RLS or a missing grant: the row is outside this request's scope. Never reveal more than that.
      p = {
        status: 404,
        title: "Not found",
        kind: "not_found",
        detail: "That item doesn't exist or isn't visible to you.",
      };
    else {
      console.error("[api] unhandled", error);
      p = {
        status: HttpStatus.INTERNAL_SERVER_ERROR,
        title: "Internal error",
        kind: "internal",
        detail: "Something failed on the server; it was logged.",
      };
    }
    res.status(p.status).type("application/problem+json").json(p);
  }
}
