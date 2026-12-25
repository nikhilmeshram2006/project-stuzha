import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, ReactNode } from "react";
import Editor, { DiffEditor } from "@monaco-editor/react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { io } from "socket.io-client";
import {
  Activity, ChevronDown, ChevronRight, Code2, FilePlus2, Files, Folder,
  FolderPlus, GitBranch, Play, Plus, RefreshCw, Save, Settings2, Square,
  Terminal as TerminalIcon, Trash2, X, Eye, Server, PanelBottom, Command,
  Pencil, Search, ExternalLink, Circle, CheckCircle2, AlertCircle, LogOut
} from "lucide-react";
import "@xterm/xterm/css/xterm.css";
import Auth from "./Auth";
import SourceControl from "./SourceControl";
import type { GitDiff, GitStatus } from "./SourceControl";
import { API_ORIGIN, currentSession, logout, request, setUnauthorizedHandler } from "./auth";
import type { AuthUser } from "./auth";

type NodeItem = { name: string; type: "file" | "directory"; path: string; children?: NodeItem[] };
type FileItem = { name: string; content: string; language: string };
type RunResult = { stdout: string; stderr: string; exitCode: number | null; duration: number; timedOut: boolean };
type DevState = { status: string; projectPath: string; port: number; previewUrl: string; logs: string; startedAt: string | null; error: string };
type DiffTarget = { path: string; staged: boolean; tree: boolean };
type GitInfo = { isRepo: boolean; branch: string; changes: number };

function languageFor(path: string) {
  const ext = path.split(".").pop()?.toLowerCase();
  const map: Record<string, string> = {
    ts: "typescript", tsx: "typescript", js: "javascript", jsx: "javascript",
    html: "html", css: "css", json: "json", md: "markdown", py: "python",
    java: "java", sql: "sql", xml: "xml", yml: "yaml", yaml: "yaml", sh: "shell"
  };
  return map[ext ?? ""] ?? "plaintext";
}
function findFirstFile(nodes: NodeItem[]): string {
  for (const node of nodes) {
    if (node.type === "file") return node.path;
    const found = node.children?.length ? findFirstFile(node.children) : "";
    if (found) return found;
  }
  return "";
}

