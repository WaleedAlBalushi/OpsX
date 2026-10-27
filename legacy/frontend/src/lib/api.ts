export type AssuranceStatus =
  | 'HEALTHY'
  | 'WARNING'
  | 'CRITICAL'
  | 'UNKNOWN';

export interface Overview {
  customers: number;
  environments: number;
  components: number;
  integrations: number;
  assurance: {
    healthy: number;
    warning: number;
    critical: number;
    unknown: number;
  };
}

export interface Finding {
  id: string;
  customerId: string | null;
  environmentId: string | null;
  serviceId: string | null;
  componentId: string | null;
  customer: string | null;
  environment: string | null;
  service: string | null;
  component: string | null;
  pipelineStage: string | null;
  checkType: string;
  findingKey: string;
  status: AssuranceStatus;
  confidence: string;
  expected: Record<string, unknown> | null;
  actual: Record<string, unknown> | null;
  reason: string;
  troubleshooting: string;
  observedAt: string | null;
  evaluatedAt: string;
}

export interface TopologyNode {
  id: string;
  name: string;
  componentType: string;
  pipelineStage: string | null;
}

export interface Topology {
  customerId: string;
  customer: string;
  environmentId: string;
  environment: string;
  serviceId: string;
  service: string;
  scopeBasis: string;
  nodes: TopologyNode[];
  edges: {
    id: string;
    source: string;
    target: string;
    relationship: string;
  }[];
}

export async function getJson<T>(
  path: string,
  signal: AbortSignal,
): Promise<T> {
  const response = await fetch(`/api${path}`, { signal });

  if (!response.ok) {
    throw new Error(`Request failed: ${path} (${response.status})`);
  }

  return response.json();
}
