# Project Stuzha

<p align="center">
&#x20; <img src="https://img.shields.io/badge/PROJECT-STUZHA-111111?style=for-the-badge&labelColor=000000" alt="Project Stuzha">
&#x20; <img src="https://img.shields.io/badge/STATUS-IN%20DEVELOPMENT-orange?style=for-the-badge" alt="In Development">
</p>

<p align="center">
&#x20; <strong>A developer workspace without boundaries.</strong>
&#x20; <br/>
&#x20; A hybrid cloud IDE designed to bring coding, execution, AI assistance, collaboration and deployment into one unified development environment.
</p>

<p align="center">
&#x20; <a href="https://github.com/nikhilmeshram2006/project-stuzha">Repository</a>
&#x20; ·
&#x20; <a href="#features">Features</a>
&#x20; ·
&#x20; <a href="#architecture">Architecture</a>
&#x20; ·
&#x20; <a href="#getting-started">Getting Started</a>
&#x20; ·
&#x20; <a href="#roadmap">Roadmap</a>
</p>

---

## Overview

**Project Stuzha** is an ambitious hybrid cloud IDE project focused on creating a unified development environment accessible through a browser and, eventually, a desktop application.

The goal is to provide developers with a workspace where they can write code, manage projects, execute programs, use integrated terminals, preview applications and work with AI coding assistants without constantly switching between tools.

Stuzha is being developed with a local-first foundation and a long-term hybrid architecture, combining local development capabilities with cloud-based services.

> One workspace. Multiple languages. A complete development workflow.

## Features

### Currently implemented

| Feature                | Description                                       | Status      |
| ---------------------- | ------------------------------------------------- | ----------- |
| Dark IDE interface     | Minimal black and charcoal interface              | Implemented |
| Code editor            | Monaco Editor integration                         | Implemented |
| File explorer          | Create, read, save, rename and delete files       | Implemented |
| Multiple tabs          | Work with multiple editor tabs                    | Implemented |
| Integrated terminal    | Terminal powered by xterm.js and Socket.IO        | Implemented |
| JavaScript execution   | Run JavaScript using Docker and Node.js           | Implemented |
| Python execution       | Run Python using Docker                           | Implemented |
| HTML preview           | Preview static HTML projects                      | Implemented |
| Development server     | Start, stop and inspect development servers       | Implemented |
| Resizable panels       | Flexible IDE workspace layout                     | Implemented |
| PostgreSQL integration | Database connection through Prisma                | Implemented |
| Database models        | Users, sessions, projects and project memberships | Implemented |
| Authentication         | Register, sign in and sign out with bcrypt hashes | Implemented |
| Session-gated API      | Workspace, execution and terminal need a session  | Implemented |
| Per-account workspaces | Every account resolves files under its own root   | Implemented |
| Per-account terminal   | Each terminal runs in a container holding only that account's workspace | Implemented |

*Implemented features are part of the current codebase; individual workflows are still undergoing runtime testing.*

### Planned features

- **Account management:** Email verification, password reset and profile settings.
- **Cloud storage:** Save and synchronize projects across devices.
- **Git integration:** Repository management and GitHub connectivity.
- **AI coding assistant:** Code generation, explanations, debugging and refactoring.
- **Multi-provider AI:** OpenAI, Anthropic, Google and local Ollama models.
- **Database tools:** Database explorer and SQL query interface.
- **Extensions marketplace:** Extend the IDE with developer tools and integrations.
- **Real-time collaboration:** Shared workspaces and live code editing.
- **Desktop application:** Native desktop experience using Tauri.
- **Deployment platform:** Build, publish and host applications.
- **Cloud execution:** Isolated, multi-user development environments.

## Technology Stack

Project Stuzha uses a modern TypeScript-based development stack.

| Category                | Technology    |
| ----------------------- | ------------- |
| Frontend                | React         |
| Build tool              | Vite          |
| Language                | TypeScript    |
| Code editor             | Monaco Editor |
| Terminal                | xterm.js      |
| Backend                 | Node.js       |
| API framework           | Express       |
| Real-time communication | Socket.IO     |
| Database                | PostgreSQL    |
| ORM                     | Prisma        |
| Cache / queues          | Redis (provisioned, not yet used) |
| Code execution          | Docker        |
| JavaScript runtime      | Node.js 24    |
| Python runtime          | Python 3.13   |
| Package manager         | pnpm          |

