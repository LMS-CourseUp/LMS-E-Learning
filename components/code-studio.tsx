"use client";

import { usePathname, useRouter } from "next/navigation";
import ReactMarkdown from "react-markdown";
import CodeMirror from "codemirror";
import "codemirror/lib/codemirror.css";
import "codemirror/theme/material-darker.css";
import "codemirror/addon/edit/closebrackets";
import "codemirror/addon/edit/matchbrackets";
import "codemirror/addon/fold/foldgutter";
import "codemirror/addon/fold/brace-fold";
import "codemirror/mode/css/css";
import "codemirror/mode/htmlmixed/htmlmixed";
import "codemirror/mode/javascript/javascript";
import "codemirror/mode/php/php";
import "codemirror/mode/xml/xml";
import "codemirror/mode/markdown/markdown";
import "codemirror/mode/python/python";
import "codemirror/mode/clike/clike";
import "codemirror/mode/sql/sql";
import { ArrowLeft, Bot, Braces, Check, ChevronDown, ChevronRight, CircleAlert, Code2, FileCode2, FileJson2, FilePlus2, FileText, Folder, FolderOpen, FolderPlus, GripVertical, Monitor, PanelRight, Pencil, Play, Save, Search, Send, Smartphone, Sparkles, Terminal, Trash2, Upload, UserRound, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent as ReactDragEvent, type FormEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { apiRequest } from "@/lib/browser-api";

type WorkspaceFile = { name: string; content: string };
type OutputLine = { id: number; level: "info" | "error" | "log"; text: string };
type SyncState = "loading" | "saving" | "saved" | "local" | "error";
type PreviewSize = "desktop" | "mobile" | "iphone" | "pixel";
type PreviewKind = "web" | "php" | "native";
type ExplorerItem = { kind: "file" | "folder"; path: string };
type ExplorerNode = { kind: "folder"; name: string; path: string; children: ExplorerNode[] } | { kind: "file"; name: string; path: string; file: WorkspaceFile };
type AiModelOption = { id: string; label: string; provider: "groq" | "custom"; model: string };
type AiChange = { name: string; content: string };
type AiMessage = { id: number; role: "user" | "assistant"; markdown: string; changes?: AiChange[]; applied?: boolean };

const allowedExtensions = new Set(["html", "htm", "css", "js", "mjs", "cjs", "jsx", "ts", "tsx", "php", "json"]);
const maxWorkspaceFileBytes = 1024 * 1024;
const maxWorkspaceBytes = 20 * 1024 * 1024;
const maxWorkspaceFiles = 50;

function extensionOf(name: string) {
  return name.split(".").at(-1)?.toLowerCase() ?? "";
}

function buildExplorerTree(files: WorkspaceFile[], folders: string[]): ExplorerNode[] {
  const root: ExplorerNode[] = [];
  const ensureFolder = (siblings: ExplorerNode[], name: string, path: string) => {
    const existingFolder = siblings.find((node) => node.kind === "folder" && node.path === path);
    if (existingFolder?.kind === "folder") return existingFolder.children;
    const folder: Extract<ExplorerNode, { kind: "folder" }> = { kind: "folder", name, path, children: [] };
    siblings.push(folder);
    return folder.children;
  };

  for (const path of folders) {
    let siblings = root;
    let currentPath = "";
    for (const segment of path.split("/")) {
      currentPath = currentPath ? `${currentPath}/${segment}` : segment;
      siblings = ensureFolder(siblings, segment, currentPath);
    }
  }

  for (const file of files) {
    const segments = file.name.split("/");
    const fileName = segments.pop() ?? file.name;
    let siblings = root;
    let folderPath = "";
    for (const segment of segments) {
      folderPath = folderPath ? `${folderPath}/${segment}` : segment;
      siblings = ensureFolder(siblings, segment, folderPath);
    }
    siblings.push({ kind: "file", name: fileName, path: file.name, file });
  }

  const sortNodes = (nodes: ExplorerNode[]) => {
    nodes.sort((left, right) => left.kind === right.kind ? left.name.localeCompare(right.name) : left.kind === "folder" ? -1 : 1);
    nodes.forEach((node) => { if (node.kind === "folder") sortNodes(node.children); });
  };
  sortNodes(root);
  return root;
}

function fileTypeIcon(name: string) {
  const extension = extensionOf(name);
  const color = extension === "html" || extension === "htm" ? "#e98b67"
    : extension === "css" ? "#78a9e8"
      : ["js", "mjs", "cjs"].includes(extension) ? "#e8ce72"
        : ["ts", "tsx"].includes(extension) ? "#6ca7ee"
          : extension === "php" ? "#aa9be7"
            : extension === "json" ? "#d4b36b" : "#9aa9b4";
  if (extension === "json") return <FileJson2 size={14} color={color} />;
  if (["html", "htm", "jsx", "tsx"].includes(extension)) return <Code2 size={14} color={color} />;
  if (extension === "css") return <Braces size={14} color={color} />;
  return <FileCode2 size={14} color={color} />;
}

function isValidWorkspacePath(path: string) {
  return path.length <= 160 && path.split("/").every((segment) => /^[a-zA-Z0-9_-][a-zA-Z0-9._ -]{0,79}$/.test(segment) && !segment.includes(".."));
}

function parentFolderPaths(path: string) {
  const segments = path.split("/");
  const parents: string[] = [];
  for (let index = 1; index < segments.length; index += 1) parents.push(segments.slice(0, index).join("/"));
  return parents;
}

function isSameOrChildPath(path: string, root: string) {
  return path === root || path.startsWith(`${root}/`);
}

function replacePathPrefix(path: string, sourcePath: string, targetPath: string) {
  return path === sourcePath ? targetPath : `${targetPath}${path.slice(sourcePath.length)}`;
}

function filterExplorerTree(nodes: ExplorerNode[], query: string): ExplorerNode[] {
  if (!query) return nodes;
  const filtered: ExplorerNode[] = [];
  for (const node of nodes) {
    if (node.kind === "file") {
      if (node.path.toLowerCase().includes(query)) filtered.push(node);
      continue;
    }
    const children = filterExplorerTree(node.children, query);
    if (node.name.toLowerCase().includes(query) || children.length) filtered.push({ ...node, children });
  }
  return filtered;
}

function renderMobileCode(content: string, name: string) {
  const extension = extensionOf(name);
  return content.split("\n").map((line, lineIndex) => {
    const tokens = line.split(/("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|<!--.*?-->|<\/?[A-Za-z][^>]*>|#[0-9A-Fa-f]{3,8}|\b(?:const|let|var|function|return|new|class|import|from|export|default|document|true|false|null|undefined)\b|\b\d+(?:\.\d+)?\b|\/\/.*$)/g);
    return <span key={lineIndex}>{tokens.map((token, tokenIndex) => {
      if (!token) return null;
      let color = extension === "css" ? "#d4d4d4" : "#d4d4d4";
      if (/^"|^'/.test(token)) color = "#ce9178";
      else if (/^<!--|^<\/?[A-Za-z]/.test(token)) color = extension === "html" || extension === "htm" ? "#569cd6" : "#c586c0";
      else if (/^#[0-9A-Fa-f]/.test(token)) color = "#b5cea8";
      else if (/\b(?:const|let|var|function|return|new|class|import|from|export|default|document|true|false|null|undefined)\b/.test(token)) color = "#c586c0";
      else if (/^\d/.test(token)) color = "#b5cea8";
      else if (/^\/\//.test(token)) color = "#6a9955";
      else if (extension === "css" && /^[A-Za-z-]+$/.test(token.trim())) color = "#9cdcfe";
      return <span key={tokenIndex} style={{ color }}>{token}</span>;
    })}{lineIndex < content.split("\n").length - 1 ? "\n" : ""}</span>;
  });
}

function editorModeForName(name: string) {
  const extension = extensionOf(name);
  if (extension === "html" || extension === "htm") return "htmlmixed";
  if (extension === "css") return "css";
  if (extension === "php") return "php";
  if (extension === "json") return "javascript";
  if (extension === "md" || extension === "markdown") return "markdown";
  if (["tsx", "jsx", "js", "mjs", "cjs", "ts"].includes(extension)) return "javascript";
  if (extension === "py") return "python";
  if (["java", "c", "cpp", "cc", "h", "hpp"].includes(extension)) return "text/x-c++src";
  if (extension === "sql") return "sql";
  if (extension === "xml") return "xml";
  return "javascript";
}

function safeInlineCode(code: string) {
  return code.replace(/<\/script/gi, "<\\/script").replace(/<\/style/gi, "<\\/style");
}

function createWebDocument(files: WorkspaceFile[], activeName: string) {
  const isHtmlFile = (file: WorkspaceFile) => ["html", "htm"].includes(extensionOf(file.name));
  const htmlFile = files.find((file) => file.name === activeName && isHtmlFile(file))
    ?? files.find((file) => file.name.toLowerCase() === "index.html")
    ?? files.find((file) => file.name.split("/").at(-1)?.toLowerCase() === "index.html")
    ?? files.find(isHtmlFile);
  const page = htmlFile?.content ?? "<main><h1>Halaman baru</h1><p>Mulai menulis HTML.</p></main>";
  const projectFiles = htmlFile && htmlFile.name.includes("/")
    ? files.filter((file) => file.name.startsWith(`${htmlFile.name.slice(0, htmlFile.name.lastIndexOf("/"))}/`))
    : files;
  const cssText = projectFiles.filter((file) => extensionOf(file.name) === "css").map((file) => file.content).join("\n");
  const jsText = projectFiles.filter((file) => ["js", "mjs", "cjs"].includes(extensionOf(file.name))).map((file) => file.content).join("\n");
  const bridge = `(() => { const send = (level, args) => parent.postMessage({ type: 'code-output', level, text: args.map((value) => { try { return typeof value === 'string' ? value : JSON.stringify(value); } catch { return String(value); } }).join(' ') }, '*'); ['log', 'info', 'warn', 'error'].forEach((level) => { const original = console[level]; console[level] = (...args) => { send(level === 'error' ? 'error' : 'log', args); original.apply(console, args); }; }); window.onerror = (message, source, line, column) => send('error', [message + ' (' + line + ':' + column + ')']); })();`;
  const script = jsText ? `<script>${safeInlineCode(jsText)}<\/script>` : "";
  const security = `<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'"><style>${safeInlineCode(cssText)}</style><script>${bridge}<\/script>`;
  let document = page;
  if (!/<html(?:\s|>)/i.test(document)) document = `<!doctype html><html><head></head><body>${document}</body></html>`;
  if (/<head(?:\s|>)/i.test(document)) {
    document = document.replace(/<head([^>]*)>/i, `<head$1>${security}`);
  } else {
    document = document.replace(/<html([^>]*)>/i, `<html$1><head>${security}</head>`);
  }
  if (script) {
    document = /<\/body>/i.test(document) ? document.replace(/<\/body>/i, `${script}</body>`) : `${document}${script}`;
  }
  return document;
}

function createNativeDocument(compiledCode: string, device: "iphone" | "pixel") {
  const safeBundle = JSON.stringify(safeInlineCode(compiledCode));
  const bridge = `const send = (level, args) => parent.postMessage({ type: 'code-output', level, text: args.map((value) => { try { return typeof value === 'string' ? value : JSON.stringify(value); } catch { return String(value); } }).join(' ') }, '*'); ['log', 'info', 'warn', 'error'].forEach((level) => { const original = console[level]; console[level] = (...args) => { send(level === 'error' ? 'error' : 'log', args); original.apply(console, args); }; }); window.onerror = (message, source, line, column) => send('error', [message + ' (' + line + ':' + column + ')']);`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' https://esm.sh; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'"><script type="importmap">{"imports":{"react":"https://esm.sh/react@19.2.8","react-dom":"https://esm.sh/react-dom@19.2.8?external=react","react-dom/client":"https://esm.sh/react-dom@19.2.8/client?external=react","react-native":"https://esm.sh/react-native-web@0.21.3?external=react,react-dom","react-native-web":"https://esm.sh/react-native-web@0.21.3?external=react,react-dom"}}</script><style>html,body,#root{min-height:100%;margin:0}body{font-family:system-ui,sans-serif}</style></head><body><div id="root"></div><script>${bridge}<\/script><script type="module">import React from 'react'; import { createRoot } from 'react-dom/client'; import * as Native from 'react-native'; const compiled = ${safeBundle}; try { const module = { exports: {} }; const requireModule = (name) => name === 'react' ? React : (name === 'react-native' || name === 'react-native-web') ? Native : (() => { throw new Error('Import belum didukung: ' + name); })(); new Function('module', 'exports', 'require', compiled)(module, module.exports, requireModule); const App = module.exports.default || module.exports.App; if (!App) throw new Error('Buat komponen App sebagai export default.'); createRoot(document.getElementById('root')).render(React.createElement(App)); parent.postMessage({type:'code-output',level:'info',text:'Preview React Native Web aktif di frame ${device === "iphone" ? "iPhone 15 Pro" : "Google Pixel 8"}.'},'*'); } catch (error) { console.error(error instanceof Error ? error.message : String(error)); }</script></body></html>`;
}

function createPhpDocument(htmlText: string) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'"></head><body>${htmlText}</body></html>`;
}

function CodeMirrorEditor({ value, mode, theme, onChange, ariaLabel, editorInstanceRef }: { value: string; mode: string; theme: string; onChange: (value: string) => void; ariaLabel: string; editorInstanceRef: { current: CodeMirror.Editor | null } }) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const editorRef = useRef<CodeMirror.Editor | null>(null);
  const onChangeRef = useRef(onChange);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;

    const editor = CodeMirror.fromTextArea(textarea, {
      lineNumbers: true,
      lineWrapping: true,
      tabSize: 2,
      indentUnit: 2,
      foldGutter: true,
      gutters: ["CodeMirror-linenumbers", "CodeMirror-foldgutter"],
      matchBrackets: true,
      autoCloseBrackets: true,
      extraKeys: {
        "Ctrl-/": "toggleComment",
        "Cmd-/": "toggleComment",
        "Tab": (instance) => instance.execCommand("indentMore"),
        "Shift-Tab": (instance) => instance.execCommand("indentLess"),
      },
    });
    const handleChange = (instance: CodeMirror.Editor, change: CodeMirror.EditorChange) => {
      if (change.origin === "setValue") return;
      onChangeRef.current(instance.getValue());
    };

    editor.getWrapperElement().classList.add("code-editor-cm");
    editor.on("change", handleChange);
    editorRef.current = editor;
    editorInstanceRef.current = editor;

    return () => {
      editor.off("change", handleChange);
      editor.toTextArea();
      editorRef.current = null;
      editorInstanceRef.current = null;
    };
  }, []);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.setOption("mode", mode);
    editor.setOption("theme", theme);
    editor.getWrapperElement().setAttribute("aria-label", ariaLabel);
  }, [ariaLabel, mode, theme]);

  useEffect(() => {
    const editor = editorRef.current;
    if (editor && editor.getValue() !== value) editor.setValue(value);
  }, [value]);

  return <textarea ref={textareaRef} defaultValue={value} aria-label={ariaLabel} />;
}

