FROM python:3.13-alpine
WORKDIR /workspace
RUN addgroup -S runner && adduser -S runner -G runner
USER runner
CMD ["python", "--version"]
