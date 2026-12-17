# Project Stuzha

<<<<<<< HEAD
A local-first browser IDE foundation with a permanently dark interface.

## Included

- React + Vite + TypeScript frontend
- Express + TypeScript backend
- Workspace file explorer (create, read, save, rename, delete)
- Monaco editor with tabs and Ctrl+S
- JavaScript and Python execution through isolated Docker containers
- Local development server controls for Vite/React projects
- Live Preview panel for static HTML files
- Resizable Explorer, Terminal, Output, and Preview panels
- xterm.js terminal connected to a local PowerShell session on Windows (or Bash on Linux/macOS)
- Dark-only UI: there is no light theme or theme switcher

## Requirements

- Node.js 20+ (Node 24 recommended)
- pnpm 9+
- Docker Desktop (required for isolated code execution)
- Windows PowerShell on Windows; Bash on Linux/macOS

## Start

From the repository root:

```powershell
pnpm install
pnpm dev
```

Open `http://localhost:5173`.

The API listens on `http://127.0.0.1:3001`.

Run frontend and backend in separate terminals if you prefer:

```powershell
pnpm --filter @stuzha/server dev
pnpm --filter @stuzha/web dev
```

## Build

```powershell
pnpm build
```

## Workspace

The default workspace is `apps/server/workspaces/default`. A starter `index.html` is included.

## Docker execution

Build the runtime images once:

```powershell
docker build -t stuzha-javascript:latest -f execution-engine/images/javascript/Dockerfile .
docker build -t stuzha-python:latest -f execution-engine/images/python/Dockerfile .
```

The backend exposes `POST /api/execute`. It accepts:

```json
{ "language": "javascript", "code": "console.log('Hello Stuzha')" }
```

or:

```json
{ "language": "python", "code": "print('Hello Stuzha')" }
```

Execution uses no network, read-only root filesystem, resource limits, dropped Linux capabilities, and a timeout. Docker daemon access is powerful: keep the API bound to loopback and never expose this development backend publicly.

## Local development server

The Dev Server panel starts a project's `npm run dev` script on a free loopback port. The selected project directory must be inside the configured workspace and contain a `package.json` with a `dev` script.

## Security notes

This is a local development foundation, not a production multi-user cloud IDE. The terminal runs with the permissions of the account running the backend. Do not expose the backend, terminal socket, or Docker daemon to the public internet. Before multi-user deployment, add authentication, per-user workspaces, quotas, audit logging, stronger sandboxing, and process isolation.

## Main structure

```text
apps/
  server/
    src/index.ts
    workspaces/default/
  web/
    src/App.tsx
    src/App.css
execution-engine/
  images/javascript/Dockerfile
  images/python/Dockerfile
  workers/docker-runner.ts
```
=======
**A Cross-Platform Development Environment**

> 🚧 Project Stuzha is currently under active development. Features, architecture, and implementation are subject to change.

Project Stuzha aims to provide a modern development environment accessible through both desktop applications and web browsers.
....


## Development Progress

> Project Stuzha is currently under active development.
> Follow the progress as we build towards the first public release.

### Overall Progress

![Progress](https://img.shields.io/badge/Development-65%25-yellow?style=for-the-badge)

### Development Roadmap

| Component | Status |
|---|---|
| React + Vite Frontend | ✅ Completed |
| Monaco Code Editor | ✅ Completed |
| File Explorer & Saving | ✅ Completed |
| PowerShell Terminal | ✅ Completed |
| Backend Server | ✅ Completed |
| Backend Execution API | ✅ Completed |
| Docker Integration | ✅ Completed |
| JavaScript Execution | ✅ Completed |
| Python Execution | ✅ Completed |
| Language Selection | 🚧 In Progress |
| Integration & Testing | ⏳ Pending |
| Optimization | ⏳ Pending |
| Public Release | ⏳ Pending |

*Progress will be updated as development continues.*

## Vision

A unified coding environment featuring:

- **Code Editor** — Monaco-powered editing experience.
- **File Explorer** — Project and file management.
- **Integrated Terminal** — Execute commands and programs.
- **Code Execution** — Support for multiple programming languages.
- **Live Preview** — Preview web projects directly.
- **Git Integration** — Repository and version control management.
- **Cross-Platform** — Windows, Linux, macOS and web browsers.

## Planned Technology Stack

| Component | Technology |
|---|---|
| Frontend | React, Vite, TypeScript |
| Desktop | Electron |
| Code Editor | Monaco Editor |
| Backend | Node.js, Express |
| Database | SQLite / PostgreSQL |
| ORM | Prisma |
| Real-time | Socket.IO |
| Terminal | xterm.js |
| Execution | Docker |

## Monorepo Architecture

```text
project-stuzha/
│
├── apps/
│   ├── web/                 # Browser application
│   ├── desktop/             # Electron desktop application
│   └── server/              # Backend API
│
├── packages/
│   ├── ui/                  # Shared UI components
│   ├── editor/              # Monaco editor integration
│   ├── terminal/            # Terminal components
│   ├── shared/              # Shared types and utilities
│   ├── api-client/          # API communication
│   └── workspace/           # Workspace management
│
├── execution-engine/
│   ├── workers/             # Code execution workers
│   ├── dockerfiles/         # Runtime environments
│   └── security/            # Execution security
│
├── infrastructure/
│   ├── docker/
│   └── database/
│
├── docs/
├── docker-compose.yml
├── package.json
└── README.md
```

## How It Will Work

**Desktop Mode**
- Runs directly on the user's computer.
- Uses local file storage and execution.
- Supports isolated Docker environments.

**Browser Mode**
- Accessible through a web browser.
- Uses backend services and remote workspaces.
- Supports independent user environments.

Both modes will share the same core interface and application packages.

## Project Goals

Build a fully functional, extensible and cross-platform development environment with a focus on performance, usability and secure code execution.

---

**Project Stuzha** — Built from the ground up.

*This project is a work in progress. Stay tuned for updates.*
>>>>>>> 056d9839abef896531394dd6c6e3a02eb3045996
