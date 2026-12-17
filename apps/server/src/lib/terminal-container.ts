import { spawn } from "node:child_process";
import * as pty from "node-pty";

import { workspaceRootFor } from "./workspace.js";

/**
 * Per-account terminal containers.
 *
 * The terminal used to be a shell spawned on the host as the account that runs
 * the server. The working directory was the signed-in user's workspace, but
 * nothing stopped the shell from leaving it and reading every other account's
 * files. This module starts one container per account instead, with only that
 * account's workspace directory bind-mounted, so a shell cannot see another
 * account's files even as root inside the container.
 *
 * One container per account, started on first use, reused for every terminal
 * session that account opens, and removed after an idle period or at shutdown.
 * Each terminal session is a separate `docker exec` shell inside it, so a
 * reconnect gets a fresh shell but keeps the same container.
 */

const NAME_PREFIX = "stuzha-term-";
const WORKSPACE_TARGET = "/workspace";
const HOME_TARGET = "/home/dev";
const LABEL_MARKER = "stuzha.terminal";
const LABEL_USER = "stuzha.terminal.user";

// A development terminal compiles, installs packages and runs test runners, so
// the ceilings are far above the ones used for one-off code execution. They are
// still ceilings: a runaway build cannot take the host down.
const MEMORY_LIMIT = "1g";
const CPU_LIMIT = "1";
const PIDS_LIMIT = "512";

export type TerminalSize = { cols: number; rows: number };

export type TerminalHandle = {
  /** The pseudo-terminal that bridges the socket and the container shell. */
  pty: pty.IPty;
  /** Container name, useful for logs and for telling the user what ran. */
  container: string;
  /**
   * Marks this session finished. Called on shell exit and on disconnect; safe
   * to call more than once.
   */
  release: () => void;
};

/** Raised when the terminal cannot be started at all. Never swallowed. */
export class TerminalUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TerminalUnavailableError";
  }
}

type AccountTerminal = {
  container: string;
  sessions: number;
  idleTimer: NodeJS.Timeout | null;
};

const terminals = new Map<string, AccountTerminal>();
const pending = new Map<string, Promise<AccountTerminal>>();

let shuttingDown = false;

function image(): string {
  return process.env.STUZHA_TERMINAL_IMAGE ?? "stuzha-terminal:latest";
}

function idleMs(): number {
  const minutes = Number(process.env.STUZHA_TERMINAL_IDLE_MINUTES ?? 30);

  return (Number.isFinite(minutes) && minutes > 0 ? minutes : 30) * 60_000;
}

export function containerName(userId: string): string {
  // workspaceRootFor already rejects anything that is not a plain alphanumeric
  // id, and a Docker container name has to stay in that same safe alphabet.
  workspaceRootFor(userId);

  return `${NAME_PREFIX}${userId}`;
}

/**
 * The user the shell runs as inside its container. Matching the account that
 * owns the workspace files keeps them writable from the terminal and keeps the
 * files it creates owned by the same account. It is never root unless the
 * server itself runs as root, which is not how it is meant to be deployed.
 */
function containerUser(): { spec: string; uid: string; gid: string } {
  const uid = typeof process.getuid === "function" ? process.getuid() : 1000;
  const gid = typeof process.getgid === "function" ? process.getgid() : 1000;

  return { spec: `${uid}:${gid}`, uid: String(uid), gid: String(gid) };
}

/**
 * Container flags, and why each one is here or not here.
 *
 * Kept from the code-execution runner: --cap-drop ALL, no-new-privileges,
 * memory / cpu / pids limits, and a non-root user.
 *
 * Dropped on purpose: --read-only and --network none. A development terminal
 * has to install packages, write build output and reach the network, and a
 * read-only, offline shell would be useless. The filesystem it can write is
 * its own container layer plus its own workspace directory, and the network it
 * can reach is the host's, which is what a development shell needs.
 */