### Planned infrastructure

| Component           | Planned technology           |
| ------------------- | ---------------------------- |
| Desktop application | Tauri                        |
| AI integration      | Multi-provider AI gateway    |
| Cloud storage       | S3-compatible object storage |
| Collaboration       | WebSockets and CRDT          |
| Deployment          | Docker-based infrastructure  |

## Architecture

Stuzha follows a modular monorepo structure.

```text
project-stuzha/
│
├── apps/
│   ├── web/
│   │   └── src/
│   │       ├── App.tsx
│   │       ├── Auth.tsx
│   │       ├── auth.ts
│   │       ├── App.css
│   │       └── main.tsx
│   │
│   └── server/
│       ├── src/
│       │   ├── index.ts
│       │   ├── lib/
│       │   │   ├── prisma.ts
│       │   │   ├── terminal-container.ts
│       │   │   └── workspace.ts
│       │   └── routes/
│       │       └── auth.ts
│       │
│       ├── prisma/
│       │   ├── schema.prisma
│       │   └── migrations/
│       │
│       └── workspaces/
│           └── users/
│               └── <user id>/
│
├── execution-engine/
│   ├── images/
│   │   ├── javascript/
│   │   ├── python/
│   │   └── terminal/
│   │
│   └── workers/
│       └── docker-runner.ts
│
├── docker-compose.yml
├── pnpm-workspace.yaml
├── package.json
├── .gitignore
└── README.md
```

The architecture is intended to evolve into independent modules for identity, projects, AI, execution, collaboration and deployment.

## Getting Started

Follow these instructions to run the current development version locally.

### Prerequisites

Install the following tools:

