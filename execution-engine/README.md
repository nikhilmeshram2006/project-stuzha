# Execution engine

Docker images are deliberately minimal. The backend runs snippets using containers with network disabled and resource limits. Rebuild the images after changing Dockerfiles.

`images/terminal` is the image for the per-account development terminal. It is
not a snippet runner: the server starts one container from it per account with
only that account's workspace mounted, and it needs a writable filesystem and
network access, so it is deliberately not run with `--read-only` or
`--network none`. The rest of the hardening (dropped capabilities, no new
privileges, resource limits, non-root user) still applies. Build it with:

```bash
docker build -t stuzha-terminal:latest -f execution-engine/images/terminal/Dockerfile .
```
