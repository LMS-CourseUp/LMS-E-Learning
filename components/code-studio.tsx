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
import { ArrowLeft, Bot, Braces, Check, ChevronDown, ChevronRight, CircleAlert, Code2, Copy, ExternalLink, FileCode2, FileJson2, FilePlus2, FileText, Folder, FolderOpen, FolderPlus, FolderUp, GripVertical, Monitor, PanelRight, Pencil, Play, Save, Search, Send, Settings2, ShieldCheck, Smartphone, Sparkles, Square, Trash2, Upload, UserRound, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent as ReactDragEvent, type FormEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { apiRequest } from "@/lib/browser-api";
import type { PHPWasmWorkerMessage } from "./php-wasm-runner.worker";

type WorkspaceFile = { name: string; content: string };
type CodeSearchMatch = { fileName: string; line: number; column: number; preview: string };
type OutputLine = { id: number; level: "info" | "error" | "log"; text: string };
type SyncState = "loading" | "saving" | "saved" | "local" | "error";
type PreviewSize = "desktop" | "mobile" | "iphone" | "samsung";
type PreviewKind = "web" | "php" | "native" | "node" | "python";
type PreviewPage = { path: string; title: string; document: string; kind: PreviewKind };
type PreviewNavigation = { pages: PreviewPage[]; index: number };
type ExternalPreview = { href: string; hostname: string };
type ExplorerItem = { kind: "file" | "folder"; path: string };
type ExplorerNode = { kind: "folder"; name: string; path: string; children: ExplorerNode[] } | { kind: "file"; name: string; path: string; file: WorkspaceFile };
type AiModelOption = { id: string; label: string; provider: "groq" | "custom"; model: string };
type AiMode = "code" | "ask" | "plan";
type AiOutputLimit = "low" | "medium" | "hard";
type AiPermissionMode = "ask" | "allow-all";
type AiChange = { name: string; content: string; operation?: "create" | "update" };
type AiProviderSettings = { endpoint: string; apiKey: string; model: string; label: string };
type AiMessage = { id: number; role: "user" | "assistant"; markdown: string; changes?: AiChange[]; folders?: string[]; applied?: boolean; assistantName?: string };

const allowedExtensions = new Set(["html", "htm", "css", "js", "mjs", "cjs", "jsx", "ts", "tsx", "php", "py", "json"]);
const codeEditorDocsHref = "/help-center";
const maxWorkspaceFileBytes = 1024 * 1024;
const maxWorkspaceBytes = 20 * 1024 * 1024;
const maxWorkspaceFiles = 50;
const aiProviderSettingsKey = "courseup-ai-provider-settings";
const aiProviderKeySessionKey = "courseup-ai-provider-key";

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
            : extension === "py" ? "#5b9bd5"
              : extension === "json" ? "#d4b36b" : "#9aa9b4";
  if (extension === "json") return <FileJson2 size={14} color={color} />;
  if (["html", "htm", "jsx", "tsx"].includes(extension)) return <Code2 size={14} color={color} />;
  if (extension === "css") return <Braces size={14} color={color} />;
  return <FileCode2 size={14} color={color} />;
}

function isValidWorkspacePath(path: string) {
  return path.length <= 160 && path.split("/").every((segment) => /^[a-zA-Z0-9_-][a-zA-Z0-9._ -]{0,79}$/.test(segment) && !segment.includes(".."));
}

