# Project Stuzha

**A Cross-Platform Development Environment**

> 🚧 Project Stuzha is currently under active development. Features, architecture, and implementation are subject to change.

Project Stuzha aims to provide a modern development environment accessible through both desktop applications and web browsers.
....


## Development Progress

> Project Stuzha is currently under active development.
> Follow the progress as we build towards the first public release.

### Overall Progress

![Progress](https://img.shields.io/badge/Development-65%25-yellow?style=for-the-badge)

`█████████████░░░░░░░` **65%**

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
| Python Execution | 🚧 In Progress |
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
