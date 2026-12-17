import { spawn } from "node:child_process";

type Language = "javascript" | "python";
type RunResult = {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  duration: number;
  timedOut: boolean;
};

export async function executeCode(language: Language, code: string, workspaceRoot: string): Promise<RunResult> {
  const started = Date.now();
  const image = language === "javascript" ? "stuzha-javascript:latest" : "stuzha-python:latest";
  const command = language === "javascript"
    ? ["node", "-e", code]
    : ["python", "-c", code];

  return new Promise((resolve, reject) => {
    const args = [
      "run", "--rm", "-i",
      "--network", "none",
      "--memory", "128m",
      "--memory-swap", "128m",
      "--cpus", "0.5",
      "--pids-limit", "64",
      "--read-only",
      "--tmpfs", "/tmp:rw,noexec,nosuid,size=16m",
      "--cap-drop", "ALL",
      "--security-opt", "no-new-privileges",
      "--user", "100:101",
      // The signed-in account's own workspace is the only host path the
      // container can see, and it is read-only.
      "--mount", `type=bind,source=${workspaceRoot},target=/workspace,readonly`,
      image,
      ...command
    ];
    const child = spawn("docker", args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const limit = 64_000;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, 5000);
    const collect = (target: "stdout" | "stderr", chunk: Buffer) => {
      const value = chunk.toString("utf8");
      if (target === "stdout") stdout = (stdout + value).slice(0, limit);
      else stderr = (stderr + value).slice(0, limit);
    };
    child.stdout.on("data", (chunk: Buffer) => collect("stdout", chunk));
    child.stderr.on("data", (chunk: Buffer) => collect("stderr", chunk));
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(new Error(`Could not start Docker. Is Docker Desktop running? ${error.message}`));
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      resolve({
        stdout,
        stderr: timedOut ? `${stderr}\nExecution timed out after 5 seconds.` : stderr,
        exitCode: code,
        duration: Date.now() - started,
        timedOut
      });
    });
  });
}
