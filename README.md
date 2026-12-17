# Project Stuzha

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