- [Node.js 24](https://nodejs.org/)
- [pnpm](https://pnpm.io/)
- [Git](https://git-scm.com/)
- [Docker Desktop](https://www.docker.com/products/docker-desktop/)

### 1. Clone the repository

```bash
git clone https://github.com/nikhilmeshram2006/project-stuzha.git
cd project-stuzha
```

### 2. Install dependencies

```bash
pnpm install
```

### 3. Configure environment variables

Create your environment file:

```powershell
Copy-Item .env.example .env
Copy-Item .env.example apps/server/.env
```

Configure the local database connection and other environment variables in these files.

Example development configuration:

```env
DATABASE_URL="postgresql://stuzha:stuzha_dev_password@localhost:5432/stuzha?schema=public"

REDIS_URL="redis://localhost:6379"

PORT=3001
NODE_ENV=development

FRONTEND_URL="http://localhost:5173"

STUZHA_WORKSPACES="workspaces/users"
STUZHA_TERMINAL_IMAGE="stuzha-terminal:latest"
STUZHA_TERMINAL_IDLE_MINUTES=30

OPENAI_API_KEY=
ANTHROPIC_API_KEY=
GOOGLE_AI_API_KEY=
OLLAMA_BASE_URL="http://localhost:11434"
```

Never commit real credentials or API keys.

`STUZHA_WORKSPACES` is the base directory for account workspaces. Each account gets one directory inside it, named after its user id, created when the account registers. Point it at a mounted volume to keep workspaces off the application disk.

Workspaces written before per-account separation live in the old shared root (`STUZHA_WORKSPACE`, `apps/server/workspaces/default` by default). Nothing reads that directory any more, so its files are not deleted but they are also not visible to any account. The server prints a warning at startup if it still holds anything. To keep using them, copy them into an account directory, for example:

```bash
cp -r apps/server/workspaces/default/. apps/server/workspaces/users/<user id>/
```

### 4. Start infrastructure

Make sure Docker Desktop is running.

```bash
docker compose up -d
```

This starts:

- PostgreSQL
- Redis (provisioned for later work; no application code connects to it yet)

Check their status:

```bash
docker compose ps
```

### 5. Initialize the database

Validate the Prisma schema:

```bash
pnpm --filter @stuzha/server exec prisma validate --schema prisma/schema.prisma
```

Apply migrations:

```bash
pnpm --filter @stuzha/server exec prisma migrate dev --name init --schema prisma/schema.prisma
```

### 6. Build Docker execution images

```bash
docker build -t stuzha-javascript:latest -f execution-engine/images/javascript/Dockerfile .

docker build -t stuzha-python:latest -f execution-engine/images/python/Dockerfile .

docker build -t stuzha-terminal:latest -f execution-engine/images/terminal/Dockerfile .
```

The terminal image is required. Without it the terminal reports that it is
unavailable; it does not fall back to a shell on the host.

### 7. Start the backend

Open a terminal:

```bash
pnpm --filter @stuzha/server dev
```

Backend address:

```text
http://127.0.0.1:3001
```

### 8. Start the frontend

Open another terminal:

```bash
pnpm --filter @stuzha/web dev
```

Frontend address:

```text
http://localhost:5173
```

### 9. Verify the backend

Open:

```text
http://127.0.0.1:3001/api/health
```

The health endpoint should report that the API and database are operational.

`/api/health` is the only public route. Open the frontend, create an account on the sign-in screen, and the workspace, the run button and the terminal become available. Requests without a session answer `401`.

Load the frontend from `http://localhost:5173`, not `127.0.0.1`, so the session cookie is treated as first-party when it is sent to the API at `http://localhost:3001`.

## Development Commands

| Command                            | Purpose                        |
| ---------------------------------- | ------------------------------ |
| `pnpm install`                     | Install workspace dependencies |
| `pnpm build`                       | Build backend and frontend     |
| `pnpm --filter @stuzha/server dev` | Start backend                  |
| `pnpm --filter @stuzha/web dev`    | Start frontend                 |
| `docker compose up -d`             | Start PostgreSQL and Redis     |
| `docker compose down`              | Stop infrastructure            |
| `docker compose ps`                | Check container status         |

## Roadmap

Project Stuzha is being developed incrementally.

- [x] Monorepo foundation
- [x] React, Vite and TypeScript frontend
- [x] Express and TypeScript backend
- [x] Monaco code editor
- [x] Integrated terminal
- [x] File management APIs
- [x] Docker-based JavaScript execution
- [x] Docker-based Python execution
- [x] Static HTML preview
- [x] Development server management
- [x] PostgreSQL and Redis infrastructure
- [x] Prisma database integration
- [x] Initial user, session and project database models
- [x] Authentication API with bcrypt password hashing
- [x] Session-gated workspace API, execution endpoint and terminal
- [x] Per-account workspace directories
- [x] Per-account terminal containers
- [x] Authentication UI
- [ ] Authentication runtime testing against a live database
- [ ] Email verification and password reset
- [ ] Cloud project storage
- [ ] Git and GitHub integration
- [ ] Multi-provider AI gateway
- [ ] AI coding assistant interface
- [ ] Database management interface
- [ ] Extensions system
- [ ] Real-time collaboration
- [ ] Desktop application
- [ ] Application deployment and hosting
- [ ] Development servers in per-account containers
- [ ] Multi-user cloud execution
- [ ] Production security and scalability

## Security

Security is a core requirement for the long-term architecture.

The current development version uses:

- Password hashing with bcrypt (cost factor 12).
- Database-backed sessions; only a SHA-256 hash of the session token is stored.
- An `httpOnly`, `SameSite=Lax` session cookie.
- Session checks on the workspace API, the execution endpoint, the development-server controls and the Socket.IO terminal handshake.
- One workspace directory per account, derived from the session user id and created when the account registers.
- Per-account resolution on every path-taking surface: the file API and file tree, editor load and save, rename and delete, the static HTML preview, the development-server controls, the execution mount and the terminal working directory.
- Workspace path validation against the account's own root, with the same traversal and symbolic-link rejection as before.
- Docker-based execution environments that mount only the requesting account's root.
- Network isolation for code execution containers.
- Execution resource limits.
- A per-account terminal container that mounts only that account's workspace, with dropped capabilities, no privilege escalation, resource limits and no inherited server environment.
- Environment-based configuration.
- Local-only database and Redis port bindings.

**Important:** This is still a development build, not a production-ready public cloud IDE.

### What the terminal isolates, and what it does not

Each account sees its own files through the application, and the terminal now
sees them through a container of its own. What that covers:

- Every workspace request resolves under `<STUZHA_WORKSPACES>/<user id>`. A path outside that root is rejected before it reaches the filesystem.
- The development-server controls are per account: a session starts, reads the logs of, and stops only its own server.
- Code execution containers receive only the requesting account's root, mounted read-only at `/workspace`, with network isolation, a non-root user, dropped capabilities and resource limits.
- The static HTML preview loads its file through the workspace API, so it shows only the signed-in account's files.

**The terminal runs in a container that belongs to one account:**

- One container per account, named `stuzha-term-<user id>` and labelled `stuzha.terminal=1`. It starts on the account's first terminal session, is reused for every later session that account opens, is removed after `STUZHA_TERMINAL_IDLE_MINUTES` (default 30) with no session open, and is removed when the server shuts down. A container left behind by a crashed server is reused if it still matches the account's workspace and image, and replaced if it does not.
- The only host path mounted into it is `<STUZHA_WORKSPACES>/<user id>`, at `/workspace`. Another account's directory is not in the container at all, so `cd ..`, absolute paths and `find /` do not reach it, even for root inside the container.
- It runs with `--cap-drop ALL` and `no-new-privileges`, with a 1 GB memory ceiling, one CPU and a 512 process ceiling, as the operating-system account that owns the workspace rather than root. (If the server itself is started as root, the container user is root too, because the workspace files are root-owned; the container still has no capabilities and only its own mount.)
- The shell does not inherit the server's environment. `DATABASE_URL`, session secrets and provider API keys are not readable from the terminal. Only `HOME`, `LANG` and `TERM` are set.
- `--read-only` and `--network none` are deliberately not used here: a development shell has to install packages, write build output and reach the network. The writable space it has is its own container layer, a 256 MB `$HOME` tmpfs, a 256 MB `/tmp`, and its own workspace. That layer is discarded when the container is removed.
- If Docker is missing, or the daemon is not reachable, the terminal reports that it is unavailable and stays unavailable. It never falls back to a shell on the host.

**What is still not isolated:**

- **The development servers.** `npm run dev` started from the DEV SERVER tab is still spawned on the host as the account that runs the server, so a project's scripts can read every account's workspace. Only the terminal is containerized. Moving that path into the same per-account container is the next step and is not part of this change.
- **The API server itself.** It holds every account's files and the database credentials, and it talks to the Docker daemon, which is root-equivalent on the host. That is unchanged here and is why the server must not be exposed.
- **File ownership on disk.** Workspace directories are not owned by per-account operating-system users, so anyone with access to the machine, or to a copy of the workspace directory, can read every account's files.
- **Disk usage.** There is no per-account quota, so one account can fill the volume, and a terminal container's writes to its own layer are capped only by the host.
- **Projects.** There is no project API yet. `Project.ownerId` already ties a project to one user and `ProjectMember` carries a role, but nothing reads either table, so there is no project surface to isolate today.
- **Request hardening.** There is no CSRF token, no rate limiting or login lockout, no email verification and no password reset.
- **Transport.** The server speaks plain HTTP. Run it locally and keep the port off the internet.

The terminal boundary is the container mount, not the operating-system account: a shell inside a container has no path to another account's files, but the host processes around it still share one account. CSRF protection, rate limiting, per-account disk limits and moving development servers into containers must be completed before hosting untrusted users.

## Project Philosophy

Stuzha is being built around a few principles:

- **Simplicity:** A clean, distraction-free development environment.
- **Flexibility:** Support different programming languages and workflows.
- **Accessibility:** Work from a browser, with a desktop experience planned.
- **Extensibility:** Build a modular platform that can grow.
- **Developer ownership:** Give developers control over their projects and tools.
- **Hybrid architecture:** Combine local development with cloud capabilities.

## Contributing

Project Stuzha is currently under active development.

Contributions, suggestions, bug reports and feature ideas are welcome. For major changes, open an issue first to discuss the proposed implementation.

## Author

**Nikhil Meshram**

- GitHub: [@nikhilmeshram2006](https://github.com/nikhilmeshram2006)
- Project: [Project Stuzha](https://github.com/nikhilmeshram2006/project-stuzha)

## License

A license has not yet been selected. Until one is added to the repository, all rights are reserved by the copyright holder.

---

<p align="center">
&#x20; <strong>Project Stuzha</strong>
&#x20; <br/>
&#x20; <sub>Building a better workspace for developers.</sub>
</p>
