/**
 * js/itr-dashboard.js
 * แสดงผล SSVEP Performance Monitoring & Real-time ITR (Modern Compact UI)
 * - ปรับเลย์เอาต์กระชับ ไม่มีพื้นที่ว่างขาวเกินจำเป็น
 * - เพิ่ม Gradient Chart, Heatmap Confusion Matrix และไอคอน KPI
 */

const ITRDashboard = (() => {
    function formatNum(val, digits = 2) {
        if (val === null || val === undefined || Number.isNaN(val)) return "—";
        return Number(val).toFixed(digits);
    }

    function ensureDashboardMounted() {
        const stage2Sec = document.getElementById("stage-2") || document.querySelectorAll(".stage-section")[1];
        if (stage2Sec && !document.getElementById("researcher-itr-panel-s2")) {
            const panel = document.createElement("section");
            panel.id = "researcher-itr-panel-s2";
            panel.className = "clinical-card p-4 mt-3 space-y-3.5";
            panel.innerHTML = buildPanelTemplate("s2", false);
            stage2Sec.appendChild(panel);
        }

        const stage3Sec = document.getElementById("stage-3") || document.querySelectorAll(".stage-section")[2];
        if (stage3Sec && !document.getElementById("researcher-itr-panel-s3")) {
            const panel3 = document.createElement("section");
            panel3.id = "researcher-itr-panel-s3";
            panel3.className = "clinical-card p-4 mt-4 space-y-3.5";
            panel3.innerHTML = buildPanelTemplate("s3", true);
            stage3Sec.appendChild(panel3);
        }

        mountStage2Tabs(stage2Sec);
    }

    function mountStage2Tabs(stage2Sec) {
        if (!stage2Sec || document.getElementById("stage2-monitor-tabs")) return;

        const tabBar = document.createElement("div");
        tabBar.id = "stage2-monitor-tabs";
        tabBar.className = "inline-flex items-center gap-1.5 p-1 mb-3 rounded-xl bg-slate-100/90 dark:bg-zinc-900 border border-slate-200/80 dark:border-zinc-800";
        tabBar.innerHTML = `
            <button type="button" id="tab-btn-s2-monitor" onclick="ITRDashboard.switchStage2Tab('monitor')"
                class="px-4 py-1.5 rounded-lg text-xs font-bold bg-[#087f8c] text-white shadow-sm transition-all cursor-pointer">
                Monitor (EEG &amp; Eye)
            </button>
            <button type="button" id="tab-btn-s2-itr" onclick="ITRDashboard.switchStage2Tab('itr')"
                class="px-4 py-1.5 rounded-lg text-xs font-bold text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-200 transition-all cursor-pointer">
                ITR &amp; Performance
            </button>
        `;

        stage2Sec.insertBefore(tabBar, stage2Sec.firstChild);
        switchStage2Tab("monitor");
    }

    function switchStage2Tab(tabName) {
        const stage2Sec = document.getElementById("stage-2") || document.querySelectorAll(".stage-section")[1];
        if (!stage2Sec) return;

        const itrPanel = document.getElementById("researcher-itr-panel-s2");
        const tabBar = document.getElementById("stage2-monitor-tabs");
        const btnMonitor = document.getElementById("tab-btn-s2-monitor");
        const btnItr = document.getElementById("tab-btn-s2-itr");

        const isItr = tabName === "itr";

        Array.from(stage2Sec.children).forEach(child => {
            if (child === tabBar) return;
            if (child === itrPanel) {
                child.classList.toggle("hidden", !isItr);
            } else {
                child.classList.toggle("hidden", isItr);
            }
        });

        if (btnMonitor && btnItr) {
            const activeCls = "px-4 py-1.5 rounded-lg text-xs font-bold bg-[#087f8c] text-white shadow-sm transition-all cursor-pointer";
            const idleCls = "px-4 py-1.5 rounded-lg text-xs font-bold text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-200 transition-all cursor-pointer";
            btnMonitor.className = isItr ? idleCls : activeCls;
            btnItr.className = isItr ? activeCls : idleCls;
        }

        if (isItr) {
            const logs = state.trialLogs || [];
            const N = typeof ITRCalculator !== "undefined" ? ITRCalculator.getSystemTargetCount() : 5;
            if (typeof ITRCalculator !== "undefined") {
                requestAnimationFrame(() => renderTimelineChart("s2", ITRCalculator.computeCumulativeTimeline(logs, N)));
            }
        }
    }

    function buildPanelTemplate(prefix, showExportButtons) {
        const exportHtml = showExportButtons ? `
            <div class="flex flex-wrap items-center gap-1.5">
                <button type="button" onclick="exportSeparatedITRCSV('trial')"
                    class="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200/90 transition-all cursor-pointer">
                    ↓ trial_log.csv
                </button>
                <button type="button" onclick="exportSeparatedITRCSV('target')"
                    class="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200/90 transition-all cursor-pointer">
                    ↓ target_summary.csv
                </button>
                <button type="button" onclick="exportSeparatedITRCSV('block')"
                    class="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200/90 transition-all cursor-pointer">
                    ↓ block_summary.csv
                </button>
                <button type="button" onclick="exportSeparatedITRCSV('condition')"
                    class="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-[#087f8c] hover:bg-[#076875] text-white shadow-sm transition-all cursor-pointer">
                    ↓ condition_summary.csv
                </button>
            </div>
        ` : "";

        return `
            <!-- Header -->
            <div class="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-200/80 dark:border-zinc-800">
                <div class="flex items-center gap-2.5">
                    <div class="w-8 h-8 rounded-lg bg-[#087f8c]/10 text-[#087f8c] flex items-center justify-center shrink-0">
                        <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M3 12h4l3-8 4 16 3-8h4"/>
                        </svg>
                    </div>
                    <div>
                        <h3 class="text-base font-extrabold text-[#14283f] dark:text-zinc-100 leading-tight">
                            SSVEP Performance &amp; Real-time ITR
                        </h3>
                        <p id="itr-subtitle-${prefix}" class="text-[11px] text-slate-500 dark:text-zinc-400">
                            ยังไม่มีข้อมูลการทดลอง • คำนวณ Trial-based และ Stimulation-based ITR แบบสะสม
                        </p>
                    </div>
                </div>
                ${exportHtml}
            </div>

            <!-- KPI Cards (Compact + Accent Top Border) -->
            <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div class="rounded-xl border border-slate-200/90 dark:border-zinc-800 border-t-[3px] border-t-slate-700 bg-white dark:bg-zinc-900/70 p-3 shadow-xs flex flex-col justify-between">
                    <div class="flex items-center justify-between">
                        <span class="text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-zinc-400">Overall Accuracy</span>
                        <span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300">%</span>
                    </div>
                    <div id="itr-kpi-acc-${prefix}" class="text-2xl font-extrabold font-mono text-[#14283f] dark:text-white mt-1 leading-none">—</div>
                    <div id="itr-kpi-counts-${prefix}" class="text-[11px] font-mono text-slate-500 dark:text-zinc-400 mt-1.5 truncate">0 / 0 correct</div>
                </div>

                <div class="rounded-xl border border-sky-200/80 dark:border-sky-900/60 border-t-[3px] border-t-sky-500 bg-sky-50/40 dark:bg-sky-950/20 p-3 shadow-xs flex flex-col justify-between">
                    <div class="flex items-center justify-between">
                        <span class="text-[11px] font-bold uppercase tracking-wide text-sky-800 dark:text-sky-300">Trial-based ITR</span>
                        <span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-sky-100/80 dark:bg-sky-900/60 text-sky-700 dark:text-sky-300">รวมพัก</span>
                    </div>
                    <div id="itr-kpi-trial-itr-${prefix}" class="text-2xl font-extrabold font-mono text-sky-700 dark:text-sky-400 mt-1 leading-none">—</div>
                    <div class="text-[11px] font-mono text-sky-700/70 dark:text-sky-300/70 mt-1.5">bits/min • Cumulative</div>
                </div>

                <div class="rounded-xl border border-teal-200/80 dark:border-teal-900/60 border-t-[3px] border-t-[#087f8c] bg-teal-50/40 dark:bg-teal-950/20 p-3 shadow-xs flex flex-col justify-between">
                    <div class="flex items-center justify-between">
                        <span class="text-[11px] font-bold uppercase tracking-wide text-teal-800 dark:text-teal-300">Stim-based ITR</span>
                        <span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-teal-100/80 dark:bg-teal-900/60 text-[#087f8c] dark:text-teal-300">ช่วงกระตุ้น</span>
                    </div>
                    <div id="itr-kpi-stim-itr-${prefix}" class="text-2xl font-extrabold font-mono text-[#087f8c] dark:text-teal-400 mt-1 leading-none">—</div>
                    <div class="text-[11px] font-mono text-teal-700/70 dark:text-teal-300/70 mt-1.5">bits/min • Cumulative</div>
                </div>

                <div class="rounded-xl border border-slate-200/90 dark:border-zinc-800 border-t-[3px] border-t-indigo-500 bg-white dark:bg-zinc-900/70 p-3 shadow-xs flex flex-col justify-between">
                    <div class="flex items-center justify-between">
                        <span class="text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-zinc-400">Avg. Time</span>
                        <span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-300">sec</span>
                    </div>
                    <div id="itr-kpi-time-${prefix}" class="text-2xl font-extrabold font-mono text-[#14283f] dark:text-white mt-1 leading-none">—</div>
                    <div id="itr-kpi-stim-time-${prefix}" class="text-[11px] font-mono text-slate-500 dark:text-zinc-400 mt-1.5 truncate">Trial • Stim: — s</div>
                </div>
            </div>

            <!-- Row 2: 5/7 Balanced Grid (Target Bars + Timeline Chart) -->
            <div class="grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch">
                <div class="lg:col-span-5 rounded-xl border border-slate-200/80 dark:border-zinc-800 p-3.5 bg-white dark:bg-zinc-900/70 flex flex-col">
                    <div class="flex items-center justify-between mb-2">
                        <h4 class="text-xs font-extrabold uppercase tracking-wide text-[#14283f] dark:text-zinc-200">Target-specific Performance</h4>
                        <span class="text-[10px] text-slate-400">*Est. score</span>
                    </div>
                    <div id="itr-target-bars-${prefix}" class="space-y-2 flex-1 flex flex-col justify-center"></div>
                </div>

                <div class="lg:col-span-7 rounded-xl border border-slate-200/80 dark:border-zinc-800 p-3.5 bg-white dark:bg-zinc-900/70 flex flex-col">
                    <div class="flex items-center justify-between mb-1.5">
                        <h4 class="text-xs font-extrabold uppercase tracking-wide text-[#14283f] dark:text-zinc-200">ITR over Time (Cumulative)</h4>
                        <div class="flex items-center gap-3 text-[11px] font-mono">
                            <span class="inline-flex items-center gap-1.5 text-sky-600 dark:text-sky-400 font-bold">
                                <span class="w-2.5 h-2.5 rounded-full bg-sky-500 inline-block"></span>Trial ITR
                            </span>
                            <span class="inline-flex items-center gap-1.5 text-[#087f8c] dark:text-teal-400 font-bold">
                                <span class="w-2.5 h-2.5 rounded-full bg-[#0d9488] inline-block"></span>Stim ITR
                            </span>
                        </div>
                    </div>
                    <div class="flex-1 min-h-[185px] relative">
                        <canvas id="itr-timeline-canvas-${prefix}" class="w-full h-[185px] block"></canvas>
                    </div>
                </div>
            </div>

            <!-- Row 3: 7/5 Balanced Grid (Confusion Matrix + Feedback Compare) -->
            <div class="grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch">
                <div class="lg:col-span-7 rounded-xl border border-slate-200/80 dark:border-zinc-800 p-3.5 bg-white dark:bg-zinc-900/70 overflow-x-auto flex flex-col">
                    <div class="flex items-center justify-between mb-2">
                        <h4 class="text-xs font-extrabold uppercase tracking-wide text-[#14283f] dark:text-zinc-200">Confusion Matrix</h4>
                        <span class="text-[10px] text-slate-400">Actual (Row) vs Predicted (Col)</span>
                    </div>
                    <div id="itr-confusion-matrix-${prefix}" class="flex-1 flex items-center"></div>
                </div>

                <div class="lg:col-span-5 rounded-xl border border-slate-200/80 dark:border-zinc-800 p-3.5 bg-white dark:bg-zinc-900/70 flex flex-col">
                    <div class="mb-2">
                        <h4 class="text-xs font-extrabold uppercase tracking-wide text-[#14283f] dark:text-zinc-200">Feedback Comparison</h4>
                        <p class="text-[11px] text-slate-500 dark:text-zinc-400">เปรียบเทียบค่า ITR ระหว่าง With / Without Feedback</p>
                    </div>
                    <div id="itr-feedback-compare-${prefix}" class="space-y-2.5 flex-1 flex flex-col justify-center"></div>
                </div>
            </div>
        `;
    }

    function updateAll() {
        ensureDashboardMounted();
        if (typeof ITRCalculator === "undefined") return;

        const logs = state.trialLogs || [];
        const checkpoints = state.fatigueCheckpointLogs || [];
        const N = ITRCalculator.getSystemTargetCount();

        const grouped = ITRCalculator.computeGroupedSummaries(logs, checkpoints, N);
        const overall = grouped.overallAll;
        const targetSummaries = ITRCalculator.computeTargetSummaries(logs, N);
        const timeline = ITRCalculator.computeCumulativeTimeline(logs, N);
        const cm = ITRCalculator.computeConfusionMatrix(logs);

        const fbText = state.subject?.receiveFeedback === false ? "Without Feedback" : "With Feedback";
        const totalTargetTrials = Number(document.getElementById("total-trials-input")?.value) || 60;
        const currentBlockTrials = (state.currentBlockLogs || []).length;

        ["s2", "s3"].forEach(prefix => {
            const subEl = document.getElementById(`itr-subtitle-${prefix}`);
            if (subEl) {
                subEl.textContent = logs.length > 0
                    ? `${state.subject?.id || "SUB"} • ${fbText} • สะสม ${logs.length} รอบ (ชุดปัจจุบัน ${currentBlockTrials}/${totalTargetTrials})`
                    : `ยังไม่มีข้อมูลการทดลอง • คำนวณ Trial-based และ Stimulation-based ITR แบบสะสม`;
            }

            const accEl = document.getElementById(`itr-kpi-acc-${prefix}`);
            const cntEl = document.getElementById(`itr-kpi-counts-${prefix}`);
            const tItrEl = document.getElementById(`itr-kpi-trial-itr-${prefix}`);
            const sItrEl = document.getElementById(`itr-kpi-stim-itr-${prefix}`);
            const timeEl = document.getElementById(`itr-kpi-time-${prefix}`);
            const sTimeEl = document.getElementById(`itr-kpi-stim-time-${prefix}`);

            if (accEl) accEl.textContent = overall.accuracyPct !== null ? `${overall.accuracyPct.toFixed(1)}%` : "—";
            if (cntEl) cntEl.textContent = `${overall.correctTrials}/${overall.totalTrials} correct (${overall.incorrectTrials} wrong)`;
            if (tItrEl) tItrEl.textContent = formatNum(overall.trialBasedITR, 2);
            if (sItrEl) sItrEl.textContent = formatNum(overall.stimBasedITR, 2);
            if (timeEl) timeEl.textContent = overall.avgTotalTrialTimeSec !== null ? `${formatNum(overall.avgTotalTrialTimeSec, 2)}s` : "—";
            if (sTimeEl) sTimeEl.textContent = `Trial Avg • Stim: ${formatNum(overall.avgStimTimeSec, 2)}s`;

            renderTargetBars(prefix, targetSummaries);
            renderTimelineChart(prefix, timeline);
            renderConfusionMatrix(prefix, cm);
            renderFeedbackComparison(prefix, grouped.withFeedback, grouped.withoutFeedback);
        });
    }

    function renderTargetBars(prefix, targetSummaries) {
        const container = document.getElementById(`itr-target-bars-${prefix}`);
        if (!container) return;

        container.innerHTML = targetSummaries.map(t => {
            const pct = t.accuracyPct !== null ? t.accuracyPct : 0;
            const pctLabel = t.accuracyPct !== null ? `${t.accuracyPct.toFixed(0)}%` : "—";
            const estScore = formatNum(t.estimatedTrialITRScore, 1);

            let barColor = "bg-slate-300";
            if (t.totalTrials > 0) {
                if (pct >= 80) barColor = "bg-gradient-to-r from-[#087f8c] to-teal-400";
                else if (pct >= 50) barColor = "bg-gradient-to-r from-sky-500 to-cyan-400";
                else barColor = "bg-gradient-to-r from-rose-500 to-amber-400";
            }

            return `
                <div class="p-2 rounded-lg bg-slate-50/80 dark:bg-zinc-800/50 border border-slate-100 dark:border-zinc-800">
                    <div class="flex items-center justify-between text-[11px] mb-1">
                        <span class="font-bold text-slate-700 dark:text-zinc-200">${t.fundamentalFreq} <span class="font-normal text-slate-500">(${t.targetLabelTh})</span></span>
                        <span class="font-mono text-slate-600 dark:text-zinc-300">
                            ${t.correctTrials}/${t.totalTrials} • <strong class="text-slate-900 dark:text-white">${pctLabel}</strong>
                            <span class="text-[10px] text-[#087f8c] dark:text-teal-400 ml-1">(${estScore} b/m)</span>
                        </span>
                    </div>
                    <div class="w-full h-2 rounded-full bg-slate-200/80 dark:bg-zinc-700 overflow-hidden">
                        <div class="h-full rounded-full ${barColor} transition-all duration-300" style="width: ${pct}%"></div>
                    </div>
                </div>
            `;
        }).join("");
    }

    function renderTimelineChart(prefix, timeline) {
        const canvas = document.getElementById(`itr-timeline-canvas-${prefix}`);
        if (!canvas) return;

        const dpr = window.devicePixelRatio || 1;
        const rect = canvas.getBoundingClientRect();
        const width = Math.max(300, rect.width || 480);
        const height = 185;

        canvas.width = width * dpr;
        canvas.height = height * dpr;
        const ctx = canvas.getContext("2d");
        ctx.scale(dpr, dpr);

        const isDark = document.documentElement.classList.contains("dark");
        const textColor = isDark ? "#94a3b8" : "#64748b";
        const gridColor = isDark ? "#27272a" : "#e2e8f0";

        ctx.clearRect(0, 0, width, height);

        if (!timeline || timeline.length === 0) {
            ctx.fillStyle = isDark ? "rgba(255,255,255,0.03)" : "#f8fafc";
            ctx.beginPath();
            ctx.roundRect(0, 0, width, height, 10);
            ctx.fill();

            ctx.fillStyle = textColor;
            ctx.font = "12px 'Noto Sans Thai', sans-serif";
            ctx.textAlign = "center";
            ctx.fillText("รอข้อมูลการทดลองเพื่อแสดงกราฟแนวโน้ม ITR", width / 2, height / 2 + 4);
            return;
        }

        const pad = { top: 14, right: 14, bottom: 24, left: 44 };
        const plotW = width - pad.left - pad.right;
        const plotH = height - pad.top - pad.bottom;

        const allVals = timeline.flatMap(d => [d.trialBasedITR || 0, d.stimBasedITR || 0]);
        const maxVal = Math.max(10, Math.ceil(Math.max(...allVals) * 1.15));

        ctx.strokeStyle = gridColor;
        ctx.lineWidth = 1;
        ctx.font = "10px 'JetBrains Mono', monospace";
        ctx.fillStyle = textColor;
        ctx.textAlign = "right";

        for (let i = 0; i <= 4; i++) {
            const val = (maxVal / 4) * i;
            const y = pad.top + plotH - (plotH * (i / 4));
            ctx.beginPath();
            ctx.setLineDash([3, 3]);
            ctx.moveTo(pad.left, y);
            ctx.lineTo(width - pad.right, y);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillText(`${val.toFixed(0)}`, pad.left - 8, y + 3);
        }

        const getCoords = (key) => timeline.map((pt, idx) => {
            const x = timeline.length === 1
                ? pad.left + plotW / 2
                : pad.left + (idx / (timeline.length - 1)) * plotW;
            const v = pt[key] || 0;
            const y = pad.top + plotH - (v / maxVal) * plotH;
            return { x, y };
        });

        const drawSeries = (key, color, fillTop, fillBottom) => {
            const pts = getCoords(key);
            if (pts.length === 0) return;

            // Area fill
            if (pts.length > 1) {
                const grad = ctx.createLinearGradient(0, pad.top, 0, pad.top + plotH);
                grad.addColorStop(0, fillTop);
                grad.addColorStop(1, fillBottom);
                ctx.fillStyle = grad;
                ctx.beginPath();
                ctx.moveTo(pts[0].x, pad.top + plotH);
                pts.forEach(p => ctx.lineTo(p.x, p.y));
                ctx.lineTo(pts[pts.length - 1].x, pad.top + plotH);
                ctx.closePath();
                ctx.fill();
            }

            // Line
            ctx.strokeStyle = color;
            ctx.lineWidth = 2.2;
            ctx.lineJoin = "round";
            ctx.beginPath();
            pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
            ctx.stroke();

            // Dots
            pts.forEach(p => {
                ctx.fillStyle = isDark ? "#18181b" : "#ffffff";
                ctx.strokeStyle = color;
                ctx.lineWidth = 2;
                ctx.beginPath();
                ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
                ctx.fill();
                ctx.stroke();
            });
        };

        drawSeries("stimBasedITR", "#0d9488", "rgba(13, 148, 136, 0.22)", "rgba(13, 148, 136, 0.0)");
        drawSeries("trialBasedITR", "#0284c7", "rgba(2, 132, 199, 0.18)", "rgba(2, 132, 199, 0.0)");

        ctx.fillStyle = textColor;
        ctx.textAlign = "center";
        const step = Math.max(1, Math.ceil(timeline.length / 7));
        timeline.forEach((pt, idx) => {
            if (idx % step === 0 || idx === timeline.length - 1) {
                const x = timeline.length === 1
                    ? pad.left + plotW / 2
                    : pad.left + (idx / (timeline.length - 1)) * plotW;
                ctx.fillText(`T${pt.stepIndex}`, x, height - 7);
            }
        });
    }

    function renderConfusionMatrix(prefix, cm) {
        const container = document.getElementById(`itr-confusion-matrix-${prefix}`);
        if (!container) return;

        const targets = cm.targets || [];
        const headers = [...targets.map(t => `${t.single} Hz`), "No Sig"];
        const keys = [...targets.map(t => t.pos), "no_signal"];

        let maxCount = 1;
        cm.positions.forEach(actPos => {
            keys.forEach(predKey => {
                const c = cm.matrix[actPos]?.[predKey] || 0;
                if (c > maxCount) maxCount = c;
            });
        });

        const rowsHtml = cm.positions.map((actPos, rIdx) => {
            const cells = keys.map((predKey, cIdx) => {
                const count = cm.matrix[actPos]?.[predKey] || 0;
                const isDiag = rIdx === cIdx;
                const intensity = count / maxCount;

                let style = "";
                let textCls = "text-slate-300 dark:text-zinc-600";
                if (count > 0) {
                    if (isDiag) {
                        const alpha = 0.15 + intensity * 0.45;
                        style = `background-color: rgba(16, 185, 129, ${alpha.toFixed(2)});`;
                        textCls = "text-emerald-900 dark:text-emerald-200 font-extrabold";
                    } else {
                        const alpha = 0.12 + intensity * 0.40;
                        style = `background-color: rgba(244, 63, 94, ${alpha.toFixed(2)});`;
                        textCls = "text-rose-900 dark:text-rose-200 font-bold";
                    }
                }
                return `<td style="${style}" class="py-1.5 px-2 text-center font-mono text-xs border border-slate-200/70 dark:border-zinc-800 ${textCls}">${count}</td>`;
            }).join("");

            return `
                <tr>
                    <th class="py-1.5 px-2 text-left font-mono text-[11px] font-bold bg-slate-50 dark:bg-zinc-800/70 border border-slate-200/70 dark:border-zinc-800 whitespace-nowrap">${headers[rIdx]}</th>
                    ${cells}
                </tr>
            `;
        }).join("");

        container.innerHTML = `
            <table class="w-full border-collapse text-xs rounded-lg overflow-hidden">
                <thead>
                    <tr>
                        <th class="py-1.5 px-2 text-left text-[10px] font-bold text-slate-500 bg-slate-50 dark:bg-zinc-800/70 border border-slate-200/70 dark:border-zinc-800">Act \\ Pred</th>
                        ${headers.map(h => `<th class="py-1.5 px-1.5 text-center font-mono text-[10px] font-bold text-slate-600 dark:text-zinc-300 bg-slate-50 dark:bg-zinc-800/70 border border-slate-200/70 dark:border-zinc-800 whitespace-nowrap">${h}</th>`).join("")}
                    </tr>
                </thead>
                <tbody>${rowsHtml}</tbody>
            </table>
        `;
    }

    function renderFeedbackComparison(prefix, withFb, withoutFb) {
        const container = document.getElementById(`itr-feedback-compare-${prefix}`);
        if (!container) return;

        const isActiveWithFb = state.subject?.receiveFeedback !== false;
        const maxItr = Math.max(20, withFb.stimBasedITR || 0, withoutFb.stimBasedITR || 0);

        const renderRow = (title, m, barColor, isCurrentMode) => {
            const tItr = formatNum(m.trialBasedITR, 2);
            const sItr = formatNum(m.stimBasedITR, 2);
            const acc = m.accuracyPct !== null ? `${m.accuracyPct.toFixed(1)}%` : "—";
            const pctWidth = m.stimBasedITR ? Math.min(100, (m.stimBasedITR / maxItr) * 100) : 0;
            const activeBadge = isCurrentMode
                ? `<span class="ml-1.5 px-1.5 py-0.5 rounded text-[9px] font-bold bg-[#087f8c]/10 text-[#087f8c] border border-[#087f8c]/20">ใช้งานอยู่</span>`
                : "";

            return `
                <div class="p-3 rounded-xl border ${isCurrentMode ? "border-[#087f8c]/40 bg-teal-50/30 dark:bg-teal-950/20" : "border-slate-200/80 dark:border-zinc-800 bg-slate-50/60 dark:bg-zinc-800/40"} space-y-2">
                    <div class="flex items-center justify-between text-xs">
                        <span class="font-bold text-slate-800 dark:text-zinc-200">${title} <span class="font-normal text-slate-500">(${m.totalTrials})</span>${activeBadge}</span>
                        <span class="font-mono text-slate-600 dark:text-zinc-300">Acc: <strong class="text-slate-900 dark:text-white">${acc}</strong></span>
                    </div>
                    <div class="h-2 rounded-full bg-slate-200/80 dark:bg-zinc-700 overflow-hidden">
                        <div class="h-full rounded-full ${barColor} transition-all duration-300" style="width: ${pctWidth}%"></div>
                    </div>
                    <div class="flex items-center justify-between text-[11px] font-mono text-slate-500 dark:text-zinc-400">
                        <span>Trial: <strong class="text-sky-700 dark:text-sky-400">${tItr} b/m</strong></span>
                        <span>Stim: <strong class="text-[#087f8c] dark:text-teal-400">${sItr} b/m</strong></span>
                    </div>
                </div>
            `;
        };

        container.innerHTML =
            renderRow("With Feedback", withFb, "bg-gradient-to-r from-[#087f8c] to-teal-400", isActiveWithFb) +
            renderRow("Without Feedback", withoutFb, "bg-gradient-to-r from-indigo-500 to-sky-400", !isActiveWithFb);
    }

    return {
        ensureDashboardMounted,
        switchStage2Tab,
        updateAll
    };
})();