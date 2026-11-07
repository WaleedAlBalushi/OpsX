import type { NodeType } from "./types";

// The node library. Node modules register themselves here; the engine and the editor read only this registry.
// ADR-0009: class "change" is refused until ADR-0010 is accepted and this switch is changed with it.
const CHANGES_ALLOWED = false;

const nodes = new Map<string, NodeType>();

export const keyOf = (type: string, version: number) => `${type}@${version}`;

export function register(n: NodeType) {
  if (n.class === "change" && !CHANGES_ALLOWED)
    throw new Error(
      `${n.type}: external change nodes are disabled (ADR-0009; needs ADR-0010).`,
    );
  const k = keyOf(n.type, n.version);
  if (nodes.has(k)) throw new Error(`Node type ${k} is registered twice.`);
  nodes.set(k, n);
}

export function nodeType(key: string): NodeType | undefined {
  return nodes.get(key);
}

export function allNodeTypes(): NodeType[] {
  return [...nodes.values()];
}

// What the editor needs to draw palettes and forms (never the execute functions).
export function catalog() {
  return allNodeTypes().map((n) => ({
    key: keyOf(n.type, n.version),
    type: n.type,
    version: n.version,
    title: n.title,
    category: n.category,
    class: n.class,
    description: n.description,
    fields: n.fields,
    ports: n.ports ?? ["out"],
    targets: n.targets ?? [],
    retrySafe: n.retrySafe,
  }));
}
