
import "dotenv/config";

import { createServer } from "node:http";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer as createNetServer } from "node:net";
import path from "node:path";
import { promises as fs } from "node:fs";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import { Server } from "socket.io";

import { executeCode } from "../../../execution-engine/workers/docker-runner.js";
import {
  prisma,
  connectDatabase,
  disconnectDatabase,
} from "./lib/prisma.js";
import {
  authRouter,
  readSessionCookie,
  requireAuth,
  resolveSession,
} from "./routes/auth.js";
import type { PublicUser } from "./routes/auth.js";
import {
  LEGACY_WORKSPACE_ROOT,
  WORKSPACE_BASE,
  ensureWorkspaceRoot,
} from "./lib/workspace.js";
import {
  createTerminal,
  shutdownTerminals,
  type TerminalHandle,
} from "./lib/terminal-container.js";

const HOST = "127.0.0.1";
const PORT = Number(process.env.PORT ?? 3001);
const WEB_ORIGIN = process.env.FRONTEND_URL ?? "http://localhost:5173";

// Each account owns one directory under this base. There is no shared root any
// more: every path-taking surface below resolves from the signed-in user.
await fs.mkdir(WORKSPACE_BASE, { recursive: true });

// Files written before this change live in the old shared root, which nothing
// reads now. Report them once instead of leaving them silently stranded.
const legacyEntries = await fs
  .readdir(LEGACY_WORKSPACE_ROOT)
  .catch(() => [] as string[]);

if (legacyEntries.length > 0) {
  console.warn(
    `Legacy shared workspace at ${LEGACY_WORKSPACE_ROOT} still holds ` +
      `${legacyEntries.length} entries. No account can see them. Move them ` +
      `into ${WORKSPACE_BASE}/<user id> to keep using them.`
  );
}

/**
 * The workspace root of the signed-in user, created on demand so an account
 * that predates isolation still gets one.
 */
async function userWorkspace(user: PublicUser | undefined): Promise<string> {
  if (!user) {
    throw new Error("Authentication required.");
  }

  return ensureWorkspaceRoot(user.id);
}

// requireAuth runs before every route that calls this, so a user is present.
function requestWorkspace(req: { user?: PublicUser }): Promise<string> {
  return userWorkspace(req.user);
}

const app = express();

app.use(helmet({ crossOriginEmbedderPolicy: false }));
app.use(cors({ origin: WEB_ORIGIN, credentials: true }));
app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());

function message(error: unknown) {
  return error instanceof Error
    ? error.message
    : "Unexpected server error.";
}

// --------------------------------------------------
// WORKSPACE FILE MANAGEMENT
// --------------------------------------------------

function safePath(root: string, relativePath: unknown): string {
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

  if (
    resolved !== root &&
    !resolved.startsWith(root + path.sep)
  ) {
    throw new Error("Path is outside the workspace.");
  }

  return resolved;
}

async function rejectSymlinkPath(root: string, target: string) {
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

async function listDirectory(root: string, relativePath = ""): Promise<any[]> {
  const directory = safePath(root, relativePath);

  await rejectSymlinkPath(root, directory);

  const entries = await fs.readdir(directory, { withFileTypes: true });

  const result = await Promise.all(
    entries
      .filter((entry) => !entry.name.startsWith("."))
      .map(async (entry) => {
        const full = path.join(directory, entry.name);
        const rel = path
          .relative(root, full)
          .split(path.sep)
          .join("/");

        return {
          name: entry.name,
          type: entry.isDirectory() ? "directory" : "file",
          path: rel,
        };
      })
  );

  return result.sort((a, b) =>
    a.type === b.type
      ? a.name.localeCompare(b.name)
      : a.type === "directory"
        ? -1
        : 1
  );
}

// --------------------------------------------------
// HEALTH CHECK
// --------------------------------------------------

app.get("/api/health", async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;

    res.json({
      ok: true,
      name: "Project Stuzha API",
      version: "1.0.0",
      database: "connected",
    });
  } catch (error) {
    console.error("Database health check failed:", error);

    res.status(503).json({
      ok: false,
      name: "Project Stuzha API",
      version: "1.0.0",
      database: "disconnected",
    });
  }
});

