FROM node:24-alpine
WORKDIR /workspace
RUN addgroup -S runner && adduser -S runner -G runner
USER runner
CMD ["node", "--version"]
