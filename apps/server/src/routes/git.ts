import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { Router } from "express";

import { ensureWorkspaceRoot, rejectSymlinkPath, safePath } from "../lib/workspace.js";

/**
 * Git source control for one account's workspace.
 *
 * Every command runs with the signed-in account's workspace root as its
 * working directory, and every path that comes from the client is resolved
 * through the same helpers the file API uses (`safePath` plus
 * `rejectSymlinkPath`). Commands are spawned with an argument array, never
 * through a shell, so a path or branch name cannot become shell syntax.
 *
 * There is no credential store here, so there is no push or pull: a remote
 * operation would need a token to live somewhere, and inventing a home for one
 * is a bigger decision than this route should make on its own.
 */

const GIT_TIMEOUT_MS = 10_000;
const STATUS_BUFFER = 4 * 1024 * 1024;
const LOG_BUFFER = 1024 * 1024;

/** Whole-tree diffs and per-file sides are cut here before they reach the client. */
const DIFF_LIMIT = 200_000;
const FILE_SIDE_LIMIT = 300_000;

const MAX_MESSAGE = 5_000;
const MAX_BRANCH = 120;

export type GitFileEntry = {
  path: string;
  /** Porcelain status letters, index then worktree, e.g. "M", " M", "??". */
  status: string;
  /** True when the entry lives in the index (staged). */
  staged: boolean;
};

type GitResult = { stdout: string; stderr: string; code: number };

class GitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GitError";
  }
}

function gitEnv(root: string): NodeJS.ProcessEnv {
  // HOME points at the workspace and system config is ignored, so a repository
  // cannot inherit a host credential helper, hook path or identity. Interactive
  // prompts are impossible by construction rather than by hoping.
  return {
    PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
    HOME: root,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
    GIT_ASKPASS: "true",
    GIT_OPTIONAL_LOCKS: "0",
    LC_ALL: "C",
  };
}

/**
 * Runs one git command inside `root`. Resolves with the exit code instead of
 * throwing on a non-zero status, because git uses non-zero codes for ordinary
 * answers ("no commits yet", "differences found").
 */
function runGit(root: string, args: string[], buffer = STATUS_BUFFER): Promise<GitResult> {
  return new Promise((resolve, reject) => {
    execFile(
      "git",
      ["-c", "core.quotepath=false", "-c", "core.pager=cat", ...args],
      {
        cwd: root,
        env: gitEnv(root),
        timeout: GIT_TIMEOUT_MS,
        maxBuffer: buffer,
        windowsHide: true,
        encoding: "utf8",
      },
      (error, stdout, stderr) => {
        if (error && (error as NodeJS.ErrnoException).code === "ENOENT") {
          reject(new GitError("Git is not installed on the server."));
          return;
        }

        if (error && typeof (error as { code?: unknown }).code === "string") {
          // Spawn-level failure: no usable git process ran at all.
          reject(new GitError(`Could not run git: ${(error as Error).message}`));
          return;
        }

        const result = error as (NodeJS.ErrnoException & { code?: number }) | null;

        if (error && (error as { killed?: boolean }).killed) {
          reject(new GitError("Git took too long and was stopped."));
          return;
        }

        resolve({
          stdout: String(stdout ?? ""),
          stderr: String(stderr ?? ""),
          code: typeof result?.code === "number" ? result.code : 0,
        });
      }
    );
  });
}

/** Runs git and throws the first line of git's own message when it fails. */
async function git(root: string, args: string[], buffer?: number): Promise<string> {
  const result = await runGit(root, args, buffer);

  if (result.code !== 0) {
    const reason = (result.stderr || result.stdout).trim().split("\n")[0];
    throw new GitError(reason || `git ${args[0]} failed.`);
  }

  return result.stdout;
}

async function isRepo(root: string): Promise<boolean> {
  const result = await runGit(root, ["rev-parse", "--is-inside-work-tree"]);

  return result.code === 0 && result.stdout.trim() === "true";
}

/** Whether HEAD points at a commit; false in a freshly initialised repository. */
async function hasHead(root: string): Promise<boolean> {
  const result = await runGit(root, ["rev-parse", "--verify", "--quiet", "HEAD"]);

  return result.code === 0;
}

async function currentBranch(root: string): Promise<string> {
  const result = await runGit(root, ["symbolic-ref", "--quiet", "--short", "HEAD"]);

  if (result.code === 0 && result.stdout.trim()) {
    return result.stdout.trim();
  }

  // Detached HEAD: report the short commit instead of inventing a branch name.
  const head = await runGit(root, ["rev-parse", "--short", "HEAD"]);

  return head.code === 0 ? `detached at ${head.stdout.trim()}` : "";
}