// --------------------------------------------------
// AUTHENTICATION
// --------------------------------------------------

// /api/health and /api/auth stay public. Everything mounted below this line
// (workspace files, code execution, dev servers) requires a session.
app.use("/api/auth", authRouter);
app.use("/api", requireAuth);

// --------------------------------------------------
// WORKSPACE API
// --------------------------------------------------

app.get("/api/workspace/files", async (req, res) => {
  try {
    const root = await requestWorkspace(req);

    res.json({
      files: await listDirectory(root, String(req.query.path ?? "")),
    });
  } catch (error) {
    res.status(400).json({ error: message(error) });
  }
});

app.get("/api/workspace/file", async (req, res) => {
  try {
    const root = await requestWorkspace(req);
    const target = safePath(root, req.query.path);

    await rejectSymlinkPath(root, target);

    const stat = await fs.stat(target);

    if (!stat.isFile() || stat.size > 2_000_000) {
      throw new Error("File is not readable or exceeds 2 MB.");
    }

    res.json({
      path: String(req.query.path),
      content: await fs.readFile(target, "utf8"),
    });
  } catch (error) {
    res.status(400).json({ error: message(error) });
  }
});

app.put("/api/workspace/file", async (req, res) => {
  try {
    const root = await requestWorkspace(req);
    const target = safePath(root, req.body.path);

    await rejectSymlinkPath(root, target);

    if (
      typeof req.body.content !== "string" ||
      Buffer.byteLength(req.body.content) > 2_000_000
    ) {
      throw new Error("Invalid file content or file exceeds 2 MB.");
    }

    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, req.body.content, "utf8");

    res.json({ ok: true, path: req.body.path });
  } catch (error) {
    res.status(400).json({ error: message(error) });
  }
});

app.post("/api/workspace/directory", async (req, res) => {
  try {
    const root = await requestWorkspace(req);
    const target = safePath(root, req.body.path);

    await rejectSymlinkPath(root, target);
    await fs.mkdir(target, { recursive: true });

    res.json({ ok: true });
  } catch (error) {
    res.status(400).json({ error: message(error) });
  }
});

app.post("/api/workspace/rename", async (req, res) => {
  try {
    const root = await requestWorkspace(req);
    const from = safePath(root, req.body.oldPath);
    const to = safePath(root, req.body.newPath);

    await rejectSymlinkPath(root, from);
    await rejectSymlinkPath(root, to);

    await fs.mkdir(path.dirname(to), { recursive: true });
    await fs.rename(from, to);

    res.json({ ok: true });
  } catch (error) {
    res.status(400).json({ error: message(error) });
  }
});

app.delete("/api/workspace", async (req, res) => {
  try {
    const root = await requestWorkspace(req);
    const target = safePath(root, req.body.path);

    if (target === root) {
      throw new Error("Cannot delete the workspace root.");
    }

    await rejectSymlinkPath(root, target);
    await fs.rm(target, { recursive: true, force: false });

    res.json({ ok: true });
  } catch (error) {
    res.status(400).json({ error: message(error) });
  }
});

// --------------------------------------------------
// CODE EXECUTION
// --------------------------------------------------

app.post("/api/execute", async (req, res) => {
  try {
    const { language, code } = req.body ?? {};

    if (
      !["javascript", "python"].includes(language) ||
      typeof code !== "string"
    ) {
      res.status(400).json({
        error: "Choose JavaScript or Python and provide code.",
      });
      return;
    }

    if (Buffer.byteLength(code) > 64_000) {
      res.status(413).json({
        error: "Code exceeds the 64 KB limit.",
      });
      return;
    }

    // Only this account's root is mounted into the container.
    const result = await executeCode(
      language,
      code,
      await requestWorkspace(req)
    );

    res.json(result);
  } catch (error) {
    res.status(500).json({ error: message(error) });
  }
});

// --------------------------------------------------
// DEVELOPMENT SERVER MANAGEMENT
// --------------------------------------------------

type DevState = {
  status: "stopped" | "starting" | "running" | "error" | "stopping";
  projectPath: string;
  port: number;
  previewUrl: string;
  logs: string;
  startedAt: string | null;
  error: string;
};

type DevSession = {
  process: ChildProcess | null;
  state: DevState;
};

