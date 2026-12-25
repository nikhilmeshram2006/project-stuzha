# Project Stuzha

<p align="center">
&#x20; <img src="https://img.shields.io/badge/PROJECT-STUZHA-111111?style=for-the-badge&labelColor=000000" alt="Project Stuzha">
&#x20; <img src="https://img.shields.io/badge/STATUS-IN%20DEVELOPMENT-orange?style=for-the-badge" alt="In Development">
</p>

<p align="center">
&#x20; <strong>A browser IDE with a code editor, file explorer, terminal and git source control.</strong>
&#x20; <br/>
&#x20; Every account gets its own workspace, its own execution containers and its own terminal container.
</p>

---

## Overview

Stuzha is a TypeScript monorepo for a browser-based development environment: a Monaco editor, file explorer, xterm terminal, Docker-based code execution and a git source control panel, all behind a sign-in.

It is under active development. The code typechecks and builds, but there is no CI, and most workflows have not been run end to end against a live database. It is not production-ready.

## Features

Implemented:

- Dark, resizable IDE shell with multiple editor tabs and a Monaco editor.
- File explorer: create, read, save, rename, delete.
- Integrated terminal (xterm.js over Socket.IO), one Docker container per account.
- JavaScript and Python execution in Docker, plus a static HTML preview.
- Development-server controls: start, stop and read logs.
- Accounts: register, sign in, sign out. bcrypt hashes, database-backed sessions.
- Per-account workspaces: every path resolves under `STUZHA_WORKSPACES/<user id>`.
- Git source control: a Source Control panel with the branch list, branch switching and creation, staging and unstaging, commit, per-file diffs (staged or working tree) and a whole working-tree diff, backed by session-gated `/api/git` routes.
- PostgreSQL through Prisma. Redis is provisioned but no code uses it yet.

