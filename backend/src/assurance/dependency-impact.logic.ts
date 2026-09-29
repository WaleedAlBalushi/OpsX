export interface DependencyEdge {
  dependentId: string;
  dependencyId: string;
}

export function findAffectedComponents(
  failedComponentId: string,
  dependencies: DependencyEdge[],
): string[] {
  const affected = new Set<string>();
  const queue = [failedComponentId];

  while (queue.length > 0) {
    const current = queue.shift()!;

    for (const dependency of dependencies) {
      if (
        dependency.dependencyId === current &&
        !affected.has(dependency.dependentId)
      ) {
        affected.add(dependency.dependentId);
        queue.push(dependency.dependentId);
      }
    }
  }

  return [...affected];
}
