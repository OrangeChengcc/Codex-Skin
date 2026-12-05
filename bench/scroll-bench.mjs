#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import {
  CdpSession,
  LOGS_DIR,
  activateCodex,
  api,
  average,
  closePanel,
  discoverPids,
  findCodexTarget,
  fmt,
  macmonSamples,
  mean,
  openPanel,
  pickVideoTheme,
  readCpuTimes,
  sleep,
  sumCpu,
} from "./lib.mjs";

const SECONDS = Number(process.env.BENCH_SECONDS ?? 20);
const SETTLE = Number(process.env.BENCH_SETTLE ?? 4) * 1000;

async function startScroll(session, baseTop) {
  await session.eval(`(() => {
    window.__benchScrollStop = false;
    const el = window.__benchScroller;
    const base = ${baseTop};
    const started = performance.now();
    window.__benchScrollStats = { min: Infinity, max: -Infinity, frames: 0 };
    const step = (now) => {
      if (window.__benchScrollStop) return;
      const target = base + 300 + 300 * Math.sin((now - started) / 400);
      el.scrollTop = target;
      const stats = window.__benchScrollStats;
      stats.min = Math.min(stats.min, el.scrollTop);
      stats.max = Math.max(stats.max, el.scrollTop);
      stats.frames += 1;
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  })()`);
}

async function stopScroll(session) {
  return session.eval(`(() => {
    window.__benchScrollStop = true;
    return window.__benchScrollStats ?? null;
  })()`);
}

