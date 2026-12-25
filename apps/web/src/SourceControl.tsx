import { useCallback, useEffect, useState } from "react";
import {
  Check, ChevronDown, ChevronRight, GitBranch, GitCommitHorizontal, Minus,
  Plus, RefreshCw
} from "lucide-react";
import { request } from "./auth";

export type GitFile = { path: string; status: string; staged: boolean };
export type GitStatus = {
  isRepo: boolean;
  branch: string;
  hasCommits: boolean;
  staged: GitFile[];
  unstaged: GitFile[];
  untracked: GitFile[];
};
export type GitCommit = { hash: string; short: string; author: string; email: string; subject: string; date: number };
export type GitBranchInfo = { current: string; branches: { name: string; commit: string; current: boolean }[] };
export type GitDiff = {
  path: string;
  staged: boolean;
  binary: boolean;
  truncated: boolean;
  original: string;
  modified: string;
};

const STATUS_LABEL: Record<string, string> = {
  M: "Modified", A: "Added", D: "Deleted", R: "Renamed", C: "Copied",
  U: "Conflict", "?": "Untracked", T: "Type changed"
};

function statusLabel(code: string) {
  return STATUS_LABEL[code.charAt(0)] ?? "Changed";
}

function statusClass(code: string) {
  const letter = code.charAt(0);
  if (letter === "A" || letter === "?") return "added";
  if (letter === "D") return "deleted";
  if (letter === "U") return "conflict";
  if (letter === "R" || letter === "C") return "renamed";
  return "modified";
}