Not built yet: push and pull (there is no credential store; see [Git source control](#git-source-control-limits)), a project API, AI assistance, collaboration, deployment and the desktop app.

## Stack

| Area      | Technology |
| --------- | ---------- |
| Frontend  | React, Vite, TypeScript, Monaco Editor, xterm.js |
| Backend   | Node.js 24, Express, Socket.IO, Prisma, PostgreSQL, Redis (provisioned, unused) |
| Execution | Docker images for Node.js 24, Python 3.13 and the terminal |
| Tooling   | pnpm workspace monorepo, Docker Compose |

## Quick start

You need Node.js 24, pnpm, git and a running Docker daemon.

```bash
git clone https://github.com/nikhilmeshram2006/project-stuzha.git
cd project-stuzha
pnpm install
```

```powershell
Copy-Item .env.example .env
Copy-Item .env.example apps/server/.env
```

Fill in both files. The defaults match `docker-compose.yml`; never commit real keys.

```env
DATABASE_URL="postgresql://stuzha:stuzha_dev_password@localhost:5432/stuzha?schema=public"
PORT=3001
FRONTEND_URL="http://localhost:5173"
STUZHA_WORKSPACES="workspaces/users"
STUZHA_TERMINAL_IMAGE="stuzha-terminal:latest"
STUZHA_TERMINAL_IDLE_MINUTES=30
```

Then start everything:

```bash
docker compose up -d                      # PostgreSQL and Redis
pnpm --filter @stuzha/server exec prisma migrate dev --name init --schema prisma/schema.prisma

docker build -t stuzha-javascript:latest -f execution-engine/images/javascript/Dockerfile .
docker build -t stuzha-python:latest -f execution-engine/images/python/Dockerfile .
docker build -t stuzha-terminal:latest -f execution-engine/images/terminal/Dockerfile .

pnpm --filter @stuzha/server dev          # http://127.0.0.1:3001
pnpm --filter @stuzha/web dev             # http://localhost:5173
```

- The terminal image is required. Without it the terminal reports that it is unavailable and never falls back to a host shell.
- `/api/health` is the only public route. Create an account on the sign-in screen; every other API route answers `401` without a session.
- Open the frontend at `http://localhost:5173`, not `127.0.0.1`, so the session cookie is first-party for the API on port 3001.
- `STUZHA_WORKSPACES` holds one directory per account, created at registration. Files in the old shared root (`apps/server/workspaces/default`) are no longer read; the server warns at startup if any remain. Move them with `cp -r apps/server/workspaces/default/. apps/server/workspaces/users/<user id>/`.

## Architecture

```text
project-stuzha/
├── apps/
│   ├── web/                        React frontend
│   │   └── src/
│   │       ├── App.tsx             IDE shell, editor, tabs, diff viewer
│   │       ├── SourceControl.tsx   Source Control panel
│   │       ├── Auth.tsx            Sign-in screen
│   │       └── auth.ts             Session-aware fetch helper
│   └── server/                     Express API
│       ├── src/
│       │   ├── index.ts            Workspace, file, preview and execution routes
│       │   ├── lib/
│       │   │   ├── prisma.ts
│       │   │   ├── workspace.ts    Per-account root, safePath, symlink rejection
│       │   │   └── terminal-container.ts
│       │   └── routes/
│       │       ├── auth.ts
│       │       └── git.ts          /api/git source control
│       ├── prisma/                 Schema and migrations
│       └── workspaces/users/<user id>/
├── execution-engine/
│   ├── images/javascript|python|terminal/
│   └── workers/docker-runner.ts
├── docker-compose.yml
├── pnpm-workspace.yaml
└── package.json
```

## Security

The current development build uses:

- bcrypt password hashing (cost factor 12), and database-backed sessions that store only a SHA-256 hash of the token, in an `httpOnly`, `SameSite=Lax` cookie.
- A session check on every `/api` route except `/api/health`, including the Socket.IO terminal handshake.
- One workspace directory per account, derived from the session user id, with `safePath` and symbolic-link rejection applied on every path-taking surface: file API and tree, editor load and save, rename and delete, preview, development-server controls, execution mount, terminal working directory and git.
- Docker execution containers that mount only the requesting account's root read-only, with no network, a non-root user, dropped capabilities and resource limits.
- A terminal container per account (details below).
- Environment-based configuration, and local-only database and Redis port bindings.

### The terminal container

One container per account, named `stuzha-term-<user id>` and labelled `stuzha.terminal=1`. It starts on the account's first terminal session, is reused for later sessions, is removed after `STUZHA_TERMINAL_IDLE_MINUTES` (default 30) with no session open, and is removed when the server shuts down. A container left by a crashed server is reused if it still matches the account's workspace and image, and replaced if it does not.

- The only host path mounted is `<STUZHA_WORKSPACES>/<user id>`, at `/workspace`. Another account's directory is not in the container, so `cd ..`, absolute paths and `find /` do not reach it, even as root inside.
- It runs with `--cap-drop ALL` and `no-new-privileges`, a 1 GB memory ceiling, one CPU and a 512 process ceiling, as the operating-system account that owns the workspace rather than root. If the server itself runs as root, the container user is root too, because the workspace files are root-owned; it still has no capabilities and only its own mount.
- The shell does not inherit the server's environment. `DATABASE_URL`, session secrets and provider keys are not readable from it; only `HOME`, `LANG` and `TERM` are set.
- `--read-only` and `--network none` are deliberately not used: a development shell has to install packages, write build output and reach the network. It gets a writable container layer, a 256 MB `$HOME` tmpfs, a 256 MB `/tmp` and its own workspace, all discarded when the container is removed.
- If Docker is missing or unreachable, the terminal reports that it is unavailable. It never falls back to a shell on the host.

### What is still not isolated

- **Development servers.** `npm run dev` started from the DEV SERVER tab is still spawned on the host as the account that runs the server, so a project's scripts can read every account's workspace. Only the terminal is containerized. Moving this path into the per-account container is the next step.
- **The API server.** It holds every account's files and the database credentials, and it talks to the Docker daemon, which is root-equivalent on the host. That is why it must not be exposed.
- **File ownership on disk.** Workspace directories are not owned by per-account operating-system users, so anyone with access to the machine, or to a copy of the workspace directory, can read every account's files.
- **Disk usage.** There is no per-account quota, so one account can fill the volume, and a terminal container's writes to its own layer are capped only by the host.
- **Projects.** There is no project API yet. `Project.ownerId` and `ProjectMember.role` exist in the schema, but nothing reads them, so there is no project surface to isolate today.
- **Request hardening.** No CSRF token, no rate limiting or login lockout, no email verification, no password reset.
- **Transport.** The server speaks plain HTTP. Run it locally and keep the port off the internet.

The terminal boundary is the container mount, not the operating-system account: a shell inside a container has no path to another account's files, but host processes around it still share one account. CSRF protection, rate limiting, per-account disk limits and containerized development servers must be finished before hosting untrusted users.

### Git source control limits

- **There is no push and no pull.** A remote operation needs a token stored somewhere, and this build has no credential store, so the panel commits and branches locally only.
- Git runs with the account's workspace root as its working directory and a scrubbed environment: `HOME` points at the workspace, system config is ignored, a host credential helper cannot load, and prompts are impossible by construction (`GIT_TERMINAL_PROMPT=0`, `GIT_ASKPASS=true`).
- Client-supplied paths go through the same `safePath` and `rejectSymlinkPath` checks as the file API, and every command is spawned with an argument array rather than a shell.
- Commands time out after 10 seconds; tree diffs are cut at 200k characters and each file side at 300k, and binary files are flagged instead of shown.
- Commits are authored as the signed-in account, passed per command so no git identity is written into the workspace, and run with `--no-verify`, so repository hooks do not execute.

## Roadmap

- [x] Monorepo, React/Vite/TypeScript frontend, Express/TypeScript backend
- [x] Monaco editor, file management APIs, multiple tabs
- [x] Integrated terminal, Docker-based JavaScript and Python execution
- [x] Static HTML preview and development-server management
- [x] PostgreSQL, Redis and Prisma with user, session and project models
- [x] Authentication API and UI, session-gated API, execution and terminal
- [x] Per-account workspaces and per-account terminal containers
- [x] Git source control: status, staging, commits, diffs and branches
- [ ] Runtime testing of auth, workspace and git flows against a live database
- [ ] Push and pull, once there is a credential store
- [ ] Email verification and password reset
- [ ] Development servers in per-account containers
- [ ] Cloud project storage, AI gateway and assistant, database tools
- [ ] Real-time collaboration, extensions, desktop app, deployment, multi-user cloud execution
- [ ] Production security and scalability

## Author and license

**Nikhil Meshram** ([@nikhilmeshram2006](https://github.com/nikhilmeshram2006)) · [Project Stuzha](https://github.com/nikhilmeshram2006/project-stuzha)

No license has been selected yet. Until one is added, all rights are reserved by the copyright holder.
