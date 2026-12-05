#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import {
  LOGS_DIR,
  activateCodex,
  api,
  average,
  closePanel,
  discoverPids,
  fmt,
  macmonSamples,
  mean,
  openPanel,
  pickStaticTheme,
  pickVideoTheme,
  probe,
  readCpuTimes,
  sleep,
  sumCpu,
  sumPower,
  topPower,
} from "./lib.mjs";

const SECONDS = Number(process.env.BENCH_SECONDS ?? 25);
const SETTLE = Number(process.env.BENCH_SETTLE ?? 4) * 1000;
const ROUNDS = Number(process.env.BENCH_ROUNDS ?? 2);

async function measure(phase) {
  await phase.action();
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
  const before = await probe();
  const startedAt = performance.now();
  const start = await readCpuTimes(all);
  const powerPromise = macmonSamples(SECONDS);
  await sleep(SECONDS * 1000);
  const end = await readCpuTimes(all);
  const elapsed = (performance.now() - startedAt) / 1000;
  const samples = await powerPromise;
  const after = await probe();
  const top = await topPower();

  const percent = (group) => {
    const seconds = sumCpu(end, group) - sumCpu(start, group);
    return Number((seconds / elapsed * 100).toFixed(1));
  };
  const renderer = percent(pids.renderer);
  const gpu = percent(pids.gpu);
  const main = percent(pids.main);
  const windowServer = percent(pids.windowServer);
  const vt = percent(pids.vt);
  const injector = percent(pids.injector);

  const frameDelta =
    Number.isFinite(before?.video?.frames) && Number.isFinite(after?.video?.frames)
      ? after.video.frames - before.video.frames
      : null;

  return {
    id: phase.id,
    label: phase.label,
    seconds: Number(elapsed.toFixed(1)),
    cpuPercent: {
      renderer,
      gpu,
      main,
      windowServer,
      vt,
      injector,
      codex: Number((renderer + gpu + main).toFixed(1)),
      skin: Number((renderer + gpu + windowServer + vt).toFixed(1)),
    },
    power: {
      dcIn: average(samples, "dc_in_power"),
      system: average(samples, "sys_power"),
      chip: average(samples, "chip_power"),
      cpu: average(samples, "cpu_power"),
      gpu: average(samples, "gpu_power"),
      ram: average(samples, "ram_power"),
      cpuUsage: average(samples, "cpu_usage_pct"),
      gpuUsage: average(samples, "gpu_active_ratio"),
      cpuTemp: average(samples.map((s) => s.temp ?? {}), "cpu_temp_avg"),
      gpuTemp: average(samples.map((s) => s.temp ?? {}), "gpu_temp_avg"),
      samples: samples.length,
    },
    energyImpact: {
      renderer: sumPower(top, pids.renderer),
      gpu: sumPower(top, pids.gpu),
      windowServer: sumPower(top, pids.windowServer),
      vt: sumPower(top, pids.vt),
      total: top
        ? Number(
            (
              (sumPower(top, pids.renderer) ?? 0) +
              (sumPower(top, pids.gpu) ?? 0) +
              (sumPower(top, pids.windowServer) ?? 0) +
              (sumPower(top, pids.vt) ?? 0)
            ).toFixed(1),
          )
        : null,
    },
    video: after?.video
      ? {
          paused: after.video.paused,
          readyState: after.video.readyState,
          fps: frameDelta === null ? null : Number((frameDelta / elapsed).toFixed(1)),
          width: after.video.width,
          height: after.video.height,
          error: after.video.error,
        }
      : null,
    motion: after?.motion ?? null,
    hasNode: after?.hasNode ?? null,
    focused: after?.focused ?? null,
    visibility: after?.visibility ?? null,
  };
}