function emptyDevState(): DevState {
  return {
    status: "stopped",
    projectPath: "",
    port: 0,
    previewUrl: "",
    logs: "",
    startedAt: null,
    error: "",
  };
}

// One development server per account. A single shared one would let any
// signed-in user read another account's logs, stop its server, or be blocked
// by it.
const devSessions = new Map<string, DevSession>();

function devSessionFor(userId: string): DevSession {
  let session = devSessions.get(userId);

  if (!session) {
    session = { process: null, state: emptyDevState() };
    devSessions.set(userId, session);
  }

  return session;
}

function appendLog(session: DevSession, chunk: unknown) {
  session.state.logs = (session.state.logs + String(chunk)).slice(-60_000);
}

function getProjectDirectory(root: string, relativePath: unknown) {
  return safePath(root, relativePath ?? "");
}

function availablePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createNetServer();

    server.once("error", reject);

    server.listen(0, HOST, () => {
      const address = server.address();

      const port =
        typeof address === "object" && address ? address.port : 0;

      server.close((error) =>
        error ? reject(error) : resolve(port)
      );
    });
  });
}

function stopManagedProcess(session: DevSession): Promise<void> {
  return new Promise((resolve) => {
    if (!session.process || session.process.exitCode !== null) {
      session.process = null;

      session.state = {
        ...session.state,
        status: "stopped",
        port: 0,
        previewUrl: "",
        startedAt: null,
      };

      resolve();
      return;
    }

    const child = session.process;

    session.state.status = "stopping";

    const finish = () => {
      if (session.process === child) {
        session.process = null;
      }

      session.state = {
        ...session.state,
        status: "stopped",
        port: 0,
        previewUrl: "",
        startedAt: null,
      };

      resolve();
    };

    child.once("exit", finish);

    if (process.platform === "win32" && child.pid) {
      const killer = spawn(
        "taskkill",
        ["/pid", String(child.pid), "/t", "/f"],
        { windowsHide: true }
      );

      killer.once("error", () => child.kill());
    } else {
      child.kill("SIGTERM");

      setTimeout(() => {
        if (session.process === child) {
          child.kill("SIGKILL");
        }
      }, 1500).unref();
    }

    setTimeout(finish, 2500).unref();
  });
}

app.post("/api/dev-server/start", async (req, res) => {
  try {
    const root = await requestWorkspace(req);
    const session = devSessionFor(req.user!.id);

    if (session.process && session.process.exitCode === null) {
      res.status(409).json({
        ...session.state,
        error: "A development server is already running.",
      });

      return;
    }

    const project = getProjectDirectory(root, req.body?.path ?? "");

    await rejectSymlinkPath(root, project);

    const stat = await fs.stat(project);

    if (!stat.isDirectory()) {
      throw new Error("Project path must be a directory.");
    }

    const packageFile = path.join(project, "package.json");
    const pkg = JSON.parse(await fs.readFile(packageFile, "utf8"));

    if (!pkg.scripts?.dev) {
      throw new Error("package.json must contain a scripts.dev command.");
    }

    const port = await availablePort();

    session.state = {
      status: "starting",
      projectPath: path
        .relative(root, project)
        .split(path.sep)
        .join("/"),
      port,
      previewUrl: `http://${HOST}:${port}`,
      logs: "",
      startedAt: new Date().toISOString(),
      error: "",
    };

    const args = [
      "run",
      "dev",
      "--",
      "--host",
      HOST,
      "--port",
      String(port),
      "--strictPort",
    ];

    const child = spawn("npm", args, {
      cwd: project,
      env: { ...process.env, BROWSER: "none", PORT: String(port) },
      shell: process.platform === "win32",
      windowsHide: true,
    });

    session.process = child;

    child.stdout?.on("data", (chunk) => appendLog(session, chunk));
    child.stderr?.on("data", (chunk) => appendLog(session, chunk));

    child.once("error", (error) => {
      session.state.status = "error";
      session.state.error = error.message;

      appendLog(session, `\n[spawn error] ${error.message}\n`);
    });

    child.once("exit", (code) => {
      appendLog(session, `\n[dev server exited: ${code}]\n`);

      if (session.process === child) {
        session.process = null;
        session.state.status = code === 0 ? "stopped" : "error";

        if (code !== 0) {
          session.state.error = `Development server exited with code ${code}.`;
        }
      }
    });

    res.json({ ok: true, ...session.state });
  } catch (error) {
    res.status(400).json({ error: message(error) });
  }
});

