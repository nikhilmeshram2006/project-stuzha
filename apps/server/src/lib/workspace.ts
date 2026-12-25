import { promises as fs } from "node:fs";
import path from "node:path";

/**
 * Base directory that holds one workspace directory per account. Configurable so
 * a deployment can point it at a mounted volume, the same way STUZHA_WORKSPACE
 * configured the old shared root.
 */
export const WORKSPACE_BASE = path.resolve(
  process.env.STUZHA_WORKSPACES ?? "workspaces/users"
);

/**
 * The pre-isolation shared root. Nothing writes to it any more; startup only
 * reads it to report content that has not been moved into an account directory.
 */
export const LEGACY_WORKSPACE_ROOT = path.resolve(
  process.env.STUZHA_WORKSPACE ?? "workspaces/default"
);

// A Prisma cuid is alphanumeric, so it is safe as a single directory name. The
// check keeps a malformed id from ever reaching the filesystem as a path.
const USER_ID_PATTERN = /^[A-Za-z0-9]{1,64}$/;

/**
 * The workspace root for one account. Derived from the session user id rather
 * than stored in a column: the id is immutable, and a derived path cannot be
 * pointed at another directory by a database write.
 */
export function workspaceRootFor(userId: string): string {
  if (!USER_ID_PATTERN.test(userId)) {
    throw new Error("Invalid user id for a workspace root.");
  }

  const root = path.resolve(WORKSPACE_BASE, userId);

  if (root !== path.join(WORKSPACE_BASE, userId)) {
    throw new Error("Workspace root is outside the workspace base.");
  }

  return root;
}

/** Resolves an account's root and creates it if it does not exist yet. */
export async function ensureWorkspaceRoot(userId: string): Promise<string> {
  const root = workspaceRootFor(userId);

  await fs.mkdir(root, { recursive: true });

  return root;
}

/**
 * Turns a client-supplied relative path into an absolute path inside `root`,
 * or throws. This is the one path check every workspace-facing surface uses,
 * so a new surface cannot invent a weaker one.
 */
export function safePath(root: string, relativePath: unknown): string {
  if (typeof relativePath !== "string") {
    throw new Error("A file path is required.");
  }

  const normalized = relativePath.replace(/\\/g, "/");

  if (
    normalized.startsWith("/") ||
    /^[a-zA-Z]:/.test(normalized) ||
    normalized.split("/").some((part) => part === "..")
  ) {
    throw new Error("Invalid workspace path.");
  }

  const resolved = path.resolve(root, normalized || ".");

  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    throw new Error("Path is outside the workspace.");
  }

  return resolved;
}

/**
 * Refuses any path whose components include a symbolic link, so a link planted
 * in a workspace cannot be used to read or write outside it.
 */
export async function rejectSymlinkPath(root: string, target: string) {
  let current = root;
  const relative = path.relative(root, target);

  for (const part of relative.split(path.sep).filter(Boolean)) {
    current = path.join(current, part);

    try {
      const stat = await fs.lstat(current);

      if (stat.isSymbolicLink()) {
        throw new Error("Symbolic links are not allowed in the workspace.");
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw error;
      }
    }
  }
}
