import { Controller, Get, Req } from "@nestjs/common";
import { allowedCustomers, CustomerScope } from "../auth/customer-scope";
import { Roles, type AuthedRequest } from "../auth/guard";
import { siemConnections } from "./adapters";

// What each connected SIEM can do, from what OpsX last verified (ADR-0019). Shown on Add connection.
@Controller("siem")
@Roles("viewer", "engineer", "soc_lead", "admin")
export class SiemController {
  // The SIEM connections with what each one can do (capabilities with their reason).
  @Get("connections")
  @CustomerScope("filtered")
  async connections(@Req() req: AuthedRequest) {
    return { connections: await siemConnections(allowedCustomers(req.auth)) };
  }
}
