# Image for the per-account development terminal.
#
# The server starts one container from this image per account, mounts only that
# account's workspace at /workspace and runs /bin/bash inside it. The image is
# deliberately plain: a shell, the two languages the IDE can execute, git and a
# few tools a development session expects. Anything the user installs lives in
# the container layer or their own workspace, never in another account's.
#
# Build it with:
#   docker build -t stuzha-terminal:latest -f execution-engine/images/terminal/Dockerfile .

FROM node:24-alpine

RUN apk add --no-cache \
      bash \
      git \
      curl \
      less \
      nano \
      python3 \
      py3-pip \
      openssh-client \
 && mkdir -p /workspace /home/dev \
 && chown 1000:1000 /workspace /home/dev

# The server passes --user explicitly so the shell matches the account that owns
# the workspace files. This default is the same idea for a manual `docker run`.
USER 1000:1000

WORKDIR /workspace

CMD ["/bin/bash", "-l"]
