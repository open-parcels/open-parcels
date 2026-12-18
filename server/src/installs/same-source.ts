import { parseRepositoryUrl, type Repository } from "./forge.js";
import { InstallError } from "./install-error.js";

/**
 * Installing an id that is installed from another source would hand its connections, secrets and
 * sessions to other code: refused with reason `other_source` until the owner confirms (AU-1-40).
 */
export function otherSource(
  installed: readonly { readonly kind: string; readonly id: string; readonly repository: string }[],
  kind: string,
  id: string,
  repository: string,
): void {
  const existing = installed.find((entry) => entry.kind === kind && entry.id === id);
  if (existing === undefined || existing.repository === repository) return;
  throw new InstallError(
    "other_source",
    `${kind} ${id} is installed from ${existing.repository}; replacing it hands its connections to this code.`,
  );
}

/** A repository address the install routes accept, or `bad_url`. */
export function repositoryAt(url: string): Repository {
  try {
    return parseRepositoryUrl(url);
  } catch (error) {
    throw new InstallError("bad_url", (error as Error).message);
  }
}
