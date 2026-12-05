import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

export const execFileAsync = promisify(execFile);

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = path.resolve(HERE, "..");
export const PANEL_APP = path.join(PROJECT_ROOT, "Codex Skin.app");
export const INJECTOR = path.join(PROJECT_ROOT, "injector.mjs");
export const LOGS_DIR = path.join(PROJECT_ROOT, "logs");
export const API = process.env.CODEX_SKIN_API ?? "http://127.0.0.1:9342";
export const CDP_PORT = process.env.CODEX_STARRY_PORT ?? "9341";

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function api(pathname, body) {
  const response = await fetch(`${API}${pathname}`, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? `HTTP ${response.status}`);
  return data;
}

export async function probe() {
  try {
    const { stdout } = await execFileAsync(
      process.execPath,
      [INJECTOR, "--probe", "--port", CDP_PORT],
      { maxBuffer: 8 * 1024 * 1024 },
    );
    const start = stdout.indexOf("{");
    return start === -1 ? null : JSON.parse(stdout.slice(start));
  } catch {
    return null;
  }
}

export async function discoverPids() {
  const { stdout } = await execFileAsync("ps", ["-axo", "pid=,command="], {
    maxBuffer: 64 * 1024 * 1024,
  });
  const groups = {
    renderer: [],
    gpu: [],
    main: [],
    windowServer: [],
    vt: [],
    panel: [],
    webkit: [],
    injector: [],
  };
  for (const line of stdout.split("\n")) {
    const match = /^\s*(\d+)\s+(.*)$/.exec(line);
    if (!match) continue;
    const pid = Number(match[1]);
    const command = match[2];
    if (command.includes("ChatGPT.app")) {
      if (command.includes("/Applications/ChatGPT.app/Contents/MacOS/ChatGPT")) {
        groups.main.push(pid);
      } else if (command.includes("--type=renderer")) {
        groups.renderer.push(pid);
      } else if (command.includes("--type=gpu-process")) {
        groups.gpu.push(pid);
      }
    }
    if (command.includes("CodexSkinPanel")) groups.panel.push(pid);
    if (
      command.includes("com.apple.WebKit.WebContent") ||
      command.includes("com.apple.WebKit.GPU")
    ) {
      groups.webkit.push(pid);
    }
  }
  try {
    const { stdout: out } = await execFileAsync("pgrep", ["-x", "WindowServer"]);
    groups.windowServer = out.trim().split("\n").map(Number).filter(Boolean);
  } catch {}
  try {
    const { stdout: out } = await execFileAsync("pgrep", ["-f", "VTDecoderXPCService"]);
    groups.vt = out.trim().split("\n").map(Number).filter(Boolean);
  } catch {}
  try {
    const pid = Number((await fs.readFile(path.join(PROJECT_ROOT, ".injector.pid"), "utf8")).trim());
    if (pid) groups.injector = [pid];
  } catch {}
  return groups;
}

function parseCpuTime(value) {
  const parts = String(value).trim().split(":").map(Number);
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return Number(value) || 0;
}

export async function readCpuTimes(pids) {
  const unique = [...new Set(pids.filter(Boolean))];
  if (unique.length === 0) return new Map();
  try {
    const { stdout } = await execFileAsync("ps", ["-o", "pid=,time=", "-p", unique.join(",")], {
      maxBuffer: 2 * 1024 * 1024,
    });
    const map = new Map();
    for (const line of stdout.trim().split("\n")) {
      const match = /^\s*(\d+)\s+([\d:.]+)$/.exec(line);
      if (match) map.set(Number(match[1]), parseCpuTime(match[2]));
    }
    return map;
  } catch {
    return new Map();
  }
}