// --------------------------------------------------
// INPUT VALIDATION
// --------------------------------------------------

/**
 * Resolves a client-supplied path to a repository-relative path and refuses
 * anything that could be read as a git option.
 */
async function repositoryPath(root: string, value: unknown): Promise<string> {
  const target = safePath(root, value);

  await rejectSymlinkPath(root, target);

  const relative = path.relative(root, target).split(path.sep).join("/");

  if (!relative) {
    throw new GitError("Choose a file inside the workspace.");
  }

  if (relative.startsWith("-")) {
    throw new GitError("Invalid workspace path.");
  }

  if (relative.includes("\0") || relative.includes("\n")) {
    throw new GitError("Invalid workspace path.");
  }

  return relative;
}

async function repositoryPaths(root: string, value: unknown): Promise<string[]> {
  const list = Array.isArray(value) ? value : [value];

  if (list.length === 0 || list.length > 200) {
    throw new GitError("Choose between 1 and 200 files.");
  }

  const resolved: string[] = [];

  for (const item of list) {
    const next = await repositoryPath(root, item);

    if (!resolved.includes(next)) {
      resolved.push(next);
    }
  }

  return resolved;
}

/** Branch names are checked before they are ever handed to git. */
function branchName(value: unknown): string {
  if (typeof value !== "string") {
    throw new GitError("A branch name is required.");
  }

  const name = value.trim();

  if (
    name.length === 0 ||
    name.length > MAX_BRANCH ||
    name.startsWith("-") ||
    name.includes("..") ||
    name.includes("//") ||
    name.includes("@{") ||
    name.endsWith("/") ||
    name.endsWith(".") ||
    !/^[A-Za-z0-9._/-]+$/.test(name) ||
    name.split("/").some((part) => part === "" || part === "." || part === ".." || part.endsWith(".lock"))
  ) {
    throw new GitError("Invalid branch name.");
  }

  return name;
}

function commitMessage(value: unknown): string {
  if (typeof value !== "string") {
    throw new GitError("Enter a commit message.");
  }

  const message = value.trim();

  if (!message) {
    throw new GitError("Enter a commit message.");
  }

  if (message.length > MAX_MESSAGE) {
    throw new GitError("Commit message is too long.");
  }

  return message;
}

// --------------------------------------------------
// OUTPUT PARSING
// --------------------------------------------------

/**
 * Parses `git status --porcelain=v1 -z`. Records are NUL-separated; a rename or
 * copy carries the original path as one extra field, which is dropped because
 * the panel works with the path that exists now.
 */
export function parseStatus(output: string): GitFileEntry[] {
  const fields = output.split("\0");
  const entries: GitFileEntry[] = [];

  for (let index = 0; index < fields.length; index += 1) {
    const record = fields[index];

    if (!record || record.length < 4) continue;

    const code = record.slice(0, 2);
    const filePath = record.slice(3);

    if (code.includes("R") || code.includes("C")) {
      index += 1;
    }

    if (code === "??") {
      entries.push({ path: filePath, status: "??", staged: false });
      continue;
    }

    if (code === "!!") continue;

    const [indexCode, workCode] = [code[0], code[1]];

    if (indexCode !== " " && indexCode !== "?") {
      entries.push({ path: filePath, status: indexCode, staged: true });
    }

    if (workCode !== " ") {
      entries.push({ path: filePath, status: workCode, staged: false });
    }
  }

  return entries;
}

function truncate(value: string, limit: number) {
  if (value.length <= limit) {
    return { text: value, truncated: false };
  }

  return {
    text: value.slice(0, limit) + `\n\n… output truncated at ${limit} characters.\n`,
    truncated: true,
  };
}

function looksBinary(buffer: Buffer) {
  const sample = buffer.subarray(0, 8_000);

  return sample.includes(0);
}

// --------------------------------------------------
// ROUTES
// --------------------------------------------------

export const gitRouter = Router();

gitRouter.use(async (req, res, next) => {
  try {
    // Mounted behind requireAuth, so the user is always present here.
    await ensureWorkspaceRoot(req.user!.id);
    next();
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : "Workspace unavailable." });
  }
});

async function rootFor(req: { user?: { id: string } }): Promise<string> {
  return ensureWorkspaceRoot(req.user!.id);
}

