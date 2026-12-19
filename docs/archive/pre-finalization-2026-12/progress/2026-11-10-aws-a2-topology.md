# 2026-11-10 · AWS Account Intelligence A2: automatic architecture diagram

Plan: `docs/AWS_ACCOUNT_INTELLIGENCE_PLAN.md` §7. Built on A1 discovery; nothing is drawn by hand.

## What changed
- **Topology builder** `server/src/aws/topology.ts` (pure, tested): arranges discovered resources the way AWS diagrams
  do. Account → Region → VPC → Availability Zone columns → subnets, public first. A subnet's tier comes from its
  route table (explicit association, else the VPC's main table): a default route to an internet gateway is public;
  a default route elsewhere (NAT, transit, appliance) is private; no default route is isolated. The route is kept as
  evidence.
  - **Placement:** instances (with their volumes, extra interfaces, Elastic IP, Auto Scaling group), NAT gateways and
    stray network interfaces sit in their subnet. Gateways and gateway endpoints sit on the VPC edge. Load balancers
    get a row across the AZs. VPC Lambda, interface endpoints, Auto Scaling and databases that can't be tied to one
    subnet go in an "across the VPC" lane. A database is placed by its AZ within its subnet group and marked
    "≈ placed".
  - **Outside any VPC:** buckets, loose volumes and addresses, and a Resource Explorer summary go in a Regional
    services lane.
- **Edges, each with its AWS evidence:**
  - Configured: subnet → route targets (one edge per target, destinations as evidence), load balancer → registered
    targets (through listener and target group), peering, transit attachments, VPN, Internet → internet gateway,
    security group → security group, and Internet → security group for rules open to `0.0.0.0/0` / `::/0`.
  - Inferred (dashed, "suggestion"): instance pairs a security-group rule would let connect.
  - Measured: designed in, shown as "not collected" (VPC Flow Logs need a separate approval).
  - An edge to something not drawn is dropped.
- **Health words** from AWS's own state only (EC2 status checks, NAT and load balancer state, VPN tunnels, target
  health, volume state). A security group open to the internet is flagged and names the rule.
- **API:** `GET /aws/topology?accountId&region` returns the model plus freshness per Region (oldest and newest read of
  the diagram's collectors, incomplete reads, collector heartbeat). `POST /aws/topology/layout` saves a person's
  positions per view. Migration `202611291000_aws_topology_layouts.sql`.
- **Web** `pages/AwsTopology.tsx`, `pages/awsLayout.ts` (deterministic layout, React Flow 12 nested groups):
  - Two views: Architecture & network, and Security relationships (`?view=security`).
  - Interaction: zoom, pan, minimap, find and zoom to matches, layer toggles (routes, load balancing, connectivity,
    suggestions), collapse a VPC. Click any box for the resource drawer (configuration, relationships with evidence,
    changes) and any line for its evidence.
  - Positions: drag resources inside their box (saved per view, Reset layout).
  - Status and legend: a freshness line ("Diagram as of …", incomplete reads, "this isn't real time") and a legend.
- **Icons:** official AWS Architecture Icons (package 2026-07-31), unmodified, only the 40 used, in
  `web/public/aws-icons/` with a README on source and terms.

## Tests
- Unit: 9 new for the builder (tiers and their evidence, main route table, placement, volumes inside instances, "≈
  placed" databases, services lane, configured / security / inferred edges, open security group, no dangling edges).
  Server 403 pass. Web build clean.
- Throwaway stack with a fixture inventory (test data only, never in OpsX or the lab): diagram checked in dark and
  light themes, security view, resource drawer from a node. Smoke test with 3 topology checks.
- Not tested here: the real Stockholm account (no AWS access from the dev machine). After `git pull` and the A1
  policy, the diagram draws itself from the account within one collector cycle.

## Unsupported (later)
Dependency and blast-radius views (C / D), more than one account on one canvas, Classic Load Balancers, ECS / EKS
inside subnets (C), measured traffic (needs Flow Logs approval). Edge routing is orthogonal (smoothstep) and can cross
boxes on dense VPCs.