function printSummary(results) {
  const ids = ["none", "static", "video"];
  const rows = ids.map((id) => {
    const list = results.filter((item) => item.id === id);
    return {
      id,
      label: list[0]?.label ?? id,
      dc: mean(list, (item) => item.power.dcIn),
      chip: mean(list, (item) => item.power.chip),
      cpu: mean(list, (item) => item.power.cpu),
      gpu: mean(list, (item) => item.power.gpu),
      renderer: mean(list, (item) => item.cpuPercent.renderer),
      gpuProcess: mean(list, (item) => item.cpuPercent.gpu),
      windowServer: mean(list, (item) => item.cpuPercent.windowServer),
      vt: mean(list, (item) => item.cpuPercent.vt),
      codex: mean(list, (item) => item.cpuPercent.codex),
      impact: mean(list, (item) => item.energyImpact.total),
      fps: mean(list, (item) => item.video?.fps),
    };
  });
  const base = rows[0];
  console.log("");
  console.log("阶段      电源输入   SoC功耗   CPU     GPU     渲染%   GPU进程%  WindowServer%  解码%   EnergyImpact  FPS");
  for (const row of rows) {
    console.log(
      `${row.label.padEnd(9, " ")} ${fmt(row.dc, 2, " W").padStart(9)} ${fmt(row.chip, 2, " W").padStart(8)} ` +
        `${fmt(row.cpu, 2, " W").padStart(6)} ${fmt(row.gpu, 2, " W").padStart(6)} ` +
        `${fmt(row.renderer, 1, "%").padStart(7)} ${fmt(row.gpuProcess, 1, "%").padStart(9)} ` +
        `${fmt(row.windowServer, 1, "%").padStart(14)} ${fmt(row.vt, 1, "%").padStart(6)} ` +
        `${fmt(row.impact, 0).padStart(12)} ${fmt(row.fps, 0).padStart(5)}`,
    );
  }
  console.log("");
  for (const row of rows.slice(1)) {
    const delta = Number.isFinite(row.dc) && Number.isFinite(base.dc) ? row.dc - base.dc : null;
    console.log(`相对无皮肤 · ${row.label}: ${delta === null ? "n/a" : `${delta >= 0 ? "+" : ""}${delta.toFixed(2)} W`}`);
  }
  console.log("");
}

async function main() {
  const state = await api("/api/state");
  if (!state.connected) throw new Error("注入器未连接 Codex（请确认 Codex 带 9341 端口运行且注入器在 --watch）");
  const staticTheme = pickStaticTheme(state);
  const videoTheme = pickVideoTheme(state);
  if (!staticTheme || !videoTheme) throw new Error("需要至少一个静态主题和一个动态主题");

  const original = {
    theme: state.active?.theme,
    motion: state.active?.motion,
    panelAlpha: state.active?.panelAlpha,
    enabled: Boolean(state.enabled),
  };

  const selected = {
    static: staticTheme.id,
    video: videoTheme.id,
  };
  console.log(`主题：静态=${selected.static}  动态=${selected.video}`);
  console.log(`每阶段 ${SECONDS}s × ${ROUNDS} 轮，关闭面板预览干扰。`);

  const panelWasRunning = await closePanel();
  await activateCodex();
  await sleep(500);

  const phases = [
    { id: "none", label: "无皮肤", action: () => api("/api/restore", {}) },
    {
      id: "static",
      label: "静态皮肤",
      action: () => api("/api/apply", { theme: selected.static, motion: "off" }),
    },
    {
      id: "video",
      label: "动态皮肤",
      action: () => api("/api/apply", { theme: selected.video, motion: "video" }),
    },
  ];

  const results = [];
  try {
    for (let round = 1; round <= ROUNDS; round += 1) {
      console.log(`\n第 ${round}/${ROUNDS} 轮`);
      for (const phase of phases) {
        process.stdout.write(`  ${phase.label} … `);
        const result = await measure(phase);
        results.push(result);
        console.log(
          `${fmt(result.power.dcIn, 2, "W")} / SoC ${fmt(result.power.chip, 2, "W")} / Codex ${fmt(
            result.cpuPercent.codex,
            1,
            "%",
          )}${result.video?.fps ? ` / ${fmt(result.video.fps, 0, "fps")}` : ""}`,
        );
      }
    }
  } finally {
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

  printSummary(results);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const out = path.join(LOGS_DIR, `energy-bench-${stamp}.json`);
  await fs.mkdir(LOGS_DIR, { recursive: true });
  await fs.writeFile(
    out,
    JSON.stringify(
      {
        createdAt: new Date().toISOString(),
        host: "MacBook Air M3 (Mac15,12)",
        powerSource: "AC",
        perPhaseSeconds: SECONDS,
        rounds: ROUNDS,
        themes: selected,
        original,
        results,
      },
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