gitRouter.get("/status", async (req, res) => {
  try {
    const root = await rootFor(req);

    if (!(await isRepo(root))) {
      res.json({ isRepo: false, branch: "", hasCommits: false, staged: [], unstaged: [], untracked: [] });
      return;
    }

    const [status, branch, head] = await Promise.all([
      git(root, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]),
      currentBranch(root),
      hasHead(root),
    ]);

    const entries = parseStatus(status);

    res.json({
      isRepo: true,
      branch,
      hasCommits: head,
      staged: entries.filter((entry) => entry.staged),
      unstaged: entries.filter((entry) => !entry.staged && entry.status !== "??"),
      untracked: entries.filter((entry) => entry.status === "??"),
    });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : "Could not read repository status." });
  }
});

gitRouter.post("/init", async (req, res) => {
  try {
    const root = await rootFor(req);

    if (await isRepo(root)) {
      throw new GitError("This workspace is already a git repository.");
    }

    await git(root, ["init", "-b", "main"]);

    res.json({ ok: true, branch: await currentBranch(root) });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : "Could not initialise the repository." });
  }
});

/** One side of a file's history, capped and flagged when it is binary. */
async function fileSide(root: string, spec: string): Promise<{ content: string; binary: boolean; truncated: boolean }> {
  const result = await runGit(root, ["show", spec], FILE_SIDE_LIMIT * 2);

  if (result.code !== 0) {
    return { content: "", binary: false, truncated: false };
  }

  const buffer = Buffer.from(result.stdout, "utf8");

  if (looksBinary(buffer)) {
    return { content: "", binary: true, truncated: false };
  }

  const cut = truncate(result.stdout, FILE_SIDE_LIMIT);

  return { content: cut.text, binary: false, truncated: cut.truncated };
}

gitRouter.get("/diff", async (req, res) => {
  try {
    const root = await rootFor(req);

    if (!(await isRepo(root))) {
      throw new GitError("This workspace is not a git repository.");
    }

    const relative = await repositoryPath(root, req.query.path);
    const staged = String(req.query.staged ?? "") === "1" || String(req.query.staged ?? "") === "true";
    const head = await hasHead(root);

    const original = head
      ? await fileSide(root, `HEAD:${relative}`)
      : { content: "", binary: false, truncated: false };

    let modified: { content: string; binary: boolean; truncated: boolean };

    if (staged) {
      // Staged view compares HEAD with the index, so the right-hand side is the
      // blob recorded in the index rather than the file on disk.
      modified = await fileSide(root, `:${relative}`);
    } else {
      const target = safePath(root, relative);

      try {
        const stat = await fs.stat(target);

        if (!stat.isFile()) {
          modified = { content: "", binary: false, truncated: false };
        } else if (stat.size > FILE_SIDE_LIMIT) {
          const buffer = Buffer.alloc(FILE_SIDE_LIMIT);
          const handle = await fs.open(target, "r");

          try {
            await handle.read(buffer, 0, FILE_SIDE_LIMIT, 0);
          } finally {
            await handle.close();
          }

          modified = {
            content: truncate(buffer.toString("utf8"), FILE_SIDE_LIMIT).text,
            binary: looksBinary(buffer),
            truncated: true,
          };
        } else {
          const buffer = await fs.readFile(target);

          modified = looksBinary(buffer)
            ? { content: "", binary: true, truncated: false }
            : { content: truncate(buffer.toString("utf8"), FILE_SIDE_LIMIT).text, binary: false, truncated: false };
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;

        // A deleted file has no working-tree side; the diff is the removal.
        modified = { content: "", binary: false, truncated: false };
      }
    }

    res.json({
      path: relative,
      staged,
      binary: original.binary || modified.binary,
      truncated: original.truncated || modified.truncated,
      original: original.content,
      modified: modified.content,
    });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : "Could not read the diff." });
  }
});

gitRouter.get("/diff/tree", async (req, res) => {
  try {
    const root = await rootFor(req);

    if (!(await isRepo(root))) {
      throw new GitError("This workspace is not a git repository.");
    }

    const head = await hasHead(root);

    // `git diff HEAD` covers staged and unstaged edits; untracked files are not
    // part of a tree diff, so they are listed separately by the status endpoint.
    const output = await git(
      root,
      head ? ["diff", "HEAD", "--no-color", "--no-ext-diff"] : ["diff", "--no-color", "--no-ext-diff"],
      DIFF_LIMIT * 4
    );

    const cut = truncate(output, DIFF_LIMIT);

    res.json({
      diff: cut.text,
      truncated: cut.truncated,
      includesUntracked: false,
      againstHead: head,
    });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : "Could not read the working-tree diff." });
  }
});