export default function CodeStudio() {
  const router = useRouter();
  const pathname = usePathname();
  const routeSlug = pathname.replace(/\/+$/, "").split("/").at(-1);
  const rightPanel: "preview" | "ai" | "terminal" | "output" = routeSlug === "ai-agent" ? "ai" : routeSlug === "terminal" ? "terminal" : routeSlug === "output" ? "output" : "preview";
  const [editorDarkMode, setEditorDarkMode] = useState(false);
  const [files, setFiles] = useState<WorkspaceFile[]>([]);
  const [folders, setFolders] = useState<string[]>([]);
  const [activeName, setActiveName] = useState("");
  const [openTabs, setOpenTabs] = useState<string[]>([]);
  const [ready, setReady] = useState(false);
  const [cloudSyncEnabled, setCloudSyncEnabled] = useState(false);
  const [syncState, setSyncState] = useState<SyncState>("loading");
  const [syncMessage, setSyncMessage] = useState("Memuat workspace");
  const [previewSize, setPreviewSize] = useState<PreviewSize>("desktop");
  const [previewDocument, setPreviewDocument] = useState("");
  const [previewKind, setPreviewKind] = useState<PreviewKind | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  const [savedFiles, setSavedFiles] = useState<WorkspaceFile[]>([]);
  const [exitDialogOpen, setExitDialogOpen] = useState(false);
  const [saveAsOpen, setSaveAsOpen] = useState(false);
  const [saveAsName, setSaveAsName] = useState("");
  const [pendingTabAction, setPendingTabAction] = useState<{ kind: "close"; name: string } | { kind: "select"; name: string } | null>(null);
  const [aiMessages, setAiMessages] = useState<AiMessage[]>([]);
  const [aiInput, setAiInput] = useState("");
  const [aiModels, setAiModels] = useState<AiModelOption[]>([]);
  const [aiModelId, setAiModelId] = useState("");
  const [aiSending, setAiSending] = useState(false);
  const [aiError, setAiError] = useState("");
  const [output, setOutput] = useState<OutputLine[]>([]);
  const [activePanel, setActivePanel] = useState<"explorer" | "editor" | "preview">(() => routeSlug && routeSlug !== "code" ? "preview" : "editor");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [importMenuOpen, setImportMenuOpen] = useState(false);
  const [newFileOpen, setNewFileOpen] = useState(false);
  const [isImportingFiles, setIsImportingFiles] = useState(false);
  const [isSavingWorkspace, setIsSavingWorkspace] = useState(false);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFileName, setNewFileName] = useState("");
  const [renameDialogOpen, setRenameDialogOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState<ExplorerItem | null>(null);
  const [renameName, setRenameName] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<ExplorerItem | null>(null);
  const [deleteError, setDeleteError] = useState("");
  const [problemsOpen, setProblemsOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [newFileError, setNewFileError] = useState("");
  const [explorerSearch, setExplorerSearch] = useState("");
  const [activeFolder, setActiveFolder] = useState("");
  const [draggedItem, setDraggedItem] = useState<ExplorerItem | null>(null);
  const [dropTargetFolder, setDropTargetFolder] = useState<string | null>(null);
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(() => new Set());
  const [outputOpen, setOutputOpen] = useState(true);
  const [terminalHeight, setTerminalHeight] = useState(190);
  const [terminalCommand, setTerminalCommand] = useState("");
  const [paneRatio, setPaneRatio] = useState(56);
  const [mobileControlActive, setMobileControlActive] = useState(false);
  const [mobileShiftActive, setMobileShiftActive] = useState(false);
  const mobileEditorRef = useRef<CodeMirror.Editor | null>(null);
  const mobileMenuRef = useRef<HTMLDivElement>(null);
  const mobileMoreButtonRef = useRef<HTMLButtonElement>(null);
  const mainPanesRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLIFrameElement>(null);
  const runButtonRef = useRef<HTMLButtonElement>(null);
  const terminalInputRef = useRef<HTMLInputElement>(null);
  const localFileInputRef = useRef<HTMLInputElement>(null);
  const localFolderInputRef = useRef<HTMLInputElement>(null);
  const setLocalFolderInputRef = useCallback((element: HTMLInputElement | null) => {
    localFolderInputRef.current = element;
    element?.setAttribute("webkitdirectory", "");
    element?.setAttribute("directory", "");
  }, []);
  const draggedItemRef = useRef<ExplorerItem | null>(null);
  const pointerDragRef = useRef<{ pointerId: number; item: ExplorerItem; targetFolder: string | null } | null>(null);
  const nextLogId = useRef(1);
  const nextAiMessageId = useRef(1);
  const aiMessagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const syncPanelWithHistory = () => {
      const currentSlug = window.location.pathname.replace(/\/+$/, "").split("/").at(-1);
      setActivePanel(currentSlug && currentSlug !== "code" ? "preview" : "editor");
    };
    window.addEventListener("popstate", syncPanelWithHistory);
    return () => window.removeEventListener("popstate", syncPanelWithHistory);
  }, []);

  useEffect(() => {
    const syncTheme = () => setEditorDarkMode(document.documentElement.dataset.theme === "dark");
    syncTheme();
    const observer = new MutationObserver(syncTheme);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const closeOnOutsidePointer = (event: globalThis.PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (mobileMenuRef.current?.contains(target) || mobileMoreButtonRef.current?.contains(target)) return;
      setMobileMenuOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    return () => document.removeEventListener("pointerdown", closeOnOutsidePointer);
  }, [mobileMenuOpen]);

  useEffect(() => {
    if (!mobileControlActive && !mobileShiftActive) return;
    const handleMobileModifierKey = (event: KeyboardEvent) => {
      const editor = mobileEditorRef.current;
      if (!editor || !editor.getWrapperElement().isConnected) return;

      const arrowCommands: Record<string, string> = {
        ArrowLeft: mobileControlActive ? "goWordLeft" : "goCharLeft",
        ArrowRight: mobileControlActive ? "goWordRight" : "goCharRight",
        ArrowUp: "goLineUp",
        ArrowDown: "goLineDown",
      };
      const arrowCommand = arrowCommands[event.key];
      if (arrowCommand && (mobileControlActive || mobileShiftActive)) {
        event.preventDefault();
        event.stopPropagation();
        focusCodeEditor(editor);
        editor.setExtending(mobileShiftActive);
        editor.execCommand(arrowCommand);
        if (mobileControlActive) setMobileControlActive(false);
        return;
      }

      if (!mobileControlActive) return;
      const key = event.key.toLowerCase();
      if (key === "c") {
        event.preventDefault();
        event.stopPropagation();
        setMobileControlActive(false);
        const selectedText = editor.getSelection();
        if (!selectedText) return;
        if (!navigator.clipboard?.writeText) {
          setOutput((current) => [...current.slice(-149), { id: nextLogId.current++, level: "error", text: "Clipboard tidak tersedia di browser ini." }]);
          return;
        }
        void navigator.clipboard.writeText(selectedText).catch((error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          setOutput((current) => [...current.slice(-149), { id: nextLogId.current++, level: "error", text: `Gagal menyalin teks: ${message}` }]);
        });
        return;
      }

      const commands: Record<string, string> = { a: "selectAll", z: "undo", y: "redo" };
      const command = commands[key];
      if (!command) return;
      event.preventDefault();
      event.stopPropagation();
      focusCodeEditor(editor);
      editor.setExtending(false);
      editor.execCommand(command);
      setMobileControlActive(false);
    };
    document.addEventListener("keydown", handleMobileModifierKey, true);
    return () => document.removeEventListener("keydown", handleMobileModifierKey, true);
  }, [mobileControlActive, mobileShiftActive]);

  const activeFile = files.find((file) => file.name === activeName);
  const activeExtension = activeFile ? extensionOf(activeFile.name) : "";
  const problemLines = output.filter((line) => line.level === "error");
  const searchQuery = explorerSearch.trim().toLowerCase();
  const searchMatches = useMemo(() => searchQuery
    ? files.filter((file) => file.name.toLowerCase().includes(searchQuery) || file.content.toLowerCase().includes(searchQuery))
    : [], [files, searchQuery]);
  const nativeMode = ["tsx", "jsx"].includes(activeExtension);
  const phpMode = activeExtension === "php";
  const explorerTree = useMemo(() => buildExplorerTree(files, folders), [files, folders]);
  const filteredExplorerTree = useMemo(() => filterExplorerTree(explorerTree, explorerSearch.trim().toLowerCase()), [explorerTree, explorerSearch]);

  const modeLabel = useMemo(() => {
    if (nativeMode) return "REACT NATIVE WEB";
    if (phpMode) return "PHP + WEB";
    return "WEB · HTML / CSS / JS";
  }, [nativeMode, phpMode]);

  function focusCodeEditor(editor: CodeMirror.Editor) {
    editor.getInputField().focus({ preventScroll: true });
  }

  function insertMobileEditorText(text: string) {
    const editor = mobileEditorRef.current;
    if (!editor) return;
    focusCodeEditor(editor);
    editor.replaceSelection(text, "end");
  }

  function moveMobileEditorCursor(direction: "left" | "right" | "up" | "down") {
    const editor = mobileEditorRef.current;
    if (!editor) return;
    focusCodeEditor(editor);
    editor.setExtending(mobileShiftActive);
    const command = direction === "left"
      ? mobileControlActive ? "goWordLeft" : "goCharLeft"
      : direction === "right"
        ? mobileControlActive ? "goWordRight" : "goCharRight"
        : direction === "up" ? "goLineUp" : "goLineDown";
    editor.execCommand(command);
  }

  function handleMobileEditorEnter() {
    const editor = mobileEditorRef.current;
    if (!editor) return;
    if (mobileControlActive) {
      setMobileControlActive(false);
      setMobileShiftActive(false);
      editor.setExtending(false);
      void runCode();
      return;
    }
    focusCodeEditor(editor);
    editor.execCommand("newlineAndIndent");
  }

  function clearMobileEditorModifiers() {
    setMobileControlActive(false);
    setMobileShiftActive(false);
    const editor = mobileEditorRef.current;
    if (!editor) return;
    editor.setExtending(false);
    focusCodeEditor(editor);
    editor.execCommand("singleSelection");
  }

  useEffect(() => {
    let active = true;
    async function loadWorkspace() {
      let localFiles: WorkspaceFile[] = [];
      let localFolders: string[] = [];
      try {
        const saved = localStorage.getItem("courseup-code-workspace");
        if (saved) {
          const parsed = JSON.parse(saved) as WorkspaceFile[] | { files?: WorkspaceFile[]; folders?: string[] };
          if (Array.isArray(parsed) && parsed.every((file) => typeof file.name === "string" && typeof file.content === "string")) localFiles = parsed;
          else if (parsed && !Array.isArray(parsed)) {
            if (Array.isArray(parsed.files) && parsed.files.every((file) => typeof file.name === "string" && typeof file.content === "string")) localFiles = parsed.files;
            if (Array.isArray(parsed.folders)) localFolders = parsed.folders.filter((folder) => typeof folder === "string");
          }
        }
      } catch { localFiles = []; }

      try {
        const remote = await apiRequest<{ files: WorkspaceFile[]; folders?: string[] }>("/api/v1/code-workspace");
        if (!active) return;
        setCloudSyncEnabled(true);
        setFolders(remote.folders ?? []);
        if (remote.files.length) {
          setFiles(remote.files);
          setSavedFiles(remote.files);
          setActiveName(remote.files[0].name);
          setOpenTabs(remote.files.slice(0, 4).map((file) => file.name));
          setSyncState("saved");
          setSyncMessage("Sinkron cloud aktif");
        } else if (localFiles.length) {
          setFiles(localFiles);
          setSavedFiles(localFiles);
          setFolders(localFolders);
          setActiveName(localFiles[0].name);
          setOpenTabs(localFiles.slice(0, 4).map((file) => file.name));
          setSyncState("local");
          setSyncMessage("Mengirim workspace lokal ke cloud");
        } else {
          setSyncState("saved");
          setSyncMessage("Workspace baru");
        }
      } catch (error) {
        if (!active) return;
        if (localFiles.length) {
          setFiles(localFiles);
          setSavedFiles(localFiles);
          setFolders(localFolders);
          setActiveName(localFiles[0].name);
          setOpenTabs(localFiles.slice(0, 4).map((file) => file.name));
        }
        if ((error as Error & { status?: number }).status === 401) {
          setSyncState("local");
          setSyncMessage("Masuk untuk sinkron antarperangkat");
        } else {
          setSyncState("error");
          setSyncMessage("Cloud belum tersedia; salinan lokal aman");
        }
      } finally {
        if (active) setReady(true);
      }
    }

    void loadWorkspace();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!ready) return;
    try {
      localStorage.setItem("courseup-code-workspace", JSON.stringify({ files, folders }));
    } catch {
      const storageError = window.setTimeout(() => {
        setSyncState("error");
        setSyncMessage("Perangkat kehabisan ruang penyimpanan");
        setIsDirty(true);
      }, 0);
      return () => window.clearTimeout(storageError);
    }
    if (!cloudSyncEnabled) return;
    const timeout = window.setTimeout(() => {
      setSyncState("saving");
      setSyncMessage("Menyimpan perubahan");
      void apiRequest<{ saved: boolean }>("/api/v1/code-workspace", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ files, folders }),
      }).then(() => {
        setSyncState("saved");
        setSyncMessage("Semua perubahan tersinkron");
        setSavedFiles(files);
        setIsDirty(false);
      }).catch((error: Error & { status?: number }) => {
        if (error.status === 401) {
          setSyncState("local");
          setSyncMessage("Masuk untuk sinkron antarperangkat");
        } else {
          setSyncState("error");
          setSyncMessage("Cloud belum tersedia; salinan lokal aman");
        }
      });
    }, 900);
    return () => window.clearTimeout(timeout);
  }, [files, folders, ready, cloudSyncEnabled]);

  useEffect(() => {
    function receivePreviewMessage(event: MessageEvent) {
      if (event.source !== previewRef.current?.contentWindow || !event.data || event.data.type !== "code-output") return;
      const level = event.data.level === "error" ? "error" : event.data.level === "info" ? "info" : "log";
      addOutput(String(event.data.text ?? ""), level);
    }
    window.addEventListener("message", receivePreviewMessage);
    return () => window.removeEventListener("message", receivePreviewMessage);
  }, []);

  useEffect(() => {
    function runShortcut(event: globalThis.KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
        event.preventDefault();
        runButtonRef.current?.click();
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void saveWorkspace();
      }
    }
    window.addEventListener("keydown", runShortcut);
    return () => window.removeEventListener("keydown", runShortcut);
  }, [files, folders, cloudSyncEnabled, activeName, isDirty]);

  useEffect(() => {
    if (!isDirty) return;
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warnBeforeUnload);
    return () => window.removeEventListener("beforeunload", warnBeforeUnload);
  }, [isDirty]);

  useEffect(() => {
    let active = true;
    apiRequest<{ models: AiModelOption[] }>("/api/v1/code-workspace/assistant", { cache: "no-store" })
      .then(({ models }) => {
        if (!active) return;
        setAiModels(models);
        setAiModelId((current) => models.some((model) => model.id === current) ? current : models[0]?.id || "");
      })
      .catch((error: Error) => { if (active) setAiError(error.message); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    aiMessagesEndRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [aiMessages, aiSending]);


  function addOutput(text: string, level: OutputLine["level"] = "info") {
    setOutput((current) => [...current.slice(-149), { id: nextLogId.current++, level, text }]);
  }

  function selectNativeDevice(device: "iphone" | "pixel") {
    setPreviewSize(device);
    const model = device === "iphone" ? "iPhone 15 Pro" : "Google Pixel 8";
    setOutput((current) => current.map((line) => line.text.startsWith("Preview React Native Web aktif di frame ")
      ? { ...line, text: `Preview React Native Web aktif di frame ${model}.` }
      : line));
  }

  function updateActiveContent(content: string) {
    if (!activeFile) return;
    setIsDirty(true);
    setFiles((current) => current.map((file) => file.name === activeFile.name ? { ...file, content } : file));
  }

  function getWorkspaceSnapshot() {
    const editor = mobileEditorRef.current;
    if (!activeFile || !editor) return files;
    const content = editor.getValue();
    if (content === activeFile.content) return files;
    return files.map((file) => file.name === activeFile.name ? { ...file, content } : file);
  }

  function openSaveAs() {
    const currentName = activeFile?.name ?? "";
    const dotIndex = currentName.lastIndexOf(".");
    const extension = dotIndex >= 0 ? currentName.slice(dotIndex) : ".html";
    const baseName = dotIndex >= 0 ? currentName.slice(0, dotIndex) : currentName;
    setSaveAsName(`${baseName}-copy${extension}`);
    setNewFileError("");
    setSaveAsOpen(true);
  }

  async function saveAsFile(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (!activeFile) return;
    const nextName = saveAsName.trim();
    if (!isValidWorkspacePath(nextName) || !allowedExtensions.has(extensionOf(nextName))) {
      setNewFileError("Nama file atau formatnya tidak valid.");
      return;
    }
    if (files.some((file) => file.name.toLowerCase() === nextName.toLowerCase())) {
      setNewFileError("File dengan nama tersebut sudah ada.");
      return;
    }
    const snapshot = getWorkspaceSnapshot();
    const activeSnapshot = snapshot.find((file) => file.name === activeFile.name);
    const nextFiles = [...snapshot, { name: nextName, content: activeSnapshot?.content ?? activeFile.content }];
    setFiles(nextFiles);
    setActiveName(nextName);
    setOpenTabs((current) => current.includes(nextName) ? current : [...current, nextName]);
    setSaveAsOpen(false);
    setNewFileError("");
    setIsDirty(true);
    await saveWorkspace(nextFiles);
  }

  function createFile(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const name = newFileName.trim();
    if (!isValidWorkspacePath(name)) {
      setNewFileError("Nama file tidak valid.");
      return;
    }
    const extension = extensionOf(name);
    if (!allowedExtensions.has(extension)) {
      setNewFileError("Format belum didukung. Coba .html, .css, .js, .php, atau .tsx.");
      return;
    }
    const filePath = activeFolder && !name.includes("/") ? `${activeFolder}/${name}` : name;
    if (files.some((file) => file.name.toLowerCase() === filePath.toLowerCase())) {
      setNewFileError("File dengan nama tersebut sudah ada.");
      return;
    }
    if (files.length >= maxWorkspaceFiles) {
      setNewFileError(`Workspace maksimal memiliki ${maxWorkspaceFiles} file.`);
      return;
    }
    setIsDirty(true);
    const newFolders = parentFolderPaths(filePath);
    const nextFiles = [...files, { name: filePath, content: "" }];
    setFolders((current) => Array.from(new Set([...current, ...newFolders])));
    setExpandedFolders((current) => new Set([...current, ...newFolders]));
    setFiles(nextFiles);
    setActiveName(filePath);
    setOpenTabs((current) => current.includes(filePath) ? current : [...current, filePath]);
    setActivePanel("editor");
    setNewFileName("");
    setNewFileError("");
    setNewFileOpen(false);
  }

  async function importLocalFiles(event: ChangeEvent<HTMLInputElement>) {
    const selectedFiles = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (!selectedFiles.length || !ready || isImportingFiles) return;

    setIsImportingFiles(true);
    const importedFiles: WorkspaceFile[] = [];
    const skippedFiles: string[] = [];
    const knownNames = new Set(files.map((file) => file.name.toLowerCase()));
    let workspaceBytes = files.reduce((total, file) => total + new TextEncoder().encode(file.content).byteLength, 0);

    for (const localFile of selectedFiles) {
      const name = localFile.webkitRelativePath || localFile.name;
      const normalizedName = name.toLowerCase();
      if (!isValidWorkspacePath(name) || !allowedExtensions.has(extensionOf(name))) {
        skippedFiles.push(`${name} (nama atau format tidak didukung)`);
        continue;
      }
      if (knownNames.has(normalizedName)) {
        skippedFiles.push(`${name} (nama sudah ada)`);
        continue;
      }
      if (files.length + importedFiles.length >= maxWorkspaceFiles) {
        skippedFiles.push(`${name} (maksimal ${maxWorkspaceFiles} file)`);
        continue;
      }
      if (localFile.size > maxWorkspaceFileBytes) {
        skippedFiles.push(`${name} (lebih dari 1 MB)`);
        continue;
      }

      try {
        const content = await localFile.text();
        const contentBytes = new TextEncoder().encode(content).byteLength;
        if (contentBytes > maxWorkspaceFileBytes) {
          skippedFiles.push(`${name} (lebih dari 1 MB)`);
          continue;
        }
        if (workspaceBytes + contentBytes > maxWorkspaceBytes) {
          skippedFiles.push(`${name} (workspace melebihi 20 MB)`);
          continue;
        }
        importedFiles.push({ name, content });
        knownNames.add(normalizedName);
        workspaceBytes += contentBytes;
      } catch {
        skippedFiles.push(`${name} (gagal dibaca)`);
      }
    }

    if (importedFiles.length) {
      const currentNames = new Set(files.map((file) => file.name.toLowerCase()));
      const additions = importedFiles.filter((file) => !currentNames.has(file.name.toLowerCase()));
      setFiles([...files, ...additions].slice(0, maxWorkspaceFiles));
      setActiveName(importedFiles[0].name);
      setActiveFolder(parentFolderPaths(importedFiles[0].name).at(-1) ?? "");
      setExpandedFolders((current) => new Set([...current, ...parentFolderPaths(importedFiles[0].name)]));
      setOpenTabs((current) => Array.from(new Set([...current, ...importedFiles.map((file) => file.name)])));
      setActivePanel("editor");
      setIsDirty(true);
    }

    const skippedSummary = skippedFiles.length
      ? ` Dilewati: ${skippedFiles.slice(0, 3).join(", ")}${skippedFiles.length > 3 ? `, dan ${skippedFiles.length - 3} file lainnya` : ""}.`
      : "";
    setOutputOpen(true);
    addOutput(importedFiles.length
      ? `${importedFiles.length} file berhasil diimport.${skippedSummary}`
      : `Tidak ada file yang diimport.${skippedSummary}`, importedFiles.length ? "info" : "error");
    setIsImportingFiles(false);
  }

  function openRenameDialog(target: ExplorerItem = { kind: "file", path: activeFile?.name ?? "" }) {
    setRenameTarget(target);
    setRenameName(target.path);
    setNewFileError("");
    setRenameDialogOpen(true);
  }

  function closeRenameDialog() {
    setRenameDialogOpen(false);
    setRenameTarget(null);
  }

  function renameExplorerItem(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const target = renameTarget;
    const nextName = renameName.trim();
    if (!target || !isValidWorkspacePath(nextName) || (target.kind === "file" && !allowedExtensions.has(extensionOf(nextName)))) {
      setNewFileError(`Nama ${target?.kind === "folder" ? "folder" : "file"} atau formatnya tidak valid.`);
      return;
    }
    if (nextName === target.path) {
      closeRenameDialog();
      return;
    }

    const currentFolderPaths = Array.from(new Set([...folders, ...files.flatMap((file) => parentFolderPaths(file.name))]));
    if (target.kind === "file") {
      if (files.some((file) => file.name !== target.path && file.name.toLowerCase() === nextName.toLowerCase())) {
        setNewFileError("File dengan nama tersebut sudah ada.");
        return;
      }
      if (currentFolderPaths.some((path) => path.toLowerCase() === nextName.toLowerCase())) {
        setNewFileError("Folder dengan nama tersebut sudah ada.");
        return;
      }

      setFiles((current) => current.map((file) => file.name === target.path ? { ...file, name: nextName } : file));
      setOpenTabs((current) => current.map((name) => name === target.path ? nextName : name));
      if (activeName === target.path) {
        setActiveName(nextName);
        setActiveFolder(parentFolderPaths(nextName).at(-1) ?? "");
      }
      setFolders((current) => Array.from(new Set([...current, ...parentFolderPaths(nextName)])));
      setExpandedFolders((current) => new Set([...current, ...parentFolderPaths(nextName)]));
    } else {
      if (isSameOrChildPath(nextName, target.path)) {
        setNewFileError("Folder tidak bisa dipindahkan ke dalam dirinya sendiri.");
        return;
      }
      const movingFolders = currentFolderPaths.filter((path) => isSameOrChildPath(path, target.path));
      const remainingFolders = currentFolderPaths.filter((path) => !isSameOrChildPath(path, target.path));
      const pathAfterRename = (path: string) => isSameOrChildPath(path, target.path)
        ? replacePathPrefix(path, target.path, nextName)
        : path;
      const nextFolderPaths = movingFolders.map(pathAfterRename);
      if (nextFolderPaths.some((path) => remainingFolders.some((folder) => folder.toLowerCase() === path.toLowerCase()))) {
        setNewFileError("Folder dengan nama tersebut sudah ada.");
        return;
      }
      const nextFiles = files.map((file) => isSameOrChildPath(file.name, target.path) ? { ...file, name: pathAfterRename(file.name) } : file);
      const nextFileNames = nextFiles.map((file) => file.name.toLowerCase());
      if (new Set(nextFileNames).size !== nextFileNames.length || nextFolderPaths.some((path) => nextFileNames.includes(path.toLowerCase()))) {
        setNewFileError("Nama file atau folder tujuan sudah digunakan.");
        return;
      }

      setFiles(nextFiles);
      setFolders(Array.from(new Set([
        ...remainingFolders,
        ...nextFolderPaths,
        ...parentFolderPaths(nextName),
        nextName,
        ...nextFiles.flatMap((file) => parentFolderPaths(file.name)),
      ])));
      setOpenTabs((current) => current.map(pathAfterRename));
      setActiveName((current) => isSameOrChildPath(current, target.path) ? pathAfterRename(current) : current);
      setActiveFolder((current) => isSameOrChildPath(current, target.path) ? pathAfterRename(current) : current);
      setExpandedFolders((current) => new Set([
        ...Array.from(current, pathAfterRename),
        ...parentFolderPaths(nextName),
        nextName,
      ]));
    }

    setIsDirty(true);
    setRenameDialogOpen(false);
    setRenameTarget(null);
    setNewFileError("");
  }

  function createFolder(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const name = newFolderName.trim();
    const folderPath = activeFolder && !name.includes("/") ? `${activeFolder}/${name}` : name;
    if (!isValidWorkspacePath(folderPath) || extensionOf(folderPath) !== folderPath.split("/").at(-1)) {
      setNewFileError("Nama folder tidak valid.");
      return;
    }
    if (folders.some((folder) => folder.toLowerCase() === folderPath.toLowerCase())) {
      setNewFileError("Folder dengan nama tersebut sudah ada.");
      return;
    }
    setIsDirty(true);
    setFolders((current) => Array.from(new Set([...current, ...parentFolderPaths(folderPath), folderPath])));
    setExpandedFolders((current) => new Set([...current, folderPath]));
    setActiveFolder(folderPath);
    setNewFolderName("");
    setNewFileError("");
    setNewFolderOpen(false);
  }

  function requestDelete(target: ExplorerItem) {
    setDeleteTarget(target);
    setDeleteError("");
  }

  function confirmDeleteTarget() {
    if (!deleteTarget) return;
    const removedNames = new Set(files
      .filter((file) => deleteTarget.kind === "file"
        ? file.name === deleteTarget.path
        : isSameOrChildPath(file.name, deleteTarget.path))
      .map((file) => file.name));
    const remaining = files.filter((file) => !removedNames.has(file.name));
    if (remaining.length === 0) {
      setDeleteError("Workspace harus memiliki setidaknya satu file.");
      return;
    }

    const remainingTabs = openTabs.filter((tab) => !removedNames.has(tab));
    const nextActiveName = remainingTabs[0] ?? remaining[0]?.name ?? "";
    setIsDirty(true);
    setFiles(remaining);
    setOpenTabs(remainingTabs.length || !nextActiveName ? remainingTabs : [nextActiveName]);
    if (removedNames.has(activeName)) setActiveName(nextActiveName);
    if (deleteTarget.kind === "folder") {
      setFolders((current) => current.filter((folder) => !isSameOrChildPath(folder, deleteTarget.path)));
      setExpandedFolders((current) => new Set(Array.from(current).filter((folder) => !isSameOrChildPath(folder, deleteTarget.path))));
      setActiveFolder((current) => isSameOrChildPath(current, deleteTarget.path) ? parentFolderPaths(deleteTarget.path).at(-1) ?? "" : current);
    }
    setDeleteTarget(null);
    setDeleteError("");
  }

  function performCloseFileTab(name: string) {
    const tabIndex = openTabs.indexOf(name);
    const remainingTabs = openTabs.filter((tab) => tab !== name);
    setOpenTabs(remainingTabs);
    if (activeName === name) setActiveName(remainingTabs[tabIndex] ?? remainingTabs[tabIndex - 1] ?? "");
  }

  function closeFileTab(name: string) {
    if (isDirty) {
      setPendingTabAction({ kind: "close", name });
      return;
    }
    performCloseFileTab(name);
  }

  function selectFile(name: string) {
    if (isDirty && name !== activeName) {
      setPendingTabAction({ kind: "select", name });
      return;
    }
    setActiveFolder(parentFolderPaths(name).at(-1) ?? "");
    setActiveName(name);
    setOpenTabs((current) => current.includes(name) ? current : [...current, name]);
    setActivePanel("editor");
    if (["tsx", "jsx"].includes(extensionOf(name))) {
      setPreviewSize((current) => current === "pixel" ? "pixel" : "iphone");
    }
  }

  function toggleFolder(path: string) {
    setExpandedFolders((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
    setActiveFolder(path);
  }

  function toggleFolderDialog() {
    setNewFolderName("");
    setNewFileError("");
    setNewFileOpen(false);
    setNewFolderOpen((open) => !open);
  }

  function moveFileToFolder(sourcePath: string, targetFolder: string) {
    const sourceFile = files.find((file) => file.name === sourcePath);
    if (!sourceFile) return;
    const baseName = sourcePath.split("/").at(-1) ?? sourcePath;
    const targetPath = targetFolder ? `${targetFolder}/${baseName}` : baseName;
    if (sourcePath === targetPath) return;
    if (!isValidWorkspacePath(targetPath)) {
      setOutputOpen(true);
      addOutput("File tidak dapat dipindahkan: nama atau path folder terlalu panjang.", "error");
      return;
    }
    if (files.some((file) => file.name !== sourcePath && file.name.toLowerCase() === targetPath.toLowerCase())) {
      setOutputOpen(true);
      addOutput(`File ${baseName} sudah ada di folder ${targetFolder || "utama"}.`, "error");
      return;
    }

    setFiles((current) => current.map((file) => file.name === sourcePath ? { ...file, name: targetPath } : file));
    setFolders((current) => Array.from(new Set([...current, ...parentFolderPaths(targetPath)])));
    setOpenTabs((current) => current.map((name) => name === sourcePath ? targetPath : name));
    if (activeName === sourcePath) setActiveName(targetPath);
    setExpandedFolders((current) => new Set([...current, ...parentFolderPaths(targetPath)]));
    setActiveFolder(targetFolder);
    setIsDirty(true);
  }

  function moveFolderToFolder(sourcePath: string, targetFolder: string) {
    const baseName = sourcePath.split("/").at(-1) ?? sourcePath;
    const targetPath = targetFolder ? `${targetFolder}/${baseName}` : baseName;
    if (targetPath === sourcePath) return;
    if (isSameOrChildPath(targetFolder, sourcePath)) {
      setOutputOpen(true);
      addOutput("Folder tidak dapat dipindahkan ke dalam dirinya sendiri.", "error");
      return;
    }
    if (!isValidWorkspacePath(targetPath)) {
      setOutputOpen(true);
      addOutput("Folder tidak dapat dipindahkan: nama atau path terlalu panjang.", "error");
      return;
    }

    const currentFolderPaths = Array.from(new Set([...folders, ...files.flatMap((file) => parentFolderPaths(file.name))]));
    const movingFolders = currentFolderPaths.filter((path) => isSameOrChildPath(path, sourcePath));
    if (!movingFolders.length) return;
    const remainingFolders = currentFolderPaths.filter((path) => !isSameOrChildPath(path, sourcePath));
    const pathAfterMove = (path: string) => isSameOrChildPath(path, sourcePath)
      ? replacePathPrefix(path, sourcePath, targetPath)
      : path;
    const nextFolderPaths = movingFolders.map(pathAfterMove);
    if (nextFolderPaths.some((path) => remainingFolders.some((folder) => folder.toLowerCase() === path.toLowerCase()))) {
      setOutputOpen(true);
      addOutput(`Folder ${baseName} sudah ada di tujuan.`, "error");
      return;
    }

    const nextFiles = files.map((file) => isSameOrChildPath(file.name, sourcePath) ? { ...file, name: pathAfterMove(file.name) } : file);
    const nextFileNames = nextFiles.map((file) => file.name.toLowerCase());
    if (new Set(nextFileNames).size !== nextFileNames.length || nextFolderPaths.some((path) => nextFileNames.includes(path.toLowerCase()))) {
      setOutputOpen(true);
      addOutput("Folder tidak dapat dipindahkan karena nama tujuan sudah digunakan.", "error");
      return;
    }

    setFiles(nextFiles);
    setFolders(Array.from(new Set([
      ...remainingFolders,
      ...nextFolderPaths,
      ...parentFolderPaths(targetPath),
      ...nextFiles.flatMap((file) => parentFolderPaths(file.name)),
    ])));
    setOpenTabs((current) => current.map(pathAfterMove));
    setActiveName((current) => isSameOrChildPath(current, sourcePath) ? pathAfterMove(current) : current);
    setActiveFolder(targetPath);
    setExpandedFolders((current) => new Set([
      ...Array.from(current, pathAfterMove),
      ...parentFolderPaths(targetPath),
      targetPath,
    ]));
    setIsDirty(true);
  }

  function canDropExplorerItem(item: ExplorerItem, targetFolder: string) {
    return item.kind !== "folder" || !isSameOrChildPath(targetFolder, item.path);
  }

  function moveExplorerItem(item: ExplorerItem, targetFolder: string) {
    if (!canDropExplorerItem(item, targetFolder)) return;
    if (item.kind === "file") moveFileToFolder(item.path, targetFolder);
    else moveFolderToFolder(item.path, targetFolder);
  }

  function startExplorerDrag(event: ReactDragEvent<HTMLElement>, item: ExplorerItem) {
    draggedItemRef.current = item;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", item.path);
    event.dataTransfer.setData("application/x-courseup-code-item", item.kind);
    setDraggedItem(item);
  }

  function getExplorerDragItem(event: ReactDragEvent<HTMLElement>): ExplorerItem | null {
    const path = event.dataTransfer.getData("text/plain");
    const kind = event.dataTransfer.getData("application/x-courseup-code-item");
    if (path && kind === "file") return { kind: "file", path };
    if (path && kind === "folder") return { kind: "folder", path };
    return draggedItemRef.current;
  }

  function clearExplorerDrag() {
    draggedItemRef.current = null;
    pointerDragRef.current = null;
    setDraggedItem(null);
    setDropTargetFolder(null);
  }

  function handleExplorerDragOver(event: ReactDragEvent<HTMLElement>, targetFolder: string) {
    const item = getExplorerDragItem(event);
    if (!item || !canDropExplorerItem(item, targetFolder)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "move";
    setDropTargetFolder(targetFolder);
  }

  function handleExplorerDrop(event: ReactDragEvent<HTMLElement>, targetFolder: string) {
    event.preventDefault();
    event.stopPropagation();
    const item = getExplorerDragItem(event);
    clearExplorerDrag();
    if (item) moveExplorerItem(item, targetFolder);
  }

  function getDropFolderAtPoint(x: number, y: number) {
    const target = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-drop-folder], [data-drop-root]");
    if (!target) return null;
    if (target.hasAttribute("data-drop-root")) return "";
    return target.dataset.dropFolder ?? null;
  }

  function startPointerExplorerDrag(event: ReactPointerEvent<HTMLButtonElement>, item: ExplorerItem) {
    if (event.pointerType === "mouse") return;
    event.preventDefault();
    pointerDragRef.current = { pointerId: event.pointerId, item, targetFolder: null };
    draggedItemRef.current = item;
    setDraggedItem(item);
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function updatePointerExplorerDrag(event: ReactPointerEvent<HTMLButtonElement>) {
    const activeDrag = pointerDragRef.current;
    if (!activeDrag || activeDrag.pointerId !== event.pointerId) return;
    const targetFolder = getDropFolderAtPoint(event.clientX, event.clientY);
    const validTarget = targetFolder !== null && canDropExplorerItem(activeDrag.item, targetFolder) ? targetFolder : null;
    activeDrag.targetFolder = validTarget;
    setDropTargetFolder(validTarget);
  }

  function finishPointerExplorerDrag(event: ReactPointerEvent<HTMLButtonElement>, cancelled = false) {
    const activeDrag = pointerDragRef.current;
    if (!activeDrag || activeDrag.pointerId !== event.pointerId) return;
    const targetFolder = cancelled ? null : getDropFolderAtPoint(event.clientX, event.clientY) ?? activeDrag.targetFolder;
    clearExplorerDrag();
    if (targetFolder !== null) moveExplorerItem(activeDrag.item, targetFolder);
  }

  async function saveWorkspace(workspaceFiles?: WorkspaceFile[]) {
    if (isSavingWorkspace) return false;
    const snapshot = workspaceFiles ?? getWorkspaceSnapshot();
    if (snapshot !== files) setFiles(snapshot);
    setIsSavingWorkspace(true);
    try {
      localStorage.setItem("courseup-code-workspace", JSON.stringify({ files: snapshot, folders }));
      setSavedFiles(snapshot);
      if (!cloudSyncEnabled) {
        setSyncState("local");
        setSyncMessage("Tersimpan di perangkat ini");
        setIsDirty(false);
        setIsSavingWorkspace(false);
        return true;
      }
      setSyncState("saving");
      setSyncMessage("Menyimpan perubahan");
      await apiRequest("/api/v1/code-workspace", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ files: snapshot, folders }),
      });
      setSyncState("saved");
      setSyncMessage("Semua perubahan tersinkron");
      setIsDirty(false);
      setIsSavingWorkspace(false);
      return true;
    } catch {
      setSyncState("error");
      setSyncMessage("Cloud belum tersedia; perubahan belum tersinkron");
      setIsDirty(true);
      setIsSavingWorkspace(false);
      return false;
    }
  }

  function leaveEditor(discardChanges = false) {
    if (isDirty && !discardChanges) {
      setExitDialogOpen(true);
      return;
    }
    router.push("/");
  }

  async function sendAiMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const prompt = aiInput.trim();
    if (!prompt || !aiModelId) {
      setAiError("Pilih model AI dan tulis pesan terlebih dahulu.");
      return;
    }
    const userMessage: AiMessage = { id: nextAiMessageId.current++, role: "user", markdown: prompt };
    const history = aiMessages.map((message) => ({ role: message.role, content: message.markdown }));
    setAiMessages((current) => [...current, userMessage]);
    setAiInput("");
    setAiSending(true);
    setAiError("");
    try {
      let remainingContext = 48 * 1024;
      const contextFiles = [activeFile, ...files.filter((file) => file.name !== activeFile?.name)].flatMap((file) => {
        if (!file || remainingContext <= 0) return [];
        const content = file.content.slice(0, remainingContext);
        remainingContext -= new TextEncoder().encode(content).byteLength;
        return [{ name: file.name, content }];
      });
      const { models } = await apiRequest<{ models: AiModelOption[] }>("/api/v1/code-workspace/assistant", { cache: "no-store" });
      const requestModelId = models.some((model) => model.id === aiModelId) ? aiModelId : models[0]?.id;
      setAiModels(models);
      setAiModelId(requestModelId ?? "");
      if (!requestModelId) throw new Error("Belum ada model AI yang tersedia.");
      const result = await apiRequest<{ markdown: string; changes: AiChange[] }>("/api/v1/code-workspace/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ activeFileName: activeFile?.name ?? "", prompt, modelId: requestModelId, files: contextFiles, history }),
      });
      setAiMessages((current) => [...current, { id: nextAiMessageId.current++, role: "assistant", markdown: result.markdown, changes: result.changes }]);
    } catch (error) {
      setAiError(error instanceof Error ? error.message : "AI belum dapat merespons.");
    } finally {
      setAiSending(false);
    }
  }

  function applyAiChanges(message: AiMessage) {
    const existingNames = new Set(files.map((file) => file.name));
    const validChanges = (message.changes ?? []).filter((change) => existingNames.has(change.name) && new TextEncoder().encode(change.content).byteLength <= 1024 * 1024);
    if (!validChanges.length) {
      setAiError("Tidak ada perubahan file valid untuk diterapkan.");
      return;
    }
    const replacements = new Map(validChanges.map((change) => [change.name, change.content]));
    setFiles((current) => current.map((file) => replacements.has(file.name) ? { ...file, content: replacements.get(file.name) ?? file.content } : file));
    setActiveName(validChanges[0].name);
    setOpenTabs((current) => current.includes(validChanges[0].name) ? current : [...current, validChanges[0].name]);
    setActivePanel("editor");
    setIsDirty(true);
    setAiMessages((current) => current.map((item) => item.id === message.id ? { ...item, applied: true } : item));
    addOutput(`AI changes diterapkan ke ${validChanges.map((change) => change.name).join(", ")}.`, "info");
  }

  function openAiPanel() {
    navigateToTool("ai-agent");
    setAiError("");
  }

  function navigateToTool(tool: "run" | "ai-agent" | "terminal" | "output") {
    router.push(`/code/${tool}`);
    setActivePanel("preview");
    setMobileMenuOpen(false);
    setImportMenuOpen(false);
  }

  function submitTerminalCommand(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const command = terminalCommand.trim();
    setTerminalCommand("");
    if (!command) return;

    const normalizedCommand = command.toLowerCase();
    if (normalizedCommand === "clear" || normalizedCommand === "cls") {
      setOutput([]);
      return;
    }
    if (normalizedCommand === "npm run dev") {
      void runCode();
      return;
    }

    addOutput(`> ${command}`, "info");
    if (normalizedCommand === "help") {
      addOutput("Perintah tersedia: help, clear, pwd, ls, echo <teks>, cat <file>, npm run dev.", "log");
      return;
    }
    if (normalizedCommand === "pwd") {
      addOutput("/workspace", "log");
      return;
    }
    if (normalizedCommand === "ls" || normalizedCommand === "dir") {
      const entries = [...new Set([...folders, ...files.map((file) => file.name)])];
      addOutput(entries.join("\n") || "(workspace kosong)", "log");
      return;
    }
    if (/^echo(?:\s|$)/i.test(command)) {
      addOutput(command.replace(/^echo(?:\s+)?/i, ""), "log");
      return;
    }

    const fileCommand = command.match(/^(?:cat|type)\s+(.+)$/i);
    if (fileCommand) {
      const requestedPath = fileCommand[1].trim().replace(/^(["'])(.*)\1$/, "$2");
      const matches = files.filter((file) => file.name === requestedPath || file.name.split("/").at(-1) === requestedPath);
      if (matches.length === 1) {
        addOutput(matches[0].content || "(file kosong)", "log");
      } else if (matches.length > 1) {
        addOutput(`Nama file "${requestedPath}" tidak unik. Gunakan path lengkap.`, "error");
      } else {
        addOutput(`File tidak ditemukan: ${requestedPath}`, "error");
      }
      return;
    }

    addOutput(`Perintah "${command}" belum didukung. Ketik help untuk melihat perintah yang tersedia.`, "error");
  }

  function renderExplorerNodes(nodes: ExplorerNode[], depth = 0): ReactNode {
    return nodes.map((node) => {
      if (node.kind === "folder") {
        const expanded = expandedFolders.has(node.path) || explorerSearch.length > 0;
        return <div key={node.path}>
          <div
            data-drop-folder={node.path}
            className={`code-explorer-row code-folder-row ${activeFolder === node.path ? "is-selected" : ""} ${dropTargetFolder === node.path ? "is-drop-target" : ""} ${draggedItem?.kind === "folder" && draggedItem.path === node.path ? "is-dragging" : ""}`}
            style={{ paddingLeft: 9 + depth * 14 }}
            title={`Tarik file ke folder ${node.path} untuk memindahkannya`}
            onDragOver={(event: ReactDragEvent<HTMLDivElement>) => handleExplorerDragOver(event, node.path)}
            onDrop={(event: ReactDragEvent<HTMLDivElement>) => handleExplorerDrop(event, node.path)}
          >
            <button
              type="button"
              className="code-explorer-item-main"
              aria-expanded={expanded}
              draggable
              onClick={() => toggleFolder(node.path)}
              onDragStart={(event: ReactDragEvent<HTMLButtonElement>) => startExplorerDrag(event, { kind: "folder", path: node.path })}
              onDragEnd={clearExplorerDrag}
            >
              {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}{expanded ? <FolderOpen size={14} color="var(--gold)" /> : <Folder size={14} color="var(--gold)" />}<span>{node.name}</span>
            </button>
            <div className="code-explorer-item-actions">
              <button type="button" className="code-explorer-drag-handle" aria-label={`Seret folder ${node.path}`} title="Tahan lalu seret ke folder tujuan" onPointerDown={(event) => startPointerExplorerDrag(event, { kind: "folder", path: node.path })} onPointerMove={updatePointerExplorerDrag} onPointerUp={finishPointerExplorerDrag} onPointerCancel={(event) => finishPointerExplorerDrag(event, true)}><GripVertical size={13} /></button>
              <button type="button" aria-label={`Rename folder ${node.path}`} title="Rename folder" onClick={() => openRenameDialog({ kind: "folder", path: node.path })}><Pencil size={12} /></button>
              <button type="button" className="code-explorer-delete" aria-label={`Hapus folder ${node.path}`} title="Hapus folder" onClick={() => requestDelete({ kind: "folder", path: node.path })}><Trash2 size={12} /></button>
            </div>
          </div>
          {expanded && node.children.length > 0 && <div>{renderExplorerNodes(node.children, depth + 1)}</div>}
        </div>;
      }
      return <div
        key={node.path}
        className={`code-explorer-row code-file-row ${activeName === node.path ? "is-selected" : ""} ${draggedItem?.kind === "file" && draggedItem.path === node.path ? "is-dragging" : ""}`}
        style={{ paddingLeft: 27 + depth * 14 }}
      >
        <button
          type="button"
          className="code-explorer-item-main"
          draggable
          onClick={() => selectFile(node.path)}
          onDragStart={(event: ReactDragEvent<HTMLButtonElement>) => startExplorerDrag(event, { kind: "file", path: node.path })}
          onDragEnd={clearExplorerDrag}
        >{fileTypeIcon(node.name)}<span>{node.name.split("/").at(-1)}</span></button>
        <div className="code-explorer-item-actions">
          <button type="button" className="code-explorer-drag-handle" aria-label={`Seret file ${node.path}`} title="Tahan lalu seret ke folder tujuan" onPointerDown={(event) => startPointerExplorerDrag(event, { kind: "file", path: node.path })} onPointerMove={updatePointerExplorerDrag} onPointerUp={finishPointerExplorerDrag} onPointerCancel={(event) => finishPointerExplorerDrag(event, true)}><GripVertical size={13} /></button>
          <button type="button" aria-label={`Rename file ${node.path}`} title="Rename file" onClick={() => openRenameDialog({ kind: "file", path: node.path })}><Pencil size={12} /></button>
          <button type="button" className="code-explorer-delete" aria-label={`Hapus file ${node.path}`} title="Hapus file" onClick={() => requestDelete({ kind: "file", path: node.path })}><Trash2 size={12} /></button>
        </div>
      </div>;
    });
  }

  async function runCode() {
    navigateToTool("run");
    setOutput([]);
    setOutputOpen(true);
    setActivePanel("preview");
    setPreviewDocument("");
    setPreviewKind(null);

    if (nativeMode) {
      const device = previewSize === "pixel" ? "pixel" : "iphone";
      setPreviewSize(device);
      addOutput("> npm run dev", "info");
      addOutput("> courseup-native-preview@1.0.0 dev", "info");
      addOutput("> Transforming TSX and starting React Native Web preview...", "info");
      try {
        const Babel = await import("@babel/standalone");
        const source = files.find((file) => file.name === activeName)?.content ?? "";
        const compiled = Babel.transform(source, {
          filename: activeName,
          presets: [["typescript", { allExtensions: true, isTSX: true }], ["react", { runtime: "classic" }]],
          plugins: ["transform-modules-commonjs"],
        }).code;
        if (!compiled) throw new Error("Compiler tidak menghasilkan output.");
        setPreviewDocument(createNativeDocument(compiled, device));
        setPreviewKind("native");
        addOutput("✓ Compile berhasil. Menjalankan preview mobile...", "info");
      } catch (error) {
        const message = error instanceof Error ? error.message : "Compile TSX gagal.";
        addOutput(message, "error");
        setPreviewDocument("");
      }
      return;
    }

    if (phpMode) {
      const entryFile = files.some((file) => file.name === "index.php") ? "index.php" : activeName;
      addOutput("> npm run dev", "info");
      addOutput("> Menjalankan PHP di sandbox terkonfigurasi...", "info");
      try {
        const result = await apiRequest<{ html: string; output: string }>("/api/v1/code-workspace/run-php", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ files, entryFile }),
        });
        addOutput(result.output || "PHP selesai tanpa output terminal.", "log");
        setPreviewDocument(createPhpDocument(result.html));
        setPreviewKind("php");
      } catch (error) {
        const message = error instanceof Error ? error.message : "Runner PHP gagal.";
        addOutput(message, "error");
        setPreviewDocument("");
      }
      return;
    }

    addOutput("> npm run dev", "info");
    addOutput("> Menjalankan preview web...", "info");
    setPreviewDocument(createWebDocument(files, activeName));
    setPreviewKind("web");
    addOutput("Preview diperbarui. Buka console untuk melihat log JavaScript.", "info");
  }

  function handleDividerDown(event: ReactPointerEvent<HTMLDivElement>) {
    const container = mainPanesRef.current;
    if (!container) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const bounds = container.getBoundingClientRect();
    const update = (moveEvent: globalThis.PointerEvent) => {
      const nextRatio = ((moveEvent.clientX - bounds.left) / bounds.width) * 100;
      setPaneRatio(Math.max(28, Math.min(72, nextRatio)));
    };
    const stop = () => {
      container.removeEventListener("pointermove", update);
      container.removeEventListener("pointerup", stop);
      container.removeEventListener("pointercancel", stop);
    };
    container.addEventListener("pointermove", update);
    container.addEventListener("pointerup", stop, { once: true });
    container.addEventListener("pointercancel", stop, { once: true });
  }

  function handleTerminalResize(event: ReactPointerEvent<HTMLDivElement>) {
    const handle = event.currentTarget;
    const startY = event.clientY;
    const startHeight = terminalHeight;
    handle.setPointerCapture(event.pointerId);
    const update = (moveEvent: globalThis.PointerEvent) => setTerminalHeight(Math.max(110, Math.min(420, startHeight + startY - moveEvent.clientY)));
    const stop = () => {
      handle.removeEventListener("pointermove", update);
      handle.removeEventListener("pointerup", stop);
      handle.removeEventListener("pointercancel", stop);
    };
    handle.addEventListener("pointermove", update);
    handle.addEventListener("pointerup", stop, { once: true });
    handle.addEventListener("pointercancel", stop, { once: true });
  }

  const previewIsMobile = nativeMode || previewSize === "mobile";
  const selectedDevice = previewSize === "pixel" ? "pixel" : "iphone";

  return <section className="code-studio" aria-label="Code editor workspace">
    <header className="code-topbar">
      <button type="button" className="code-mobile-menu-button" aria-label={activePanel === "explorer" ? "Tutup file" : "Buka file"} title={activePanel === "explorer" ? "Tutup file" : "Buka file"} onClick={() => { setActivePanel((panel) => panel === "explorer" ? "editor" : "explorer"); setMobileMenuOpen(false); }}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M4 6h16M4 12h16M4 18h16" /></svg></button>
      <button type="button" className="code-exit-button" aria-label="Kembali ke beranda" title="Kembali ke beranda" onClick={() => leaveEditor()}><ArrowLeft size={16} /><span>Kembali</span></button>
      <div className="code-mobile-current-name"><strong>{activeFile?.name ?? "Pilih file"}</strong><span>.../project/{activeFile?.name ?? "file"}</span></div>
      <button className="code-run-button" ref={runButtonRef} type="button" aria-label={nativeMode ? "Buka terminal" : "Jalankan project"} title={nativeMode ? "Buka terminal" : "Jalankan project"} onClick={() => nativeMode ? navigateToTool("terminal") : void runCode()}><Play size={14} fill="currentColor" /><span>{nativeMode ? "Terminal" : "Run"}</span>{!nativeMode && <kbd>Ctrl ↵</kbd>}</button>
      <button type="button" className="code-mobile-edit-name" aria-label="Rename file" title="Rename file" onClick={() => openRenameDialog()}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" strokeLinecap="round" strokeLinejoin="round" /></svg></button>
      <button ref={mobileMoreButtonRef} type="button" className="code-mobile-more-button" aria-label="Menu berkas" title="Menu berkas" onClick={() => setMobileMenuOpen((open) => !open)}><svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="12" cy="19" r="2" /></svg></button>
      <div className="code-brand"><span className="code-brand-mark"><Code2 size={16} /></span><strong>Editor <span>Kode</span></strong><span className="code-project-name">Project Saya</span></div>
      <div className="code-top-actions">
        <span className={`code-sync-state is-${isDirty ? "saving" : syncState}`} title={isDirty ? "Perubahan belum tersimpan" : syncMessage}><span className="code-sync-dot" />{isDirty ? "Belum disimpan" : syncState === "loading" ? "Memuat" : syncState === "saving" ? "Menyimpan" : syncState === "saved" ? "Tersimpan" : syncState === "local" ? "Lokal" : "Offline"}</span>
        <button type="button" className="code-save-button" aria-label="Simpan workspace" onClick={() => void saveWorkspace()} title="Simpan workspace"><Save size={14} /><span>Simpan</span></button>
        <button type="button" className="code-save-as-button" aria-label="Simpan sebagai" onClick={openSaveAs} title="Simpan sebagai"><Save size={14} /><span>Simpan sebagai</span></button>
      </div>
    </header>

    {mobileMenuOpen && <div ref={mobileMenuRef} className="code-mobile-menu" role="menu">
      <button type="button" role="menuitem" onClick={() => { setNewFileOpen(true); setNewFolderOpen(false); setActivePanel("explorer"); setMobileMenuOpen(false); }}><FilePlus2 size={15} /><span>Berkas baru</span></button>
      <button type="button" role="menuitem" disabled={!ready || isImportingFiles} onClick={() => { setMobileMenuOpen(false); setImportMenuOpen(false); localFileInputRef.current?.click(); }}><Upload size={15} /><span>Import dari perangkat</span></button>
      <button type="button" role="menuitem" disabled={!ready || isImportingFiles} onClick={() => { setMobileMenuOpen(false); setImportMenuOpen(false); localFolderInputRef.current?.click(); }}><Folder size={15} /><span>Import folder</span></button>
      <button type="button" role="menuitem" onClick={() => { void saveWorkspace(); setMobileMenuOpen(false); }}><Save size={15} /><span>Simpan</span></button>
      <button type="button" role="menuitem" onClick={() => { openSaveAs(); setMobileMenuOpen(false); }}><Save size={15} /><span>Simpan sebagai</span></button>
      <button type="button" role="menuitem" onClick={() => setActivePanel("explorer")}><Folder size={15} /><span>Berkas</span></button>
      <button type="button" role="menuitem" className="code-mobile-menu-divider" onClick={() => { setMobileMenuOpen(false); closeFileTab(activeName); }}><X size={15} /><span>Tutup berkas</span></button>
      <button type="button" role="menuitem" onClick={() => { setMobileMenuOpen(false); setActivePanel("explorer"); }}><FolderOpen size={15} /><span>Buka yang baru-baru ini</span></button>
      <button type="button" role="menuitem" onClick={() => { setMobileSearchOpen(true); setMobileMenuOpen(false); }}><Search size={15} /><span>Temukan berkas</span></button>
      <button type="button" role="menuitem" onClick={() => navigateToTool("output")}><Code2 size={15} /><span>Output</span></button>
      <button type="button" role="menuitem" onClick={() => navigateToTool("terminal")}><Terminal size={15} /><span>Terminal</span></button>
      <button type="button" role="menuitem" className="code-mobile-menu-divider"><CircleAlert size={15} /><span>Proses yang berjalan</span></button>
      <button type="button" role="menuitem" onClick={() => leaveEditor()}><ArrowLeft size={15} /><span>Keluar</span></button>
    </div>}

    {mobileSearchOpen && <div className="code-mobile-search" role="search">
      <div><strong>Cari dalam berkas</strong><button type="button" aria-label="Tutup pencarian" onClick={() => setMobileSearchOpen(false)}><X size={15} /></button></div>
      <label><Search size={14} /><input value={explorerSearch} onChange={(event) => setExplorerSearch(event.target.value)} placeholder="Cari..." autoFocus /></label>
      <span>{searchQuery ? `${searchMatches.length} hasil dalam ${searchMatches.length} berkas` : "0 hasil dalam 0 berkas"}</span>
      {searchQuery && searchMatches.length > 0 && <div className="code-mobile-search-results">
        {searchMatches.map((file) => <button type="button" key={file.name} onClick={() => { selectFile(file.name); setMobileSearchOpen(false); }}><FileCode2 size={13} /><span>{file.name}</span></button>)}
      </div>}
    </div>}

    <div className="code-workbench">
      <aside id="code-explorer-panel" className={`code-explorer ${activePanel === "explorer" ? "is-mobile-open" : ""} ${newFileOpen || newFolderOpen ? "has-form" : ""}`} aria-label="Explorer project">
        <nav className="code-mobile-activity-rail" aria-label="Activity bar">
          <div><button type="button" className="is-active" aria-label="Explorer"><Folder size={20} /></button><button type="button" aria-label="Search" onClick={() => setMobileSearchOpen(true)}><Search size={20} /></button><button type="button" aria-label="Jalankan project" title="Jalankan project" onClick={() => void runCode()}><Play size={20} /></button><button type="button" aria-label="Bantuan AI" title="Bantuan AI" onClick={openAiPanel}><Sparkles size={20} /></button><button type="button" aria-label="Terminal" title="Terminal" onClick={() => navigateToTool("terminal")}><Terminal size={20} /></button><button type="button" aria-label="Output" title="Output" onClick={() => navigateToTool("output")}><Code2 size={20} /></button></div>
          <button type="button" aria-label="Akun pengguna" onClick={() => router.push("/profile")}><UserRound size={20} /></button>
        </nav>
        <button
          type="button"
          className={`code-explorer-project ${dropTargetFolder === "" ? "is-drop-target" : ""}`}
          data-drop-root
          title="Lepaskan file atau folder di sini untuk memindahkannya ke folder utama"
          onClick={() => setActiveFolder("")}
          onDragOver={(event: ReactDragEvent<HTMLButtonElement>) => handleExplorerDragOver(event, "")}
          onDrop={(event: ReactDragEvent<HTMLButtonElement>) => handleExplorerDrop(event, "")}
        ><ChevronDown size={13} /><strong>PROJECT SAYA</strong></button>
        <input ref={localFileInputRef} type="file" hidden multiple accept=".html,.htm,.css,.js,.mjs,.cjs,.jsx,.ts,.tsx,.php,.json" onChange={importLocalFiles} />
        <input ref={setLocalFolderInputRef} type="file" hidden multiple onChange={importLocalFiles} />
        <div className="code-explorer-actions" onBlur={(event) => {
          const nextTarget = event.relatedTarget;
          if (!(nextTarget instanceof Node) || !event.currentTarget.contains(nextTarget)) setImportMenuOpen(false);
        }} onKeyDown={(event) => { if (event.key === "Escape") setImportMenuOpen(false); }}>
          <button type="button" aria-label="Opsi import" aria-expanded={importMenuOpen} aria-controls="code-import-menu" title={isImportingFiles ? "Mengimpor file" : "Import file atau folder"} disabled={!ready || isImportingFiles} onClick={() => setImportMenuOpen((open) => !open)}><Upload size={15} /></button>
          <button type="button" aria-label="File baru" title="File baru" onClick={() => { setNewFileOpen((open) => !open); setNewFolderOpen(false); setNewFileError(""); }}><FilePlus2 size={15} /></button>
          <button type="button" aria-label="Folder baru" title="Folder baru" onClick={toggleFolderDialog}><FolderPlus size={15} /></button>
          <button type="button" aria-label="Simpan semua" title={isSavingWorkspace ? "Menyimpan semua file" : "Simpan semua"} disabled={isSavingWorkspace} onClick={() => void saveWorkspace()}><Save size={14} /></button>
          {importMenuOpen && <div id="code-import-menu" className="code-import-menu" role="group" aria-label="Pilih yang akan diimport">
            <button type="button" onClick={() => { setImportMenuOpen(false); localFileInputRef.current?.click(); }}><FileCode2 size={14} /><span>Import file</span></button>
            <button type="button" onClick={() => { setImportMenuOpen(false); localFolderInputRef.current?.click(); }}><Folder size={14} /><span>Import folder</span></button>
          </div>}
        </div>
        <nav className="code-explorer-tools" aria-label="Alat project">
          <button type="button" aria-current={routeSlug === "run" ? "page" : undefined} onClick={() => void runCode()}><Play size={14} /><span>Run</span></button>
          <button type="button" aria-current={routeSlug === "ai-agent" ? "page" : undefined} onClick={openAiPanel}><Sparkles size={14} /><span>AI Agent</span></button>
          <button type="button" aria-current={routeSlug === "terminal" ? "page" : undefined} onClick={() => navigateToTool("terminal")}><Terminal size={14} /><span>Terminal</span></button>
          <button type="button" aria-current={routeSlug === "output" ? "page" : undefined} onClick={() => navigateToTool("output")}><Code2 size={14} /><span>Output</span></button>
        </nav>
        <label className="code-explorer-search"><Search size={13} /><input value={explorerSearch} placeholder="Cari file atau folder" onChange={(event) => setExplorerSearch(event.target.value)} /><kbd>⌘ P</kbd></label>
        {newFileOpen && <form className="code-explorer-form" onSubmit={createFile}>
          <label htmlFor="new-code-file">File baru {activeFolder && <span>di {activeFolder}</span>}</label>
          <input id="new-code-file" autoFocus value={newFileName} placeholder="index.html" onChange={(event) => { setNewFileName(event.target.value); setNewFileError(""); }} onKeyDown={(event) => { if (event.key === "Escape") setNewFileOpen(false); }} />
          <small>Masukkan ekstensi file, contoh: index.html. File baru dibuat kosong.</small>
          <button type="submit" className="code-dialog-primary">Tambah file</button>
          {newFileError && <small className="is-error" role="alert">{newFileError}</small>}
        </form>}
        {newFolderOpen && <form className="code-explorer-form" onSubmit={createFolder}>
          <label htmlFor="new-code-folder">Folder baru</label>
          <input id="new-code-folder" autoFocus value={newFolderName} placeholder="src" onChange={(event) => { setNewFolderName(event.target.value); setNewFileError(""); }} onKeyDown={(event) => { if (event.key === "Escape") setNewFolderOpen(false); }} />
          <small>Masukkan nama folder, lalu pilih Tambah folder.</small>
          <button type="submit" className="code-dialog-primary">Tambah folder</button>
          {newFileError && <small className="is-error" role="alert">{newFileError}</small>}
        </form>}
        <div className="code-explorer-tree">
          {filteredExplorerTree.length ? renderExplorerNodes(filteredExplorerTree) : <div className="code-explorer-empty">{explorerSearch ? "File tidak ditemukan" : "Belum ada file"}</div>}
        </div>
        <div className="code-explorer-account"><span className="code-live-indicator" />{cloudSyncEnabled ? "Cloud workspace" : "Workspace lokal"}</div>
      </aside>

      {activePanel === "explorer" && <button type="button" className="code-mobile-drawer-backdrop" aria-label="Tutup file" onClick={() => setActivePanel("editor")} />}
      <main className="code-main-panes" ref={mainPanesRef} style={{ gridTemplateColumns: `${paneRatio}fr 8px ${100 - paneRatio}fr` }}>
        <section id="code-editor-panel" className={`code-editor-column ${activePanel === "editor" ? "is-mobile-active" : ""}`} aria-label="Editor kode dan terminal">
          <div className="code-editor-tabs">
            {openTabs.map((name) => files.find((file) => file.name === name)).filter((file): file is WorkspaceFile => Boolean(file)).map((file) => <div key={file.name} className={`code-open-file-tab ${activeName === file.name ? "is-active" : ""}`}>
              <button type="button" className="code-open-file-select" onClick={() => selectFile(file.name)}>{fileTypeIcon(file.name)}<span>{file.name.split("/").at(-1)}</span></button>
              <button type="button" className="code-open-file-close" aria-label={`Tutup tab ${file.name}`} title={`Tutup ${file.name}`} onClick={() => closeFileTab(file.name)}><X size={11} /></button>
            </div>)}
          </div>
          <div className="code-editor-body">
            <button type="button" className="code-mobile-editor-fab" aria-label="Gulir editor" title="Gulir editor" onClick={(event) => { const body = event.currentTarget.parentElement?.querySelector(".CodeMirror-scroll") ?? event.currentTarget.parentElement; body?.scrollTo({ top: body.scrollHeight, behavior: "smooth" }); }}><ChevronDown size={20} /></button>
            <CodeMirrorEditor
              value={activeFile?.content ?? ""}
              mode={editorModeForName(activeFile?.name ?? "js")}
              theme={editorDarkMode || (typeof window !== "undefined" && window.matchMedia("(max-width: 800px)").matches) ? "material-darker" : "default"}
              onChange={updateActiveContent}
              ariaLabel={`Editor ${activeFile?.name ?? "kode"}`}
              editorInstanceRef={mobileEditorRef}
            />
            {!ready && <div className="code-editor-loading">Menyiapkan workspace...</div>}
          </div>
          <div className="code-editor-status"><span>{activeFile?.name ?? ""}</span><span>{activeExtension.toUpperCase()}</span><span>UTF-8</span><span>LF</span><span>Spaces: 2</span></div>
          <div className="code-problems-bar">
            <button type="button" className={`code-problems-button ${problemLines.length ? "has-errors" : ""}`} aria-label={`${problemLines.length} masalah`} onClick={() => setProblemsOpen(true)}><CircleAlert size={12} /><span>{problemLines.length} Masalah</span></button>
          </div>
          <div className="code-mobile-shortcuts" aria-label="Pintasan editor">
            <div><button type="button" className={mobileControlActive ? "is-active" : ""} aria-label="Control" aria-pressed={mobileControlActive} onClick={() => { setMobileControlActive((active) => !active); const editor = mobileEditorRef.current; if (editor) focusCodeEditor(editor); }}>CTRL</button><button type="button" title={mobileShiftActive ? "Kurangi indentasi" : "Tambah indentasi"} aria-label={mobileShiftActive ? "Kurangi indentasi" : "Tambah indentasi"} onClick={() => { const editor = mobileEditorRef.current; if (!editor) return; focusCodeEditor(editor); editor.execCommand(mobileShiftActive ? "indentLess" : "indentMore"); }}>→|</button><button type="button" className={mobileShiftActive ? "is-active" : ""} aria-label="Shift" aria-pressed={mobileShiftActive} onClick={() => { const active = !mobileShiftActive; setMobileShiftActive(active); const editor = mobileEditorRef.current; if (!editor) return; editor.setExtending(active); focusCodeEditor(editor); }}>SHFT</button></div>
            <div><button type="button" title="Simpan" aria-label="Simpan workspace" onClick={() => void saveWorkspace()}><Save size={14} /></button><button type="button" title="Cari" aria-label="Cari dalam berkas" onClick={() => setMobileSearchOpen(true)}><Search size={14} /></button><button type="button" title="Preview" aria-label="Jalankan preview" onClick={() => void runCode()}><Play size={14} /></button><button type="button" title="Batalkan modifier" aria-label="Batalkan modifier" onClick={clearMobileEditorModifiers}>ESC</button></div>
          </div>
          <div className="code-mobile-direction-keys" aria-label="Navigasi kursor"><button type="button" aria-label="Sisipkan tanda kurang dari" onClick={() => insertMobileEditorText("<")}>&lt;</button><button type="button" aria-label="Sisipkan tanda lebih dari" onClick={() => insertMobileEditorText(">")}>&gt;</button><button type="button" aria-label="Pindah ke baris sebelumnya" onClick={() => moveMobileEditorCursor("up")}>↑</button><button type="button" aria-label="Pindah ke baris berikutnya" onClick={() => moveMobileEditorCursor("down")}>↓</button><button type="button" aria-label="Baris baru" onClick={handleMobileEditorEnter}>↵</button><button type="button" aria-label="Pindah ke kiri" onClick={() => moveMobileEditorCursor("left")}>←</button><button type="button" aria-label="Pindah ke kanan" onClick={() => moveMobileEditorCursor("right")}>→</button></div>
          <div className="code-mobile-home-indicator"><span /></div>
          {rightPanel !== "terminal" && rightPanel !== "output" && <>
            <div className="code-terminal-resize" role="separator" aria-orientation="horizontal" aria-label="Ubah tinggi terminal" onPointerDown={handleTerminalResize}><span /></div>
            <section className={`code-terminal-panel ${outputOpen ? "is-open" : "is-collapsed"}`} style={{ height: outputOpen ? `${terminalHeight}px` : "34px" }} aria-label="Terminal output">
              <div className="code-terminal-heading"><button type="button" onClick={() => setOutputOpen((open) => !open)}><ChevronDown size={13} className={outputOpen ? "" : "is-collapsed"} /><Terminal size={14} />{nativeMode ? "TERMINAL SIMULASI" : "TERMINAL"}</button><span>{output.length} baris</span><button type="button" className="code-terminal-clear" onClick={() => setOutput([])} aria-label="Hapus output" title="Hapus output"><Trash2 size={13} /></button></div>
              {outputOpen && <div className="code-output-content" aria-live="polite">
                {output.length ? output.map((line) => <div className={`code-output-line is-${line.level}`} key={line.id}><span>{line.level === "error" ? "×" : line.level === "info" ? "›" : "●"}</span><code>{line.text}</code></div>) : <p>Terminal workspace aktif. Ketik help untuk daftar perintah.</p>}
              </div>}
              {outputOpen && <form className="code-terminal-command" onSubmit={submitTerminalCommand}><span>›</span><input ref={terminalInputRef} aria-label="Perintah terminal" value={terminalCommand} onChange={(event) => setTerminalCommand(event.target.value)} placeholder="Ketik perintah (help untuk bantuan)" autoComplete="off" spellCheck={false} /><button type="submit" aria-label="Jalankan perintah" title="Tekan Enter untuk menjalankan perintah"><Send size={13} /></button></form>}
            </section>
          </>}
        </section>

        <div className="code-resize-handle" role="separator" aria-orientation="vertical" aria-label="Ubah ukuran editor dan preview" onPointerDown={handleDividerDown}><span /></div>

        <section id="code-preview-panel" className={`code-preview-pane ${activePanel === "preview" ? "is-mobile-active" : ""}`} aria-label="Preview project">
          <div className="code-right-tabs" aria-label="Panel project">
            <span className="code-right-panel-title">{rightPanel === "preview" ? <><PanelRight size={13} />Preview</> : rightPanel === "ai" ? <><Sparkles size={13} />Bantuan AI</> : rightPanel === "terminal" ? <><Terminal size={13} />Terminal</> : <><Code2 size={13} />Output</>}</span>
            {(rightPanel === "terminal" || rightPanel === "output") && <button type="button" className="code-right-clear" aria-label="Hapus output" title="Hapus output" onClick={() => setOutput([])}><Trash2 size={13} /></button>}
            {rightPanel === "preview" && <div className="code-preview-controls">
              {nativeMode ? <div className="code-device-picker" aria-label="Bingkai preview mobile">
                <button type="button" className={selectedDevice === "iphone" ? "is-active" : ""} onClick={() => selectNativeDevice("iphone")} title="Preview iPhone 15 Pro, layar 6.1 inci">iPhone 6.1″</button>
                <button type="button" className={selectedDevice === "pixel" ? "is-active" : ""} onClick={() => selectNativeDevice("pixel")} title="Preview Google Pixel 8, layar 6.2 inci">Pixel 6.2″</button>
              </div> : <div className="code-view-picker" aria-label="Ukuran preview web">
                <button type="button" className={previewSize === "desktop" ? "is-active" : ""} aria-label="Preview desktop" title="Desktop" onClick={() => setPreviewSize("desktop")}><Monitor size={15} /></button>
                <button type="button" className={previewSize === "mobile" ? "is-active" : ""} aria-label="Preview mobile" title="Mobile" onClick={() => setPreviewSize("mobile")}><Smartphone size={15} /></button>
              </div>}
            </div>}
          </div>
          {rightPanel === "preview" ? <div className={`code-preview-stage ${previewIsMobile ? "is-mobile-view" : ""} ${nativeMode ? "is-native-view" : ""}`}>
            {nativeMode ? <div className={`code-device-frame is-${selectedDevice}`}>
              <div className="code-device-screen">
                <div className="code-device-status"><span>9:41</span><span className="code-device-status-icons">● ▮ ▰</span></div>
                <div className="code-device-camera" />
                {previewKind === "native" && previewDocument ? <iframe ref={previewRef} title={`${selectedDevice === "iphone" ? "iPhone 15 Pro" : "Google Pixel 8"} React Native preview`} sandbox="allow-scripts" srcDoc={previewDocument} /> : <div className="code-preview-empty"><span className="code-empty-device"><Smartphone size={24} /></span><strong>Preview mobile</strong><span>Ketik npm run dev di terminal untuk compile TSX.</span></div>}
                <div className="code-device-home" />
              </div>
            </div> : previewDocument && previewKind === (phpMode ? "php" : "web") ? <iframe ref={previewRef} title={previewIsMobile ? "Preview mobile" : "Preview website"} className="code-web-frame" sandbox={phpMode ? "allow-scripts" : "allow-scripts allow-modals"} srcDoc={previewDocument} /> : phpMode && output.length > 0 && output[output.length - 1].level === "error" ? <div className="code-preview-error"><CircleAlert size={18} />{output[output.length - 1].text}</div> : <div className="code-preview-empty"><span className="code-empty-icon"><Play size={18} /></span><strong>Preview siap dijalankan</strong><span>Tekan Run untuk melihat hasil project.</span></div>}
          </div> : rightPanel === "ai" ? <section className="code-ai-panel" aria-label="CourseUp AI">
            <div className="code-ai-heading"><span className="code-ai-avatar"><Bot size={17} /></span><div><strong>CourseUp AI</strong><small>Membaca konteks project aktif</small></div><span className="code-ai-model-badge">{aiModels.find((model) => model.id === aiModelId)?.provider === "groq" ? "Groq" : "AI"}</span></div>
            <div className="code-ai-messages" aria-live="polite">
              {!aiMessages.length && <article className="code-ai-welcome"><span className="code-dialog-icon is-ai"><Sparkles size={17} /></span><strong>Halo, aku siap bantu project-mu.</strong><p>Tanya tentang kode, minta penjelasan, atau minta aku mencari dan memperbaiki bug. Aku akan membaca file project ini.</p><div className="code-ai-suggestions"><button type="button" onClick={() => setAiInput(`Jelaskan fungsi file ${activeFile?.name ?? "ini"} dengan sederhana.`)}>Jelaskan file aktif</button><button type="button" onClick={() => setAiInput("Periksa project ini dan cari potensi bug. Jangan ubah file sebelum saya menyetujui.")}>Cari bug</button></div></article>}
              {aiMessages.map((message) => <article className={`code-ai-message is-${message.role}`} key={message.id}>
                <div className="code-ai-message-role">{message.role === "user" ? "KAMU" : "COURSEUP AI"}</div>
                <div className="code-ai-markdown"><ReactMarkdown>{message.markdown}</ReactMarkdown></div>
                {!!message.changes?.length && <div className="code-ai-changes"><div className="code-ai-changes-heading"><span>Perubahan file yang diusulkan</span><span>{message.changes.length}</span></div>{message.changes.map((change) => <div className="code-ai-change-row" key={`${message.id}:${change.name}`}><FileCode2 size={13} /><span>{change.name}</span></div>)}<button type="button" disabled={message.applied} onClick={() => applyAiChanges(message)}>{message.applied ? <><Check size={13} />Diterapkan</> : <><Check size={13} />Terapkan perubahan</>}</button></div>}
              </article>)}
              {aiSending && <div className="code-ai-thinking"><span /><span /><span />Menganalisis file project...</div>}
              <div ref={aiMessagesEndRef} />
            </div>
            {aiError && <div className="code-ai-error" role="alert">{aiError}</div>}
            <form className="code-ai-composer" onSubmit={sendAiMessage}>
              <textarea value={aiInput} onChange={(event) => setAiInput(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} placeholder={`Tanya AI tentang ${activeFile?.name ?? "project"}...`} rows={3} maxLength={2000} />
              <div className="code-ai-composer-bottom"><select aria-label="Pilih model AI" value={aiModelId} onChange={(event) => setAiModelId(event.target.value)} disabled={!aiModels.length || aiSending}>{aiModels.length ? aiModels.map((model) => <option value={model.id} key={model.id}>{model.label}</option>) : <option value="">Model AI belum tersedia</option>}</select><button type="submit" aria-label="Kirim ke AI" title="Kirim ke AI" disabled={aiSending || !aiInput.trim() || !aiModelId}><Send size={14} />{aiSending ? "Menunggu" : "Kirim"}</button></div>
              <small>Enter untuk mengirim · Shift+Enter untuk baris baru</small>
            </form>
          </section> : rightPanel === "terminal" ? <section className="code-terminal-route" aria-label="Terminal project">
            <div className="code-output-content" aria-live="polite">
              {output.length ? output.map((line) => <div className={`code-output-line is-${line.level}`} key={line.id}><span>{line.level === "error" ? "×" : line.level === "info" ? "›" : "●"}</span><code>{line.text}</code></div>) : <p>Terminal workspace aktif. Ketik help untuk daftar perintah.</p>}
            </div>
            <form className="code-terminal-command" onSubmit={submitTerminalCommand}><span>›</span><input ref={terminalInputRef} aria-label="Perintah terminal" value={terminalCommand} onChange={(event) => setTerminalCommand(event.target.value)} placeholder="Ketik perintah (help untuk bantuan)" autoComplete="off" spellCheck={false} /><button type="submit" aria-label="Jalankan perintah" title="Tekan Enter untuk menjalankan perintah"><Send size={13} /></button></form>
          </section> : <section className="code-output-route" aria-label="Output project">
            {output.length ? <div className="code-output-content" aria-live="polite">{output.map((line) => <div className={`code-output-line is-${line.level}`} key={line.id}><span>{line.level === "error" ? "×" : line.level === "info" ? "›" : "●"}</span><code>{line.text}</code></div>)}</div> : <div className="code-preview-empty"><span className="code-empty-icon"><Code2 size={18} /></span><strong>Belum ada output</strong><span>Jalankan project untuk melihat output di sini.</span></div>}
          </section>}
        </section>
      </main>
    </div>

    <footer className="code-statusbar"><span><span className={`code-live-indicator ${isDirty ? "is-dirty" : ""}`} />{isDirty ? "Perubahan belum disimpan" : syncMessage}</span><span>{activeFile?.name ?? ""}</span><span>{(files.reduce((total, file) => total + new TextEncoder().encode(file.content).byteLength, 0) / 1024).toFixed(1)} KB / 20 MB</span></footer>

    {renameDialogOpen && <div className="code-dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closeRenameDialog(); }}><form className="code-dialog" role="dialog" aria-modal="true" aria-labelledby="code-rename-title" onSubmit={renameExplorerItem}><button type="button" className="code-dialog-close" aria-label="Tutup" onClick={closeRenameDialog}><X size={16} /></button><span className="code-dialog-icon"><FileText size={19} /></span><h2 id="code-rename-title">Ubah nama {renameTarget?.kind === "folder" ? "folder" : "file"}</h2><p>Masukkan nama lengkap {renameTarget?.kind === "folder" ? "folder" : "file"}, termasuk folder tujuan jika perlu.</p><label className="code-dialog-file-name"><span>Nama {renameTarget?.kind === "folder" ? "folder" : "file"}</span><input value={renameName} onChange={(event) => { setRenameName(event.target.value); setNewFileError(""); }} autoFocus onKeyDown={(event) => { if (event.key === "Escape") closeRenameDialog(); }} /></label>{newFileError && <small className="code-dialog-error" role="alert">{newFileError}</small>}<div><button type="button" className="code-dialog-secondary" onClick={closeRenameDialog}>Batal</button><button type="submit" className="code-dialog-primary">Simpan nama</button></div></form></div>}

    {deleteTarget && <div className="code-dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) { setDeleteTarget(null); setDeleteError(""); } }}><section className="code-dialog" role="dialog" aria-modal="true" aria-labelledby="code-delete-title"><button type="button" className="code-dialog-close" aria-label="Tutup" onClick={() => { setDeleteTarget(null); setDeleteError(""); }}><X size={16} /></button><span className="code-dialog-icon"><Trash2 size={19} /></span><h2 id="code-delete-title">Hapus {deleteTarget.kind === "folder" ? "folder" : "file"}?</h2><p>{deleteTarget.kind === "folder" ? `Folder "${deleteTarget.path}" dan ${files.filter((file) => isSameOrChildPath(file.name, deleteTarget.path)).length} file di dalamnya akan dihapus.` : `File "${deleteTarget.path}" akan dihapus.`} Tindakan ini tidak dapat dibatalkan.</p>{deleteError && <small className="code-dialog-error" role="alert">{deleteError}</small>}<div><button type="button" className="code-dialog-secondary" onClick={() => { setDeleteTarget(null); setDeleteError(""); }}>Batal</button><button type="button" className="code-dialog-danger" onClick={confirmDeleteTarget}>Hapus</button></div></section></div>}

    {problemsOpen && <div className="code-dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setProblemsOpen(false); }}><section className="code-dialog code-problems-dialog" role="dialog" aria-modal="true" aria-labelledby="code-problems-title"><button type="button" className="code-dialog-close" aria-label="Tutup" onClick={() => setProblemsOpen(false)}><X size={16} /></button><span className="code-dialog-icon"><CircleAlert size={19} /></span><h2 id="code-problems-title">Detail masalah</h2><p>{problemLines.length ? `Ditemukan ${problemLines.length} error pada output terakhir.` : "Belum ada error tercatat. Jalankan project untuk memeriksa output."}</p>{problemLines.length > 0 && <div className="code-problem-list">{problemLines.map((line, index) => <article key={line.id}><strong>Error {index + 1}</strong><code>{line.text}</code></article>)}</div>}<div><button type="button" className="code-dialog-secondary" onClick={() => setProblemsOpen(false)}>Tutup</button><button type="button" className="code-dialog-primary" onClick={() => { setOutputOpen(true); setProblemsOpen(false); }}>Buka output</button></div></section></div>}

    {saveAsOpen && <div className="code-dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setSaveAsOpen(false); }}><form className="code-dialog" role="dialog" aria-modal="true" aria-labelledby="code-save-as-title" onSubmit={saveAsFile}><button type="button" className="code-dialog-close" aria-label="Tutup" onClick={() => setSaveAsOpen(false)}><X size={16} /></button><span className="code-dialog-icon"><Save size={19} /></span><h2 id="code-save-as-title">Simpan sebagai</h2><p>Buat salinan file aktif di workspace LMS.</p><label className="code-dialog-file-name"><span>Nama file baru</span><input value={saveAsName} onChange={(event) => { setSaveAsName(event.target.value); setNewFileError(""); }} autoFocus onKeyDown={(event) => { if (event.key === "Escape") setSaveAsOpen(false); }} /></label>{newFileError && <small className="code-dialog-error" role="alert">{newFileError}</small>}<div><button type="button" className="code-dialog-secondary" onClick={() => setSaveAsOpen(false)}>Batal</button><button type="submit" className="code-dialog-primary">Simpan sebagai</button></div></form></div>}

    {pendingTabAction && <div className="code-dialog-backdrop" role="presentation"><section className="code-dialog" role="dialog" aria-modal="true" aria-labelledby="code-unsaved-title"><span className="code-dialog-icon"><CircleAlert size={19} /></span><h2 id="code-unsaved-title">Perubahan belum tersimpan</h2><p>Simpan sebelum melanjutkan?</p><div><button type="button" className="code-dialog-secondary" onClick={() => setPendingTabAction(null)}>Batal</button><button type="button" className="code-dialog-danger" onClick={() => { const action = pendingTabAction; setPendingTabAction(null); setFiles(savedFiles); setIsDirty(false); if (action.kind === "close") performCloseFileTab(action.name); else { setActiveFolder(parentFolderPaths(action.name).at(-1) ?? ""); setActiveName(action.name); setOpenTabs((current) => current.includes(action.name) ? current : [...current, action.name]); setActivePanel("editor"); } }}>Buang perubahan</button><button type="button" className="code-dialog-primary" onClick={async () => { const action = pendingTabAction; if (!await saveWorkspace()) return; setPendingTabAction(null); if (action.kind === "close") performCloseFileTab(action.name); else { setActiveFolder(parentFolderPaths(action.name).at(-1) ?? ""); setActiveName(action.name); setOpenTabs((current) => current.includes(action.name) ? current : [...current, action.name]); setActivePanel("editor"); } }}>Simpan</button></div></section></div>}

    {exitDialogOpen && <div className="code-dialog-backdrop" role="presentation"><section className="code-dialog" role="dialog" aria-modal="true" aria-labelledby="code-exit-title"><span className="code-dialog-icon"><CircleAlert size={19} /></span><h2 id="code-exit-title">Perubahan belum tersimpan</h2><p>Keluar sekarang tanpa menyimpan perubahan terakhir?</p><div><button type="button" className="code-dialog-secondary" onClick={() => setExitDialogOpen(false)}>Batal</button><button type="button" className="code-dialog-danger" onClick={() => { setFiles(savedFiles); setIsDirty(false); leaveEditor(true); }}>Buang perubahan</button><button type="button" className="code-dialog-primary" onClick={async () => { if (await saveWorkspace()) leaveEditor(true); }}>Simpan</button></div></section></div>}

  </section>;
}