function relativeTime(timestamp: number) {
  const minutes = Math.round((Date.now() - timestamp) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(timestamp).toLocaleDateString();
}

type Props = {
  /** Bumped by the editor after a save, so the change list stays current. */
  refreshKey: number;
  activeDiff: { path: string; staged: boolean } | null;
  onOpenDiff: (path: string, staged: boolean) => void;
  onOpenTreeDiff: () => void;
  onStatus: (status: GitStatus) => void;
  /** Called after an operation that can change files on disk. */
  onWorkspaceChanged: () => void;
};

export default function SourceControl({ refreshKey, activeDiff, onOpenDiff, onOpenTreeDiff, onStatus, onWorkspaceChanged }: Props) {
  const [status, setStatus] = useState<GitStatus | null>(null);
  const [commits, setCommits] = useState<GitCommit[]>([]);
  const [branches, setBranches] = useState<GitBranchInfo>({ current: "", branches: [] });
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [branchMenu, setBranchMenu] = useState(false);
  const [newBranch, setNewBranch] = useState("");
  const [showCommits, setShowCommits] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const next = await request<GitStatus>("/git/status");
      setStatus(next);
      onStatus(next);
      setError("");
      if (next.isRepo) {
        const [log, refs] = await Promise.all([
          request<{ commits: GitCommit[] }>("/git/log?limit=20"),
          request<GitBranchInfo>("/git/branches")
        ]);
        setCommits(log.commits);
        setBranches(refs);
      } else {
        setCommits([]);
        setBranches({ current: "", branches: [] });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not read the repository.");
    } finally {
      setLoading(false);
    }
  }, [onStatus]);

  useEffect(() => { void refresh(); }, [refresh, refreshKey]);

  async function act(name: string, work: () => Promise<unknown>, after?: () => void) {
    setBusy(name); setError("");
    try {
      await work();
      after?.();
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Git operation failed.");
    } finally {
      setBusy("");
    }
  }

  const stage = (paths: string[]) => act("stage", () => request("/git/stage", { method: "POST", body: JSON.stringify({ paths }) }));
  const unstage = (paths: string[]) => act("unstage", () => request("/git/unstage", { method: "POST", body: JSON.stringify({ paths }) }));

  const commit = () => act("commit", async () => {
    await request("/git/commit", { method: "POST", body: JSON.stringify({ message }) });
    setMessage("");
    onWorkspaceChanged();
  });

  const init = () => act("init", () => request("/git/init", { method: "POST", body: "{}" }), onWorkspaceChanged);

  const checkout = (name: string) => act("checkout", async () => {
    await request("/git/checkout", { method: "POST", body: JSON.stringify({ name }) });
    setBranchMenu(false);
    onWorkspaceChanged();
  });

  const createBranch = () => act("branch", async () => {
    await request("/git/branch", { method: "POST", body: JSON.stringify({ name: newBranch.trim() }) });
    setNewBranch("");
    setBranchMenu(false);
    onWorkspaceChanged();
  });

  if (loading && !status) return <p className="muted">Reading repository…</p>;

  if (status && !status.isRepo) {
    return (
      <div className="scm-empty">
        <GitBranch size={26} />
        <p>This workspace is not a git repository.</p>
        <p className="scm-hint">Initialise one to track changes, commit them and switch branches.</p>
        {error && <p className="scm-error">{error}</p>}
        <button className="scm-primary" onClick={() => void init()} disabled={busy === "init"}>
          {busy === "init" ? "Initialising…" : "Initialize repository"}
        </button>
      </div>
    );
  }

  if (!status) {
    return <div className="scm-empty">{error ? <p className="scm-error">{error}</p> : <p className="muted">No repository status.</p>}</div>;
  }

  const stagedCount = status.staged.length;
  const changeCount = status.unstaged.length;
  const untrackedCount = status.untracked.length;
  const clean = stagedCount + changeCount + untrackedCount === 0;

  return (
    <div className="scm">
      <div className="scm-branchbar">
        <button className="scm-branch" onClick={() => setBranchMenu(v => !v)} title="Switch or create a branch">
          <GitBranch size={13} />
          <span>{status.branch || "no commits yet"}</span>
          {branchMenu ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </button>
        <button className="scm-icon" title="Refresh status" onClick={() => void refresh()}><RefreshCw size={13} /></button>
        <button className="scm-icon" title="Working tree diff" onClick={onOpenTreeDiff} disabled={clean}><GitCommitHorizontal size={14} /></button>
      </div>

      {branchMenu && (
        <div className="scm-branch-menu">
          <span className="scm-menu-title">BRANCHES</span>
          {branches.branches.length === 0 && <p className="scm-hint">No branches yet. Commit once to create one.</p>}
          {branches.branches.map(branch => (
            <button key={branch.name} className={`scm-branch-row ${branch.current ? "current" : ""}`}
              onClick={() => void checkout(branch.name)} disabled={busy === "checkout"}>
              {branch.current ? <Check size={12} /> : <span className="scm-branch-dot" />}
              <span className="scm-branch-name">{branch.name}</span>
              <span className="scm-branch-commit">{branch.commit}</span>
            </button>
          ))}
          <div className="scm-new-branch">
            <input value={newBranch} placeholder="new-branch-name" onChange={e => setNewBranch(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter" && newBranch.trim()) void createBranch(); }} />
            <button onClick={() => void createBranch()} disabled={!newBranch.trim() || busy === "branch"}>Create</button>
          </div>
        </div>
      )}

      <div className="scm-commit-box">
        <textarea className="scm-message" value={message} placeholder="Commit message"
          onChange={e => setMessage(e.target.value)}
          onKeyDown={e => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && stagedCount && message.trim()) void commit(); }} />
        <button className="scm-primary" onClick={() => void commit()} disabled={!stagedCount || !message.trim() || busy === "commit"}>
          {busy === "commit" ? "Committing…" : stagedCount ? `Commit ${stagedCount} file${stagedCount === 1 ? "" : "s"}` : "Nothing staged"}
        </button>
      </div>

      {error && <p className="scm-error">{error}</p>}

      {clean ? (
        <p className="scm-clean">No changes. Working tree clean.</p>
      ) : (
        <div className="scm-changes">
          {stagedCount > 0 && (
            <div className="scm-group">
              <div className="scm-group-head">
                <span>STAGED CHANGES</span><span className="scm-count">{stagedCount}</span>
                <button className="scm-icon" title="Unstage all" onClick={() => void unstage(status.staged.map(f => f.path))}><Minus size={13} /></button>
              </div>
              {status.staged.map(file => (
                <div key={`staged-${file.path}`} className={`scm-row ${activeDiff?.path === file.path && activeDiff.staged ? "selected" : ""}`}>
                  <button className="scm-file" onClick={() => onOpenDiff(file.path, true)} title={`${statusLabel(file.status)} · ${file.path}`}>
                    <span className="scm-name">{file.path.split("/").pop()}</span>
                    <span className="scm-dir">{file.path.includes("/") ? file.path.slice(0, file.path.lastIndexOf("/")) : ""}</span>
                    <span className={`scm-badge ${statusClass(file.status)}`}>{file.status.trim() || "M"}</span>
                  </button>
                  <button className="scm-row-action" title="Unstage" onClick={() => void unstage([file.path])}><Minus size={12} /></button>
                </div>
              ))}
            </div>
          )}

          {changeCount > 0 && (
            <div className="scm-group">
              <div className="scm-group-head">
                <span>CHANGES</span><span className="scm-count">{changeCount}</span>
                <button className="scm-icon" title="Stage all" onClick={() => void stage(status.unstaged.map(f => f.path))}><Plus size={13} /></button>
              </div>
              {status.unstaged.map(file => (
                <div key={`work-${file.path}`} className={`scm-row ${activeDiff?.path === file.path && !activeDiff.staged ? "selected" : ""}`}>
                  <button className="scm-file" onClick={() => onOpenDiff(file.path, false)} title={`${statusLabel(file.status)} · ${file.path}`}>
                    <span className="scm-name">{file.path.split("/").pop()}</span>
                    <span className="scm-dir">{file.path.includes("/") ? file.path.slice(0, file.path.lastIndexOf("/")) : ""}</span>
                    <span className={`scm-badge ${statusClass(file.status)}`}>{file.status.trim() || "M"}</span>
                  </button>
                  <button className="scm-row-action" title="Stage" onClick={() => void stage([file.path])}><Plus size={12} /></button>
                </div>
              ))}
            </div>
          )}

          {untrackedCount > 0 && (
            <div className="scm-group">
              <div className="scm-group-head">
                <span>UNTRACKED</span><span className="scm-count">{untrackedCount}</span>
                <button className="scm-icon" title="Stage all untracked" onClick={() => void stage(status.untracked.map(f => f.path))}><Plus size={13} /></button>
              </div>
              {status.untracked.map(file => (
                <div key={`new-${file.path}`} className={`scm-row ${activeDiff?.path === file.path && !activeDiff.staged ? "selected" : ""}`}>
                  <button className="scm-file" onClick={() => onOpenDiff(file.path, false)} title={`Untracked · ${file.path}`}>
                    <span className="scm-name">{file.path.split("/").pop()}</span>
                    <span className="scm-dir">{file.path.includes("/") ? file.path.slice(0, file.path.lastIndexOf("/")) : ""}</span>
                    <span className="scm-badge added">U</span>
                  </button>
                  <button className="scm-row-action" title="Stage" onClick={() => void stage([file.path])}><Plus size={12} /></button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="scm-group scm-commits">
        <button className="scm-group-head as-button" onClick={() => setShowCommits(v => !v)}>
          {showCommits ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          <span>RECENT COMMITS</span><span className="scm-count">{commits.length}</span>
        </button>
        {showCommits && (commits.length === 0
          ? <p className="scm-hint">{status.hasCommits ? "No commits found." : "No commits yet."}</p>
          : commits.map(commit => (
            <div key={commit.hash} className="scm-commit" title={`${commit.hash}\n${commit.author} <${commit.email}>`}>
              <span className="scm-commit-subject">{commit.subject}</span>
              <span className="scm-commit-meta"><code>{commit.short}</code>{relativeTime(commit.date)}</span>
            </div>
          )))}
      </div>
    </div>
  );
}
