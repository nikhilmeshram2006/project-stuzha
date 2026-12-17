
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
import * as pty from "node-pty";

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

const HOST = "127.0.0.1";
const PORT = Number(process.env.PORT ?? 3001);
const WEB_ORIGIN = process.env.FRONTEND_URL ?? "http://localhost:5173";

const WORKSPACE_ROOT = path.resolve(
  process.env.STUZHA_WORKSPACE ?? "workspaces/default"
);

await fs.mkdir(WORKSPACE_ROOT, { recursive: true });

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

function safePath(relativePath: unknown): string {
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

  const resolved = path.resolve(WORKSPACE_ROOT, normalized || ".");

  if (
    resolved !== WORKSPACE_ROOT &&
    !resolved.startsWith(WORKSPACE_ROOT + path.sep)
  ) {
    throw new Error("Path is outside the workspace.");
  }

  return resolved;
}

async function rejectSymlinkPath(target: string) {
  let current = WORKSPACE_ROOT;
  const relative = path.relative(WORKSPACE_ROOT, target);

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

async function listDirectory(relativePath = ""): Promise<any[]> {
  const directory = safePath(relativePath);

  await rejectSymlinkPath(directory);

  const entries = await fs.readdir(directory, { withFileTypes: true });

  const result = await Promise.all(
    entries
      .filter((entry) => !entry.name.startsWith("."))
      .map(async (entry) => {
        const full = path.join(directory, entry.name);
        const rel = path
          .relative(WORKSPACE_ROOT, full)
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
    res.json({
      files: await listDirectory(String(req.query.path ?? "")),
    });
  } catch (error) {
    res.status(400).json({ error: message(error) });
  }
});

app.get("/api/workspace/file", async (req, res) => {
  try {
    const target = safePath(req.query.path);

    await rejectSymlinkPath(target);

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
    const target = safePath(req.body.path);

    await rejectSymlinkPath(target);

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
    const target = safePath(req.body.path);

    await rejectSymlinkPath(target);
    await fs.mkdir(target, { recursive: true });

    res.json({ ok: true });
  } catch (error) {
    res.status(400).json({ error: message(error) });
  }
});

app.post("/api/workspace/rename", async (req, res) => {
  try {
    const from = safePath(req.body.oldPath);
    const to = safePath(req.body.newPath);

    await rejectSymlinkPath(from);
    await rejectSymlinkPath(to);

    await fs.mkdir(path.dirname(to), { recursive: true });
    await fs.rename(from, to);

    res.json({ ok: true });
  } catch (error) {
    res.status(400).json({ error: message(error) });
  }
});

app.delete("/api/workspace", async (req, res) => {
  try {
    const target = safePath(req.body.path);

    if (target === WORKSPACE_ROOT) {
      throw new Error("Cannot delete the workspace root.");
    }

    await rejectSymlinkPath(target);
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

    const result = await executeCode(language, code);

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

let devProcess: ChildProcess | null = null;

let devState: DevState = {
  status: "stopped",
  projectPath: "",
  port: 0,
  previewUrl: "",
  logs: "",
  startedAt: null,
  error: "",
};

function appendLog(chunk: unknown) {
  devState.logs = (devState.logs + String(chunk)).slice(-60_000);
}

function getProjectDirectory(relativePath: unknown) {
  return safePath(relativePath ?? "");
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

function stopManagedProcess(): Promise<void> {
  return new Promise((resolve) => {
    if (!devProcess || devProcess.exitCode !== null) {
      devProcess = null;

      devState = {
        ...devState,
        status: "stopped",
        port: 0,
        previewUrl: "",
        startedAt: null,
      };

      resolve();
      return;
    }

    const child = devProcess;

    devState.status = "stopping";

    const finish = () => {
      if (devProcess === child) {
        devProcess = null;
      }

      devState = {
        ...devState,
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
        if (devProcess === child) {
          child.kill("SIGKILL");
        }
      }, 1500).unref();
    }

    setTimeout(finish, 2500).unref();
  });
}

app.post("/api/dev-server/start", async (req, res) => {
  try {
    if (devProcess && devProcess.exitCode === null) {
      res.status(409).json({
        ...devState,
        error: "A development server is already running.",
      });

      return;
    }

    const project = getProjectDirectory(req.body?.path ?? "");

    await rejectSymlinkPath(project);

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

    devState = {
      status: "starting",
      projectPath: path
        .relative(WORKSPACE_ROOT, project)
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

    devProcess = child;

    child.stdout?.on("data", appendLog);
    child.stderr?.on("data", appendLog);

    child.once("error", (error) => {
      devState.status = "error";
      devState.error = error.message;

      appendLog(`\n[spawn error] ${error.message}\n`);
    });

    child.once("exit", (code) => {
      appendLog(`\n[dev server exited: ${code}]\n`);

      if (devProcess === child) {
        devProcess = null;
        devState.status = code === 0 ? "stopped" : "error";

        if (code !== 0) {
          devState.error = `Development server exited with code ${code}.`;
        }
      }
    });

    res.json({ ok: true, ...devState });
  } catch (error) {
    res.status(400).json({ error: message(error) });
  }
});

app.post("/api/dev-server/stop", async (_req, res) => {
  await stopManagedProcess();

  res.json({ ok: true, ...devState });
});

app.get("/api/dev-server/status", (_req, res) => {
  res.json(devState);
});

app.get("/api/dev-server/logs", (_req, res) => {
  res.json({ logs: devState.logs });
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

io.on("connection", (socket) => {
  let terminal: pty.IPty | null = null;

  try {
    const shell =
      process.platform === "win32"
        ? "powershell.exe"
        : process.env.SHELL || "bash";

    terminal = pty.spawn(
      shell,
      process.platform === "win32" ? ["-NoLogo"] : [],
      {
        name: "xterm-256color",
        cols: 100,
        rows: 30,
        cwd: WORKSPACE_ROOT,
        env: process.env as Record<string, string>,
      }
    );

    terminal.onData((data) => socket.emit("terminal:data", data));

    terminal.onExit(({ exitCode }) =>
      socket.emit("terminal:exit", { exitCode })
    );

    socket.emit("terminal:ready");
  } catch (error) {
    socket.emit("terminal:error", { message: message(error) });
  }

  socket.on("terminal:input", (data: string) => {
    if (typeof data === "string" && data.length < 10_000) {
      terminal?.write(data);
    }
  });

  socket.on("terminal:resize", (size: { cols?: number; rows?: number }) => {
    const cols = Math.max(20, Math.min(300, Number(size?.cols) || 100));
    const rows = Math.max(5, Math.min(100, Number(size?.rows) || 30));

    terminal?.resize(cols, rows);
  });

  socket.on("disconnect", () => terminal?.kill());
});

// --------------------------------------------------
// STARTUP AND GRACEFUL SHUTDOWN
// --------------------------------------------------

await connectDatabase();

const httpListener = httpServer.listen(PORT, HOST, () => {
  console.log(`Stuzha API listening at http://${HOST}:${PORT}`);
  console.log(`Workspace: ${WORKSPACE_ROOT}`);
  console.log("Database: connected");
});

let shuttingDown = false;

async function shutdown(signal: string) {
  if (shuttingDown) return;

  shuttingDown = true;

  console.log(`\n${signal} received. Shutting down Stuzha...`);

  try {
    await stopManagedProcess();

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