app.post("/api/dev-server/stop", async (req, res) => {
  const session = devSessionFor(req.user!.id);

  await stopManagedProcess(session);

  res.json({ ok: true, ...session.state });
});

app.get("/api/dev-server/status", (req, res) => {
  res.json(devSessionFor(req.user!.id).state);
});

app.get("/api/dev-server/logs", (req, res) => {
  res.json({ logs: devSessionFor(req.user!.id).state.logs });
});

// --------------------------------------------------
// SOCKET.IO TERMINAL
// --------------------------------------------------

const httpServer = createServer(app);

const io = new Server(httpServer, {
  cors: { origin: WEB_ORIGIN, credentials: true },
  maxHttpBufferSize: 1e6,
});

// The terminal hands out an operating-system shell, so the session is checked
// during the handshake: an unauthenticated client never reaches `connection`
// and no pseudo-terminal is spawned for it.
io.use(async (socket, next) => {
  try {
    const user = await resolveSession(
      readSessionCookie(socket.handshake.headers.cookie)
    );

    if (!user) {
      next(new Error("unauthorized"));
      return;
    }

    socket.data.user = user;
    next();
  } catch (error) {
    console.error("Terminal handshake failed:", error);
    next(new Error("unauthorized"));
  }
});

io.on("connection", async (socket) => {
  let terminal: TerminalHandle | null = null;

  try {
    // The shell runs in this account's own container, which has only this
    // account's workspace directory mounted. Leaving the working directory
    // reaches nothing else: no other account's files are in the container at
    // all. Docker is required; there is no host-shell fallback.
    const root = await userWorkspace(socket.data.user);

    terminal = await createTerminal(socket.data.user!.id, root, {
      cols: 100,
      rows: 30,
    });

    terminal.pty.onData((data) => socket.emit("terminal:data", data));

    terminal.pty.onExit(({ exitCode }) =>
      socket.emit("terminal:exit", { exitCode })
    );

    socket.emit("terminal:ready");
  } catch (error) {
    // Reported to the client and logged: a terminal that cannot be isolated
    // must be visibly unavailable, not silently downgraded.
    console.error("Terminal unavailable:", message(error));

    socket.emit("terminal:error", { message: message(error) });
  }

  socket.on("terminal:input", (data: string) => {
    if (typeof data === "string" && data.length < 10_000) {
      terminal?.pty.write(data);
    }
  });

  socket.on("terminal:resize", (size: { cols?: number; rows?: number }) => {
    const cols = Math.max(20, Math.min(300, Number(size?.cols) || 100));
    const rows = Math.max(5, Math.min(100, Number(size?.rows) || 30));

    terminal?.pty.resize(cols, rows);
  });

  socket.on("disconnect", () => {
    terminal?.pty.kill();
    terminal?.release();
  });
});

// --------------------------------------------------
// STARTUP AND GRACEFUL SHUTDOWN
// --------------------------------------------------

await connectDatabase();

const httpListener = httpServer.listen(PORT, HOST, () => {
  console.log(`Stuzha API listening at http://${HOST}:${PORT}`);
  console.log(`Workspaces: ${WORKSPACE_BASE} (one directory per account)`);
  console.log("Database: connected");
});

let shuttingDown = false;

async function shutdown(signal: string) {
  if (shuttingDown) return;

  shuttingDown = true;

  console.log(`\n${signal} received. Shutting down Stuzha...`);

  try {
    for (const session of devSessions.values()) {
      await stopManagedProcess(session);
    }

    // Terminal containers are named per account, so leaving one behind would
    // be picked up again on the next start; removing them keeps shutdown clean.
    await shutdownTerminals();

    io.close();

    await new Promise<void>((resolve, reject) => {
      httpServer.close((error) => {
        if (error) reject(error);
        else resolve();
      });
    });

    await disconnectDatabase();

    console.log("Stuzha shutdown completed.");
    process.exit(0);
  } catch (error) {
    console.error("Shutdown error:", error);
    process.exit(1);
  }
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
