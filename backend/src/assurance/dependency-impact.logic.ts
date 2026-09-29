export interface DependencyEdge {
  dependentId: string;
  dependencyId: string;
}

export function findAffectedComponents(
  failedComponentId: string,
  dependencies: DependencyEdge[],
): string[] {
  const affected = new Set<string>();

  const visited = new Set<string>([
    failedComponentId,
  ]);

  const queue = [failedComponentId];

  while (queue.length > 0) {
    const current = queue.shift()!;

    for (const dependency of dependencies) {
      if (
        dependency.dependencyId === current &&
        !visited.has(dependency.dependentId)
      ) {
        visited.add(dependency.dependentId);
        affected.add(dependency.dependentId);

        queue.push(dependency.dependentId);
      }
    }
  }

  return [...affected];
}