async function main() {
  const state = await api("/api/state");
  if (!state.connected) throw new Error("注入器未连接 Codex");
  const theme = pickVideoTheme(state);
  if (!theme) throw new Error("需要至少一个动态主题");
  const original = {
    theme: state.active?.theme,
    motion: state.active?.motion,
    panelAlpha: state.active?.panelAlpha,
    enabled: Boolean(state.enabled),
  };

  const panelWasRunning = await closePanel();
  await activateCodex();
  await sleep(800);

  const target = await findCodexTarget();
  if (!target) throw new Error("没有找到 Codex 页面");
  const session = await CdpSession.connect(target.webSocketDebuggerUrl);

  const scroller = await session.eval(`(() => {
    const el = [...document.querySelectorAll('*')].find((node) => {
      const style = getComputedStyle(node);
      return /(auto|scroll)/.test(style.overflowY)
        && node.scrollHeight > node.clientHeight + 100
        && node.clientHeight > 400;
    }) || document.scrollingElement;
    window.__benchScroller = el;
    return { top: el.scrollTop, height: el.scrollHeight, client: el.clientHeight, focused: document.hasFocus() };
  })()`);
  const baseTop = Math.max(0, scroller.top - 600);
  console.log(`滚动容器 ${scroller.top}/${scroller.height - scroller.client}，基准位置 ${baseTop}，焦点 ${scroller.focused}`);

  const conditions = [
    { id: "none-idle", label: "无皮肤 静止", skin: false, scroll: false },
    { id: "none-scroll", label: "无皮肤 滚动", skin: false, scroll: true },
    { id: "static-idle", label: "静态皮肤 静止", skin: true, scroll: false },
    { id: "static-scroll", label: "静态皮肤 滚动", skin: true, scroll: true },
    { id: "none-scroll-2", label: "无皮肤 滚动 复测", skin: false, scroll: true },
    { id: "static-scroll-2", label: "静态皮肤 滚动 复测", skin: true, scroll: true },
  ];

  const results = [];
  try {
    for (const condition of conditions) {
      if (condition.skin) {
        await api("/api/apply", { theme: theme.id, motion: "off" });
      } else {
        await api("/api/restore", {});
      }
      await session.eval(`(() => {
        const el = [...document.querySelectorAll('*')].find((node) => {
          const style = getComputedStyle(node);
          return /(auto|scroll)/.test(style.overflowY)
            && node.scrollHeight > node.clientHeight + 100
            && node.clientHeight > 400;
        }) || document.scrollingElement;
        window.__benchScroller = el;
        el.scrollTop = ${baseTop};
      })()`);
      await sleep(SETTLE);

      const pids = await discoverPids();
      const all = [
        ...pids.renderer,
        ...pids.gpu,
        ...pids.main,
        ...pids.windowServer,
        ...pids.vt,
        ...pids.injector,
      ];
      const before = await session.eval(
        `(() => window.__benchScroller ? Math.round(window.__benchScroller.scrollTop) : null)()`,
      );
      const startedAt = performance.now();
      const start = await readCpuTimes(all);
      const powerPromise = macmonSamples(SECONDS);
      if (condition.scroll) await startScroll(session, baseTop);
      await sleep(SECONDS * 1000);
      const scrollStats = condition.scroll ? await stopScroll(session) : null;
      const end = await readCpuTimes(all);
      const elapsed = (performance.now() - startedAt) / 1000;
      const samples = await powerPromise;
      const after = await session.eval(
        `(() => window.__benchScroller ? Math.round(window.__benchScroller.scrollTop) : null)()`,
      );
      const percent = (group) => {
        const seconds = sumCpu(end, group) - sumCpu(start, group);
        return Number((seconds / elapsed * 100).toFixed(1));
      };
      results.push({
        ...condition,
        seconds: Number(elapsed.toFixed(1)),
        scrollStats,
        scrollTop: { before, after },
        cpuPercent: {
          codex: Number((percent(pids.renderer) + percent(pids.gpu) + percent(pids.main)).toFixed(1)),
          renderer: percent(pids.renderer),
          gpu: percent(pids.gpu),
          windowServer: percent(pids.windowServer),
          vt: percent(pids.vt),
        },
        power: {
          dcIn: average(samples, "dc_in_power"),
          system: average(samples, "sys_power"),
          chip: average(samples, "chip_power"),
          cpu: average(samples, "cpu_power"),
          gpu: average(samples, "gpu_power"),
        },
      });
      const result = results[results.length - 1];
      console.log(
        `  ${condition.label.padEnd(12, " ")} ${fmt(result.power.dcIn, 2, "W")} / Codex ${fmt(result.cpuPercent.codex, 1, "%")} / ` +
          `WS ${fmt(result.cpuPercent.windowServer, 1, "%")} / scroll ${before}→${after} / ` +
          `${scrollStats ? `${Math.round(scrollStats.min)}–${Math.round(scrollStats.max)} (${scrollStats.frames}f)` : "idle"}`,
      );
    }
  } finally {
    session.close();
    try {
      if (original.enabled && original.theme) {
        await api("/api/apply", {
          theme: original.theme,
          motion: original.motion,
          panelAlpha: original.panelAlpha,
        });
      } else {
        await api("/api/restore", {});
      }
    } catch {}
    if (panelWasRunning) await openPanel();
  }

  const pick = (id) => results.filter((item) => item.id === id);
  const noneIdle = pick("none-idle")[0];
  const noneScroll = mean([...pick("none-scroll"), ...pick("none-scroll-2")], (item) => item.power.dcIn);
  const staticIdle = pick("static-idle")[0];
  const staticScroll = mean([...pick("static-scroll"), ...pick("static-scroll-2")], (item) => item.power.dcIn);
  const noneScrollCodex = mean([...pick("none-scroll"), ...pick("none-scroll-2")], (item) => item.cpuPercent.codex);
  const staticScrollCodex = mean([...pick("static-scroll"), ...pick("static-scroll-2")], (item) => item.cpuPercent.codex);

  console.log("");
  console.log("对照（整机输入功率）：");
  console.log(`  无皮肤：静止 ${fmt(noneIdle.power.dcIn, 2, "W")} → 滚动 ${fmt(noneScroll, 2, "W")}`);
  console.log(`  静态皮肤：静止 ${fmt(staticIdle.power.dcIn, 2, "W")} → 滚动 ${fmt(staticScroll, 2, "W")}`);
  console.log(`  滚动增量：无皮肤 ${fmt(noneScroll - noneIdle.power.dcIn, 2, "W")}，静态皮肤 ${fmt(staticScroll - staticIdle.power.dcIn, 2, "W")}`);
  console.log(`  透明层额外成本：${fmt(staticScroll - noneScroll, 2, "W")}`);
  console.log("对照（Codex CPU）：");
  console.log(`  滚动时无皮肤 ${fmt(noneScrollCodex, 1, "%")}，静态皮肤 ${fmt(staticScrollCodex, 1, "%")}`);

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const out = path.join(LOGS_DIR, `scroll-bench-${stamp}.json`);
  await fs.mkdir(LOGS_DIR, { recursive: true });
  await fs.writeFile(
    out,
    JSON.stringify(
      { createdAt: new Date().toISOString(), perPhaseSeconds: SECONDS, theme: theme.id, original, results },
      null,
      2,
    ),
  );
  console.log(`原始数据：${out}`);
}

main().catch((error) => {
  console.error(`\n测试失败：${error.message}`);
  process.exitCode = 1;
});
