# M5 · Packages drive setup and thresholds (idea, parked)

_Status: parked 2026-11-03 as a future plan. Nothing is built._

**The idea:** a service package (e.g. "Standard SOC", "Premium SOC") defines what a customer gets, and OpsX sets the
customer up from it.

| A package would define | Example |
|---|---|
| Which checks every customer on it must have | Every firewall and EDR host reporting; licence allowance; retention |
| Reporting levels per device type | Premium: firewalls Critical (10 min); Standard: firewalls High (30 min) |
| Retention promised | 90 days (Standard), 365 days (Premium) |
| Licence allowance | Per package or per contract |
| Response targets | MTTA 15 min (Premium) / 1 h (Standard) — feeds the Assurance KPIs |

**How it would work**
1. Choose a customer's package.
2. OpsX creates the expected checks and levels from the package (instead of approving one by one).
3. Discovery compares what the customer really has with the package: only the **differences** need a person
   ("package expects a firewall, none found", "host found that the package does not cover").
4. Changing the package shows what changes before it is applied, with a reason, versioned like every expectation.

**Related, already built:** reporting levels (M2.1), licence limit editing, Assurance KPIs (M4), the package list
(Service & Packages). Also connects to the M3 idea (retention promised by contract).

**Open questions for later:** package names and contents at Beyon; per-package or per-contract licence limits;
who may change a customer's package.