gitRouter.post("/stage", async (req, res) => {
  try {
    const root = await rootFor(req);
    const paths = await repositoryPaths(root, req.body?.paths);

    await git(root, ["add", "--", ...paths]);

    res.json({ ok: true, paths });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : "Could not stage those files." });
  }
});

gitRouter.post("/unstage", async (req, res) => {
  try {
    const root = await rootFor(req);
    const paths = await repositoryPaths(root, req.body?.paths);

    if (await hasHead(root)) {
      await git(root, ["restore", "--staged", "--", ...paths]);
    } else {
      // No commit yet: the index can only be emptied by removing the entries.
      await git(root, ["rm", "--cached", "--force", "--quiet", "--", ...paths]);
    }

    res.json({ ok: true, paths });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : "Could not unstage those files." });
  }
});

gitRouter.post("/commit", async (req, res) => {
  try {
    const root = await rootFor(req);
    const message = commitMessage(req.body?.message);

    if (!(await isRepo(root))) {
      throw new GitError("This workspace is not a git repository.");
    }

    const status = parseStatus(
      await git(root, ["status", "--porcelain=v1", "-z", "--untracked-files=all"])
    );

    if (!status.some((entry) => entry.staged)) {
      throw new GitError("Stage at least one change before committing.");
    }

    const user = req.user!;

    // The commit is authored by the signed-in account, passed per command so
    // the workspace never needs a git identity written into it.
    await git(root, [
      "-c",
      `user.name=${user.name}`,
      "-c",
      `user.email=${user.email}`,
      "commit",
      "--no-verify",
      "-m",
      message,
    ]);

    const head = await runGit(root, ["rev-parse", "--short", "HEAD"]);

    res.json({ ok: true, commit: head.stdout.trim(), branch: await currentBranch(root) });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : "Could not commit." });
  }
});

gitRouter.get("/log", async (req, res) => {
  try {
    const root = await rootFor(req);

    if (!(await isRepo(root)) || !(await hasHead(root))) {
      res.json({ commits: [] });
      return;
    }

    const requested = Number(req.query.limit ?? 20);
    const limit = Number.isFinite(requested) ? Math.min(100, Math.max(1, Math.trunc(requested))) : 20;

    const output = await git(
      root,
      ["log", `--max-count=${limit}`, "--pretty=format:%H%x1f%h%x1f%an%x1f%ae%x1f%at%x1f%s%x1e"],
      LOG_BUFFER
    );

    const commits = output
      .split("\x1e")
      .map((record) => record.replace(/^\n/, ""))
      .filter(Boolean)
      .map((record) => {
        const [hash, short, author, email, timestamp, subject] = record.split("\x1f");

        return {
          hash,
          short,
          author,
          email,
          subject,
          date: Number(timestamp) * 1000,
        };
      });

    res.json({ commits });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : "Could not read the log." });
  }
});

gitRouter.get("/branches", async (req, res) => {
  try {
    const root = await rootFor(req);

    if (!(await isRepo(root))) {
      res.json({ current: "", branches: [] });
      return;
    }

    const output = await git(root, [
      "for-each-ref",
      "--format=%(refname:short)%1f%(objectname:short)%1f%(HEAD)",
      "refs/heads",
    ]);

    const branches = output
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const [name, commit, marker] = line.split("\x1f");

        return { name, commit, current: marker === "*" };
      });

    res.json({ current: await currentBranch(root), branches });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : "Could not read branches." });
  }
});

gitRouter.post("/branch", async (req, res) => {
  try {
    const root = await rootFor(req);
    const name = branchName(req.body?.name);

    if (!(await isRepo(root))) {
      throw new GitError("This workspace is not a git repository.");
    }

    if (req.body?.checkout === false) {
      await git(root, ["branch", name]);
      res.json({ ok: true, branch: await currentBranch(root), created: name, checkedOut: false });
      return;
    }

    // `switch -c` refuses a name that already exists, which is the honest
    // answer here: creating a branch never silently moves an existing one.
    await git(root, ["switch", "-c", name]);

    res.json({ ok: true, branch: await currentBranch(root), created: name, checkedOut: true });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : "Could not create the branch." });
  }
});

gitRouter.post("/checkout", async (req, res) => {
  try {
    const root = await rootFor(req);
    const name = branchName(req.body?.name);

    if (!(await isRepo(root))) {
      throw new GitError("This workspace is not a git repository.");
    }

    await git(root, ["switch", name]);

    res.json({ ok: true, branch: await currentBranch(root) });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : "Could not switch branches." });
  }
});