function containerArgs(userId: string, root: string): string[] {
  const user = containerUser();

  return [
    // A development shell is expected to reach the network, so the default
    // bridge network stays. There is no host networking and no extra capability.
    "--network", "bridge",
    "--memory", MEMORY_LIMIT,
    "--memory-swap", MEMORY_LIMIT,
    "--cpus", CPU_LIMIT,
    "--pids-limit", PIDS_LIMIT,
    "--cap-drop", "ALL",
    "--security-opt", "no-new-privileges",
    "--user", user.spec,
    // The home directory is a tmpfs owned by the container user, so tools can
    // write to $HOME whatever uid the server runs as. Nothing there outlives
    // the container; the workspace mount is the only durable place.
    "--tmpfs", `${HOME_TARGET}:rw,size=256m,uid=${user.uid},gid=${user.gid},mode=0700`,
    // /tmp stays writable and executable: compilers and installers put real
    // binaries there, so the noexec used by the execution runner would break it.
    "--tmpfs", "/tmp:rw,size=256m",
    // The only host path this container can see.
    "--mount", `type=bind,source=${root},target=${WORKSPACE_TARGET}`,
    "--workdir", WORKSPACE_TARGET,
    "--env", `HOME=${HOME_TARGET}`,
    "--env", "LANG=C.UTF-8",
    "--label", `${LABEL_MARKER}=1`,
    "--label", `${LABEL_USER}=${userId}`,
  ];
}

type DockerResult = { code: number | null; stdout: string; stderr: string };

function docker(args: string[]): Promise<DockerResult> {
  return new Promise((resolve, reject) => {
    const child = spawn("docker", args, {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";

    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });

    child.once("error", (error: NodeJS.ErrnoException) => {
      const missing = error.code === "ENOENT" || error.code === "EACCES";

      reject(
        new TerminalUnavailableError(
          missing
            ? "The terminal runs in a container, and the Docker command could not be run on this machine. Install Docker, make sure it is on the PATH and running, then reconnect. The terminal will not fall back to a shell on the host."
            : `Could not run the Docker command: ${error.message}`
        )
      );
    });

    child.once("close", (code) => resolve({ code, stdout, stderr }));
  });
}

function daemonUnavailable(stderr: string) {
  return /cannot connect to the docker daemon|is the docker daemon running|error during connect|docker daemon is not running|open \/\/\.\/pipe\/docker/i.test(
    stderr
  );
}

function failure(stderr: string, fallback: string): TerminalUnavailableError {
  const detail = stderr.trim();

  if (daemonUnavailable(detail)) {
    return new TerminalUnavailableError(
      "The terminal runs in a container, and the Docker daemon is not reachable. Start Docker and reconnect. The terminal will not fall back to a shell on the host."
    );
  }

  return new TerminalUnavailableError(detail || fallback);
}

type ContainerState = {
  running: boolean;
  image: string;
  workspaceSource: string;
};

async function inspectContainer(name: string): Promise<ContainerState | null> {
  const result = await docker([
    "inspect",
    "--format",
    '{{.State.Running}}|{{.Config.Image}}|{{range .Mounts}}{{if eq .Destination "/workspace"}}{{.Source}}{{end}}{{end}}',
    name,
  ]);

  if (result.code === 0) {
    const [running, imageName, workspaceSource] = result.stdout.trim().split("|");

    return {
      running: running === "true",
      image: imageName ?? "",
      workspaceSource: workspaceSource ?? "",
    };
  }

  // A missing container is the normal first-use case. Anything else is real.
  if (/no such (object|container)/i.test(result.stderr)) {
    return null;
  }

  throw failure(result.stderr, `Could not inspect container ${name}.`);
}

async function removeContainer(name: string) {
  const result = await docker(["rm", "-f", name]);

  // Removing something that is already gone is fine; other errors are not.
  if (result.code !== 0 && !/no such (object|container)/i.test(result.stderr)) {
    throw failure(result.stderr, `Could not remove container ${name}.`);
  }
}

async function createContainer(userId: string, root: string, name: string) {
  const result = await docker([
    "run",
    "-d",
    // A real init process as PID 1, so a shell that exits leaves no zombies.
    "--init",
    "--name", name,
    ...containerArgs(userId, root),
    image(),
    // Keeps the container alive between terminal sessions.
    "tail", "-f", "/dev/null",
  ]);

  if (result.code !== 0) {
    throw failure(result.stderr, `Could not start the terminal container ${name}.`);
  }
}

/**
 * Starts the account's container if it is not running, or reuses the one that
 * is. A container left over from a previous server run is reused when it still
 * matches this account's workspace and image, and replaced when it does not.
 */
