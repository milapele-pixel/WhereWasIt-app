import { spawnSync } from "node:child_process";
import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import { createFileSync } from "./case-files.js";
const {
  ARCHIL_REGION: region,
  ARCHIL_DISK_ID: disk,
  ARCHIL_API_KEY: envKey,
} = process.env;
function readPassKey() {
  const entry = process.env.ARCHIL_PASS_ENTRY || "wherewasit/archil";
  const result =
    process.platform === "win32"
      ? spawnSync("wsl.exe", ["--exec", "pass", "show", entry], {
          encoding: "utf8",
        })
      : spawnSync("pass", ["show", entry], { encoding: "utf8" });
  const firstLine = result.stdout?.split(/\r?\n/, 1)[0].trim();
  if (result.status !== 0 || !firstLine?.startsWith("key-")) {
    throw new Error(
      "Cannot unlock the Archil key. Check ARCHIL_PASS_ENTRY, pass and your GPG agent.",
    );
  }
  return firstLine;
}
const key = process.argv.includes("--pass") ? readPassKey() : envKey;
const folder = process.env.ARCHIL_FOLDER || "wherewasit";
if (key && !/^[a-zA-Z0-9_-]{1,80}$/.test(folder)) throw Error("Invalid Archil folder.");
if (!key && (region || disk)) {
  console.warn("Local storage active. To use the Archil key from WSL, run npm run start:pass.");
}
export const storage = key ? "Archil disk" : "Local storage";
async function remote(body, path = "state.json") {
  if (
    !key ||
    !/^dsk-[\w-]+$/.test(disk || "") ||
    !/^aws-(eu-west-1|us-east-1|us-west-2)$/.test(region || "")
  )
    throw Error("Check Archil configuration.");
  const url =
    "https://s3.green." +
    region.slice(4) +
    ".aws.prod.archil.com/" +
    disk +
    "/" + folder + "/" + path;
  const response = await fetch(url, {
    headers: {
      Authorization: "Bearer " + key,
      "Content-Type": path.endsWith(".jpg") ? "image/jpeg" : "application/json",
    },
    method: body ? "PUT" : "GET",
    body,
    signal: AbortSignal.timeout(20000),
  });
  if (response.status === 404 && !body) return;
  if (!response.ok)
    throw Error("Archil request failed (" + response.status + "). Retry.");
  if (!body) return path === "state.json" ? response.json() : Buffer.from(await response.arrayBuffer());
}
export const syncFiles = createFileSync(async (path, bytes, first) => {
  if (storage === "Archil disk") {
    if (first && (await remote(undefined, path))?.equals(bytes)) return;
    await remote(bytes, path);
  } else {
    const file = ".local/wherewasit/" + path;
    await mkdir(file.slice(0, file.lastIndexOf("/")), { recursive: true });
    await writeFile(file + ".tmp", bytes);
    await rename(file + ".tmp", file);
  }
});
export async function readState() {
  const empty = { reports: [], finds: [] };
  if (storage === "Archil disk") return (await remote()) ?? empty;
  try {
    return JSON.parse(await readFile(".local/state.json", "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return empty;
    throw error;
  }
}
export async function saveState(state) {
  const data = JSON.stringify(state);
  if (storage === "Archil disk") await remote(data);
  else {
    await mkdir(".local", { recursive: true });
    await writeFile(".local/temp", data);
    await rename(".local/temp", ".local/state.json");
  }
  syncFiles(state);
}
