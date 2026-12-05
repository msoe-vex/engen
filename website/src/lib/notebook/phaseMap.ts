import type { ProjectPhase } from "@engineering-notebook/shared";

export function updatePhases(active: Array<ProjectPhase & { id: string }>, previous: Record<string, ProjectPhase>): Record<string, ProjectPhase> {
  const result: Record<string, ProjectPhase> = {};
  for (const [id, phase] of Object.entries(previous)) if (phase.deletedAt) result[id] = phase;
  for (const { id, ...phase } of active) result[id] = { ...phase, deletedAt: null };
  return result;
}
