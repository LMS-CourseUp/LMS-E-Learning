import { getPHPLoaderModule } from "@php-wasm/web-8-4";
import { loadPHPRuntime, PHP, PHPResponse } from "@php-wasm/universal";

export type PHPWasmRunRequest = {
  files: { name: string; content: string }[];
  entryFile: string;
};

export type PHPWasmWorkerMessage =
  | { type: "progress"; message: string }
  | { type: "result"; html: string; output: string; exitCode: number }
  | { type: "error"; message: string };

const maxFiles = 50;
const maxFileBytes = 1024 * 1024;
const maxWorkspaceBytes = 20 * 1024 * 1024;
const maxOutputBytes = 2 * 1024 * 1024;
const workspaceRoot = "/workspace";

function isValidWorkspacePath(path: string) {
  return path.length <= 160 && path.split("/").every((segment) => /^[a-zA-Z0-9_-][a-zA-Z0-9._ -]{0,79}$/.test(segment) && !segment.includes(".."));
}

function postMessage(message: PHPWasmWorkerMessage) {
  self.postMessage(message);
}

async function runPHP(request: PHPWasmRunRequest) {
  if (!Array.isArray(request.files) || request.files.length > maxFiles) {
    throw new Error("Workspace PHP memiliki terlalu banyak file.");
  }
  if (!request.entryFile.toLowerCase().endsWith(".php")) {
    throw new Error("File utama harus berekstensi .php.");
  }

  const names = new Set<string>();
  const directories = new Set<string>([workspaceRoot]);
  const encoder = new TextEncoder();
  let totalBytes = 0;
  for (const file of request.files) {
    if (!isValidWorkspacePath(file.name) || typeof file.content !== "string") {
      throw new Error(`Path file PHP tidak valid: ${file.name}`);
    }
    const normalizedName = file.name.toLowerCase();
    if (names.has(normalizedName)) throw new Error(`Nama file duplikat: ${file.name}`);
    names.add(normalizedName);
    const fileBytes = encoder.encode(file.content).byteLength;
    if (fileBytes > maxFileBytes) throw new Error(`File ${file.name} melebihi batas 1 MB.`);
    totalBytes += fileBytes;
    if (totalBytes > maxWorkspaceBytes) throw new Error("Workspace PHP melebihi batas 20 MB.");
    const segments = file.name.split("/");
    for (let index = 1; index < segments.length; index += 1) {
      directories.add(`${workspaceRoot}/${segments.slice(0, index).join("/")}`);
    }
  }
  if (!names.has(request.entryFile.toLowerCase())) throw new Error("File PHP utama tidak ditemukan di workspace.");

  postMessage({ type: "progress", message: "Memuat runtime PHP WebAssembly..." });
  const loaderModule = await getPHPLoaderModule();
  const runtimeId = await loadPHPRuntime(loaderModule);
  const php = new PHP(runtimeId);

  for (const directory of Array.from(directories).sort((a, b) => a.length - b.length)) {
    php.mkdir(directory);
  }
  for (const file of request.files) {
    php.writeFile(`${workspaceRoot}/${file.name}`, file.content);
  }

  postMessage({ type: "progress", message: "Menjalankan kode PHP di sandbox..." });
  const streamedResponse = await php.runStream({ scriptPath: `${workspaceRoot}/${request.entryFile}` });
  const response = await PHPResponse.fromStreamedResponse(streamedResponse);
  if (encoder.encode(response.text).byteLength > maxOutputBytes) {
    throw new Error("Output PHP melebihi batas 2 MB.");
  }
  postMessage({
    type: "result",
    html: response.text,
    output: response.errors,
    exitCode: response.exitCode,
  });
}

self.onmessage = (event: MessageEvent<PHPWasmRunRequest>) => {
  void runPHP(event.data).catch((error: unknown) => {
    postMessage({ type: "error", message: error instanceof Error ? error.message : "Runtime PHP WASM gagal." });
  });
};
