import { ValidationError } from "./errors.js";

export type ResolveProjectIdInput = {
  flag?: string;
  defaultProject?: string;
};

export function resolveProjectId(input: ResolveProjectIdInput): string {
  return resolveFromSources(input);
}

function resolveFromSources({
  flag,
  defaultProject,
}: ResolveProjectIdInput): string {
  if (flag) {
    return flag;
  }
  if (defaultProject) {
    return defaultProject;
  }
  throw new ValidationError(
    "Project not resolved: provide --project or set default_project in config",
  );
}