export async function macmonSamples(seconds) {
  try {
    const { stdout } = await execFileAsync(
      "macmon",
      ["pipe", "-s", String(seconds), "-i", "1000"],
      { maxBuffer: 64 * 1024 * 1024, timeout: (seconds + 10) * 1000 },
    );
    return stdout
      .split("\n")
      .filter((line) => line.trim().startsWith("{"))
      .map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

export async function topPower() {
  try {
    const { stdout } = await execFileAsync(
      "top",
      ["-l", "2", "-n", "120", "-o", "cpu", "-stats", "pid,command,cpu,power"],
      { maxBuffer: 16 * 1024 * 1024, timeout: 15000 },
    );
    const map = new Map();
    for (const line of stdout.split("\n")) {
      const match = /^\s*(\d+)\s+(.+?)\s+([\d.]+)\s+([\d.]+)\s*$/.exec(line);
      if (!match) continue;
      map.set(Number(match[1]), { cpu: Number(match[3]), power: Number(match[4]) });
    }
    return map;
  } catch {
    return null;
  }
}

export function sumCpu(times, pids) {
  return pids.reduce((total, pid) => total + (times.get(pid) ?? 0), 0);
}

export function sumPower(snapshot, pids) {
  if (!snapshot) return null;
  return pids.reduce((total, pid) => total + (snapshot.get(pid)?.power ?? 0), 0);
}

export function average(samples, key) {
  if (samples.length === 0) return null;
  return samples.reduce((total, item) => total + (item[key] ?? 0), 0) / samples.length;
}

export function mean(rows, getter) {
  const values = rows.map(getter).filter((value) => Number.isFinite(value));
  return values.length
    ? values.reduce((total, value) => total + value, 0) / values.length
    : null;
}

export function fmt(value, digits = 2, unit = "") {
  return Number.isFinite(value) ? `${value.toFixed(digits)}${unit}` : "n/a";
}

export async function panelRunning() {
  try {
    await execFileAsync("pgrep", ["-f", "CodexSkinPanel"]);
    return true;
  } catch {
    return false;
  }
}

export async function closePanel() {
  if (!(await panelRunning())) return false;
  try {
    await execFileAsync("osascript", ["-e", 'tell application id "local.codex.skin.panel" to quit']);
  } catch {}
  for (let index = 0; index < 40; index += 1) {
    if (!(await panelRunning())) break;
    await sleep(200);
  }
  return true;
}

export async function openPanel() {
  if (!(await panelRunning())) {
    await execFileAsync("open", [PANEL_APP]);
  }
  for (let index = 0; index < 40; index += 1) {
    if (await panelRunning()) break;
    await sleep(200);
  }
}

export async function activateCodex() {
  try {
    await execFileAsync("osascript", ["-e", 'tell application "ChatGPT" to activate']);
  } catch {}
}

export function pickStaticTheme(state) {
  return (
    state.themes.find((theme) => theme.id === "blackhole-static") ??
    state.themes.find((theme) => theme.type === "static")
  );
}

export function pickVideoTheme(state) {
  return (
    state.themes.find((theme) => theme.type === "video" && theme.id === state.active?.theme) ??
    state.themes.find((theme) => theme.type === "video")
  );
}

export class CdpSession {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.nextId = 1;
    this.pending = new Map();
  }

  static async connect(url) {
    const session = new CdpSession(url);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("CDP open timeout")), 5000);
      session.ws.addEventListener("open", () => {
        clearTimeout(timer);
        resolve();
      }, { once: true });
      session.ws.addEventListener("error", () => {
        clearTimeout(timer);
        reject(new Error("CDP open failed"));
      }, { once: true });
    });
    session.ws.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data));
      if (!message.id) return;
      const waiter = session.pending.get(message.id);
      if (!waiter) return;
      clearTimeout(waiter.timer);
      session.pending.delete(message.id);
      if (message.error) waiter.reject(new Error(message.error.message));
      else waiter.resolve(message.result);
    });
    await session.send("Runtime.enable");
    return session;
  }

  send(method, params = {}, timeoutMs = 10000) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const result = await this.send("Runtime.evaluate", { expression, returnByValue: true });
    return result.result?.value ?? null;
  }

  close() {
    try {
      this.ws.close();
    } catch {}
  }
}

export async function findCodexTarget(port = CDP_PORT) {
  const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const pages = list.filter(
    (item) =>
      item?.type === "page" &&
      typeof item.url === "string" &&
      item.url.startsWith("app://"),
  );
  return (
    pages.find((item) => {
      try {
        return new URL(item.url).pathname === "/index.html";
      } catch {
        return false;
      }
    }) ??
    pages[0] ??
    null
  );
}