async function ensureContainer(
  userId: string,
  root: string
): Promise<AccountTerminal> {
  const name = containerName(userId);
  const existing = await inspectContainer(name);

  if (existing && existing.workspaceSource === root && existing.image === image()) {
    if (!existing.running) {
      const started = await docker(["start", name]);

      if (started.code !== 0) {
        throw failure(started.stderr, `Could not start container ${name}.`);
      }
    }
  } else {
    if (existing) {
      // Different workspace root or a rebuilt image: the old container is stale.
      await removeContainer(name);
    }

    await createContainer(userId, root, name);
  }

  const entry: AccountTerminal = { container: name, sessions: 0, idleTimer: null };

  terminals.set(userId, entry);

  return entry;
}

/** Serializes first use per account so two sockets cannot race `docker run`. */
function startOnce(userId: string, root: string): Promise<AccountTerminal> {
  const existing = terminals.get(userId);

  if (existing) {
    return Promise.resolve(existing);
  }

  const inFlight = pending.get(userId);

  if (inFlight) {
    return inFlight;
  }

  const attempt = ensureContainer(userId, root)
    .finally(() => pending.delete(userId));

  pending.set(userId, attempt);

  return attempt;
}

function clearIdleTimer(entry: AccountTerminal) {
  if (entry.idleTimer) {
    clearTimeout(entry.idleTimer);
    entry.idleTimer = null;
  }
}

async function stopContainer(userId: string) {
  const entry = terminals.get(userId);

  if (!entry) return;

  clearIdleTimer(entry);
  terminals.delete(userId);

  try {
    await removeContainer(entry.container);

    console.log(`Terminal container ${entry.container} stopped (idle).`);
  } catch (error) {
    console.error(
      `Could not remove idle terminal container ${entry.container}:`,
      error instanceof Error ? error.message : error
    );
  }
}

function releaseSession(userId: string) {
  const entry = terminals.get(userId);

  if (!entry) return;

  entry.sessions = Math.max(0, entry.sessions - 1);

  if (entry.sessions > 0 || shuttingDown) return;

  clearIdleTimer(entry);

  entry.idleTimer = setTimeout(() => {
    void stopContainer(userId);
  }, idleMs());

  entry.idleTimer.unref();
}

/**
 * Opens a shell for one account inside its own container. Throws
 * TerminalUnavailableError when Docker cannot provide one; there is no host
 * shell to fall back to.
 */
export async function createTerminal(
  userId: string,
  root: string,
  size: TerminalSize
): Promise<TerminalHandle> {
  const entry = await startOnce(userId, root);
  const cols = Math.max(20, Math.min(300, Number(size?.cols) || 100));
  const rows = Math.max(5, Math.min(100, Number(size?.rows) || 30));

  clearIdleTimer(entry);
  entry.sessions += 1;

  let released = false;

  const release = () => {
    if (released) return;

    released = true;
    releaseSession(userId);
  };

  try {
    const shell = pty.spawn(
      "docker",
      [
        "exec",
        "-i",
        "-t",
        "--user", containerUser().spec,
        "--workdir", WORKSPACE_TARGET,
        "--env", "TERM=xterm-256color",
        "--env", `HOME=${HOME_TARGET}`,
        entry.container,
        "/bin/bash",
        "-l",
      ],
      {
        name: "xterm-256color",
        cols,
        rows,
        // The container's environment is set by the flags above; nothing from
        // the server's environment is passed into the shell.
        env: {
          ...process.env,
          TERM: "xterm-256color",
        } as Record<string, string>,
      }
    );

    shell.onExit(() => release());

    return { pty: shell, container: entry.container, release };
  } catch (error) {
    release();

    throw new TerminalUnavailableError(
      `Could not open a shell in container ${entry.container}: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
}

/** Removes every terminal container this process started. */
export async function shutdownTerminals(): Promise<void> {
  shuttingDown = true;

  const entries = [...terminals.values()];

  terminals.clear();

  await Promise.all(
    entries.map(async (entry) => {
      clearIdleTimer(entry);

      try {
        await removeContainer(entry.container);
      } catch (error) {
        console.error(
          `Could not remove terminal container ${entry.container}:`,
          error instanceof Error ? error.message : error
        );
      }
    })
  );
}