export default function App() {
  const [tree, setTree] = useState<NodeItem[]>([]);
  const [files, setFiles] = useState<Record<string, FileItem>>({});
  const [openFiles, setOpenFiles] = useState<string[]>([]);
  const [active, setActive] = useState("");
  const [dirty, setDirty] = useState<string[]>([]);
  const [expanded, setExpanded] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("Connecting to workspace…");
  const [sidebarWidth, setSidebarWidth] = useState(250);
  const [terminalHeight, setTerminalHeight] = useState(220);
  const [outputHeight, setOutputHeight] = useState(190);
  const [previewHeight, setPreviewHeight] = useState(260);
  const [terminalOpen, setTerminalOpen] = useState(true);
  const [outputOpen, setOutputOpen] = useState(true);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [bottomTab, setBottomTab] = useState<"terminal" | "output" | "server">("terminal");
  const [runLanguage, setRunLanguage] = useState<"javascript" | "python">("javascript");
  const [runState, setRunState] = useState("idle");
  const [runResult, setRunResult] = useState<RunResult | null>(null);
  const [runError, setRunError] = useState("");
  const [devState, setDevState] = useState<DevState>({
    status: "stopped", projectPath: "", port: 0, previewUrl: "", logs: "", startedAt: null, error: ""
  });
  const [devBusy, setDevBusy] = useState(false);
  const [staticPreview, setStaticPreview] = useState("");
  const [previewError, setPreviewError] = useState("");
  const [sidebarMode, setSidebarMode] = useState("explorer");
  const [terminalStatus, setTerminalStatus] = useState("Connecting");
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [gitInfo, setGitInfo] = useState<GitInfo>({ isRepo: false, branch: "", changes: 0 });
  const [gitRefreshKey, setGitRefreshKey] = useState(0);
  const [diff, setDiff] = useState<DiffTarget | null>(null);
  const [diffData, setDiffData] = useState<GitDiff | null>(null);
  const [treeDiff, setTreeDiff] = useState<{ text: string; truncated: boolean } | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [diffError, setDiffError] = useState("");
  const diffRequest = useRef(0);
  const terminalRef = useRef<HTMLDivElement>(null);
  const xtermRef = useRef<XTerm | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const terminalInputRef = useRef<{ dispose: () => void } | null>(null);
  const socketRef = useRef<ReturnType<typeof io> | null>(null);
  const dragRef = useRef<{ kind: string; start: number; size: number } | null>(null);
  const current = files[active];

  const endSession = useCallback(() => {
    setUser(null);
    setTree([]); setFiles({}); setOpenFiles([]); setActive(""); setDirty([]); setExpanded([]);
    setGitInfo({ isRepo: false, branch: "", changes: 0 });
    setDiff(null); setDiffData(null); setTreeDiff(null);
    setNotice("Signed out");
  }, []);

  useEffect(() => {
    let alive = true;
    setUnauthorizedHandler(() => { if (alive) endSession(); });
    currentSession()
      .then(result => { if (alive) setUser(result.user); })
      .catch(() => { /* no session yet: the sign-in screen handles it */ })
      .finally(() => { if (alive) setAuthChecked(true); });
    return () => { alive = false; setUnauthorizedHandler(null); };
  }, [endSession]);

  const loadTree = useCallback(async (): Promise<NodeItem[]> => {
    const result = await request<{ files: NodeItem[] }>("/workspace/files");
    const walk = async (items: NodeItem[]): Promise<NodeItem[]> => Promise.all(items.map(async (item) => ({
      ...item,
      ...(item.type === "directory" ? { children: await request<{ files: NodeItem[] }>(`/workspace/files?path=${encodeURIComponent(item.path)}`).then(r => walk(r.files)) } : {})
    })));
    return walk(result.files);
  }, []);

  const refreshTree = useCallback(async () => {
    const next = await loadTree();
    setTree(next);
  }, [loadTree]);

  const openFile = useCallback(async (filePath: string) => {
    try {
      const result = await request<{ content: string }>("/workspace/file?path=" + encodeURIComponent(filePath));
      setFiles(prev => ({ ...prev, [filePath]: { name: filePath.split("/").pop() || filePath, content: result.content, language: languageFor(filePath) } }));
      setOpenFiles(prev => prev.includes(filePath) ? prev : [...prev, filePath]);
      setActive(filePath);
      setDiff(null);
      setNotice(`Opened ${filePath}`);
    } catch (e) { setNotice(e instanceof Error ? e.message : "Could not open file"); }
  }, []);

  const saveFile = useCallback(async () => {
    if (!active || !files[active]) return;
    setSaving(true);
    try {
      await request("/workspace/file", { method: "PUT", body: JSON.stringify({ path: active, content: files[active].content }) });
      setDirty(prev => prev.filter(p => p !== active));
      setGitRefreshKey(k => k + 1);
      setNotice(`Saved ${active}`);
      if (previewOpen && active.toLowerCase().endsWith(".html")) void refreshStaticPreview();
    } catch (e) { setNotice(e instanceof Error ? e.message : "Save failed"); }
    finally { setSaving(false); }
  }, [active, files, previewOpen]);

  async function refreshStaticPreview() {
    try {
      const htmlPath = tree.flatMap(function flatten(n): NodeItem[] { return [n, ...(n.children ?? []).flatMap(flatten)]; })
        .find(n => n.type === "file" && n.name.toLowerCase() === "index.html")?.path
        ?? tree.flatMap(function flatten(n): NodeItem[] { return [n, ...(n.children ?? []).flatMap(flatten)]; }).find(n => n.type === "file" && n.name.endsWith(".html"))?.path;
      if (!htmlPath) throw new Error("No HTML file found. Create index.html in the workspace.");
      const { content } = await request<{ content: string }>("/workspace/file?path=" + encodeURIComponent(htmlPath));
      setStaticPreview(content);
      setPreviewError("");
    } catch (e) { setPreviewError(e instanceof Error ? e.message : "Preview failed"); }
  }

  // The diff pane and the editor share one surface: a diff replaces the file
  // editor while it is open, and picking a file in the explorer closes it.
  const openDiff = useCallback(async (filePath: string, staged: boolean) => {
    const requestId = diffRequest.current + 1;
    diffRequest.current = requestId;
    setDiff({ path: filePath, staged, tree: false });
    setDiffData(null); setDiffError(""); setDiffLoading(true);
    try {
      const data = await request<GitDiff>(`/git/diff?path=${encodeURIComponent(filePath)}&staged=${staged ? 1 : 0}`);
      if (diffRequest.current !== requestId) return;
      setDiffData(data);
    } catch (e) {
      if (diffRequest.current !== requestId) return;
      setDiffError(e instanceof Error ? e.message : "Could not read the diff");
    } finally {
      if (diffRequest.current === requestId) setDiffLoading(false);
    }
  }, []);

  const openTreeDiff = useCallback(async () => {
    const requestId = diffRequest.current + 1;
    diffRequest.current = requestId;
    setDiff({ path: "", staged: false, tree: true });
    setTreeDiff(null); setDiffError(""); setDiffLoading(true);
    try {
      const data = await request<{ diff: string; truncated: boolean }>("/git/diff/tree");
      if (diffRequest.current !== requestId) return;
      setTreeDiff({ text: data.diff, truncated: data.truncated });
    } catch (e) {
      if (diffRequest.current !== requestId) return;
      setDiffError(e instanceof Error ? e.message : "Could not read the working-tree diff");
    } finally {
      if (diffRequest.current === requestId) setDiffLoading(false);
    }
  }, []);

  const handleGitStatus = useCallback((status: GitStatus) => {
    setGitInfo({
      isRepo: status.isRepo,
      branch: status.branch,
      changes: status.staged.length + status.unstaged.length + status.untracked.length
    });
  }, []);

  const refreshDevStatus = useCallback(async () => {
    try {
      const status = await request<DevState>("/dev-server/status");
      setDevState(status);
      const logs = await request<{ logs: string }>("/dev-server/logs");
      setDevState(prev => ({ ...prev, logs: logs.logs }));
    } catch { /* backend may be starting */ }
  }, []);

  useEffect(() => {
    if (!user) return;
    let alive = true;
    (async () => {
      try {
        const next = await loadTree();
        if (!alive) return;
        setTree(next);
        const first = findFirstFile(next);
        if (first) await openFile(first);
        setNotice("Workspace connected");
      } catch (e) { setNotice(e instanceof Error ? e.message : "Backend unavailable"); }
      finally { if (alive) setLoading(false); }
    })();
    return () => { alive = false; };
  }, [user, loadTree, openFile]);

  useEffect(() => {
    if (!user) return;
    const socket = io(API_ORIGIN, { transports: ["websocket"], withCredentials: true });
    socketRef.current = socket;
    socket.on("connect", () => setTerminalStatus("Connected"));
    socket.on("disconnect", () => setTerminalStatus("Disconnected"));
    socket.on("connect_error", (error: Error) => {
      if (error.message === "unauthorized") { setTerminalStatus("Signed out"); endSession(); return; }
      setTerminalStatus("Connection failed");
    });
    socket.on("terminal:ready", () => xtermRef.current?.writeln("\r\nStuzha terminal ready.\r\n"));
    socket.on("terminal:data", (data: string) => xtermRef.current?.write(data));
    socket.on("terminal:error", (data: { message?: string }) => xtermRef.current?.writeln(`\r\n${data.message ?? "Terminal error"}\r\n`));
    return () => { socket.disconnect(); socketRef.current = null; };
  }, [user, endSession]);

  useEffect(() => {
    const host = terminalRef.current;
    if (!host) return;
    if (!xtermRef.current) {
      const term = new XTerm({
        cursorBlink: true, convertEol: true, fontSize: 12,
        fontFamily: 'Consolas, "Cascadia Code", monospace',
        theme: { background: "#080808", foreground: "#e5e5e5", cursor: "#f0f0f0", selectionBackground: "#343434" }
      });
      const fit = new FitAddon();
      term.loadAddon(fit);
      xtermRef.current = term;
      fitRef.current = fit;
    }
    const term = xtermRef.current;
    const fit = fitRef.current;
    if (!term || !fit) return;
    term.open(host);
    const resize = () => { try { fit.fit(); socketRef.current?.emit("terminal:resize", { cols: term.cols, rows: term.rows }); } catch { /* host may already be detached */ } };
    terminalInputRef.current = term.onData((data: string) => socketRef.current?.emit("terminal:input", data));
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    const frame = requestAnimationFrame(resize);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      terminalInputRef.current?.dispose();
      terminalInputRef.current = null;
      term.dispose();
      xtermRef.current = null;
      fitRef.current = null;
    };
  }, [terminalOpen, bottomTab]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void saveFile();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [saveFile]);

  useEffect(() => {
    if (!user) return;
    const id = window.setInterval(() => void refreshDevStatus(), 2500);
    void refreshDevStatus();
    return () => window.clearInterval(id);
  }, [user, refreshDevStatus]);

  useEffect(() => {
    const move = (event: PointerEvent) => {
      if (!dragRef.current) return;
      const { kind, start, size } = dragRef.current;
      const delta = event.clientX - start;
      if (kind === "sidebar") setSidebarWidth(Math.max(190, Math.min(430, size + delta)));
      if (kind === "terminal") setTerminalHeight(Math.max(120, Math.min(520, size - (event.clientY - start))));
      if (kind === "output") setOutputHeight(Math.max(100, Math.min(420, size - (event.clientY - start))));
      if (kind === "preview") setPreviewHeight(Math.max(140, Math.min(600, size - (event.clientY - start))));
    };
    const up = () => { dragRef.current = null; document.body.style.cursor = ""; document.body.style.userSelect = ""; };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
  }, []);

  function startDrag(kind: string, event: ReactPointerEvent, size: number) {
    event.preventDefault();
    dragRef.current = { kind, start: kind === "sidebar" ? event.clientX : event.clientY, size };
    document.body.style.cursor = kind === "sidebar" ? "col-resize" : "row-resize";
    document.body.style.userSelect = "none";
  }

  async function runCode() {
    if (!current) return;
    setRunState("running"); setRunError(""); setRunResult(null);
    try {
      const result = await request<RunResult>("/execute", {
        method: "POST", body: JSON.stringify({ language: runLanguage, code: current.content })
      });
      setRunResult(result);
      setRunState(result.timedOut ? "timeout" : result.exitCode === 0 ? "success" : "failed");
      setOutputOpen(true); setBottomTab("output");
    } catch (e) {
      setRunError(e instanceof Error ? e.message : "Execution failed");
      setRunState("failed"); setOutputOpen(true); setBottomTab("output");
    }
  }

  async function createFile() {
    const name = prompt("New file path (example: src/main.js):");
    if (!name?.trim()) return;
    try {
      await request("/workspace/file", { method: "PUT", body: JSON.stringify({ path: name.trim(), content: "" }) });
      await refreshTree(); await openFile(name.trim());
    } catch (e) { setNotice(e instanceof Error ? e.message : "Could not create file"); }
  }
  async function createFolder() {
    const name = prompt("New folder path (example: src/components):");
    if (!name?.trim()) return;
    try {
      await request("/workspace/directory", { method: "POST", body: JSON.stringify({ path: name.trim() }) });
      await refreshTree(); setExpanded(prev => [...prev, name.trim()]);
    } catch (e) { setNotice(e instanceof Error ? e.message : "Could not create folder"); }
  }
  async function renameNode(node: NodeItem) {
    const name = prompt(`Rename ${node.name}:`, node.name);
    if (!name?.trim() || name.trim() === node.name) return;
    try {
      await request("/workspace/rename", { method: "POST", body: JSON.stringify({ oldPath: node.path, newPath: `${node.path.includes("/") ? node.path.slice(0, node.path.lastIndexOf("/") + 1) : ""}${name.trim()}` }) });
      await refreshTree();
      setNotice(`Renamed ${node.name}`);
    } catch (e) { setNotice(e instanceof Error ? e.message : "Rename failed"); }
  }
  async function deleteNode(node: NodeItem) {
    if (!confirm(`Delete ${node.path}?`)) return;
    try {
      await request("/workspace", { method: "DELETE", body: JSON.stringify({ path: node.path }) });
      setFiles(prev => Object.fromEntries(Object.entries(prev).filter(([p]) => p !== node.path && !p.startsWith(node.path + "/"))));
      setOpenFiles(prev => prev.filter(p => p !== node.path && !p.startsWith(node.path + "/")));
      if (active === node.path || active.startsWith(node.path + "/")) setActive("");
      await refreshTree();
    } catch (e) { setNotice(e instanceof Error ? e.message : "Delete failed"); }
  }

  async function startDevServer() {
    setDevBusy(true);
    try {
      const result = await request<DevState>("/dev-server/start", { method: "POST", body: JSON.stringify({ path: "" }) });
      setDevState(result); setBottomTab("server"); setOutputOpen(true);
      setNotice("Development server starting");
    } catch (e) { setDevState(prev => ({ ...prev, status: "error", error: e instanceof Error ? e.message : "Start failed" })); }
    finally { setDevBusy(false); }
  }
  async function stopDevServer() {
    setDevBusy(true);
    try { setDevState(await request<DevState>("/dev-server/stop", { method: "POST", body: "{}" })); }
    catch (e) { setNotice(e instanceof Error ? e.message : "Stop failed"); }
    finally { setDevBusy(false); }
  }

  async function signOut() {
    try { await logout(); } catch { /* the cookie may already be gone */ }
    endSession();
  }

  function renderNodes(nodes: NodeItem[], depth = 0): ReactNode {
    return nodes.map(node => (
      <div key={node.path}>
        <div className="tree-row">
          <button className={`tree-item ${node.type === "directory" ? "" : "file"} ${active === node.path ? "selected" : ""}`}
            style={{ paddingLeft: 12 + depth * 14 }}
            onClick={() => node.type === "directory"
              ? setExpanded(prev => prev.includes(node.path) ? prev.filter(p => p !== node.path) : [...prev, node.path])
              : void openFile(node.path)}>
            {node.type === "directory"
              ? (expanded.includes(node.path) ? <ChevronDown size={14}/> : <ChevronRight size={14}/>)
              : <Code2 size={14}/>}
            {node.type === "directory" ? <Folder size={15}/> : <span className="file-spacer"/>}
            <span className="tree-name">{node.name}</span>
            {dirty.includes(node.path) && <i className="dirty-dot"/>}
          </button>
          <div className="tree-actions">
            <button title="Rename" onClick={() => void renameNode(node)}><Pencil size={12}/></button>
            <button title="Delete" onClick={() => void deleteNode(node)}><Trash2 size={12}/></button>
          </div>
        </div>
        {node.type === "directory" && expanded.includes(node.path) && node.children && renderNodes(node.children, depth + 1)}
      </div>
    ));
  }

  const previewUrl = devState.previewUrl;
  const statusIcon = devState.status === "running" ? <CheckCircle2 size={13}/> : devState.status === "error" ? <AlertCircle size={13}/> : <Circle size={13}/>;
  const flatFiles = useMemo(() => tree.flatMap(function flatten(n): NodeItem[] { return [n, ...(n.children ?? []).flatMap(flatten)]; }), [tree]);

  if (!authChecked) return <div className="auth-shell"><span className="auth-boot">Checking session…</span></div>;
  if (!user) return <Auth onAuthenticated={setUser} />;

  return (
    <div className="ide-shell">
      <header className="topbar">
        <div className="brand"><div className="brand-mark"><Command size={18}/></div><span className="brand-name">stuzha</span><span className="brand-label">IDE</span></div>
        <div className="topbar-center"><span className="workspace-label">workspace / default</span><span className="connection-dot"/> <span className="connection-text">LOCAL</span></div>
        <div className="topbar-actions">
          <span className="account-chip" title={user.email}>{user.name}</span>
          <button className="icon-btn" title="Sign out" onClick={() => void signOut()}><LogOut size={15}/></button>
          <button className="icon-btn" title="Refresh files" onClick={() => void refreshTree()}><RefreshCw size={15}/></button>
          <button className="icon-btn" title="Save (Ctrl+S)" onClick={() => void saveFile()} disabled={!current || saving}><Save size={15}/></button>
          <button className="icon-btn" title="Toggle terminal" onClick={() => setTerminalOpen(v => !v)}><PanelBottom size={16}/></button>
          <button className="dev-start-btn" onClick={() => devState.status === "running" ? void stopDevServer() : void startDevServer()} disabled={devBusy}>
            {devState.status === "running" ? <Square size={13}/> : <Play size={13}/>}
            {devState.status === "running" ? "Stop Server" : "Start Server"}
          </button>
        </div>
      </header>

      <div className="workbench">
        <nav className="activity-rail">
          <button className={sidebarMode === "explorer" ? "active" : ""} title="Explorer" onClick={() => setSidebarMode("explorer")}><Files size={20}/></button>
          <button className={sidebarMode === "search" ? "active" : ""} title="Search" onClick={() => setSidebarMode("search")}><Search size={20}/></button>
          <button className={sidebarMode === "git" ? "active" : ""} title="Source control" onClick={() => setSidebarMode("git")}><GitBranch size={20}/></button>
          <div className="rail-spacer"/>
          <button title="Settings" onClick={() => setNotice("Settings are not configurable in this build.")}><Settings2 size={20}/></button>
        </nav>

        <aside className="sidebar" style={{ width: sidebarWidth }}>
          <div className="sidebar-head"><span>{sidebarMode === "explorer" ? "EXPLORER" : sidebarMode === "search" ? "SEARCH" : "SOURCE CONTROL"}</span><span className="sidebar-head-actions">{sidebarMode === "git"
            ? <button title="Refresh source control" onClick={() => setGitRefreshKey(k => k + 1)}><RefreshCw size={15}/></button>
            : <><button title="New file" onClick={() => void createFile()}><FilePlus2 size={15}/></button><button title="New folder" onClick={() => void createFolder()}><FolderPlus size={15}/></button></>}</span></div>
          {sidebarMode === "explorer"
            ? <div className="file-tree">{loading ? <p className="muted">Loading workspace…</p> : tree.length ? renderNodes(tree) : <p className="muted">Workspace is empty. Create a file to begin.</p>}</div>
            : sidebarMode === "search"
              ? <div className="empty-side">Search is planned for a future milestone.</div>
              : <SourceControl
                  refreshKey={gitRefreshKey}
                  activeDiff={diff && !diff.tree ? { path: diff.path, staged: diff.staged } : null}
                  onOpenDiff={(path, staged) => void openDiff(path, staged)}
                  onOpenTreeDiff={() => void openTreeDiff()}
                  onStatus={handleGitStatus}
                  onWorkspaceChanged={() => void refreshTree()}
                />}
        </aside>
        <div className="resize-v" onPointerDown={e => startDrag("sidebar", e, sidebarWidth)}/>

        <main className="editor-column">
          <div className="tabs">
            {openFiles.map(file => <button key={file} className={`tab ${active === file ? "active" : ""}`} onClick={() => setActive(file)}><Code2 size={13}/><span>{files[file]?.name ?? file.split("/").pop()}</span>{dirty.includes(file) && <i className="dirty-dot"/>}<span className="tab-close" onClick={e => { e.stopPropagation(); setOpenFiles(prev => prev.filter(p => p !== file)); if (active === file) setActive(openFiles.filter(p => p !== file).at(-1) ?? ""); }}><X size={13}/></span></button>)}
            <div className="tabs-fill"/>
            <button className={`tab-tool ${previewOpen ? "selected" : ""}`} title="Toggle preview" onClick={() => { setPreviewOpen(v => !v); if (!previewOpen) void refreshStaticPreview(); }}><Eye size={14}/> Preview</button>
          </div>
          <div className="breadcrumbs"><span>default</span><ChevronRight size={13}/><span>{diff ? (diff.tree ? "working tree diff" : diff.path) : active || "No file selected"}</span></div>
          <section className="editor-pane">
            {diff ? <div className="diff-pane">
              <div className="diff-bar">
                <GitBranch size={13}/>
                <span className="diff-path">{diff.tree ? "All changes" : diff.path}</span>
                <span className="diff-tag">{diff.tree ? "working tree vs HEAD" : diff.staged ? "staged" : "working tree"}</span>
                {diffData?.truncated && <span className="diff-tag warn">truncated</span>}
                <button className="icon-btn" title="Close diff" onClick={() => setDiff(null)}><X size={14}/></button>
              </div>
              {diffLoading
                ? <div className="diff-message">Loading diff…</div>
                : diffError
                  ? <div className="diff-message error-text">{diffError}</div>
                  : diff.tree
                    ? <Editor key="tree-diff" height="100%" language="diff" value={treeDiff?.text ?? ""} theme="vs-dark" options={{ readOnly: true, fontSize: 13, fontFamily: "JetBrains Mono, Consolas, monospace", minimap: { enabled: false }, automaticLayout: true, scrollBeyondLastLine: false, padding: { top: 12 } }} />
                    : diffData?.binary
                      ? <div className="diff-message">Binary file. Diffs are not shown for binary content.</div>
                      : <DiffEditor key={`${diff.path}:${diff.staged}`} height="100%" language={languageFor(diff.path)} original={diffData?.original ?? ""} modified={diffData?.modified ?? ""} theme="vs-dark" options={{ readOnly: true, renderSideBySide: true, fontSize: 13, fontFamily: "JetBrains Mono, Consolas, monospace", minimap: { enabled: false }, automaticLayout: true, scrollBeyondLastLine: false, padding: { top: 12 } }} />}
            </div> : current ? <Editor key={active} height="100%" language={current.language} value={current.content} onChange={value => { setFiles(prev => ({ ...prev, [active]: { ...prev[active], content: value ?? "" } })); setDirty(prev => prev.includes(active) ? prev : [...prev, active]); }} theme="vs-dark" options={{ fontSize: 14, fontFamily: "JetBrains Mono, Consolas, monospace", minimap: { enabled: true }, automaticLayout: true, scrollBeyondLastLine: false, padding: { top: 16 }, smoothScrolling: true, tabSize: 2 }} /> : <div className="welcome"><Command size={42}/><h1>Project Stuzha</h1><p>{loading ? "Connecting to your workspace…" : "Select a file or create a new one to start."}</p><div className="welcome-shortcuts"><span><kbd>Ctrl</kbd> + <kbd>S</kbd> Save file</span><span><kbd>Run</kbd> Execute code</span></div></div>}
          </section>

          {previewOpen && <><div className="resize-h" onPointerDown={e => startDrag("preview", e, previewHeight)}/><section className="preview-panel" style={{ height: previewHeight }}><div className="panel-head"><div className="panel-title"><Eye size={14}/> LIVE PREVIEW</div><div className="panel-actions">{previewUrl && <a href={previewUrl} target="_blank" rel="noreferrer"><ExternalLink size={13}/> Open app</a>}<button onClick={() => void refreshStaticPreview()} title="Refresh"><RefreshCw size={14}/></button><button onClick={() => setPreviewOpen(false)} title="Close"><X size={14}/></button></div></div>{previewError ? <div className="preview-message">{previewError}</div> : previewUrl ? <iframe title="Development preview" src={previewUrl} /> : <iframe title="Static HTML preview" sandbox="allow-scripts" srcDoc={staticPreview}/>}</section></>}

          {terminalOpen && <><div className="resize-h" onPointerDown={e => startDrag("terminal", e, terminalHeight)}/><section className="terminal-panel" style={{ height: terminalHeight }}><div className="panel-head"><div className="panel-tabs"><button className={bottomTab === "terminal" ? "active" : ""} onClick={() => setBottomTab("terminal")}><TerminalIcon size={13}/> TERMINAL</button><button className={bottomTab === "server" ? "active" : ""} onClick={() => setBottomTab("server")}><Server size={13}/> DEV SERVER</button><button className={bottomTab === "output" ? "active" : ""} onClick={() => { setBottomTab("output"); setOutputOpen(true); }}><Activity size={13}/> OUTPUT</button></div><span className="terminal-state">{terminalStatus}</span><button onClick={() => setTerminalOpen(false)} title="Close terminal"><X size={14}/></button></div>{bottomTab === "terminal" ? <div className="xterm-host" ref={terminalRef}/> : bottomTab === "server" ? <div className="server-console"><div className="server-summary"><span>{statusIcon} {devState.status.toUpperCase()}</span>{previewUrl && <a href={previewUrl} target="_blank" rel="noreferrer">{previewUrl} <ExternalLink size={12}/></a>}<button onClick={() => void refreshDevStatus()}><RefreshCw size={13}/> Refresh</button></div><pre>{devState.error ? `${devState.error}\n\n${devState.logs}` : devState.logs || "No development-server output yet."}</pre></div> : <div className="server-console"><pre>{runError || runResult?.stdout || runResult?.stderr || "Run a file to see output here."}</pre></div>}</section></>}
        </main>
      </div>

      {outputOpen && <><div className="resize-h output-resize" onPointerDown={e => startDrag("output", e, outputHeight)}/><section className="output-panel" style={{ height: outputHeight }}><div className="panel-head"><div className="panel-title"><Activity size={14}/> EXECUTION OUTPUT</div><div className="panel-actions"><select value={runLanguage} onChange={e => setRunLanguage(e.target.value as "javascript" | "python")}><option value="javascript">JavaScript</option><option value="python">Python</option></select><button className="run-small" onClick={() => void runCode()} disabled={!current || runState === "running"}><Play size={12}/> {runState === "running" ? "Running…" : "Run"}</button><button onClick={() => { setRunResult(null); setRunError(""); setRunState("idle"); }} title="Clear output"><Trash2 size={13}/></button><button onClick={() => setOutputOpen(false)} title="Close"><X size={14}/></button></div></div><div className="output-content">{runError ? <pre className="error-text">{runError}</pre> : runResult ? <><pre>{runResult.stdout || (runResult.stderr ? "" : "Program finished with no output.")}</pre>{runResult.stderr && <pre className="error-text">{runResult.stderr}</pre>}<div className="run-meta">Exit code: {runResult.exitCode ?? "unknown"} · {runResult.duration} ms · {runResult.timedOut ? "Timed out" : runResult.exitCode === 0 ? "Success" : "Failed"}</div></> : <span className="muted">Execution results will appear here.</span>}</div></section></>}

      <footer className="statusbar"><div><span title={gitInfo.isRepo ? "Current branch" : "No git repository in this workspace"}><GitBranch size={12}/> {gitInfo.isRepo ? gitInfo.branch || "no commits" : "no repository"}</span><span>{gitInfo.changes} changed</span><span>{dirty.length} unsaved</span></div><div><span>{notice}</span><span>{current?.language ?? "Plain Text"}</span><span>UTF-8</span><span>Spaces: 2</span><span>STUZHA</span></div></footer>
    </div>
  );
}
