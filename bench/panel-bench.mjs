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
  panelRunning,
  pickVideoTheme,
  readCpuTimes,
  sleep,
  sumCpu,
} from "./lib.mjs";

const SECONDS = Number(process.env.BENCH_SECONDS ?? 25);
const SETTLE = Number(process.env.BENCH_SETTLE ?? 6) * 1000;
const ROUNDS = Number(process.env.BENCH_ROUNDS ?? 2);

async function measure(phase) {
  await phase.action();
  await sleep(SETTLE);
  if (!(await panelRunning()) && phase.id === "open") {
    throw new Error("面板没有启动成功");
  }

  const pids = await discoverPids();
  const all = [
    ...pids.renderer,
    ...pids.gpu,
    ...pids.main,
    ...pids.windowServer,
    ...pids.vt,
    ...pids.panel,
    ...pids.webkit,
    ...pids.injector,
  ];
  const startedAt = performance.now();
  const start = await readCpuTimes(all);
  const powerPromise = macmonSamples(SECONDS);
  await sleep(SECONDS * 1000);
  const end = await readCpuTimes(all);
  const elapsed = (performance.now() - startedAt) / 1000;
  const samples = await powerPromise;

  const percent = (group) => {
    const seconds = sumCpu(end, group) - sumCpu(start, group);
    return Number((seconds / elapsed * 100).toFixed(1));
  };

  return {
    id: phase.id,
    label: phase.label,
    seconds: Number(elapsed.toFixed(1)),
    cpuPercent: {
      codex: Number((percent(pids.renderer) + percent(pids.gpu) + percent(pids.main)).toFixed(1)),
      windowServer: percent(pids.windowServer),
      vt: percent(pids.vt),
      panel: percent(pids.panel),
      webkit: percent(pids.webkit),
    },
    webkitProcesses: pids.webkit.length,
    power: {
      dcIn: average(samples, "dc_in_power"),
      system: average(samples, "sys_power"),
      chip: average(samples, "chip_power"),
      samples: samples.length,
    },
  };
}

async function main() {
  const state = await api("/api/state");
  if (!state.connected) throw new Error("注入器未连接 Codex");
  const videoTheme = pickVideoTheme(state);
  if (!videoTheme) throw new Error("需要至少一个动态主题");

  const original = {
    theme: state.active?.theme,
    motion: state.active?.motion,
    panelAlpha: state.active?.panelAlpha,
    enabled: Boolean(state.enabled),
  };
  const panelWasRunning = await panelRunning();
  console.log(`主题 ${videoTheme.id} 固定为静态，面板打开时会播放舞台预览。`);
  console.log(`每阶段 ${SECONDS}s × ${ROUNDS} 轮。`);

  await api("/api/apply", { theme: videoTheme.id, motion: "off" });
  await activateCodex();

  const phases = [
    { id: "closed", label: "面板关闭", action: closePanel },
    { id: "open", label: "面板打开", action: openPanel },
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
          `${fmt(result.power.dcIn, 2, "W")} / 面板 ${fmt(result.cpuPercent.panel, 1, "%")} / WebKit ${fmt(
            result.cpuPercent.webkit,
            1,
            "%",
          )}`,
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

  const closed = results.filter((item) => item.id === "closed");
  const open = results.filter((item) => item.id === "open");
  const closedDc = mean(closed, (item) => item.power.dcIn);
  const openDc = mean(open, (item) => item.power.dcIn);
  const closedChip = mean(closed, (item) => item.power.chip);
  const openChip = mean(open, (item) => item.power.chip);

  console.log("");
  console.log("阶段        整机输入   SoC功耗   Codex%  WindowServer%  面板App%  WebKit%  WebKit进程");
  for (const item of [closed, open]) {
    const row = item[0];
    console.log(
      `${row.label.padEnd(9, " ")} ${fmt(mean(item, (x) => x.power.dcIn), 2, " W").padStart(9)} ` +
        `${fmt(mean(item, (x) => x.power.chip), 2, " W").padStart(8)} ` +
        `${fmt(mean(item, (x) => x.cpuPercent.codex), 1, "%").padStart(7)} ` +
        `${fmt(mean(item, (x) => x.cpuPercent.windowServer), 1, "%").padStart(13)} ` +
        `${fmt(mean(item, (x) => x.cpuPercent.panel), 1, "%").padStart(8)} ` +
        `${fmt(mean(item, (x) => x.cpuPercent.webkit), 1, "%").padStart(7)} ` +
        `${fmt(mean(item, (x) => x.webkitProcesses), 0).padStart(10)}`,
    );
  }
  console.log("");
  console.log(
    `面板自身增量：App ${fmt(mean(open, (x) => x.cpuPercent.panel) - mean(closed, (x) => x.cpuPercent.panel), 1, "%")} CPU，` +
      `WebKit ${fmt(mean(open, (x) => x.cpuPercent.webkit) - mean(closed, (x) => x.cpuPercent.webkit), 1, "%")} CPU`,
  );
  console.log(
    `整机差值 ${openDc - closedDc >= 0 ? "+" : ""}${(openDc - closedDc).toFixed(2)} W / SoC ` +
      `${openChip - closedChip >= 0 ? "+" : ""}${(openChip - closedChip).toFixed(2)} W；` +
      "面板到前台会让 Codex 失焦降频，整机差值不能直接当作面板成本。",
  );

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const out = path.join(LOGS_DIR, `panel-bench-${stamp}.json`);
  await fs.mkdir(LOGS_DIR, { recursive: true });
  await fs.writeFile(
    out,
    JSON.stringify(
      {
        createdAt: new Date().toISOString(),
        perPhaseSeconds: SECONDS,
        rounds: ROUNDS,
        theme: videoTheme.id,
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