function isValidAiWorkspacePath(path: string) {
  return path.length <= 160 && path.split("/").every((segment) => /^[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,79}$/.test(segment) && !segment.includes(".."));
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

function getPreviewPageTitle(file: WorkspaceFile) {
  const title = file.content.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1]
    ?.replace(/<[^>]*>/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return title || file.name.split("/").at(-1) || file.name;
}

function createPreviewNavigationScript(files: WorkspaceFile[], activeName: string) {
  const htmlPaths = files.filter((file) => ["html", "htm"].includes(extensionOf(file.name))).map((file) => file.name);
  const fileDirectory = activeName.includes("/") ? activeName.slice(0, activeName.lastIndexOf("/")) : "";
  const safePaths = safeInlineCode(JSON.stringify(htmlPaths));
  const safeDirectory = safeInlineCode(JSON.stringify(fileDirectory.split("/").filter(Boolean)));
  return `(() => {
    const availablePages = ${safePaths};
    const baseDirectory = ${safeDirectory};
    const findLocalPage = (href) => {
      if (/^(?:[a-z][a-z\\d+.-]*:|\\/\\/|#)/i.test(href)) return null;
      let path = href.split(/[?#]/, 1)[0];
      try { path = decodeURIComponent(path); } catch { return null; }
      const segments = path.startsWith("/") ? [] : [...baseDirectory];
      for (const segment of path.split("/")) {
        if (!segment || segment === ".") continue;
        if (segment === "..") {
          if (!segments.length) return null;
          segments.pop();
        } else {
          segments.push(segment);
        }
      }
      const candidate = segments.join("/");
      return availablePages.find((filePath) => filePath.toLowerCase() === candidate.toLowerCase()) ?? null;
    };
    const openExternalPage = (href) => {
      if (/^https?:\\/\\//i.test(href) || href.startsWith("//")) {
        try { return new URL(href, document.referrer || "https://courseup.invalid/").href; } catch { return null; }
      }
      if (/^(?:www\\.)?(?:[a-z0-9-]+\\.)+[a-z]{2,}(?::\\d+)?(?:[/?#]|$)/i.test(href)) return "https://" + href;
      return null;
    };
    document.addEventListener("click", (event) => {
      const target = event.target;
      const anchor = target instanceof Element ? target.closest("a[href]") : null;
      if (!anchor) return;
      const href = anchor.getAttribute("href")?.trim();
      if (!href || href.startsWith("#")) return;
      const localPage = findLocalPage(href);
      if (localPage) {
        event.preventDefault();
        parent.postMessage({ type: "code-preview-navigate", path: localPage }, "*");
        return;
      }
      const externalUrl = openExternalPage(href);
      if (externalUrl) {
        event.preventDefault();
        parent.postMessage({ type: "code-preview-external-navigation", url: externalUrl }, "*");
        return;
      }
      event.preventDefault();
      parent.postMessage({ type: "code-preview-navigation-blocked", href }, "*");
    }, true);
  })();`;
}

function isNodeConsoleOnlyScript(source: string) {
  const statements = source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split(/;(?=\s*console\.)|\r?\n/)
    .map((statement) => statement.trim())
    .filter((statement) => statement && !statement.startsWith("//"));
  return statements.length > 0 && statements.every((statement) => /^console\.(?:log|info|warn|error|debug)\s*\(.*\)\s*;?$/.test(statement));
}

function createWebDocument(files: WorkspaceFile[], activeName: string, notifyRunComplete = false) {
  const activeFile = files.find((file) => file.name === activeName);
  if (!activeFile) throw new Error("File yang dipilih tidak ditemukan di workspace.");

  const isHtmlFile = ["html", "htm"].includes(extensionOf(activeName));
  const page = isHtmlFile ? activeFile.content : "<!doctype html><html><head></head><body></body></html>";
  const fileDirectory = activeName.includes("/") ? activeName.slice(0, activeName.lastIndexOf("/")) : "";
  const resolveLocalFile = (source: string) => {
    if (/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(source)) return undefined;
    let decodedSource = source.split(/[?#]/, 1)[0];
    try {
      decodedSource = decodeURIComponent(decodedSource);
    } catch {
      return undefined;
    }
    const segments = decodedSource.startsWith("/") ? [] : fileDirectory.split("/").filter(Boolean);
    for (const segment of decodedSource.split("/")) {
      if (!segment || segment === ".") continue;
      if (segment === "..") {
        if (!segments.length) return undefined;
        segments.pop();
      } else {
        segments.push(segment);
      }
    }
    return files.find((file) => file.name === segments.join("/"));
  };
  const withLocalStyles = isHtmlFile ? page.replace(/<link\b[^>]*>/gi, (tag) => {
    if (!/\brel\s*=\s*(["'])stylesheet\1/i.test(tag)) return tag;
    const href = tag.match(/\bhref\s*=\s*(["'])(.*?)\1/i)?.[2];
    const stylesheet = href ? resolveLocalFile(href) : undefined;
    if (!stylesheet || extensionOf(stylesheet.name) !== "css") return tag;
    const media = tag.match(/\bmedia\s*=\s*(["'])(.*?)\1/i)?.[2];
    return `<style${media ? ` media="${media.replace(/"/g, "&quot;")}"` : ""}>${safeInlineCode(stylesheet.content)}</style>`;
  }) : page;
  const pageWithScripts = isHtmlFile ? withLocalStyles.replace(/<script\b([^>]*?)\bsrc\s*=\s*(["'])(.*?)\2([^>]*)>\s*<\/script\s*>/gi, (tag, before, _quote, source, after) => {
    const scriptFile = resolveLocalFile(source);
    if (!scriptFile || !["js", "mjs", "cjs"].includes(extensionOf(scriptFile.name))) return tag;
    return `<script${before}${after}>${safeInlineCode(scriptFile.content)}<\/script>`;
  }) : withLocalStyles;
  const selectedScript = ["js", "mjs", "cjs"].includes(extensionOf(activeName)) ? activeFile.content : "";
  const bridge = `(() => { const send = (level, args) => parent.postMessage({ type: 'code-output', level, text: args.map((value) => { try { return typeof value === 'string' ? value : JSON.stringify(value); } catch { return String(value); } }).join(' ') }, '*'); ['log', 'info', 'warn', 'error'].forEach((level) => { const original = console[level]; console[level] = (...args) => { send(level === 'error' ? 'error' : 'log', args); original.apply(console, args); }; }); window.onerror = (message, source, line, column) => send('error', [message + ' (' + line + ':' + column + ')']); window.addEventListener('unhandledrejection', (event) => send('error', [event.reason instanceof Error ? event.reason.message : String(event.reason)])); })();`;
  const script = selectedScript ? `<script>${safeInlineCode(selectedScript)}<\/script>` : "";
  const completionScript = notifyRunComplete ? `<script>queueMicrotask(() => parent.postMessage({ type: 'code-run-complete' }, '*'));<\/script>` : "";
  const navigation = createPreviewNavigationScript(files, activeName);
  const security = `<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'"><script>${bridge}<\/script><script>${safeInlineCode(navigation)}<\/script>`;
  let document = pageWithScripts;
  if (!/<html(?:\s|>)/i.test(document)) document = `<!doctype html><html><head></head><body>${document}</body></html>`;
  if (/<head(?:\s|>)/i.test(document)) {
    document = document.replace(/<head([^>]*)>/i, `<head$1>${security}`);
  } else {
    document = document.replace(/<html([^>]*)>/i, `<html$1><head>${security}</head>`);
  }
  if (script || completionScript) {
    const executionScripts = `${script}${completionScript}`;
    document = /<\/body>/i.test(document) ? document.replace(/<\/body>/i, `${executionScripts}</body>`) : `${document}${executionScripts}`;
  }
  return document;
}

const reactPreviewPackageUrls: Record<string, string> = {
  axios: "https://esm.sh/axios@1.7.9",
  "@tanstack/react-query": "https://esm.sh/@tanstack/react-query@5?external=react,react-dom",
  "@react-navigation/native": "https://esm.sh/@react-navigation/native@7?external=react,react-dom,react-native",
  "html5-qrcode": "https://esm.sh/html5-qrcode@2.3.8",
  "lucide-react": "https://esm.sh/lucide-react@1.48.0?external=react",
  "lucide-react-native": "https://esm.sh/lucide-react-native@0.468.0?external=react,react-native,react-native-svg",
  "react-native-svg": "https://esm.sh/react-native-svg@15.8.0?external=react,react-native",
};

const reactPreviewBuiltins = new Set([
  "react",
  "react-dom",
  "react-dom/client",
  "react-native",
  "react-native-web",
  "@react-native-async-storage/async-storage",
  "react-native-async-storage/async-storage",
]);

function getReactPreviewPackageUrl(specifier: string) {
  const packageSegments = specifier.split("/");
  const packageSegmentCount = specifier.startsWith("@") ? 2 : 1;
  const packageName = packageSegments.slice(0, packageSegmentCount).join("/");
  const subpath = packageSegments.slice(packageSegmentCount).join("/");
  const path = `${packageName}@latest${subpath ? `/${subpath}` : ""}`;
  const query = new URLSearchParams({ external: "react,react-dom" });
  return `https://esm.sh/${path}?${query.toString()}`;
}

function findReactPreviewPackages(source: string, platform: "web" | "native") {
  const specifiers = new Set<string>();
  const imports = /(?:\bfrom\s*|\bimport\s*(?:\(\s*)?|\brequire\s*\(\s*)["']([^"']+)["']/g;
  const safePackageSpecifier = /^(?:@[a-z\d][\w.-]*\/)?[a-z\d][\w.-]*(?:\/[a-z\d][\w.@-]*)*$/i;

  for (const match of source.matchAll(imports)) {
    const specifier = match[1];
    if (
      !specifier ||
      specifier.startsWith(".") ||
      specifier.startsWith("/") ||
      specifier.startsWith("node:") ||
      reactPreviewBuiltins.has(specifier) ||
      (specifier === "html5-qrcode" && platform === "native") ||
      !safePackageSpecifier.test(specifier)
    ) continue;
    specifiers.add(specifier);
  }

  return [...specifiers];
}

function createReactDocument(compiledCode: string, source: string, platform: "web" | "native", device: "iphone" | "samsung", files: WorkspaceFile[], activeName: string) {
  const safeBundle = JSON.stringify(safeInlineCode(compiledCode));
  const libraryNames = findReactPreviewPackages(source, platform);
  const packageImports = Object.fromEntries(libraryNames.map((name) => [
    name,
    reactPreviewPackageUrls[name] ?? getReactPreviewPackageUrl(name),
  ]));
  const importMap = JSON.stringify({
    imports: {
      react: "https://esm.sh/react@19.2.8",
      "react-dom": "https://esm.sh/react-dom@19.2.8?external=react",
      "react-dom/client": "https://esm.sh/react-dom@19.2.8/client?external=react",
      "react-native": "https://esm.sh/react-native-web@0.21.3?external=react,react-dom",
      "react-native-web": "https://esm.sh/react-native-web@0.21.3?external=react,react-dom",
      ...packageImports,
    },
  });
  const bridge = `const send = (level, args) => parent.postMessage({ type: 'code-output', level, text: args.map((value) => { try { return value instanceof Error ? value.stack || value.message : typeof value === 'string' ? value : JSON.stringify(value); } catch { return String(value); } }).join(' ') }, '*'); ['log', 'info', 'warn', 'error'].forEach((level) => { const original = console[level]; console[level] = (...args) => { send(level === 'error' ? 'error' : 'log', args); original.apply(console, args); }; }); window.onerror = (message, source, line, column) => send('error', [message + ' (' + source + ':' + line + ':' + column + ')']); window.addEventListener('unhandledrejection', (event) => send('error', [event.reason instanceof Error ? event.reason.stack || event.reason.message : String(event.reason)]));`;
  const navigation = platform === "web" ? createPreviewNavigationScript(files, activeName) : "";
  const deviceName = device === "iphone" ? "iPhone 15 Pro Max" : "Samsung S25 Ultra";
  const cameraScanner = platform === "web" && source.includes("html5-qrcode");
  const cameraSecurity = cameraScanner ? " worker-src blob:; media-src blob:" : "";
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' https://esm.sh;${cameraSecurity} style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'"><script type="importmap">${importMap}</script><style>html,body,#root{min-height:100%;margin:0}body{font-family:system-ui,sans-serif}</style></head><body><div id="root"></div><script>${bridge}<\/script><script>${safeInlineCode(navigation)}<\/script><script type="module">import React from 'react'; import { createRoot } from 'react-dom/client'; import * as Native from 'react-native'; const compiled = ${safeBundle}; const libraryNames = ${JSON.stringify(libraryNames)}; const storageValues = new Map(); const asyncStorage = { getItem: async (key) => storageValues.get(key) ?? null, setItem: async (key, value) => { storageValues.set(key, String(value)); }, removeItem: async (key) => { storageValues.delete(key); }, clear: async () => { storageValues.clear(); } }; const previewLocalStorageValues = new Map(); const previewLocalStorage = { get length() { return previewLocalStorageValues.size; }, key: (index) => Array.from(previewLocalStorageValues.keys())[index] ?? null, getItem: (key) => previewLocalStorageValues.get(String(key)) ?? null, setItem: (key, value) => { previewLocalStorageValues.set(String(key), String(value)); }, removeItem: (key) => { previewLocalStorageValues.delete(String(key)); }, clear: () => { previewLocalStorageValues.clear(); } }; Object.defineProperty(window, 'localStorage', { configurable: true, value: previewLocalStorage }); try { const importedLibraries = {}; await Promise.all(libraryNames.map(async (name) => { importedLibraries[name] = { __esModule: true, ...await import(name) }; })); const modules = { react: React, 'react-dom': await import('react-dom'), 'react-dom/client': { createRoot }, 'react-native': Native, 'react-native-web': Native, ...importedLibraries, '@react-native-async-storage/async-storage': { __esModule: true, default: asyncStorage }, 'react-native-async-storage/async-storage': { __esModule: true, default: asyncStorage } }; window.React = React; const module = { exports: {} }; const requireModule = (name) => { if (!modules[name]) throw new Error('Import belum didukung: ' + name); return modules[name]; }; new Function('module', 'exports', 'require', 'React', compiled)(module, module.exports, requireModule, React); const App = module.exports.default || module.exports.App; if (!App) throw new Error('Buat komponen App sebagai export default.'); createRoot(document.getElementById('root')).render(React.createElement(App)); parent.postMessage({type:'code-output',level:'info',text:'Preview ${platform === "native" ? `React Native Web di ${deviceName}` : "React web"} aktif.'},'*'); } catch (error) { console.error(error instanceof Error ? error.message : String(error)); }</script></body></html>`;
}

function createPhpDocument(htmlText: string, files: WorkspaceFile[], activeName: string) {
  const navigation = safeInlineCode(createPreviewNavigationScript(files, activeName));
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'"><script>${navigation}<\/script></head><body>${htmlText}</body></html>`;
}

function createPythonDocument(source: string) {
  const pyodideBaseUrl = "https://cdn.jsdelivr.net/pyodide/v314.0.8/full/";
  const pythonRunnerSource = `import sys, time
__courseup_deadline = time.monotonic() + 15
def __courseup_trace(frame, event, arg):
    if time.monotonic() > __courseup_deadline:
        raise TimeoutError('Eksekusi Python melewati batas 15 detik.')
    return __courseup_trace
sys.settrace(__courseup_trace)
try:
    exec(__courseup_source, {'__name__': '__main__'})
finally:
    sys.stdout.flush()
    sys.stderr.flush()
    sys.settrace(None)`;
  const runner = safeInlineCode(`(async () => {
    const send = (level, text) => parent.postMessage({ type: 'code-output', level, text: String(text) }, '*');
    try {
      if (typeof loadPyodide !== 'function') throw new Error('Runtime Python gagal dimuat dari CDN.');
      const pyodide = await loadPyodide({ indexURL: ${JSON.stringify(pyodideBaseUrl)} });
      pyodide.setStdout({ batched: (text) => send('log', text) });
      pyodide.setStderr({ batched: (text) => send('error', text) });
      pyodide.setStdin({ error: true });
      pyodide.globals.set('__courseup_source', ${JSON.stringify(source)});
      await pyodide.runPythonAsync(${JSON.stringify(pythonRunnerSource)});
    } catch (error) {
      send('error', error instanceof Error ? error.message : String(error));
    } finally {
      parent.postMessage({ type: 'code-run-complete' }, '*');
    }
  })();`);
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' https://cdn.jsdelivr.net; connect-src https://cdn.jsdelivr.net; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; form-action 'none'; base-uri 'none'; object-src 'none'"><script src="${pyodideBaseUrl}pyodide.js"><\/script></head><body><script>${runner}<\/script></body></html>`;
}

function CodeMirrorEditor({ value, mode, theme, onChange, ariaLabel, editorInstanceRef }: { value: string; mode: string; theme: string; onChange: (value: string) => void; ariaLabel: string; editorInstanceRef: { current: CodeMirror.Editor | null } }) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const editorRef = useRef<CodeMirror.Editor | null>(null);
  const onChangeRef = useRef(onChange);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useLayoutEffect(() => {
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
  }, [editorInstanceRef]);

  useEffect(() => {
    const editor = editorRef.current;
    const container = editor?.getWrapperElement().parentElement;
    if (!editor || !container) return;

    let refreshFrame = 0;
    const refresh = () => {
      if (refreshFrame) window.cancelAnimationFrame(refreshFrame);
      refreshFrame = window.requestAnimationFrame(() => {
        editor.refresh();
        refreshFrame = 0;
      });
    };
    const observer = new ResizeObserver(refresh);
    observer.observe(container);
    refresh();

    return () => {
      observer.disconnect();
      if (refreshFrame) window.cancelAnimationFrame(refreshFrame);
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
    if (editor && editor.getValue() !== value) {
      editor.setValue(value);
      editor.refresh();
    }
  }, [value]);

  return <textarea ref={textareaRef} defaultValue={value} aria-label={ariaLabel} />;
}

export default function CodeStudio({ userId }: { userId: number }) {
  const router = useRouter();
  const pathname = usePathname();
  const routeSlug = pathname.replace(/\/+$/, "").split("/").at(-1);
  const isRunRoute = routeSlug === "run";
  const isOutputRoute = routeSlug === "output";
  const rightPanel: "preview" | "ai" | "output" | "debugging" = routeSlug === "debugging" ? "debugging" : routeSlug === "ai-agent" ? "ai" : routeSlug === "output" ? "output" : "preview";
  const [isDesktopViewport, setIsDesktopViewport] = useState(() => typeof window !== "undefined" && window.matchMedia("(min-width: 801px)").matches);
  const [isExplorerVisible, setIsExplorerVisible] = useState(true);
  const [explorerWidth, setExplorerWidth] = useState(226);
  const [files, setFiles] = useState<WorkspaceFile[]>([]);
  const [folders, setFolders] = useState<string[]>([]);
  const [activeName, setActiveName] = useState("");
  const [openTabs, setOpenTabs] = useState<string[]>([]);
  const [ready, setReady] = useState(false);
  const [cloudSyncEnabled, setCloudSyncEnabled] = useState(false);
  const [localWorkspaceKey, setLocalWorkspaceKey] = useState("");
  const [syncState, setSyncState] = useState<SyncState>("loading");
  const [syncMessage, setSyncMessage] = useState("Memuat workspace");
  const [previewSize, setPreviewSize] = useState<PreviewSize>("desktop");
  const [previewDocument, setPreviewDocument] = useState("");
  const [previewKind, setPreviewKind] = useState<PreviewKind | null>(null);
  const [previewRunId, setPreviewRunId] = useState(0);
  const [previewNavigation, setPreviewNavigation] = useState<PreviewNavigation>({ pages: [], index: -1 });
  const [externalPreview, setExternalPreview] = useState<ExternalPreview | null>(null);
  const [isPreviewPaneHidden, setIsPreviewPaneHidden] = useState(true);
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
  const [aiMode, setAiMode] = useState<AiMode>("code");
  const [aiModeMenuOpen, setAiModeMenuOpen] = useState(false);
  const [aiOutputLimit, setAiOutputLimit] = useState<AiOutputLimit>("medium");
  const [aiPermissionMode, setAiPermissionMode] = useState<AiPermissionMode>("ask");
  const [pendingAiApproval, setPendingAiApproval] = useState<AiMessage | null>(null);
  const [aiSending, setAiSending] = useState(false);
  const [aiError, setAiError] = useState("");
  const [aiSettings, setAiSettings] = useState<AiProviderSettings>({ endpoint: "", apiKey: "", model: "", label: "Custom AI" });
  const [aiSettingsOpen, setAiSettingsOpen] = useState(false);
  const [aiModelMenuOpen, setAiModelMenuOpen] = useState(false);
  const [output, setOutput] = useState<OutputLine[]>([]);
  const [isOutputLoading, setIsOutputLoading] = useState(false);
  const [isPhpLoading, setIsPhpLoading] = useState(false);
  const [phpLoadingMessage, setPhpLoadingMessage] = useState("Memuat runtime PHP WebAssembly...");
  const [activePanel, setActivePanel] = useState<"explorer" | "editor" | "preview">(() => routeSlug && !["code", "welcome"].includes(routeSlug) ? "preview" : "editor");
  const [runMenuOpen, setRunMenuOpen] = useState(false);
  const [deviceMenuOpen, setDeviceMenuOpen] = useState(false);
  const [runActionError, setRunActionError] = useState("");
  const showExternalPreview = useCallback((href: string) => {
    try {
      const url = new URL(href);
      if (url.protocol !== "http:" && url.protocol !== "https:") {
        setRunActionError("Tautan eksternal hanya mendukung HTTP atau HTTPS.");
        return;
      }
      setExternalPreview({ href: url.href, hostname: url.hostname });
      setRunActionError("");
    } catch {
      setRunActionError("Tautan eksternal tidak valid.");
    }
  }, []);
  const [blockedPreviewUrl, setBlockedPreviewUrl] = useState("");
  const [previewSessionId, setPreviewSessionId] = useState("");
  const [problemsCopyStatus, setProblemsCopyStatus] = useState("");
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
  const [moveTarget, setMoveTarget] = useState<ExplorerItem | null>(null);
  const [moveDestination, setMoveDestination] = useState("");
  const [problemsOpen, setProblemsOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [newFileError, setNewFileError] = useState("");
  const [explorerSearch, setExplorerSearch] = useState("");
  const [activeFolder, setActiveFolder] = useState("");
  const [draggedItem, setDraggedItem] = useState<ExplorerItem | null>(null);
  const [dropTargetFolder, setDropTargetFolder] = useState<string | null>(null);
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(() => new Set());
  const [paneRatio, setPaneRatio] = useState(56);
  const [mobileControlActive, setMobileControlActive] = useState(false);
  const [mobileShiftActive, setMobileShiftActive] = useState(false);
  const mobileEditorRef = useRef<CodeMirror.Editor | null>(null);
  const mobileMenuRef = useRef<HTMLDivElement>(null);
  const mobileMoreButtonRef = useRef<HTMLButtonElement>(null);
  const runStartedRef = useRef(false);
  const runFileNameRef = useRef("");
  const removeLegacyWorkspaceOnSaveRef = useRef(false);
  const mainPanesRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLIFrameElement>(null);
  const phpWasmWorkerRef = useRef<Worker | null>(null);
  const phpWasmTimeoutRef = useRef<number | null>(null);
  const workspaceFilesRef = useRef(files);
  const workspaceFoldersRef = useRef(folders);
  const activeWorkspaceFileRef = useRef(activeName);
  const workspaceStorageKeyRef = useRef(localWorkspaceKey);
  const workspaceReadyRef = useRef(ready);
  const runButtonRef = useRef<HTMLButtonElement>(null);
  const runCodeRef = useRef<(() => void) | null>(null);
  const addOutputRef = useRef<((text: string, level?: OutputLine["level"]) => void) | null>(null);
  const reportCodeErrorRef = useRef<((message: string) => void) | null>(null);
  const localFileInputRef = useRef<HTMLInputElement>(null);
  const localFolderInputRef = useRef<HTMLInputElement>(null);
  const setLocalFolderInputRef = useCallback((element: HTMLInputElement | null) => {
    localFolderInputRef.current = element;
    element?.setAttribute("webkitdirectory", "");
    element?.setAttribute("directory", "");
  }, []);
  const draggedItemRef = useRef<ExplorerItem | null>(null);
  const pointerDragRef = useRef<{ pointerId: number; item: ExplorerItem; startX: number; startY: number; moved: boolean } | null>(null);
  const pointerDragCleanupRef = useRef<(() => void) | null>(null);
  const suppressMoveClickUntilRef = useRef(0);
  const nextLogId = useRef(1);
  const nextAiMessageId = useRef(1);
  const aiMessagesEndRef = useRef<HTMLDivElement>(null);

  workspaceFilesRef.current = files;
  workspaceFoldersRef.current = folders;
  activeWorkspaceFileRef.current = activeName;
  workspaceStorageKeyRef.current = localWorkspaceKey;
  workspaceReadyRef.current = ready;

  const persistCurrentWorkspaceLocally = useCallback(() => {
    const storageKey = workspaceStorageKeyRef.current;
    if (!workspaceReadyRef.current || !storageKey) return;

    let snapshot = workspaceFilesRef.current;
    const activeNameSnapshot = activeWorkspaceFileRef.current;
    const editor = mobileEditorRef.current;
    if (activeNameSnapshot && editor) {
      const currentContent = editor.getValue();
      snapshot = snapshot.map((file) => file.name === activeNameSnapshot && file.content !== currentContent
        ? { ...file, content: currentContent }
        : file);
    }

    try {
      localStorage.setItem(storageKey, JSON.stringify({ files: snapshot, folders: workspaceFoldersRef.current }));
    } catch {
      setSyncState("error");
      setSyncMessage("Workspace lokal gagal disimpan; periksa ruang penyimpanan browser");
      setIsDirty(true);
    }
  }, []);

  function stopPhpWasmWorker() {
    phpWasmWorkerRef.current?.terminate();
    phpWasmWorkerRef.current = null;
    if (phpWasmTimeoutRef.current !== null) {
      window.clearTimeout(phpWasmTimeoutRef.current);
      phpWasmTimeoutRef.current = null;
    }
  }

  useEffect(() => () => {
    phpWasmWorkerRef.current?.terminate();
    if (phpWasmTimeoutRef.current !== null) window.clearTimeout(phpWasmTimeoutRef.current);
    pointerDragCleanupRef.current?.();
  }, []);

  useEffect(() => {
    const syncPanelWithHistory = () => {
      const currentSlug = window.location.pathname.replace(/\/+$/, "").split("/").at(-1);
      setActivePanel(currentSlug && !["code", "welcome"].includes(currentSlug) ? "preview" : "editor");
    };
    window.addEventListener("popstate", syncPanelWithHistory);
    return () => window.removeEventListener("popstate", syncPanelWithHistory);
  }, []);

  useEffect(() => {
    const mediaQuery = window.matchMedia("(min-width: 801px)");
    const updateViewport = (event: MediaQueryListEvent) => setIsDesktopViewport(event.matches);
    mediaQuery.addEventListener("change", updateViewport);
    return () => mediaQuery.removeEventListener("change", updateViewport);
  }, []);

  useEffect(() => {
    const viewport = window.visualViewport;
    const updateVisualViewport = () => {
      document.documentElement.style.setProperty("--code-visual-viewport-height", `${viewport?.height ?? window.innerHeight}px`);
      document.documentElement.style.setProperty("--code-visual-viewport-top", `${viewport?.offsetTop ?? 0}px`);
    };
    updateVisualViewport();
    viewport?.addEventListener("resize", updateVisualViewport);
    viewport?.addEventListener("scroll", updateVisualViewport);
    window.addEventListener("resize", updateVisualViewport);
    return () => {
      viewport?.removeEventListener("resize", updateVisualViewport);
      viewport?.removeEventListener("scroll", updateVisualViewport);
      window.removeEventListener("resize", updateVisualViewport);
      document.documentElement.style.removeProperty("--code-visual-viewport-height");
      document.documentElement.style.removeProperty("--code-visual-viewport-top");
    };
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
  const selectedAiModel = aiModels.find((model) => model.id === aiModelId);
  const hasWorkspaceFiles = files.length > 0;
  const hasOpenFile = Boolean(activeFile && openTabs.includes(activeFile.name));
  const isWelcomeScreen = ready && !hasWorkspaceFiles;
  const activeExtension = activeFile ? extensionOf(activeFile.name) : "";
  const activeSource = activeFile?.content ?? "";
  const activeLineCount = activeSource.split(/\r?\n/).length;
  const isNativePreview = previewKind === "native";
  const isRunSessionForDifferentFile = Boolean(runFileNameRef.current && runFileNameRef.current !== activeName);
  const isPhpExecutionLoading = isPhpLoading && !isRunSessionForDifferentFile;
  const canRun = hasOpenFile && ["html", "php", "py", "js", "mjs", "cjs", "jsx", "tsx"].includes(activeExtension);
  const problemLines = output.filter((line) => line.level === "error");
  const searchQuery = explorerSearch.trim().toLowerCase();
  const searchMatches = useMemo(() => {
    if (!searchQuery) return [];
    const matches: CodeSearchMatch[] = [];
    for (const file of files) {
      if (file.name.toLowerCase().includes(searchQuery)) {
        matches.push({ fileName: file.name, line: 0, column: 0, preview: "Nama file cocok" });
      }
      const lines = file.content.split(/\r?\n/);
      for (let lineIndex = 0; lineIndex < lines.length && matches.length < 200; lineIndex += 1) {
        const line = lines[lineIndex];
        const lowerLine = line.toLowerCase();
        let offset = 0;
        while (matches.length < 200) {
          const column = lowerLine.indexOf(searchQuery, offset);
          if (column < 0) break;
          const start = Math.max(0, column - 32);
          const end = Math.min(line.length, column + searchQuery.length + 48);
          matches.push({
            fileName: file.name,
            line: lineIndex + 1,
            column: column + 1,
            preview: `${start ? "..." : ""}${line.slice(start, end)}${end < line.length ? "..." : ""}`,
          });
          offset = column + searchQuery.length;
        }
      }
      if (matches.length >= 200) return matches;
    }
    return matches;
  }, [files, searchQuery]);
  const searchFileCount = useMemo(() => new Set(searchMatches.map((match) => match.fileName)).size, [searchMatches]);
  const scriptFile = ["js", "mjs", "cjs", "jsx", "ts", "tsx"].includes(activeExtension);
  const nativeMode = scriptFile && /(?:from\s*|require\s*\(\s*)["'](?:react-native|react-native-web)["']/.test(activeSource);
  const allowsCamera = !nativeMode && activeSource.includes("html5-qrcode");
  const reactMode = scriptFile && !nativeMode && (["jsx", "tsx"].includes(activeExtension) || /(?:from\s*|require\s*\(\s*)["']react["']/.test(activeSource) || /<[A-Z][A-Za-z0-9]*(?:\s|\/?>)/.test(activeSource));
  const phpMode = activeExtension === "php";
  const pythonMode = activeExtension === "py";
  const nodeConsoleMode = ["js", "mjs", "cjs"].includes(activeExtension) && !nativeMode && !reactMode && isNodeConsoleOnlyScript(activeSource);
  const explorerTree = useMemo(() => buildExplorerTree(files, folders), [files, folders]);
  const filteredExplorerTree = useMemo(() => filterExplorerTree(explorerTree, explorerSearch.trim().toLowerCase()), [explorerTree, explorerSearch]);

  useEffect(() => {
    if (!ready) return;
    if (!hasWorkspaceFiles && routeSlug !== "welcome") {
      router.replace("/code/welcome");
    } else if (hasWorkspaceFiles && routeSlug === "welcome") {
      router.replace("/code");
    }
  }, [hasWorkspaceFiles, ready, routeSlug, router]);

  useEffect(() => {
    if (!activeName || !isRunSessionForDifferentFile) return;
    phpWasmWorkerRef.current?.terminate();
    phpWasmWorkerRef.current = null;
    if (phpWasmTimeoutRef.current !== null) {
      window.clearTimeout(phpWasmTimeoutRef.current);
      phpWasmTimeoutRef.current = null;
    }
    if (["output", "debugging", "run"].includes(routeSlug ?? "") && pathname !== "/code") {
      router.push("/code");
    }
  }, [activeName, isRunSessionForDifferentFile, pathname, routeSlug, router]);

  const modeLabel = useMemo(() => {
    if (nativeMode) return "REACT NATIVE WEB";
    if (reactMode) return "WEBSITE REACT";
    if (phpMode) return "PHP + WEB";
    if (pythonMode) return "PYTHON";
    if (nodeConsoleMode) return "NODE.JS";
    return "WEB · HTML / CSS / JS";
  }, [nativeMode, nodeConsoleMode, phpMode, pythonMode, reactMode]);

  useEffect(() => {
    if (isRunRoute && isDesktopViewport) {
      runStartedRef.current = false;
      router.replace("/code");
      return;
    }
    if (isRunRoute && ready && !canRun) {
      router.replace(hasWorkspaceFiles ? "/code" : "/code/welcome");
      runStartedRef.current = false;
      return;
    }
    if (isRunRoute && ready && hasOpenFile && activeFile && canRun && !runStartedRef.current) {
      runCodeRef.current?.();
      return;
    }
    if (!isRunRoute) runStartedRef.current = false;
  }, [activeFile, canRun, hasOpenFile, hasWorkspaceFiles, isDesktopViewport, isRunRoute, ready, router]);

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
      let hasLocalWorkspace = false;
      let hasScopedWorkspace = false;
      let hasLegacyWorkspaceKey = false;
      try {
        const userWorkspaceKey = `courseup-code-workspace:${userId}`;
        setLocalWorkspaceKey(userWorkspaceKey);

        const scopedSaved = localStorage.getItem(userWorkspaceKey);
        const legacySaved = localStorage.getItem("courseup-code-workspace");
        const saved = scopedSaved ?? legacySaved;
        hasScopedWorkspace = scopedSaved !== null;
        hasLegacyWorkspaceKey = legacySaved !== null;
        if (hasLegacyWorkspaceKey) removeLegacyWorkspaceOnSaveRef.current = true;
        if (saved) {
          const parsed = JSON.parse(saved) as WorkspaceFile[] | { files?: WorkspaceFile[]; folders?: string[] };
          if (Array.isArray(parsed) && parsed.every((file) => typeof file.name === "string" && typeof file.content === "string")) {
            localFiles = parsed;
            hasLocalWorkspace = true;
          }
          else if (parsed && !Array.isArray(parsed)) {
            if (Array.isArray(parsed.files) && parsed.files.every((file) => typeof file.name === "string" && typeof file.content === "string")) {
              localFiles = parsed.files;
              hasLocalWorkspace = true;
            }
            if (Array.isArray(parsed.folders)) {
              localFolders = parsed.folders.filter((folder) => typeof folder === "string");
              hasLocalWorkspace = true;
            }
          }
        }
      } catch { localFiles = []; }

      try {
        const remote = await apiRequest<{ files: WorkspaceFile[]; folders?: string[] }>("/api/v1/code-workspace");
        if (!active) return;
        setCloudSyncEnabled(true);
        const useLocalWorkspace = hasLocalWorkspace && (hasScopedWorkspace || !remote.files.length);
        if (useLocalWorkspace) {
          setFiles(localFiles);
          setSavedFiles(localFiles);
          setFolders(localFolders);
          setActiveName(localFiles[0]?.name ?? "");
          setOpenTabs(localFiles.slice(0, 4).map((file) => file.name));
          setSyncState("local");
          setSyncMessage(remote.files.length ? "Memulihkan sesi lokal ke cloud" : "Workspace lokal aktif");
        } else {
          setFiles(remote.files);
          setSavedFiles(remote.files);
          setFolders(remote.folders ?? []);
          setActiveName(remote.files[0]?.name ?? "");
          setOpenTabs(remote.files.slice(0, 4).map((file) => file.name));
          setSyncState("saved");
          setSyncMessage(remote.files.length ? "Sinkron cloud aktif" : "Workspace baru");
        }
      } catch (error) {
        if (!active) return;
        if (hasLocalWorkspace) {
          setFiles(localFiles);
          setSavedFiles(localFiles);
          setFolders(localFolders);
          setActiveName(localFiles[0]?.name ?? "");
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
  }, [userId]);

  useEffect(() => {
    if (!ready) return;
    let localStatusTimeout: number | null = null;
    try {
      if (!localWorkspaceKey) return;
      localStorage.setItem(localWorkspaceKey, JSON.stringify({ files, folders }));
      if (removeLegacyWorkspaceOnSaveRef.current) {
        localStorage.removeItem("courseup-code-workspace");
        removeLegacyWorkspaceOnSaveRef.current = false;
      }
      localStatusTimeout = window.setTimeout(() => {
        setSavedFiles(files);
        setIsDirty(false);
        if (!cloudSyncEnabled) {
          setSyncState("local");
          setSyncMessage("Tersimpan di perangkat ini");
        } else {
          setSyncState("saving");
          setSyncMessage("Perubahan aman di perangkat ini; menunggu sinkron cloud");
        }
      }, 0);
    } catch {
      const storageError = window.setTimeout(() => {
        setSyncState("error");
        setSyncMessage("Perangkat kehabisan ruang penyimpanan");
        setIsDirty(true);
      }, 0);
      return () => window.clearTimeout(storageError);
    }
    if (!cloudSyncEnabled) return () => {
      if (localStatusTimeout !== null) window.clearTimeout(localStatusTimeout);
    };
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
          setSyncMessage("Cloud belum tersedia; perubahan aman di perangkat ini");
        }
      });
    }, 900);
    return () => {
      window.clearTimeout(timeout);
      if (localStatusTimeout !== null) window.clearTimeout(localStatusTimeout);
    };
  }, [files, folders, localWorkspaceKey, ready, cloudSyncEnabled]);

  useEffect(() => {
    function receivePreviewMessage(event: MessageEvent) {
      if (event.source !== previewRef.current?.contentWindow || !event.data) return;
      if (event.data.type === "code-run-complete") {
        setIsOutputLoading(false);
        return;
      }
      if (event.data.type === "code-preview-navigate") {
        const path = event.data.path;
        if (typeof path !== "string") return;
        const file = files.find((candidate) => candidate.name.toLowerCase() === path.toLowerCase());
        if (!file || !["html", "htm"].includes(extensionOf(file.name))) {
          setRunActionError(`Halaman "${path}" tidak ditemukan di workspace.`);
          return;
        }
        const document = createWebDocument(files, file.name);
        const page: PreviewPage = { path: file.name, title: getPreviewPageTitle(file), document, kind: "web" };
        const pages = [...previewNavigation.pages.slice(0, previewNavigation.index + 1), page].slice(-30);
        setPreviewNavigation({ pages, index: pages.length - 1 });
        setExternalPreview(null);
        setPreviewDocument(document);
        setPreviewKind("web");
        setPreviewRunId((current) => current + 1);
        setRunActionError("");
        return;
      }
      if (event.data.type === "code-preview-external-navigation") {
        if (typeof event.data.url !== "string") return;
        try {
          const url = new URL(event.data.url);
          if (url.protocol !== "https:" && url.protocol !== "http:") return;
          showExternalPreview(url.href);
          setRunActionError("");
        } catch {
          setRunActionError("Tautan eksternal tidak valid.");
        }
        return;
      }
      if (event.data.type === "code-preview-navigation-blocked") {
        const href = typeof event.data.href === "string" ? event.data.href : "";
        setRunActionError(href
          ? `Navigasi "${href}" dibatasi. Gunakan file HTML project atau tautan HTTP/HTTPS.`
          : "Navigasi link dibatasi di preview.");
        return;
      }
      if (event.data.type !== "code-output") return;
      const level = event.data.level === "error" ? "error" : event.data.level === "info" ? "info" : "log";
      const text = String(event.data.text ?? "");
      if (level === "error") reportCodeErrorRef.current?.(text);
      else addOutputRef.current?.(text, level);
    }
    window.addEventListener("message", receivePreviewMessage);
    return () => window.removeEventListener("message", receivePreviewMessage);
  }, [files, previewNavigation, showExternalPreview]);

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
      persistCurrentWorkspaceLocally();
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warnBeforeUnload);
    return () => window.removeEventListener("beforeunload", warnBeforeUnload);
  }, [isDirty, persistCurrentWorkspaceLocally]);

  useEffect(() => {
    const flushOnPageHide = () => persistCurrentWorkspaceLocally();
    const flushWhenHidden = () => {
      if (document.visibilityState === "hidden") persistCurrentWorkspaceLocally();
    };
    window.addEventListener("pagehide", flushOnPageHide);
    document.addEventListener("visibilitychange", flushWhenHidden);
    return () => {
      window.removeEventListener("pagehide", flushOnPageHide);
      document.removeEventListener("visibilitychange", flushWhenHidden);
    };
  }, [persistCurrentWorkspaceLocally]);

  useEffect(() => {
    let active = true;
    apiRequest<{ models: AiModelOption[] }>("/api/v1/code-workspace/assistant", { cache: "no-store" })
      .then(({ models }) => {
        if (!active) return;
        let settings = { endpoint: "", apiKey: "", model: "", label: "Custom AI" };
        try {
          const stored = JSON.parse(localStorage.getItem(aiProviderSettingsKey) ?? "{}") as Partial<AiProviderSettings>;
          settings = {
            endpoint: typeof stored.endpoint === "string" ? stored.endpoint : "",
            apiKey: sessionStorage.getItem(aiProviderKeySessionKey) ?? "",
            model: typeof stored.model === "string" ? stored.model : "",
            label: typeof stored.label === "string" && stored.label.trim() ? stored.label : "Custom AI",
          };
        } catch {
          setAiError("Pengaturan AI tidak dapat dimuat dari penyimpanan browser.");
        }
        const customModel = settings.endpoint && settings.model
          ? { id: "custom:user", label: settings.label, provider: "custom" as const, model: settings.model }
          : null;
        const availableModels = customModel ? [...models, customModel] : models;
        setAiSettings(settings);
        setAiModels(availableModels);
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

  function selectNativeDevice(device: "iphone" | "samsung") {
    setPreviewSize(device);
    const model = device === "iphone" ? "iPhone 15 Pro Max" : "Samsung S25 Ultra";
    setOutput((current) => current.map((line) => line.text.startsWith("Preview React Native Web aktif di frame ")
      ? { ...line, text: `Preview React Native Web aktif di frame ${model}.` }
      : line));
  }

  function reportCodeError(message: string) {
    setIsOutputLoading(false);
    addOutput(message, "error");
    setIsPreviewPaneHidden(false);
    setActivePanel("preview");
    setProblemsOpen(false);
    setRunMenuOpen(false);
    router.push("/code/debugging");
  }

  function closeRightPanel() {
    runStartedRef.current = false;
    stopPhpWasmWorker();
    setIsPhpLoading(false);
    setIsOutputLoading(false);
    setPreviewDocument("");
    setPreviewKind(null);
    setIsPreviewPaneHidden(true);
    setActivePanel("editor");
    if (pathname !== "/code") router.push("/code");
  }
  addOutputRef.current = addOutput;
  reportCodeErrorRef.current = reportCodeError;

  async function copyProblemDetails() {
    const details = problemLines.map((line, index) => `Error ${index + 1}\n${line.text}`).join("\n\n");
    if (!details) {
      setProblemsCopyStatus("Belum ada detail error untuk disalin.");
      return;
    }
    if (!navigator.clipboard?.writeText) {
      setProblemsCopyStatus("Clipboard tidak tersedia di browser ini.");
      return;
    }
    try {
      await navigator.clipboard.writeText(details);
      setProblemsCopyStatus("Detail error berhasil disalin.");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setProblemsCopyStatus(`Gagal menyalin detail error: ${message}`);
    }
  }

  function updateActiveContent(content: string) {
    if (!activeFile) return;
    setIsDirty(true);
    if (isDesktopViewport) {
      runStartedRef.current = false;
      setIsPreviewPaneHidden(true);
      setPreviewDocument("");
      setPreviewKind(null);
    }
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
    const folderName = folderPath.split("/").at(-1) ?? folderPath;
    if (!isValidWorkspacePath(folderPath) || extensionOf(folderName) !== folderName) {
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
    if (runFileNameRef.current && removedNames.has(runFileNameRef.current)) {
      stopPhpWasmWorker();
      setIsPhpLoading(false);
    }
    const remaining = files.filter((file) => !removedNames.has(file.name));
    const remainingTabs = openTabs.filter((tab) => !removedNames.has(tab));
    const nextActiveName = remainingTabs.includes(activeName)
      ? activeName
      : remainingTabs[0] ?? remaining[0]?.name ?? "";
    setIsDirty(true);
    setFiles(remaining);
    setOpenTabs(remainingTabs.length ? remainingTabs : nextActiveName ? [nextActiveName] : []);
    setActiveName(nextActiveName);
    if (deleteTarget.kind === "folder") {
      setFolders((current) => current.filter((folder) => !isSameOrChildPath(folder, deleteTarget.path)));
      setExpandedFolders((current) => new Set(Array.from(current).filter((folder) => !isSameOrChildPath(folder, deleteTarget.path))));
      setActiveFolder((current) => isSameOrChildPath(current, deleteTarget.path) ? parentFolderPaths(deleteTarget.path).at(-1) ?? "" : current);
    }
    if (!remaining.length) {
      stopPhpWasmWorker();
      setIsPhpLoading(false);
      setFolders([]);
      setExpandedFolders(new Set());
      setActiveFolder("");
      setOutput([]);
      setIsOutputLoading(false);
      setPreviewDocument("");
      setPreviewKind(null);
      setProblemsOpen(false);
      setActivePanel("editor");
    }

    setDeleteTarget(null);
    setDeleteError("");
  }

  function performCloseFileTab(name: string) {
    const tabIndex = openTabs.indexOf(name);
    const remainingTabs = openTabs.filter((tab) => tab !== name);
    const activeTabRemains = remainingTabs.includes(activeName);
    const nextActiveName = activeTabRemains
      ? activeName
      : remainingTabs[tabIndex] ?? remainingTabs[tabIndex - 1] ?? files.find((file) => file.name === name)?.name ?? files[0]?.name ?? "";
    const nextTabs = remainingTabs.length ? remainingTabs : nextActiveName ? [nextActiveName] : [];
    setOpenTabs(nextTabs);
    if (!activeTabRemains) setActiveName(nextActiveName);
    if (!remainingTabs.length) {
      setActivePanel("editor");
    }
  }

  function closeFileTab(name: string) {
    if (isDirty) {
      setPendingTabAction({ kind: "close", name });
      return;
    }
    performCloseFileTab(name);
  }

  function activateFile(name: string) {
    if (name !== activeName) {
      if (isPhpLoading) {
        stopPhpWasmWorker();
        setIsPhpLoading(false);
      }
      const leavingRunFile = Boolean(runFileNameRef.current && runFileNameRef.current === activeName);
      if (isDesktopViewport || leavingRunFile) {
        runStartedRef.current = false;
        if (leavingRunFile) {
          stopPhpWasmWorker();
          setIsPhpLoading(false);
          setOutput([]);
          setIsOutputLoading(false);
        }
        setIsPreviewPaneHidden(true);
        setPreviewDocument("");
        setPreviewKind(null);
      }
    }
    setActiveFolder(parentFolderPaths(name).at(-1) ?? "");
    setActiveName(name);
    setOpenTabs((current) => current.includes(name) ? current : [...current, name]);
    setActivePanel("editor");
  }

  function selectFile(name: string) {
    if (isDirty && name !== activeName) {
      setPendingTabAction({ kind: "select", name });
      return;
    }
    activateFile(name);
  }

  function openCodeSearchMatch(match: CodeSearchMatch) {
    selectFile(match.fileName);
    setMobileSearchOpen(false);
    if (!match.line || (isDirty && match.fileName !== activeName)) return;
    window.requestAnimationFrame(() => {
      const editor = mobileEditorRef.current;
      if (!editor) return;
      const position = { line: match.line - 1, ch: match.column - 1 };
      editor.setCursor(position);
      editor.scrollIntoView(position, 100);
      focusCodeEditor(editor);
    });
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
      addOutput("File tidak dapat dipindahkan: nama atau path folder terlalu panjang.", "error");
      return;
    }
    if (files.some((file) => file.name !== sourcePath && file.name.toLowerCase() === targetPath.toLowerCase())) {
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
      addOutput("Folder tidak dapat dipindahkan ke dalam dirinya sendiri.", "error");
      return;
    }
    if (!isValidWorkspacePath(targetPath)) {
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
      addOutput(`Folder ${baseName} sudah ada di tujuan.`, "error");
      return;
    }

    const nextFiles = files.map((file) => isSameOrChildPath(file.name, sourcePath) ? { ...file, name: pathAfterMove(file.name) } : file);
    const nextFileNames = nextFiles.map((file) => file.name.toLowerCase());
    if (new Set(nextFileNames).size !== nextFileNames.length || nextFolderPaths.some((path) => nextFileNames.includes(path.toLowerCase()))) {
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
    pointerDragCleanupRef.current?.();
    pointerDragCleanupRef.current = null;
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
    event.stopPropagation();
    pointerDragRef.current = {
      pointerId: event.pointerId,
      item,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
    };
    draggedItemRef.current = item;
    setDraggedItem(item);
    const handlePointerMove = (pointerEvent: PointerEvent) => {
      const activeDrag = pointerDragRef.current;
      if (!activeDrag || activeDrag.pointerId !== pointerEvent.pointerId) return;
      if (pointerEvent.cancelable) pointerEvent.preventDefault();
      if (!activeDrag.moved && Math.hypot(pointerEvent.clientX - activeDrag.startX, pointerEvent.clientY - activeDrag.startY) < 8) return;
      activeDrag.moved = true;
      const targetFolder = getDropFolderAtPoint(pointerEvent.clientX, pointerEvent.clientY);
      const validTarget = targetFolder !== null && canDropExplorerItem(activeDrag.item, targetFolder) ? targetFolder : null;
      setDropTargetFolder(validTarget);
    };
    const finishPointerDrag = (pointerEvent: PointerEvent, cancelled: boolean) => {
      const activeDrag = pointerDragRef.current;
      if (!activeDrag || activeDrag.pointerId !== pointerEvent.pointerId) return;
      const targetFolder = !cancelled && activeDrag.moved
        ? getDropFolderAtPoint(pointerEvent.clientX, pointerEvent.clientY)
        : null;
      if (activeDrag.moved && !cancelled) suppressMoveClickUntilRef.current = Date.now() + 500;
      clearExplorerDrag();
      if (targetFolder !== null) moveExplorerItem(activeDrag.item, targetFolder);
    };
    const handlePointerUp = (pointerEvent: PointerEvent) => finishPointerDrag(pointerEvent, false);
    const handlePointerCancel = (pointerEvent: PointerEvent) => finishPointerDrag(pointerEvent, true);

    document.addEventListener("pointermove", handlePointerMove, { passive: false });
    document.addEventListener("pointerup", handlePointerUp);
    document.addEventListener("pointercancel", handlePointerCancel);
    pointerDragCleanupRef.current = () => {
      document.removeEventListener("pointermove", handlePointerMove);
      document.removeEventListener("pointerup", handlePointerUp);
      document.removeEventListener("pointercancel", handlePointerCancel);
    };
  }

  function openExplorerMoveDialog(item: ExplorerItem) {
    if (Date.now() < suppressMoveClickUntilRef.current) return;
    setMoveTarget(item);
    setMoveDestination(parentFolderPaths(item.path).at(-1) ?? "");
  }

  async function saveWorkspace(workspaceFiles?: WorkspaceFile[]) {
    if (isSavingWorkspace) return false;
    if (!localWorkspaceKey) {
      setSyncState("error");
      setSyncMessage("Sesi akun belum siap; workspace belum tersimpan");
      return false;
    }
    const snapshot = workspaceFiles ?? getWorkspaceSnapshot();
    if (snapshot !== files) setFiles(snapshot);
    setIsSavingWorkspace(true);
    try {
      localStorage.setItem(localWorkspaceKey, JSON.stringify({ files: snapshot, folders }));
      if (removeLegacyWorkspaceOnSaveRef.current) {
        localStorage.removeItem("courseup-code-workspace");
        removeLegacyWorkspaceOnSaveRef.current = false;
      }
      setSavedFiles(snapshot);
      setIsDirty(false);
    } catch {
      setSyncState("error");
      setSyncMessage("Workspace lokal gagal disimpan; periksa ruang penyimpanan browser");
      setIsDirty(true);
      setIsSavingWorkspace(false);
      return false;
    }
    if (!cloudSyncEnabled) {
      setSyncState("local");
      setSyncMessage("Tersimpan di perangkat ini");
      setIsSavingWorkspace(false);
      return true;
    }
    setSyncState("saving");
    setSyncMessage("Menyimpan perubahan ke cloud");
    try {
      await apiRequest("/api/v1/code-workspace", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ files: snapshot, folders }),
      });
      setSyncState("saved");
      setSyncMessage("Semua perubahan tersinkron");
      setSavedFiles(snapshot);
      setIsSavingWorkspace(false);
      return true;
    } catch (error) {
      if ((error as Error & { status?: number }).status === 401) {
        setSyncState("local");
        setSyncMessage("Masuk untuk sinkron antarperangkat; salinan lokal aman");
      } else {
        setSyncState("error");
        setSyncMessage("Cloud belum tersedia; perubahan aman di perangkat ini");
      }
      setIsSavingWorkspace(false);
      return true;
    }
  }

  function leaveEditor(discardChanges = false) {
    if (isDirty && !discardChanges) {
      setExitDialogOpen(true);
      return;
    }
    router.push("/");
  }

  function saveAiSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const endpoint = aiSettings.endpoint.trim();
    const model = aiSettings.model.trim();
    const label = aiSettings.label.trim() || "Custom AI";
    let parsedEndpoint: URL;
    try {
      parsedEndpoint = new URL(endpoint);
    } catch {
      setAiError("Masukkan URL endpoint yang valid.");
      return;
    }
    const localEndpoint = process.env.NODE_ENV !== "production" && ["localhost", "127.0.0.1", "::1"].includes(parsedEndpoint.hostname.replace(/^\[|\]$/g, ""));
    if ((!localEndpoint && parsedEndpoint.protocol !== "https:") || (localEndpoint && !["http:", "https:"].includes(parsedEndpoint.protocol))) {
      setAiError("Endpoint harus menggunakan HTTPS. HTTP hanya boleh untuk localhost saat development.");
      return;
    }
    if (!model || !/^[a-zA-Z0-9._/-]{1,160}$/.test(model)) {
      setAiError("Isi ID model yang valid, misalnya provider/model.");
      return;
    }
    if (!aiSettings.apiKey.trim()) {
      setAiError("Masukkan API key provider terlebih dahulu.");
      return;
    }

    const settings = { endpoint, apiKey: aiSettings.apiKey.trim(), model, label };
    try {
      localStorage.setItem(aiProviderSettingsKey, JSON.stringify({ endpoint, model, label }));
      sessionStorage.setItem(aiProviderKeySessionKey, settings.apiKey);
    } catch {
      setAiError("Browser tidak dapat menyimpan pengaturan AI. Periksa izin penyimpanan.");
      return;
    }
    setAiSettings(settings);
    setAiModels((current) => [...current.filter((option) => option.id !== "custom:user"), {
      id: "custom:user",
      label,
      provider: "custom",
      model,
    }]);
    setAiModelId("custom:user");
    setAiError("");
    setAiSettingsOpen(false);
  }

  function clearAiSettings() {
    try {
      localStorage.removeItem(aiProviderSettingsKey);
      sessionStorage.removeItem(aiProviderKeySessionKey);
    } catch {
      setAiError("Pengaturan AI tidak dapat dihapus dari penyimpanan browser.");
      return;
    }
    setAiSettings({ endpoint: "", apiKey: "", model: "", label: "Custom AI" });
    setAiModels((current) => current.filter((option) => option.id !== "custom:user"));
    setAiModelId((current) => current === "custom:user" ? "fx-intelligence-pro" : current);
    setAiError("");
  }

  async function sendAiMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const prompt = aiInput.trim();
    if (!prompt || !aiModelId) {
      setAiError("Pilih model AI dan tulis pertanyaan terlebih dahulu.");
      return;
    }
    const selectedModel = aiModels.find((model) => model.id === aiModelId);
    const requestMode = aiMode;
    const requestPermissionMode = aiPermissionMode;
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
      if (!selectedModel) throw new Error("Model AI tidak ditemukan.");
      const result = await apiRequest<{ markdown: string; changes: AiChange[]; folders?: string[]; assistantName?: string }>("/api/v1/code-workspace/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          activeFileName: activeFile?.name ?? "",
          prompt,
          modelId: aiModelId,
          mode: requestMode,
          outputLimit: aiOutputLimit,
          files: contextFiles,
          workspaceFileNames: files.map((file) => file.name),
          folders,
          history,
          ...(aiModelId === "custom:user" ? { customProvider: { endpoint: aiSettings.endpoint, apiKey: aiSettings.apiKey, model: selectedModel.model, label: selectedModel.label } } : {}),
        }),
      });
      const assistantMessage: AiMessage = {
        id: nextAiMessageId.current++,
        role: "assistant",
        markdown: result.markdown,
        changes: result.changes,
        folders: result.folders ?? [],
        assistantName: result.assistantName,
      };
      setAiMessages((current) => [...current, assistantMessage]);
      if (requestMode === "code" && requestPermissionMode === "allow-all" && (assistantMessage.changes?.length || assistantMessage.folders?.length)) {
        applyAiChanges(assistantMessage);
      }
    } catch (error) {
      setAiError(error instanceof Error ? error.message : "AI belum dapat merespons.");
    } finally {
      setAiSending(false);
    }
  }

  function applyAiChanges(message: AiMessage) {
    const proposedChanges = message.changes ?? [];
    const proposedFolders = message.folders ?? [];
    if (!proposedChanges.length && !proposedFolders.length) {
      setAiError("AI tidak mengusulkan perubahan file atau folder.");
      return;
    }
    const filesByNormalizedName = new Map(files.map((file) => [file.name.toLowerCase(), file]));
    const currentFolderNames = new Set([...folders, ...files.flatMap((file) => parentFolderPaths(file.name))].map((folder) => folder.toLowerCase()));
    const seenChanges = new Set<string>();
    const normalizedChanges: AiChange[] = [];
    for (const change of proposedChanges) {
      const normalizedName = change.name.toLowerCase();
      const existing = filesByNormalizedName.get(normalizedName);
      if (!isValidAiWorkspacePath(change.name)
        || !allowedExtensions.has(extensionOf(change.name))
        || new TextEncoder().encode(change.content).byteLength > maxWorkspaceFileBytes
        || seenChanges.has(normalizedName)
        || (!existing && currentFolderNames.has(normalizedName))) {
        setAiError(`Perubahan AI tidak valid atau bertabrakan dengan file/folder workspace: ${change.name}`);
        return;
      }
      seenChanges.add(normalizedName);
      normalizedChanges.push({ name: existing?.name ?? change.name, content: change.content, operation: existing ? "update" : "create" });
    }

    const nextFiles = files.map((file) => {
      const change = normalizedChanges.find((candidate) => candidate.name === file.name);
      return change ? { ...file, content: change.content } : file;
    });
    const existingFileNames = new Set(files.map((file) => file.name.toLowerCase()));
    for (const change of normalizedChanges) {
      if (!existingFileNames.has(change.name.toLowerCase())) nextFiles.push(change);
    }
    if (nextFiles.length > maxWorkspaceFiles) {
      setAiError(`Perubahan AI melampaui batas ${maxWorkspaceFiles} file dalam workspace.`);
      return;
    }
    const workspaceBytes = nextFiles.reduce((total, file) => total + new TextEncoder().encode(file.content).byteLength, 0);
    if (workspaceBytes > maxWorkspaceBytes) {
      setAiError("Perubahan AI melampaui batas ukuran workspace 20 MB.");
      return;
    }

    const proposedFolderPaths = [...proposedFolders, ...normalizedChanges.flatMap((change) => parentFolderPaths(change.name))];
    const nextFolders = [...folders];
    const knownFolders = new Set([...folders, ...files.flatMap((file) => parentFolderPaths(file.name))].map((folder) => folder.toLowerCase()));
    for (const folder of proposedFolderPaths) {
      if (!isValidAiWorkspacePath(folder) || folder.split("/").some((segment) => segment.includes("."))) {
        setAiError(`Nama folder yang diusulkan AI tidak valid: ${folder}`);
        return;
      }
      const normalizedFolder = folder.toLowerCase();
      if (nextFiles.some((file) => file.name.toLowerCase() === normalizedFolder)) {
        setAiError(`Folder yang diusulkan AI bertabrakan dengan file workspace: ${folder}`);
        return;
      }
      if (!knownFolders.has(normalizedFolder)) {
        nextFolders.push(folder);
        knownFolders.add(normalizedFolder);
      }
    }
    if (nextFolders.length > 100) {
      setAiError("Perubahan AI melampaui batas 100 folder dalam workspace.");
      return;
    }

    setFiles(nextFiles);
    setFolders(nextFolders);
    setExpandedFolders((current) => new Set([...current, ...nextFolders]));
    if (normalizedChanges.length) {
      setActiveName(normalizedChanges[0].name);
      setOpenTabs((current) => Array.from(new Set([...current, ...normalizedChanges.map((change) => change.name)])));
    }
    setActivePanel("editor");
    setIsDirty(true);
    setAiMessages((current) => current.map((item) => item.id === message.id ? { ...item, applied: true } : item));
    const createdFiles = normalizedChanges.filter((change) => !existingFileNames.has(change.name.toLowerCase()));
    const updatedFiles = normalizedChanges.filter((change) => existingFileNames.has(change.name.toLowerCase()));
    addOutput(`AI changes diterapkan: ${createdFiles.length} file baru, ${updatedFiles.length} file diperbarui, ${nextFolders.length - folders.length} folder ditambahkan.`, "info");
  }

  function openAiPanel() {
    navigateToTool("ai-agent");
    setAiError("");
  }

  function navigateToTool(tool: "run" | "ai-agent" | "output" | "debugging") {
    const target = tool === "run" && (pythonMode || nodeConsoleMode)
      ? "/code/output"
      : tool === "run" && isDesktopViewport
        ? "/code"
        : `/code/${tool}`;
    if (tool === "run") setIsPreviewPaneHidden(!previewDocument);
    if (pathname !== target) router.push(target);
    setActivePanel("preview");
    setMobileMenuOpen(false);
    setImportMenuOpen(false);
    setRunMenuOpen(false);
    setDeviceMenuOpen(false);
  }

  async function openBrowserPreview() {
    setRunMenuOpen(false);
    setRunActionError("");
    setBlockedPreviewUrl("");
    if (!previewDocument) {
      setRunActionError("Jalankan project terlebih dahulu sebelum membuka preview di browser.");
      return;
    }
    const previewWindow = window.open("about:blank", "_blank");
    try {
      const result = await apiRequest<{ id: string }>("/api/v1/code-workspace/previews", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ document: previewDocument }),
      });
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(result.id)) {
        throw new Error("Server mengembalikan ID sesi preview yang tidak valid.");
      }
      setPreviewSessionId(result.id);
      const previewUrl = `/code/preview/browser/${result.id}`;
      if (previewWindow) {
        previewWindow.opener = null;
        previewWindow.location.replace(new URL(previewUrl, window.location.origin).href);
      } else {
        setBlockedPreviewUrl(new URL(previewUrl, window.location.origin).href);
        setRunActionError("Browser memblokir tab baru. Gunakan tautan ini untuk membuka preview di tab baru:");
      }
    } catch (error) {
      previewWindow?.close();
      setBlockedPreviewUrl("");
      if (error instanceof Error && "status" in error && error.status === 401) {
        router.push("/code/run/err?=login");
        return;
      }
      setRunActionError(error instanceof Error ? error.message : "Sesi preview browser gagal dibuat.");
    }
  }

  function stopPreview() {
    runStartedRef.current = false;
    stopPhpWasmWorker();
    setIsPhpLoading(false);
    setIsOutputLoading(false);
    setPreviewDocument("");
    setPreviewKind(null);
    setPreviewNavigation({ pages: [], index: -1 });
    setExternalPreview(null);
    setRunMenuOpen(false);
    setDeviceMenuOpen(false);
    if (previewSessionId) {
      void apiRequest<{ status: string }>(`/api/v1/code-workspace/previews/${previewSessionId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "stopped" }),
      }).then(() => setPreviewSessionId("")).catch((error: Error) => {
        addOutput(`Preview browser belum dapat dihentikan: ${error.message}`, "error");
      });
    }
    if (isDesktopViewport && problemLines.length) {
      setIsPreviewPaneHidden(false);
      setActivePanel("preview");
      if (pathname !== "/code/debugging") router.push("/code/debugging");
    } else {
      setIsPreviewPaneHidden(isDesktopViewport);
      setActivePanel("editor");
      if (pathname !== "/code") router.push("/code");
    }
  }

  function setPreviewStartPage(path: string, document: string, kind: PreviewKind, content?: string) {
    const file = files.find((candidate) => candidate.name === path);
    setExternalPreview(null);
    setPreviewNavigation({
      pages: [{ path, title: getPreviewPageTitle({ name: path, content: content ?? file?.content ?? "" }), document, kind }],
      index: 0,
    });
  }

  function navigatePreviewHistory(direction: -1 | 1) {
    const index = previewNavigation.index + direction;
    const page = previewNavigation.pages[index];
    if (!page) return;
    setPreviewNavigation({ ...previewNavigation, index });
    setExternalPreview(null);
    setPreviewDocument(page.document);
    setPreviewKind(page.kind);
    setPreviewRunId((current) => current + 1);
    setRunActionError("");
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
              <button type="button" className="code-explorer-drag-handle" aria-label={`Pindahkan folder ${node.path}`} title="Seret ke tujuan, atau ketuk untuk memilih folder tujuan" onClick={() => openExplorerMoveDialog({ kind: "folder", path: node.path })} onPointerDown={(event) => startPointerExplorerDrag(event, { kind: "folder", path: node.path })}><GripVertical size={13} /></button>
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
          <button type="button" className="code-explorer-drag-handle" aria-label={`Pindahkan file ${node.path}`} title="Seret ke tujuan, atau ketuk untuk memilih folder tujuan" onClick={() => openExplorerMoveDialog({ kind: "file", path: node.path })} onPointerDown={(event) => startPointerExplorerDrag(event, { kind: "file", path: node.path })}><GripVertical size={13} /></button>
          <button type="button" aria-label={`Rename file ${node.path}`} title="Rename file" onClick={() => openRenameDialog({ kind: "file", path: node.path })}><Pencil size={12} /></button>
          <button type="button" className="code-explorer-delete" aria-label={`Hapus file ${node.path}`} title="Hapus file" onClick={() => requestDelete({ kind: "file", path: node.path })}><Trash2 size={12} /></button>
        </div>
      </div>;
    });
  }

  function runPHPWithWasm() {
    let worker: Worker;
    try {
      worker = new Worker(new URL("./php-wasm-runner.worker.ts", import.meta.url), { type: "module" });
    } catch (error) {
      reportCodeError(error instanceof Error ? error.message : "Worker PHP WebAssembly tidak dapat dibuat.");
      return;
    }
    phpWasmWorkerRef.current = worker;
    setIsPhpLoading(true);
    setPhpLoadingMessage("Memuat runtime PHP WebAssembly...");
    setPreviewKind("php");

    const failRun = (message: string) => {
      if (phpWasmWorkerRef.current !== worker) return;
      stopPhpWasmWorker();
      setIsPhpLoading(false);
      setPreviewKind(null);
      reportCodeError(message);
    };

    phpWasmTimeoutRef.current = window.setTimeout(() => {
      failRun("Runtime PHP dihentikan karena melewati batas 45 detik.");
    }, 45_000);
    worker.onmessage = (event: MessageEvent<PHPWasmWorkerMessage>) => {
      if (phpWasmWorkerRef.current !== worker) return;
      const message = event.data;
      if (message.type === "progress") {
        setPhpLoadingMessage(message.message);
        return;
      }

      stopPhpWasmWorker();
      setIsPhpLoading(false);
      if (message.type === "error") {
        setPreviewKind(null);
        reportCodeError(message.message);
        return;
      }
      if (message.exitCode !== 0) {
        setPreviewKind(null);
        reportCodeError(message.output.trim() || `PHP selesai dengan kode ${message.exitCode}.`);
        return;
      }
      if (message.output.trim()) addOutput(message.output.trim(), "error");
      const document = createPhpDocument(message.html, files, activeName);
      setPreviewDocument(document);
      setPreviewKind("php");
      setPreviewStartPage(activeName, document, "php", message.html);
    };
    worker.onerror = (event) => {
      failRun(event.message || "Worker PHP WebAssembly gagal dijalankan.");
    };
    worker.onmessageerror = () => {
      failRun("Respons worker PHP tidak dapat dibaca.");
    };

    try {
      worker.postMessage({ files, entryFile: activeName });
    } catch (error) {
      failRun(error instanceof Error ? error.message : "Workspace tidak dapat dikirim ke runtime PHP.");
    }
  }

  async function runCode() {
    if (!canRun) return;
    stopPhpWasmWorker();
    setIsPhpLoading(false);
    runStartedRef.current = true;
    runFileNameRef.current = activeName;
    setPreviewRunId((current) => current + 1);
    const outputOnlyMode = pythonMode || nodeConsoleMode;
    navigateToTool(outputOnlyMode ? "output" : "run");
    setIsPreviewPaneHidden(false);
    setOutput([]);
    setIsOutputLoading(outputOnlyMode);
    setActivePanel("preview");
    setPreviewDocument("");
    setPreviewKind(null);
    setPreviewNavigation({ pages: [], index: -1 });
    setExternalPreview(null);
    setRunActionError("");

    if (pythonMode) {
      setPreviewDocument(createPythonDocument(activeSource));
      setPreviewKind("python");
      return;
    }

    if (["js", "mjs", "cjs"].includes(activeExtension) && !activeSource.trim()) {
      reportCodeError(`File JavaScript ${activeName} kosong. Tambahkan kode sebelum menjalankannya.`);
      return;
    }

    if (nodeConsoleMode) {
      addOutput(`> node ${activeName}`, "info");
      addOutput("> Menjalankan JavaScript console di sandbox browser...", "info");
      setPreviewDocument(createWebDocument(files, activeName, true));
      setPreviewKind("node");
      return;
    }

    if (nativeMode || reactMode) {
      if (!nativeMode) setPreviewSize("desktop");
      const device = previewSize === "samsung" ? "samsung" : "iphone";
      addOutput("> Menyiapkan preview React...", "info");
      try {
        const Babel = await import("@babel/standalone");
        const compiled = Babel.transform(activeSource, {
          filename: activeName,
          presets: [["typescript", { allExtensions: true, isTSX: true }], ["react", { runtime: "classic" }]],
          plugins: ["transform-modules-commonjs"],
        }).code;
        if (!compiled) throw new Error("Compiler tidak menghasilkan output.");
        const document = createReactDocument(compiled, activeSource, nativeMode ? "native" : "web", device, files, activeName);
        setPreviewDocument(document);
        setPreviewKind(nativeMode ? "native" : "web");
        if (!nativeMode) setPreviewStartPage(activeName, document, "web");
        addOutput("✓ Compile berhasil. Preview siap.", "info");
      } catch (error) {
        const message = error instanceof Error ? error.message : "Compile React gagal.";
        reportCodeError(message);
        setPreviewDocument("");
      }
      return;
    }

    setPreviewSize("desktop");
    if (phpMode) {
      runPHPWithWasm();
      return;
    }

    addOutput("> npm run dev", "info");
    addOutput("> Menjalankan preview web...", "info");
    const document = createWebDocument(files, activeName);
    setPreviewDocument(document);
    setPreviewKind("web");
    setPreviewStartPage(activeName, document, "web");
    addOutput("Preview diperbarui. Buka console untuk melihat log JavaScript.", "info");
  }
  runCodeRef.current = () => { void runCode(); };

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

  function handleExplorerDividerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (!isDesktopViewport) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const handle = event.currentTarget;
    const startX = event.clientX;
    const startWidth = explorerWidth;
    const update = (moveEvent: globalThis.PointerEvent) => {
      setExplorerWidth(Math.max(180, Math.min(420, startWidth + moveEvent.clientX - startX)));
    };
    const stop = () => {
      handle.removeEventListener("pointermove", update);
      handle.removeEventListener("pointerup", stop);
      handle.removeEventListener("pointercancel", stop);
    };
    handle.addEventListener("pointermove", update);
    handle.addEventListener("pointerup", stop, { once: true });
    handle.addEventListener("pointercancel", stop, { once: true });
  }

  const nativeDeviceSelected = previewSize === "iphone" || previewSize === "samsung";
  const previewIsMobile = (isNativePreview && (nativeDeviceSelected || !isRunRoute)) || previewSize === "mobile";
  const selectedDevice = previewSize === "samsung" ? "samsung" : "iphone";
  const projectTypeLabel = nativeMode ? "React-Native" : reactMode ? "Website-React" : phpMode ? "Website-PHP" : pythonMode ? "Python" : nodeConsoleMode ? "Node.js" : activeExtension === "html" ? "Website-HTML" : "Website-JS";

  return <section className={`code-studio ${isRunRoute ? "is-run-route" : ""} ${isOutputRoute ? "is-output-route" : ""} ${isWelcomeScreen ? "is-welcome" : ""}`} aria-label="Code editor workspace">
    <header className="code-topbar">
      {isRunRoute && !isDesktopViewport ? <>
        <div className="code-run-project-label" title={modeLabel}><span>{projectTypeLabel}</span><strong>{activeFile?.name ?? "Pilih file"}</strong></div>
        <div className="code-run-actions">
          <div className="code-run-menu-wrap">
            <button type="button" className="code-run-icon-button" aria-label="Pilih tampilan preview" title="Pilih tampilan preview" aria-expanded={deviceMenuOpen} onClick={() => { setDeviceMenuOpen((open) => !open); setRunMenuOpen(false); }}><Smartphone size={17} /></button>
            {deviceMenuOpen && <div className="code-run-menu" role="menu" aria-label="Tampilan preview">
              <button type="button" role="menuitem" className={previewSize === "desktop" ? "is-active" : ""} onClick={() => { setPreviewSize("desktop"); setDeviceMenuOpen(false); }}><Monitor size={14} /><span>Fullscreen</span></button>
              {nativeMode && <button type="button" role="menuitem" className={previewSize === "iphone" ? "is-active" : ""} onClick={() => { selectNativeDevice("iphone"); setDeviceMenuOpen(false); }}><Smartphone size={14} /><span>iPhone 15 Pro Max</span></button>}
              {nativeMode && <button type="button" role="menuitem" className={previewSize === "samsung" ? "is-active" : ""} onClick={() => { selectNativeDevice("samsung"); setDeviceMenuOpen(false); }}><Smartphone size={14} /><span>Samsung S25 Ultra</span></button>}
            </div>}
          </div>
          <div className="code-run-menu-wrap">
            <button type="button" className="code-run-icon-button" aria-label="Opsi preview" title="Opsi preview" aria-expanded={runMenuOpen} onClick={() => { setRunMenuOpen((open) => !open); setDeviceMenuOpen(false); }}><svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="12" cy="19" r="2" /></svg></button>
            {runMenuOpen && <div className="code-run-menu" role="menu" aria-label="Opsi project">
              <button type="button" role="menuitem" onClick={() => navigateToTool("output")}><Code2 size={14} /><span>Output</span></button>
              <button type="button" role="menuitem" onClick={() => navigateToTool("debugging")}><CircleAlert size={14} /><span>Debugging</span></button>
              <button type="button" role="menuitem" onClick={() => void openBrowserPreview()}><Monitor size={14} /><span>Buka di browser</span></button>
            </div>}
          </div>
          {canRun && <button className="code-run-button is-stop" ref={runButtonRef} type="button" aria-label="Stop preview" title="Stop preview" onClick={stopPreview}><Square size={13} fill="currentColor" /><span>Stop</span></button>}
        </div>
        {runActionError && <span className="code-run-action-error" role="alert">{runActionError}{blockedPreviewUrl && <> <a href={blockedPreviewUrl} target="_blank" rel="noopener noreferrer">Buka preview</a></>}</span>}
      </> : <>
        <button
          type="button"
          className="code-mobile-menu-button"
          aria-label={isDesktopViewport ? (isExplorerVisible ? "Sembunyikan sidebar" : "Tampilkan sidebar") : (activePanel === "explorer" ? "Tutup file" : "Buka file")}
          title={isDesktopViewport ? (isExplorerVisible ? "Sembunyikan sidebar" : "Tampilkan sidebar") : (activePanel === "explorer" ? "Tutup file" : "Buka file")}
          aria-controls="code-explorer-panel"
          aria-expanded={isDesktopViewport ? isExplorerVisible : activePanel === "explorer"}
          onClick={() => {
            if (isDesktopViewport) setIsExplorerVisible((visible) => !visible);
            else setActivePanel((panel) => panel === "explorer" ? "editor" : "explorer");
            setMobileMenuOpen(false);
          }}
        ><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M4 6h16M4 12h16M4 18h16" /></svg></button>
        <button type="button" className="code-exit-button" aria-label="Kembali ke beranda" title="Kembali ke beranda" onClick={() => leaveEditor()}><ArrowLeft size={16} /><span>Kembali</span></button>
        <div className="code-mobile-current-name"><strong>{hasOpenFile && activeFile ? activeFile.name : isWelcomeScreen ? "Welcome" : "Memuat workspace"}</strong><span>{hasOpenFile && activeFile ? `.../project/${activeFile.name}` : "CourseUp Code Editor"}</span></div>
        {canRun && <button className="code-run-button" ref={runButtonRef} type="button" aria-label="Jalankan file aktif" title="Jalankan file aktif" onClick={() => void runCode()}><Play size={14} fill="currentColor" /><span>Run</span><kbd>Ctrl ↵</kbd></button>}
        {hasOpenFile && <button type="button" className="code-desktop-ai-button" aria-current={routeSlug === "ai-agent" ? "page" : undefined} onClick={openAiPanel}><Sparkles size={14} /><span>AI Agent</span></button>}
        {hasOpenFile && <button type="button" className="code-mobile-edit-name" aria-label="Rename file" title="Rename file" onClick={() => openRenameDialog()}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" strokeLinecap="round" strokeLinejoin="round" /></svg></button>}
        <button ref={mobileMoreButtonRef} type="button" className="code-mobile-more-button" aria-label="Menu berkas" title="Menu berkas" onClick={() => setMobileMenuOpen((open) => !open)}><svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="12" cy="19" r="2" /></svg></button>
        <div className="code-brand"><span className="code-brand-mark"><Code2 size={16} /></span><strong>Editor <span>Kode</span></strong><span className="code-project-name">Project Saya</span></div>
        <div className="code-top-actions">
          <span className={`code-sync-state is-${isDirty ? "saving" : syncState}`} title={isDirty ? "Perubahan belum tersimpan" : syncMessage}><span className="code-sync-dot" />{isDirty ? "Belum disimpan" : syncState === "loading" ? "Memuat" : syncState === "saving" ? "Menyimpan" : syncState === "saved" ? "Tersimpan" : syncState === "local" ? "Lokal" : "Offline"}</span>
          <button type="button" className="code-save-button" aria-label="Simpan workspace" onClick={() => void saveWorkspace()} title="Simpan workspace"><Save size={14} /><span>Simpan</span></button>
          {hasOpenFile && <button type="button" className="code-save-as-button" aria-label="Simpan sebagai" onClick={openSaveAs} title="Simpan sebagai"><Save size={14} /><span>Simpan sebagai</span></button>}
        </div>
      </>}
    </header>

    {previewDocument && !isRunSessionForDifferentFile && (previewKind === "node" || previewKind === "python") && <iframe key={previewRunId} ref={previewRef} hidden title={previewKind === "python" ? "Python sandbox" : "JavaScript console sandbox"} sandbox="allow-scripts" srcDoc={previewDocument} />}

    {mobileMenuOpen && <div ref={mobileMenuRef} className="code-mobile-menu" role="menu">
      <button type="button" role="menuitem" onClick={() => { setNewFileOpen(true); setNewFolderOpen(false); setActivePanel("explorer"); setMobileMenuOpen(false); }}><FilePlus2 size={15} /><span>Berkas baru</span></button>
      <button type="button" role="menuitem" disabled={!ready || isImportingFiles} onClick={() => { setMobileMenuOpen(false); setImportMenuOpen(false); localFileInputRef.current?.click(); }}><Upload size={15} /><span>Import dari perangkat</span></button>
      <button type="button" role="menuitem" disabled={!ready || isImportingFiles} onClick={() => { setMobileMenuOpen(false); setImportMenuOpen(false); localFolderInputRef.current?.click(); }}><Folder size={15} /><span>Import folder</span></button>
      <button type="button" role="menuitem" onClick={() => { void saveWorkspace(); setMobileMenuOpen(false); }}><Save size={15} /><span>Simpan</span></button>
      {hasOpenFile && <button type="button" role="menuitem" onClick={() => { openSaveAs(); setMobileMenuOpen(false); }}><Save size={15} /><span>Simpan sebagai</span></button>}
      {hasOpenFile && (routeSlug === "output" || routeSlug === "debugging") && !(routeSlug === "output" && (previewKind === "node" || previewKind === "python")) && <button type="button" role="menuitem" onClick={() => navigateToTool("run")}><Monitor size={15} /><span>Kembali ke tampilan</span></button>}
      <button type="button" role="menuitem" onClick={() => setActivePanel("explorer")}><Folder size={15} /><span>Berkas</span></button>
      {hasOpenFile && <button type="button" role="menuitem" className="code-mobile-menu-divider" onClick={() => { setMobileMenuOpen(false); closeFileTab(activeName); }}><X size={15} /><span>Tutup berkas</span></button>}
      <button type="button" role="menuitem" onClick={() => { setMobileMenuOpen(false); setActivePanel("explorer"); }}><FolderOpen size={15} /><span>Buka yang baru-baru ini</span></button>
      <button type="button" role="menuitem" onClick={() => { setMobileSearchOpen(true); setMobileMenuOpen(false); }}><Search size={15} /><span>Temukan berkas</span></button>
      {hasOpenFile && <button type="button" role="menuitem" onClick={() => navigateToTool("output")}><Code2 size={15} /><span>Output</span></button>}
      {hasOpenFile && <button type="button" role="menuitem" className="code-mobile-menu-divider"><CircleAlert size={15} /><span>Proses yang berjalan</span></button>}
      <button type="button" role="menuitem" onClick={() => leaveEditor()}><ArrowLeft size={15} /><span>Keluar</span></button>
    </div>}

    {mobileSearchOpen && <div className="code-mobile-search" role="search">
      <div><strong>Cari di semua kode</strong><button type="button" aria-label="Tutup pencarian" onClick={() => setMobileSearchOpen(false)}><X size={15} /></button></div>
      <label><Search size={14} /><input value={explorerSearch} onChange={(event) => setExplorerSearch(event.target.value)} placeholder="Kata atau teks..." autoFocus /></label>
      <span>{searchQuery ? `${searchMatches.length >= 200 ? "200+" : searchMatches.length} hasil di ${searchFileCount} file` : "Cari kata di semua kode project."}</span>
      {searchQuery && <div className="code-mobile-search-results">
        {searchMatches.length ? searchMatches.map((match) => <button type="button" key={`${match.fileName}:${match.line}:${match.column}`} aria-label={`Buka ${match.fileName}${match.line ? ` baris ${match.line}` : ""}`} onClick={() => openCodeSearchMatch(match)}><FileCode2 size={13} /><span className="code-mobile-search-match-copy"><strong>{match.fileName}{match.line ? `:${match.line}:${match.column}` : ""}</strong>{match.line > 0 && <small>{match.preview}</small>}</span></button>) : <span className="code-mobile-search-empty">Tidak ada hasil yang cocok.</span>}
      </div>}
    </div>}

    <div className={`code-workbench ${isDesktopViewport && !isExplorerVisible ? "is-explorer-hidden" : ""}`} style={isDesktopViewport ? { gridTemplateColumns: isExplorerVisible ? `48px ${explorerWidth}px 6px minmax(0, 1fr)` : "48px minmax(0, 1fr)" } : undefined}>
      <nav className="code-main-activity-bar" aria-label="Alat utama">
        <div>
          <button type="button" className={isExplorerVisible ? "is-active" : ""} aria-label={isExplorerVisible ? "Sembunyikan panel workspace" : "Tampilkan panel workspace"} title={isExplorerVisible ? "Sembunyikan panel workspace" : "Tampilkan panel workspace"} aria-expanded={isExplorerVisible} aria-controls="code-explorer-panel" onClick={() => setIsExplorerVisible((visible) => !visible)}><Folder size={20} /></button>
          <button type="button" aria-label="Cari dalam workspace" title="Cari dalam workspace" onClick={() => { setIsExplorerVisible(true); window.requestAnimationFrame(() => document.querySelector<HTMLInputElement>(".code-explorer-search input")?.focus()); }}><Search size={20} /></button>
          <button type="button" aria-label="Upload file" title="Upload file" disabled={!ready || isImportingFiles} onClick={() => { setIsExplorerVisible(true); localFileInputRef.current?.click(); }}><Upload size={19} /></button>
          <button type="button" aria-label="Upload folder" title="Upload folder" disabled={!ready || isImportingFiles} onClick={() => { setIsExplorerVisible(true); localFolderInputRef.current?.click(); }}><FolderUp size={19} /></button>
          <button type="button" aria-label="Buat file baru" title="Buat file baru" onClick={() => { setIsExplorerVisible(true); setNewFileOpen(true); setNewFolderOpen(false); setNewFileError(""); setActivePanel("explorer"); }}><FilePlus2 size={19} /></button>
          <button type="button" aria-label="Buat folder baru" title="Buat folder baru" onClick={() => { setIsExplorerVisible(true); toggleFolderDialog(); setActivePanel("explorer"); }}><FolderPlus size={19} /></button>
          <button type="button" aria-label="Simpan workspace" title="Simpan workspace" disabled={isSavingWorkspace} onClick={() => void saveWorkspace()}><Save size={19} /></button>
          {hasOpenFile && <button type="button" aria-label="Buka AI Agent" title="Buka AI Agent" aria-current={routeSlug === "ai-agent" ? "page" : undefined} onClick={openAiPanel}><Sparkles size={19} /></button>}
        </div>
        <button type="button" aria-label="Profil pengguna" title="Profil pengguna" onClick={() => router.push("/profile")}><UserRound size={20} /></button>
      </nav>
      <aside id="code-explorer-panel" className={`code-explorer ${activePanel === "explorer" ? "is-mobile-open" : ""} ${newFileOpen || newFolderOpen ? "has-form" : ""}`} aria-label="Explorer project">
        <nav className="code-mobile-activity-rail" aria-label="Activity bar">
          <div><button type="button" className="is-active" aria-label="Explorer"><Folder size={20} /></button><button type="button" aria-label="Search" onClick={() => setMobileSearchOpen(true)}><Search size={20} /></button><button type="button" aria-label="Upload folder" title="Upload folder" disabled={!ready || isImportingFiles} onClick={() => localFolderInputRef.current?.click()}><FolderUp size={20} /></button>{hasOpenFile && <button type="button" aria-label="Bantuan AI" title="Bantuan AI" onClick={openAiPanel}><Sparkles size={20} /></button>}</div>
          <button type="button" aria-label="Akun pengguna" onClick={() => router.push("/profile")}><UserRound size={20} /></button>
        </nav>
        <button
          type="button"
          className={`code-explorer-project ${activeFolder === "" ? "is-root-selected" : ""} ${dropTargetFolder === "" ? "is-drop-target" : ""}`}
          aria-current={activeFolder === "" ? "location" : undefined}
          data-drop-root
          title="Klik untuk memilih folder utama; lepaskan file atau folder di sini untuk memindahkannya ke root"
          onClick={() => setActiveFolder("")}
          onDragOver={(event: ReactDragEvent<HTMLButtonElement>) => handleExplorerDragOver(event, "")}
          onDrop={(event: ReactDragEvent<HTMLButtonElement>) => handleExplorerDrop(event, "")}
        ><ChevronDown size={13} /><strong>PROJECT SAYA</strong></button>
        <input ref={localFileInputRef} type="file" hidden multiple accept=".html,.htm,.css,.js,.mjs,.cjs,.jsx,.ts,.tsx,.php,.py,.json" onChange={importLocalFiles} />
        <input ref={setLocalFolderInputRef} type="file" hidden multiple onChange={importLocalFiles} />
        <label className="code-explorer-search"><Search size={13} /><input value={explorerSearch} placeholder="Cari file atau folder" onChange={(event) => setExplorerSearch(event.target.value)} /><kbd>⌘ P</kbd></label>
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
        {hasOpenFile && <nav className="code-explorer-tools" aria-label="Alat project">
          <button type="button" aria-current={routeSlug === "ai-agent" ? "page" : undefined} onClick={openAiPanel}><Sparkles size={14} /><span>AI Agent</span></button>
        </nav>}
        {newFileOpen && <form className="code-explorer-form" onSubmit={createFile}>
          <div className="code-explorer-form-heading"><label htmlFor="new-code-file">File baru {activeFolder && <span>di {activeFolder}</span>}</label><button type="button" className="code-explorer-form-close" aria-label="Tutup form file baru" title="Tutup" onClick={() => { setNewFileOpen(false); setNewFileError(""); }}><X size={14} /></button></div>
          <input id="new-code-file" autoFocus value={newFileName} placeholder="index.html" onChange={(event) => { setNewFileName(event.target.value); setNewFileError(""); }} onKeyDown={(event) => { if (event.key === "Escape") setNewFileOpen(false); }} />
          <small>Masukkan ekstensi file, contoh: index.html. File baru dibuat kosong.</small>
          <button type="submit" className="code-dialog-primary">Tambah file</button>
          {newFileError && <small className="is-error" role="alert">{newFileError}</small>}
        </form>}
        {newFolderOpen && <form className="code-explorer-form" onSubmit={createFolder}>
          <div className="code-explorer-form-heading"><label htmlFor="new-code-folder">Folder baru</label><button type="button" className="code-explorer-form-close" aria-label="Tutup form folder baru" title="Tutup" onClick={() => { setNewFolderOpen(false); setNewFileError(""); }}><X size={14} /></button></div>
          <input id="new-code-folder" autoFocus value={newFolderName} placeholder="src" onChange={(event) => { setNewFolderName(event.target.value); setNewFileError(""); }} onKeyDown={(event) => { if (event.key === "Escape") setNewFolderOpen(false); }} />
          <small>Masukkan nama folder, lalu pilih Tambah folder.</small>
          <button type="submit" className="code-dialog-primary">Tambah folder</button>
          {newFileError && <small className="is-error" role="alert">{newFileError}</small>}
        </form>}
        <div
          className={`code-explorer-tree ${dropTargetFolder === "" ? "is-root-drop-target" : ""}`}
          data-drop-root
          title="Lepaskan file atau folder di area kosong untuk memindahkannya ke root"
          onDragOver={(event: ReactDragEvent<HTMLDivElement>) => handleExplorerDragOver(event, "")}
          onDrop={(event: ReactDragEvent<HTMLDivElement>) => handleExplorerDrop(event, "")}
        >
          {filteredExplorerTree.length ? renderExplorerNodes(filteredExplorerTree) : <div className="code-explorer-empty">{explorerSearch ? "File tidak ditemukan" : "Belum ada file"}</div>}
        </div>
        <div className="code-explorer-account"><span className="code-live-indicator" />{cloudSyncEnabled ? "Cloud workspace" : "Workspace lokal"}</div>
      </aside>

      <div className="code-sidebar-resize-handle" role="separator" aria-orientation="vertical" aria-label="Ubah ukuran sidebar dan editor" onPointerDown={handleExplorerDividerDown}><span /></div>
      {activePanel === "explorer" && <button type="button" className="code-mobile-drawer-backdrop" aria-label="Tutup file" onClick={() => setActivePanel("editor")} />}
      <main className={`code-main-panes ${isWelcomeScreen ? "is-welcome" : ""} ${isDesktopViewport && ((isPreviewPaneHidden && rightPanel === "preview") || isRunSessionForDifferentFile) ? "is-preview-hidden" : ""}`} ref={mainPanesRef} style={isRunRoute && !isDesktopViewport ? undefined : { gridTemplateColumns: `${paneRatio}fr 8px ${100 - paneRatio}fr` }}>
        <section id="code-editor-panel" className={`code-editor-column ${activePanel === "editor" || isWelcomeScreen ? "is-mobile-active" : ""} ${isWelcomeScreen ? "is-welcome" : ""}`} aria-label="Editor kode dan terminal">
          {hasOpenFile && <div className="code-editor-tabs">
            {openTabs.map((name) => files.find((file) => file.name === name)).filter((file): file is WorkspaceFile => Boolean(file)).map((file) => <div key={file.name} className={`code-open-file-tab ${activeName === file.name ? "is-active" : ""}`}>
              <button type="button" className="code-open-file-select" onClick={() => selectFile(file.name)}>{fileTypeIcon(file.name)}<span>{file.name.split("/").at(-1)}</span></button>
              <button type="button" className="code-open-file-close" aria-label={`Tutup tab ${file.name}`} title={`Tutup ${file.name}`} onClick={() => closeFileTab(file.name)}><X size={11} /></button>
            </div>)}
          </div>}
          {hasOpenFile ? <div className="code-editor-body">
            <button type="button" className="code-mobile-editor-fab" aria-label="Gulir editor" title="Gulir editor" onClick={(event) => { const body = event.currentTarget.parentElement?.querySelector(".CodeMirror-scroll") ?? event.currentTarget.parentElement; body?.scrollTo({ top: body.scrollHeight, behavior: "smooth" }); }}><ChevronDown size={20} /></button>
            <CodeMirrorEditor
              value={activeFile?.content ?? ""}
              mode={editorModeForName(activeFile?.name ?? "js")}
              theme="material-darker"
              onChange={updateActiveContent}
              ariaLabel={`Editor ${activeFile?.name ?? "kode"}`}
              editorInstanceRef={mobileEditorRef}
            />
            {!ready && <div className="code-editor-loading">Menyiapkan workspace...</div>}
          </div> : isWelcomeScreen ? <section className="code-welcome-screen" aria-labelledby="code-welcome-title">
            <div className="code-welcome-content">
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <img
                  src="/course-up-logo.png"
                  alt="Logo Course Up"
                  className="brand-logo"
                  width={39}
                  height={39}
                />
                <span className="brand-name" style={{ fontSize: '20px', fontWeight: 'bold' }}>
                  <span>Course</span>Up
                </span>
              </div>
              <br></br>
              <h1 id="code-welcome-title">Welcome CourseUp Code Editor</h1>
              <p className="code-welcome-intro">Workspace-mu siap. Pilih file dari Explorer atau buat file baru untuk mulai coding.</p>
              <div className="code-welcome-guide">
                <h2>Mulai di sini</h2>
                <p><span>01</span><strong>Buka Explorer</strong> lewat ikon folder di sidebar untuk memilih file atau mengimpor folder project.</p>
                <p><span>02</span><strong>Buat file baru</strong> dari tombol file baru di Explorer. File akan dibuka di editor.</p>
                <p><span>03</span><strong>Jalankan file</strong> dengan tombol Run. Tombol tersedia untuk HTML, PHP, JavaScript, JSX, dan TSX.</p>
              </div>
              <a className="code-welcome-docs-link" href={codeEditorDocsHref}>Panduan dan dokumentasi <ChevronRight size={15} /></a>
            </div>
          </section> : <div className="code-welcome-screen"><span>Menyiapkan workspace...</span></div>}
          {hasOpenFile && <div className="code-editor-status"><span>{activeFile?.name ?? ""}</span><span>{activeExtension.toUpperCase()}</span><span>UTF-8</span><span>LF</span><span>Spaces: 2</span><span>{activeLineCount} baris</span></div>}
          {hasOpenFile && <div className="code-problems-bar">
            <button type="button" className={`code-problems-button ${problemLines.length ? "has-errors" : ""}`} aria-label={`${problemLines.length} masalah`} onClick={() => setProblemsOpen(true)}><CircleAlert size={12} /><span>{problemLines.length} Masalah</span></button>
          </div>}
          {hasOpenFile && <div className="code-mobile-shortcuts" aria-label="Pintasan editor" onMouseDown={(event) => event.preventDefault()}>
            <div><button type="button" className={mobileControlActive ? "is-active" : ""} aria-label="Control" aria-pressed={mobileControlActive} onClick={() => { setMobileControlActive((active) => !active); const editor = mobileEditorRef.current; if (editor) focusCodeEditor(editor); }}>CTRL</button><button type="button" title={mobileShiftActive ? "Kurangi indentasi" : "Tambah indentasi"} aria-label={mobileShiftActive ? "Kurangi indentasi" : "Tambah indentasi"} onClick={() => { const editor = mobileEditorRef.current; if (!editor) return; focusCodeEditor(editor); editor.execCommand(mobileShiftActive ? "indentLess" : "indentMore"); }}>→|</button><button type="button" className={mobileShiftActive ? "is-active" : ""} aria-label="Shift" aria-pressed={mobileShiftActive} onClick={() => { const active = !mobileShiftActive; setMobileShiftActive(active); const editor = mobileEditorRef.current; if (!editor) return; editor.setExtending(active); focusCodeEditor(editor); }}>SHFT</button></div>
            <div><button type="button" title="Simpan" aria-label="Simpan workspace" onClick={() => void saveWorkspace()}><Save size={14} /></button><button type="button" title="Cari" aria-label="Cari dalam berkas" onClick={() => setMobileSearchOpen(true)}><Search size={14} /></button>{canRun && <button type="button" title="Preview" aria-label="Jalankan file aktif" onClick={() => void runCode()}><Play size={14} /></button>}<button type="button" title="Batalkan modifier" aria-label="Batalkan modifier" onClick={clearMobileEditorModifiers}>ESC</button></div>
          </div>}
          {hasOpenFile && <div className="code-mobile-direction-keys" aria-label="Navigasi kursor" onMouseDown={(event) => event.preventDefault()}><button type="button" aria-label="Sisipkan tanda kurang dari" onClick={() => insertMobileEditorText("<")}>&lt;</button><button type="button" aria-label="Sisipkan tanda lebih dari" onClick={() => insertMobileEditorText(">")}>&gt;</button><button type="button" aria-label="Pindah ke baris sebelumnya" onClick={() => moveMobileEditorCursor("up")}>↑</button><button type="button" aria-label="Pindah ke baris berikutnya" onClick={() => moveMobileEditorCursor("down")}>↓</button><button type="button" aria-label="Baris baru" onClick={handleMobileEditorEnter}>↵</button><button type="button" aria-label="Pindah ke kiri" onClick={() => moveMobileEditorCursor("left")}>←</button><button type="button" aria-label="Pindah ke kanan" onClick={() => moveMobileEditorCursor("right")}>→</button></div>}
          {hasOpenFile && <div className="code-mobile-home-indicator"><span /></div>}
        </section>

        <div className="code-resize-handle" role="separator" aria-orientation="vertical" aria-label="Ubah ukuran editor dan preview" onPointerDown={handleDividerDown}><span /></div>

        <section id="code-preview-panel" className={`code-preview-pane ${activePanel === "preview" ? "is-mobile-active" : ""}`} aria-label="Preview project">
          {rightPanel !== "debugging" && <div className="code-right-tabs" aria-label="Panel project">
            <span className="code-right-panel-title">{rightPanel === "preview" ? <><PanelRight size={13} />Preview</> : rightPanel === "ai" ? <><Sparkles size={13} />Bantuan AI</> : <><Code2 size={13} />Output</>}</span>
            {rightPanel === "output" && (previewKind === "node" || previewKind === "python" || previewKind === "php") && <button type="button" className="code-output-stop" aria-label="Hentikan runtime" title="Hentikan runtime" onClick={stopPreview}><Square size={12} fill="currentColor" /><span>Stop</span></button>}
            {rightPanel === "output" && <button type="button" className="code-right-close" aria-label="Tutup panel output" title="Tutup panel output" onClick={closeRightPanel}><X size={15} /></button>}
            {rightPanel === "ai" && <button type="button" className="code-right-close" aria-label="Tutup panel AI" title="Tutup panel AI" onClick={closeRightPanel}><X size={15} /></button>}
            {rightPanel === "preview" && <div className="code-preview-controls">
              {isNativePreview ? <div className="code-device-picker" aria-label="Bingkai preview mobile">
                <button type="button" className={selectedDevice === "iphone" ? "is-active" : ""} onClick={() => selectNativeDevice("iphone")} title="Preview iPhone 15 Pro Max">iPhone 15 Pro Max</button>
                <button type="button" className={selectedDevice === "samsung" ? "is-active" : ""} onClick={() => selectNativeDevice("samsung")} title="Preview Samsung S25 Ultra">Samsung S25 Ultra</button>
              </div> : <div className="code-view-picker" aria-label="Ukuran preview web">
                <button type="button" className={previewSize === "desktop" ? "is-active" : ""} aria-label="Preview desktop" title="Desktop" onClick={() => setPreviewSize("desktop")}><Monitor size={15} /></button>
                <button type="button" className={previewSize === "mobile" ? "is-active" : ""} aria-label="Preview mobile" title="Mobile" onClick={() => setPreviewSize("mobile")}><Smartphone size={15} /></button>
              </div>}
              {isDesktopViewport && previewKind && <button type="button" className="code-desktop-preview-stop" onClick={stopPreview}><Square size={12} fill="currentColor" /><span>Stop</span></button>}
            </div>}
            {rightPanel === "preview" && <button type="button" className="code-right-close is-after-controls" aria-label="Tutup panel preview" title="Tutup panel preview" onClick={closeRightPanel}><X size={15} /></button>}
          </div>}
          {rightPanel === "preview" && previewNavigation.index >= 0 && previewNavigation.pages[previewNavigation.index] && <div className="code-preview-browser-bar" aria-label="Browser project">
            <div className="code-preview-browser-actions">
              <button type="button" aria-label="Kembali ke halaman sebelumnya" title="Kembali" disabled={previewNavigation.index <= 0} onClick={() => navigatePreviewHistory(-1)}><ArrowLeft size={14} /></button>
              <button type="button" aria-label="Ke halaman berikutnya" title="Maju" disabled={previewNavigation.index >= previewNavigation.pages.length - 1} onClick={() => navigatePreviewHistory(1)}><ChevronRight size={14} /></button>
            </div>
            <div className="code-preview-browser-tab"><span>1</span><strong title={previewNavigation.pages[previewNavigation.index].title}>{previewNavigation.pages[previewNavigation.index].title}</strong></div>
            <span className="code-preview-browser-location" title={`project/${previewNavigation.pages[previewNavigation.index].path}`}>project/{previewNavigation.pages[previewNavigation.index].path}</span>
          </div>}
          {rightPanel === "preview" ? <div className={`code-preview-stage ${previewIsMobile ? "is-mobile-view" : ""} ${isNativePreview ? "is-native-view" : ""}`}>
            {isNativePreview && (!isRunRoute || nativeDeviceSelected) ? <div className={`code-device-frame is-${selectedDevice}`}>
              <div className="code-device-screen">
                <div className="code-device-status"><span>9:41</span><span className="code-device-status-icons">● ▮ ▰</span></div>
                <div className="code-device-camera" />
                {previewKind === "native" && previewDocument && !isRunSessionForDifferentFile ? <iframe key={previewRunId} ref={previewRef} title={`${selectedDevice === "iphone" ? "iPhone 15 Pro Max" : "Samsung S25 Ultra"} React Native preview`} sandbox="allow-scripts" srcDoc={previewDocument} /> : <div className="code-preview-empty"><span className="code-empty-device"><Smartphone size={24} /></span><strong>Preview mobile</strong><span>Tekan Run untuk menampilkan project React Native.</span></div>}
                <div className="code-device-home" />
              </div>
            </div> : isPhpExecutionLoading ? <div className="code-preview-empty code-preview-loading" role="status"><span className="code-output-spinner" aria-hidden="true" /><strong>{phpLoadingMessage}</strong><span>PHP berjalan lokal di sandbox browser.</span></div> : previewDocument && !isRunSessionForDifferentFile && (previewKind === "web" || previewKind === (nativeMode ? "native" : phpMode ? "php" : "web")) ? <iframe key={previewRunId} ref={previewRef} title={isNativePreview ? "Preview React Native Web fullscreen" : previewIsMobile ? "Preview mobile" : "Preview website"} className="code-web-frame" sandbox={isNativePreview ? "allow-scripts" : "allow-scripts allow-modals"} allow={allowsCamera ? "camera" : undefined} srcDoc={previewDocument} /> : <div className="code-preview-empty"><span className="code-empty-icon"><Play size={18} /></span><strong>Preview siap dijalankan</strong><span>Tekan Run untuk melihat hasil project.</span></div>}
            {externalPreview && <div className="code-preview-external-notice" role="status" aria-live="polite">
              <div className="code-preview-external-card">
                <span className="code-preview-external-icon"><ExternalLink size={20} /></span>
                <strong>Situs ini tidak bisa ditampilkan di preview</strong>
                <span>Beberapa situs, termasuk Google, memblokir tampilan di dalam iframe.</span>
                <code>{externalPreview.href}</code>
                <div className="code-preview-external-actions">
                  <a href={externalPreview.href} target="_blank" rel="noopener noreferrer">Buka {externalPreview.hostname} di tab baru <ExternalLink size={13} /></a>
                  <button type="button" onClick={() => setExternalPreview(null)}>Kembali ke preview</button>
                </div>
              </div>
            </div>}
          </div> : rightPanel === "ai" ? <section className="code-ai-panel" aria-label="AI Agent">
            <div className="code-ai-heading"><span className="code-ai-avatar"><Bot size={17} /></span><div><strong>{selectedAiModel?.label ?? "AI Agent"}</strong><small>Membaca konteks project aktif</small></div><span className="code-ai-model-badge">{selectedAiModel?.id === "courseup-ai" ? "TUTOR" : selectedAiModel?.id === "fx-intelligence-pro" ? "PRO" : selectedAiModel ? "CUSTOM" : "AI"}</span><button type="button" className="code-ai-settings-trigger" aria-label="Pengaturan AI" title="Pengaturan model dan endpoint" aria-expanded={aiSettingsOpen} onClick={() => setAiSettingsOpen((open) => !open)}><Settings2 size={15} /></button></div>
            {aiSettingsOpen && <form className="code-ai-settings" onSubmit={saveAiSettings}>
              <div className="code-ai-settings-heading"><div><strong>Pengaturan AI</strong><small>Atur respons dan provider</small></div><button type="button" aria-label="Tutup pengaturan" onClick={() => setAiSettingsOpen(false)}><X size={14} /></button></div>
              <div className="code-ai-settings-section"><strong>Respons</strong><div className="code-ai-control-row">
                <label><span>Max content</span><select value={aiOutputLimit} disabled={aiSending} onChange={(event) => { const value = event.target.value; if (value === "low" || value === "medium" || value === "hard") setAiOutputLimit(value); }}><option value="low">Low</option><option value="medium">Medium</option><option value="hard">Hard</option></select></label>
                <label><span>Izin perubahan</span><select value={aiPermissionMode} disabled={aiSending || aiMode !== "code"} onChange={(event) => { const value = event.target.value; if (value === "ask" || value === "allow-all") setAiPermissionMode(value); }}><option value="ask">Minta izin</option><option value="allow-all">Allow all</option></select></label>
              </div></div>
              <div className="code-ai-settings-section"><strong>Provider kustom</strong><small>Gunakan endpoint OpenAI-compatible</small></div>
              <label><span>Nama model di daftar</span><input value={aiSettings.label} onChange={(event) => setAiSettings((current) => ({ ...current, label: event.target.value }))} placeholder="Custom AI" maxLength={60} /></label>
              <label><span>Model ID</span><input value={aiSettings.model} onChange={(event) => setAiSettings((current) => ({ ...current, model: event.target.value }))} placeholder="provider/model-name" maxLength={160} /></label>
              <label><span>API endpoint</span><input type="url" value={aiSettings.endpoint} onChange={(event) => setAiSettings((current) => ({ ...current, endpoint: event.target.value }))} placeholder="https://api.example.com/v1/chat/completions" maxLength={2048} /></label>
              <label><span>API key</span><input type="password" autoComplete="new-password" value={aiSettings.apiKey} onChange={(event) => setAiSettings((current) => ({ ...current, apiKey: event.target.value }))} placeholder="Masukkan API key provider" maxLength={8192} /></label>
              <small>Kunci disimpan di sesi browser dan dikirim langsung ke endpoint melalui server CourseUp. Endpoint harus HTTPS; HTTP hanya untuk localhost saat development.</small>
              <div className="code-ai-settings-actions"><button type="button" className="is-secondary" onClick={clearAiSettings}>Hapus pengaturan</button><button type="submit">Simpan & gunakan</button></div>
            </form>}
            <div className="code-ai-messages" aria-live="polite">
              {!aiMessages.length && <article className="code-ai-welcome"><span className="code-dialog-icon is-ai"><Sparkles size={17} /></span><strong>Halo, aku siap bantu project-mu.</strong><p>Tanya tentang kode, minta penjelasan, atau minta aku mencari dan memperbaiki bug. Aku akan membaca file project ini.</p><div className="code-ai-suggestions"><button type="button" onClick={() => setAiInput(`Jelaskan fungsi file ${activeFile?.name ?? "ini"} dengan sederhana.`)}>Jelaskan file aktif</button><button type="button" onClick={() => setAiInput("Periksa project ini dan cari potensi bug. Jangan ubah file sebelum saya menyetujui.")}>Cari bug</button></div></article>}
              {aiMessages.map((message) => <article className={`code-ai-message is-${message.role}`} key={message.id}>
                <div className="code-ai-message-role">{message.role === "user" ? "KAMU" : message.assistantName ?? selectedAiModel?.label ?? "AI Agent"}</div>
                <div className="code-ai-markdown"><ReactMarkdown>{message.markdown}</ReactMarkdown></div>
                {!!(message.changes?.length || message.folders?.length) && <div className="code-ai-changes"><div className="code-ai-changes-heading"><span>Usulan perubahan</span><span>{(message.changes?.length ?? 0) + (message.folders?.length ?? 0)}</span></div>{message.changes?.map((change) => <div className="code-ai-change-row" key={`${message.id}:${change.name}`}><FileCode2 size={13} /><span>{change.name}</span><small>{change.operation === "create" ? "File baru" : "Diubah"}</small></div>)}{message.folders?.map((folder) => <div className="code-ai-change-row" key={`${message.id}:folder:${folder}`}><FolderPlus size={13} /><span>{folder}</span><small>Folder baru</small></div>)}<button type="button" disabled={message.applied} onClick={() => aiPermissionMode === "allow-all" ? applyAiChanges(message) : setPendingAiApproval(message)}>{message.applied ? <><Check size={13} />Diterapkan</> : aiPermissionMode === "allow-all" ? <><Check size={13} />Terapkan</> : <><Check size={13} />Minta izin & terapkan</>}</button></div>}
              </article>)}
              {aiSending && <div className="code-ai-thinking"><span /><span /><span />Menganalisis pertanyaan dan konteks project...</div>}
              <div ref={aiMessagesEndRef} />
            </div>
            {aiError && <div className="code-ai-error" role="alert">{aiError}</div>}
            <form className="code-ai-composer" onSubmit={sendAiMessage}>
              <div className="code-ai-controls">
                <div className="code-ai-mode-picker">
                  <button type="button" className="code-ai-mode-trigger" aria-label={`Mode AI: ${aiMode === "code" ? "Code" : aiMode === "ask" ? "Ask" : "Plan"}`} aria-haspopup="menu" aria-expanded={aiModeMenuOpen} disabled={aiSending} onClick={() => setAiModeMenuOpen((open) => !open)}>
                    {aiMode === "code" ? <Code2 size={14} /> : aiMode === "ask" ? <Bot size={14} /> : <Sparkles size={14} />}
                    <span>{aiMode === "code" ? "Code" : aiMode === "ask" ? "Ask" : "Plan"}</span><ChevronDown size={13} />
                  </button>
                  {aiModeMenuOpen && <div className="code-ai-mode-menu" role="menu" aria-label="Pilih mode AI">
                    {(["code", "ask", "plan"] as const).map((mode) => <button type="button" role="menuitemradio" aria-checked={aiMode === mode} key={mode} disabled={aiSending} onClick={() => { setAiMode(mode); setAiModeMenuOpen(false); }}>
                      {mode === "code" ? <Code2 size={14} /> : mode === "ask" ? <Bot size={14} /> : <Sparkles size={14} />}
                      <span>{mode === "code" ? "Code" : mode === "ask" ? "Ask" : "Plan"}</span>{aiMode === mode && <Check size={14} />}
                    </button>)}
                  </div>}
                </div>
                <small className="code-ai-controls-hint">{aiMode === "plan" ? "Plan hanya menyusun rencana. Pilih Code untuk usulan file/folder." : aiMode === "ask" ? "Ask hanya menjawab. Pilih Code untuk usulan file/folder." : aiPermissionMode === "ask" ? "Perubahan menunggu persetujuanmu." : "Allow all aktif: usulan otomatis diterapkan selama sesi ini."}</small>
              </div>
              <textarea value={aiInput} onChange={(event) => setAiInput(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} placeholder={`Tanya AI tentang ${activeFile?.name ?? "project"}...`} rows={3} maxLength={2000} />
              <div className="code-ai-composer-bottom">
                <div className="code-ai-model-picker">
                  <button type="button" className="code-ai-model-trigger" aria-label="Pilih model AI" aria-haspopup="listbox" aria-expanded={aiModelMenuOpen} disabled={!aiModels.length || aiSending} onClick={() => setAiModelMenuOpen((open) => !open)}><span><strong>{selectedAiModel?.label ?? "Model AI belum tersedia"}</strong></span><ChevronDown size={14} /></button>
                  {aiModelMenuOpen && <div className="code-ai-model-options" role="listbox" aria-label="Daftar model AI">{aiModels.map((model) => <button type="button" role="option" aria-selected={model.id === aiModelId} key={model.id} onClick={() => { setAiModelId(model.id); setAiModelMenuOpen(false); setAiError(""); }}><strong>{model.label}</strong>{model.id === aiModelId && <Check size={14} />}</button>)}</div>}
                </div>
                <button type="submit" aria-label="Kirim ke AI" title="Kirim ke AI" disabled={aiSending || !aiInput.trim() || !aiModelId}><Send size={14} /><span>{aiSending ? "Menunggu" : "Kirim"}</span></button>
              </div>
              <small>Enter untuk mengirim · Shift+Enter untuk baris baru</small>
            </form>
          </section> : rightPanel === "debugging" ? <section className="code-debugging-route" aria-label="Detail debugging">
            <header><CircleAlert size={16} /><strong>Debugging</strong><button type="button" className="code-debugging-copy" onClick={() => void copyProblemDetails()}><Copy size={14} />Salin error</button><button type="button" className="code-right-close" aria-label="Tutup panel debugging" title="Tutup panel debugging" onClick={closeRightPanel}><X size={15} /></button></header>
            {problemLines.length ? <div className="code-problem-list">{problemLines.map((line, index) => <article key={line.id}><strong>Error {index + 1}</strong><code>{line.text}</code></article>)}</div> : <div className="code-preview-empty"><span className="code-empty-icon"><CircleAlert size={18} /></span><strong>Belum ada error</strong><span>Error compile dan runtime akan muncul di sini.</span></div>}
            {problemsCopyStatus && <p className="code-debugging-copy-status" role="status">{problemsCopyStatus}</p>}
          </section> : <section className="code-output-route" aria-label="Output project">
            {output.length ? <div className="code-output-content" aria-live="polite">{output.map((line) => <div className={`code-output-line is-${line.level}`} key={line.id}><span>{line.level === "error" ? "×" : line.level === "info" ? "›" : "●"}</span><code>{line.text}</code></div>)}{(isOutputLoading || isPhpExecutionLoading) && <div className="code-output-loading is-inline" role="status"><span className="code-output-spinner" aria-hidden="true" /><span>{isPhpExecutionLoading ? phpLoadingMessage : "Sedang memuat kode..."}</span></div>}</div> : (isOutputLoading || isPhpExecutionLoading) ? <div className="code-output-loading" role="status"><span className="code-output-spinner" aria-hidden="true" /><span>{isPhpExecutionLoading ? phpLoadingMessage : "Sedang memuat kode..."}</span></div> : <div className="code-preview-empty"><span className="code-empty-icon"><Code2 size={18} /></span><strong>Belum ada output</strong><span>Jalankan project untuk melihat output di sini.</span></div>}
          </section>}
        </section>
      </main>
    </div>

    {hasOpenFile && <footer className="code-statusbar" aria-label="Status editor"><span className="code-statusbar-left"><span className="code-statusbar-file">{activeFile?.name ?? ""}</span><span>{activeLineCount} baris</span></span><span className="code-statusbar-right"><span>{activeExtension.toUpperCase()}</span><span>UTF-8</span><span>LF</span><span>Spaces: 2</span><span className="code-statusbar-sync"><span className={`code-live-indicator ${isDirty ? "is-dirty" : ""}`} />{isDirty ? "Belum disimpan" : syncMessage}</span></span></footer>}

    {renameDialogOpen && <div className="code-dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closeRenameDialog(); }}><form className="code-dialog" role="dialog" aria-modal="true" aria-labelledby="code-rename-title" onSubmit={renameExplorerItem}><button type="button" className="code-dialog-close" aria-label="Tutup" onClick={closeRenameDialog}><X size={16} /></button><span className="code-dialog-icon"><FileText size={19} /></span><h2 id="code-rename-title">Ubah nama {renameTarget?.kind === "folder" ? "folder" : "file"}</h2><p>Masukkan nama lengkap {renameTarget?.kind === "folder" ? "folder" : "file"}, termasuk folder tujuan jika perlu.</p><label className="code-dialog-file-name"><span>Nama {renameTarget?.kind === "folder" ? "folder" : "file"}</span><input value={renameName} onChange={(event) => { setRenameName(event.target.value); setNewFileError(""); }} autoFocus onKeyDown={(event) => { if (event.key === "Escape") closeRenameDialog(); }} /></label>{newFileError && <small className="code-dialog-error" role="alert">{newFileError}</small>}<div><button type="button" className="code-dialog-secondary" onClick={closeRenameDialog}>Batal</button><button type="submit" className="code-dialog-primary">Simpan nama</button></div></form></div>}

    {moveTarget && <div className="code-dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setMoveTarget(null); }}><form className="code-dialog" role="dialog" aria-modal="true" aria-labelledby="code-move-title" onSubmit={(event) => { event.preventDefault(); moveExplorerItem(moveTarget, moveDestination); setMoveTarget(null); }}><button type="button" className="code-dialog-close" aria-label="Tutup" onClick={() => setMoveTarget(null)}><X size={16} /></button><span className="code-dialog-icon"><FolderOpen size={19} /></span><h2 id="code-move-title">Pindahkan {moveTarget.kind === "folder" ? "folder" : "file"}</h2><p>Pilih lokasi tujuan untuk <code>{moveTarget.path}</code>.</p><label className="code-dialog-file-name"><span>Folder tujuan</span><select autoFocus value={moveDestination} onChange={(event) => setMoveDestination(event.target.value)}><option value="">Root project</option>{Array.from(new Set([...folders, ...files.flatMap((file) => parentFolderPaths(file.name))])).filter((folder) => canDropExplorerItem(moveTarget, folder)).sort((left, right) => left.localeCompare(right)).map((folder) => <option key={folder} value={folder}>{folder}</option>)}</select></label><div><button type="button" className="code-dialog-secondary" onClick={() => setMoveTarget(null)}>Batal</button><button type="submit" className="code-dialog-primary">Pindahkan</button></div></form></div>}

    {deleteTarget && <div className="code-dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) { setDeleteTarget(null); setDeleteError(""); } }}><section className="code-dialog" role="dialog" aria-modal="true" aria-labelledby="code-delete-title"><button type="button" className="code-dialog-close" aria-label="Tutup" onClick={() => { setDeleteTarget(null); setDeleteError(""); }}><X size={16} /></button><span className="code-dialog-icon"><Trash2 size={19} /></span><h2 id="code-delete-title">Hapus {deleteTarget.kind === "folder" ? "folder" : "file"}?</h2><p>{deleteTarget.kind === "folder" ? `Folder "${deleteTarget.path}" dan ${files.filter((file) => isSameOrChildPath(file.name, deleteTarget.path)).length} file di dalamnya akan dihapus.` : `File "${deleteTarget.path}" akan dihapus.`} Tindakan ini tidak dapat dibatalkan.</p>{deleteError && <small className="code-dialog-error" role="alert">{deleteError}</small>}<div><button type="button" className="code-dialog-secondary" onClick={() => { setDeleteTarget(null); setDeleteError(""); }}>Batal</button><button type="button" className="code-dialog-danger" onClick={confirmDeleteTarget}>Hapus</button></div></section></div>}

    {problemsOpen && <div className="code-dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setProblemsOpen(false); }}><section className="code-dialog code-problems-dialog" role="dialog" aria-modal="true" aria-labelledby="code-problems-title"><button type="button" className="code-dialog-close" aria-label="Tutup" onClick={() => setProblemsOpen(false)}><X size={16} /></button><span className="code-dialog-icon"><CircleAlert size={19} /></span><h2 id="code-problems-title">Detail masalah</h2><p>{problemLines.length ? `Ditemukan ${problemLines.length} error pada output terakhir.` : "Belum ada error tercatat. Jalankan project untuk memeriksa output."}</p>{problemLines.length > 0 && <div className="code-problem-list">{problemLines.map((line, index) => <article key={line.id}><strong>Error {index + 1}</strong><code>{line.text}</code></article>)}</div>}{problemsCopyStatus && <p className="code-problems-copy-status" role="status">{problemsCopyStatus}</p>}<div><button type="button" className="code-dialog-secondary" onClick={() => setProblemsOpen(false)}>Tutup</button><button type="button" className="code-dialog-secondary" onClick={() => void copyProblemDetails()}><Copy size={13} />Salin error</button><button type="button" className="code-dialog-primary" onClick={() => { navigateToTool("debugging"); setProblemsOpen(false); }}>Buka debugging</button></div></section></div>}

    {saveAsOpen && <div className="code-dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setSaveAsOpen(false); }}><form className="code-dialog" role="dialog" aria-modal="true" aria-labelledby="code-save-as-title" onSubmit={saveAsFile}><button type="button" className="code-dialog-close" aria-label="Tutup" onClick={() => setSaveAsOpen(false)}><X size={16} /></button><span className="code-dialog-icon"><Save size={19} /></span><h2 id="code-save-as-title">Simpan sebagai</h2><p>Buat salinan file aktif di workspace LMS.</p><label className="code-dialog-file-name"><span>Nama file baru</span><input value={saveAsName} onChange={(event) => { setSaveAsName(event.target.value); setNewFileError(""); }} autoFocus onKeyDown={(event) => { if (event.key === "Escape") setSaveAsOpen(false); }} /></label>{newFileError && <small className="code-dialog-error" role="alert">{newFileError}</small>}<div><button type="button" className="code-dialog-secondary" onClick={() => setSaveAsOpen(false)}>Batal</button><button type="submit" className="code-dialog-primary">Simpan sebagai</button></div></form></div>}

    {pendingAiApproval && <div className="code-dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setPendingAiApproval(null); }}><section className="code-dialog code-ai-approval-dialog" role="dialog" aria-modal="true" aria-labelledby="code-ai-approval-title"><span className="code-dialog-icon is-ai"><ShieldCheck size={19} /></span><h2 id="code-ai-approval-title">Izinkan perubahan AI?</h2><p>AI mengusulkan perubahan berikut. Workspace belum diubah; tinjau daftar lalu izinkan jika sudah sesuai.</p><div className="code-ai-approval-list">{pendingAiApproval.changes?.map((change) => <div key={`approval:${change.name}`}><FileCode2 size={14} /><code>{change.name}</code><small>{change.operation === "create" ? "File baru" : "Ubah file"}</small></div>)}{pendingAiApproval.folders?.map((folder) => <div key={`approval:folder:${folder}`}><FolderPlus size={14} /><code>{folder}</code><small>Folder baru</small></div>)}</div><div><button type="button" className="code-dialog-secondary" onClick={() => setPendingAiApproval(null)}>Batal</button><button type="button" className="code-dialog-primary" onClick={() => { const approval = pendingAiApproval; setPendingAiApproval(null); applyAiChanges(approval); }}><Check size={14} />Izinkan & terapkan</button></div></section></div>}

    {pendingTabAction && <div className="code-dialog-backdrop" role="presentation"><section className="code-dialog" role="dialog" aria-modal="true" aria-labelledby="code-unsaved-title"><span className="code-dialog-icon"><CircleAlert size={19} /></span><h2 id="code-unsaved-title">Perubahan belum tersimpan</h2><p>Simpan sebelum melanjutkan?</p><div><button type="button" className="code-dialog-secondary" onClick={() => setPendingTabAction(null)}>Batal</button><button type="button" className="code-dialog-danger" onClick={() => { const action = pendingTabAction; setPendingTabAction(null); setFiles(savedFiles); setIsDirty(false); if (action.kind === "close") performCloseFileTab(action.name); else activateFile(action.name); }}>Buang perubahan</button><button type="button" className="code-dialog-primary" onClick={async () => { const action = pendingTabAction; if (!await saveWorkspace()) return; setPendingTabAction(null); if (action.kind === "close") performCloseFileTab(action.name); else activateFile(action.name); }}>Simpan</button></div></section></div>}

    {exitDialogOpen && <div className="code-dialog-backdrop" role="presentation"><section className="code-dialog" role="dialog" aria-modal="true" aria-labelledby="code-exit-title"><span className="code-dialog-icon"><CircleAlert size={19} /></span><h2 id="code-exit-title">Perubahan belum tersimpan</h2><p>Keluar sekarang tanpa menyimpan perubahan terakhir?</p><div><button type="button" className="code-dialog-secondary" onClick={() => setExitDialogOpen(false)}>Batal</button><button type="button" className="code-dialog-danger" onClick={() => { setFiles(savedFiles); setIsDirty(false); leaveEditor(true); }}>Buang perubahan</button><button type="button" className="code-dialog-primary" onClick={async () => { if (await saveWorkspace()) leaveEditor(true); }}>Simpan</button></div></section></div>}

  </section>;
}