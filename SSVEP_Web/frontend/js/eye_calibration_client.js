/**
 * Individual Eye Calibration Client (Fixed-Size Horizontal Card UI - Auto Light/Dark Theme)
 * - เลย์เอาต์แนวนอน โปร่งสมดุล (max-w-[960px]) ทุกสเตป
 * - 4 ขั้นตอนวัดค่า + 1 หน้าสรุปผล:
 *   1. Camera Check (5s) | 2. Open Eyes (10s) | 3. Closed Eyes (5s) | 4. Validation (10s) | 5. Summary
 * - กราฟ EAR แบบ Real-time พร้อมเส้น Threshold (เริ่มเก็บและแสดงหลังนับถอยหลังเตรียมตัวเสร็จในขั้นที่ 1)
 * - เมื่อ FAIL จะระบุสาเหตุชัดเจน และสามารถกดกลับไปทำเฉพาะข้อที่ไม่ผ่านได้ทันที
 * - บันทึกผลลง sessionStorage และมีปุ่ม Export เป็นไฟล์ eye_calibration.csv
 * - อัปเดตกล่องสถานะหน้าหลัก (updateEyeCalibrationDisplay) อัตโนมัติ
 */
const EyeCalibrationClient = {
    isOpen: false,
    currentStep: 1,        // 1..4 = ขั้นตอนวัดค่า, 5 = สรุปผล
    completedSteps: {},
    subMode: "IDLE",       // "IDLE" | "PREP" | "MEASURE"
    timerId: null,
    timeLeft: 0,
    valPhase: "OPEN",      // "OPEN" | "CLOSED"
    needsRecalibration: false,
    onCompleteCallback: null,
    isRetryingSingleStep: false, // โหมดกลับไปแก้เฉพาะข้อที่ไม่ผ่าน

    // ซูมกล้องใกล้บริเวณดวงตาในหน้า Calibration
    calZoomFactor: 2.3,
    smoothX: 0.5,
    smoothY: 0.45,

    // เก็บประวัติสำหรับวาดกราฟ EAR Real-time
    graphStarted: false,
    earHistory: [],
    maxHistoryLen: 90,

    // แคช DOM และสถานะเพื่อลดอาการดีเลย์
    _dom: {},
    _lastFaceState: null,
    _lastWarnMsg: null,

    wrongStateFrames: 0,
    lastOpenMedianL: 0.30,
    lastOpenMedianR: 0.30,

    samples: {
        align: [],
        open: [],
        closed: [],
        valOpen: [],
        valClosed: []
    },
    result: null,

    STEP_META: {
        1: {
            short: "จัดตำแหน่ง",
            title: "1. ตรวจสอบกล้องและตำแหน่ง",
            subtitle: "(Camera Check)",
            desc: "มองตรงไปที่กล้อง ปรับระยะห่างให้ใบหน้าและดวงตาทั้งสองข้างอยู่ในกรอบชัดเจน (5 วินาที)",
            measureSec: 5,
            btnLabel: "เริ่มขั้นที่ 1"
        },
        2: {
            short: "ลืมตา",
            title: "2. วัดค่าตาเปิด",
            subtitle: "(Open Eyes)",
            desc: "ลืมตาปกติและมองตรงไปที่กล้องค้างไว้ (10 วินาที)",
            measureSec: 10,
            btnLabel: "เริ่มขั้นที่ 2"
        },
        3: {
            short: "หลับตา",
            title: "3. วัดค่าตาปิด",
            subtitle: "(Closed Eyes)",
            desc: "หลับตาให้สนิทค้างไว้ (5 วินาที)",
            measureSec: 5,
            btnLabel: "เริ่มขั้นที่ 3"
        },
        4: {
            short: "ทดสอบ",
            title: "4. ทดสอบความแม่นยำ",
            subtitle: "(Validation)",
            desc: "ทดสอบลืมตา 5 วินาที และหลับตา 5 วินาทีตามคำแนะนำบนหน้าจอ",
            measureSec: 10,
            btnLabel: "เริ่มขั้นที่ 4"
        },
        5: {
            short: "สรุปผล"
        }
    },

    getCheckBadgeSVG(sizeClass = "w-7 h-7 rounded-[9px]", iconSize = 15, strokeWidth = 3.2) {
        const dark = this.isDarkMode();
        const badgeTheme = dark
            ? "bg-emerald-950/70 border border-emerald-700/60 text-emerald-400"
            : "bg-[#ecfdf5] border border-[#d1fae5] text-[#059669] shadow-[0_2px_8px_rgba(16,185,129,0.12)]";
        return `
            <span class="${sizeClass} ${badgeTheme} inline-flex items-center justify-center shrink-0">
                <svg width="${iconSize}" height="${iconSize}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round">
                    <polyline points="20 6 9 17 4 12"></polyline>
                </svg>
            </span>
        `;
    },

    isDarkMode() {
        return document.documentElement.classList.contains("dark") ||
            localStorage.getItem("ssvep_theme") === "dark";
    },

    getThemeClasses() {
        const dark = this.isDarkMode();
        if (dark) {
            return {
                backdrop: "bg-black/80",
                card: "bg-[#121214] text-zinc-100 border-zinc-800 shadow-[0_32px_80px_-20px_rgba(0,0,0,0.85)]",
                headerBorder: "border-zinc-800/80",
                headerTitle: "text-white",
                stepText: "text-zinc-300",
                closeBtn: "text-zinc-400 hover:text-white hover:bg-zinc-800",
                camPaneBg: "bg-[#090d11] border-zinc-800/80",
                camWrap: "bg-[#0d1d26] border-zinc-800",
                guideBorder: "border-teal-400/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.28)]",
                statusChip: "bg-zinc-950/85 border-zinc-700/70",
                title: "text-white",
                subtitle: "text-teal-400",
                desc: "text-zinc-300",
                statCard: "bg-zinc-900/90 border-zinc-800",
                statLabel: "text-zinc-400",
                statVal: "text-zinc-100",
                earCard: "bg-zinc-900/90 border-zinc-800",
                earLabel: "text-zinc-400",
                earVal: "text-white",
                footerBorder: "border-zinc-800/80",
                resetBtn: "bg-zinc-900 hover:bg-zinc-800 border-zinc-700 text-zinc-200",
                defaultBtn: "bg-zinc-800 hover:bg-zinc-700 border-zinc-600 text-zinc-100",
                primaryBtn: "bg-teal-500 hover:bg-teal-400 text-zinc-950 shadow-lg shadow-teal-500/20",
                stepDotIdle: "bg-zinc-800 text-zinc-400 border border-zinc-700",
                stepDotActive: "bg-teal-500 text-zinc-950",
                stepLabelIdle: "text-zinc-500",
                stepLabelActive: "text-white",
                stepLabelDone: "text-emerald-400",
                heroPass: "bg-emerald-950/45 border-emerald-700/60",
                heroPassLabel: "text-emerald-300",
                heroPassVal: "text-emerald-400",
                heroFail: "bg-rose-950/45 border-rose-700/60",
                heroFailLabel: "text-rose-300",
                heroFailVal: "text-rose-400",
                passBanner: "bg-emerald-950/60 border-emerald-700/70 text-emerald-300",
                failBanner: "bg-rose-950/60 border-rose-700/70 text-rose-300",
                saveBtn: "bg-emerald-500 hover:bg-emerald-400 text-zinc-950",
                fallbackBtn: "bg-zinc-700 hover:bg-zinc-600 text-white"
            };
        }
        return {
            backdrop: "bg-slate-900/55",
            card: "bg-white text-slate-900 border-slate-200 shadow-[0_28px_70px_-18px_rgba(15,23,42,0.28)]",
            headerBorder: "border-slate-200/80",
            headerTitle: "text-slate-900",
            stepText: "text-slate-600",
            closeBtn: "text-slate-500 hover:text-slate-900 hover:bg-slate-100",
            camPaneBg: "bg-slate-50/90 border-slate-200/80",
            camWrap: "bg-slate-900 border-slate-200",
            guideBorder: "border-teal-300/90 shadow-[0_0_0_9999px_rgba(15,23,42,0.22)]",
            statusChip: "bg-slate-900/85 border-white/15",
            title: "text-slate-900",
            subtitle: "text-[#087f8c]",
            desc: "text-slate-600",
            statCard: "bg-slate-50 border-slate-200",
            statLabel: "text-slate-500",
            statVal: "text-slate-800",
            earCard: "bg-white border-slate-200",
            earLabel: "text-slate-500",
            earVal: "text-[#0f172a]",
            footerBorder: "border-slate-200/80",
            resetBtn: "bg-white hover:bg-slate-50 border-slate-300 text-slate-700",
            defaultBtn: "bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-800",
            primaryBtn: "bg-[#087f8c] hover:bg-[#076875] text-white shadow-lg shadow-[#087f8c]/25",
            stepDotIdle: "bg-slate-100 text-slate-500 border border-slate-200",
            stepDotActive: "bg-slate-900 text-white",
            stepLabelIdle: "text-slate-400",
            stepLabelActive: "text-slate-900",
            stepLabelDone: "text-[#059669]",
            heroPass: "bg-[#f0fdf4] border-[#bbf7d0]",
            heroPassLabel: "text-[#166534]",
            heroPassVal: "text-[#059669]",
            heroFail: "bg-rose-50 border-rose-200",
            heroFailLabel: "text-rose-700",
            heroFailVal: "text-rose-600",
            passBanner: "bg-emerald-50 border-emerald-200 text-emerald-700",
            failBanner: "bg-rose-50 border-rose-200 text-rose-700",
            saveBtn: "bg-[#059669] hover:bg-[#047857] text-white",
            fallbackBtn: "bg-slate-800 hover:bg-slate-700 text-white"
        };
    },

    ensureHorizontalModalDOM() {
        let modal = document.getElementById("eye-calibration-modal");
        if (!modal) {
            modal = document.createElement("div");
            modal.id = "eye-calibration-modal";
            document.body.appendChild(modal);
        }

        const t = this.getThemeClasses();

        modal.className = `fixed inset-0 z-[100] ${t.backdrop} flex items-center justify-center p-4 transition-colors`;
        modal.innerHTML = `
            <!-- กรอบหลักแนวนอน ขยายกว้างขึ้นให้โปร่งสมดุล (max-w-[960px]) -->
            <div class="w-[92vw] max-w-[960px] max-h-[92vh] rounded-[24px] border overflow-hidden flex flex-col font-sans transition-colors ${t.card}">
                <!-- Header -->
                <div class="h-[58px] shrink-0 px-6 flex items-center justify-between border-b ${t.headerBorder}">
                    <div class="flex items-center gap-2.5">
                        <span class="w-2.5 h-2.5 rounded-full bg-[#087f8c] dark:bg-teal-400"></span>
                        <span class="text-base font-bold tracking-tight ${t.headerTitle}">Eye Calibration</span>
                    </div>
                    <div class="flex items-center gap-2.5">
                        <span id="cal-step-counter" class="text-xs font-mono font-bold px-3 py-1 rounded-full ${t.statCard} ${t.stepText} border">Step 1/5</span>
                        <button type="button" onclick="EyeCalibrationClient.closeModal()"
                            class="w-8 h-8 flex items-center justify-center rounded-lg text-sm font-bold transition-all cursor-pointer ${t.closeBtn}">✕</button>
                    </div>
                </div>

                <!-- Main Horizontal Split Body (ซ้าย 5 ส่วน / ขวา 7 ส่วน) -->
                <div class="flex-1 min-h-[500px] grid grid-cols-1 md:grid-cols-12 overflow-y-auto md:overflow-hidden">
                    <!-- Left Pane: Camera, Live EAR & Real-time EAR Graph -->
                    <div class="md:col-span-5 p-5 flex flex-col justify-between gap-4 border-b md:border-b-0 md:border-r ${t.camPaneBg}">
                        <div class="relative w-full aspect-[4/3] rounded-2xl overflow-hidden border ${t.camWrap}">
                            <canvas id="cal-modal-canvas" width="420" height="315" class="w-full h-full object-cover block"></canvas>

                            <div class="pointer-events-none absolute inset-x-[22%] inset-y-[12%] rounded-[40%] border-2 border-dashed ${t.guideBorder}"></div>

                            <div id="cal-state-warning"
                                class="hidden absolute top-2.5 left-1/2 -translate-x-1/2 px-3.5 py-1 rounded-full bg-rose-600/95 text-white text-xs font-bold shadow-lg whitespace-nowrap">
                                กรุณาทำตามคำแนะนำ
                            </div>

                            <div id="cal-face-status-text"
                                class="absolute bottom-2.5 left-2.5 flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11px] font-semibold ${t.statusChip}">
                                <span id="cal-face-dot" class="w-2 h-2 rounded-full bg-emerald-400"></span>
                                <span id="cal-face-label" class="text-emerald-300">Searching...</span>
                            </div>
                        </div>

                        <!-- Live EAR Cards -->
                        <div class="shrink-0 grid grid-cols-2 gap-3">
                            <div class="px-4 py-3 rounded-xl border ${t.earCard}">
                                <div class="text-xs font-semibold ${t.earLabel}">Left EAR</div>
                                <div id="cal-left-ear-val" class="font-mono text-xl font-bold tabular-nums leading-tight mt-0.5 ${t.earVal}">—</div>
                            </div>
                            <div class="px-4 py-3 rounded-xl border ${t.earCard}">
                                <div class="text-xs font-semibold ${t.earLabel}">Right EAR</div>
                                <div id="cal-right-ear-val" class="font-mono text-xl font-bold tabular-nums leading-tight mt-0.5 ${t.earVal}">—</div>
                            </div>
                        </div>

                        <!-- Real-time EAR Graph with Threshold Line -->
                        <div class="shrink-0 flex-1 flex flex-col justify-between rounded-xl border p-3.5 ${t.earCard}">
                            <div class="flex items-center justify-between text-xs font-semibold mb-2 ${t.earLabel}">
                                <span>EAR Real-time Graph</span>
                                <div class="flex items-center gap-2 font-mono text-[10px]">
                                    <span class="text-[#087f8c] dark:text-teal-400">● L</span>
                                    <span class="text-amber-500">● R</span>
                                    <span class="text-rose-500">-- Th</span>
                                </div>
                            </div>
                            <canvas id="cal-ear-graph" width="340" height="115" class="w-full h-[115px] rounded-md block"></canvas>
                        </div>
                    </div>

                    <!-- Right Pane: Stepper, Content, Footer -->
                    <div class="md:col-span-7 flex flex-col justify-between overflow-hidden">
                        <!-- Horizontal Stepper (คลิกเพื่อกลับไปทำข้อ 1..4 ได้) -->
                        <div id="cal-stepper" class="shrink-0 px-6 md:px-8 pt-5 pb-4 flex items-center justify-between gap-2 whitespace-nowrap border-b overflow-x-auto ${t.headerBorder}">
                            <div id="cal-step-item-1" onclick="EyeCalibrationClient.onStepperClick(1)" class="flex items-center gap-1.5 text-xs font-semibold cursor-pointer shrink-0"></div>
                            <div id="cal-step-item-2" onclick="EyeCalibrationClient.onStepperClick(2)" class="flex items-center gap-1.5 text-xs font-semibold cursor-pointer shrink-0"></div>
                            <div id="cal-step-item-3" onclick="EyeCalibrationClient.onStepperClick(3)" class="flex items-center gap-1.5 text-xs font-semibold cursor-pointer shrink-0"></div>
                            <div id="cal-step-item-4" onclick="EyeCalibrationClient.onStepperClick(4)" class="flex items-center gap-1.5 text-xs font-semibold cursor-pointer shrink-0"></div>
                            <div id="cal-step-item-5" class="flex items-center gap-1.5 text-xs font-semibold shrink-0"></div>
                        </div>

                        <!-- Center Dynamic Area -->
                        <div class="flex-1 min-h-0 px-6 md:px-8 py-6 flex flex-col justify-center overflow-hidden">
                            <!-- Active Step Panel (Steps 1..4) -->
                            <div id="cal-active-panel" class="flex flex-col items-center justify-center text-center space-y-3 h-full">
                                <div id="cal-step-big-icon" class="hidden"></div>
                                <h3 id="cal-phase-title" class="text-xl font-bold leading-snug tracking-tight ${t.title}">
                                    1. ตรวจสอบกล้องและตำแหน่ง
                                    <span class="block text-sm font-semibold mt-1 ${t.subtitle}">(Camera Check)</span>
                                </h3>
                                <p id="cal-phase-desc" class="text-sm font-medium leading-relaxed max-w-md mx-auto ${t.desc}">
                                    มองตรงไปที่กล้อง ปรับระยะห่างให้ใบหน้าและดวงตาทั้งสองข้างอยู่ในกรอบชัดเจน (5 วินาที)
                                </p>
                                <div id="cal-countdown-box" class="pt-2 hidden">
                                    <span id="cal-countdown" class="font-mono text-4xl font-extrabold tracking-tight tabular-nums ${t.title}">3 s</span>
                                </div>
                            </div>

                            <!-- Summary Panel (Step 5) -->
                            <div id="cal-summary-panel" class="hidden h-full flex flex-col justify-center gap-3">
                                <!-- Hero Card -->
                                <div id="cal-hero-card" class="px-4 py-3 rounded-2xl border flex items-center gap-3.5 ${t.heroPass}">
                                    <div id="cal-hero-icon"></div>
                                    <div class="min-w-0 flex-1">
                                        <div class="flex items-center justify-between gap-2">
                                            <div id="cal-hero-label" class="text-[11px] font-bold tracking-wide uppercase ${t.heroPassLabel}">
                                                Individual Threshold (L / R)
                                            </div>
                                            <span id="cal-status-pill" class="text-[10px] font-extrabold px-2 py-0.5 rounded-full"></span>
                                        </div>
                                        <div id="res-threshold" class="font-mono text-2xl font-extrabold tracking-tight tabular-nums leading-tight mt-0.5 ${t.heroPassVal}">
                                            — / —
                                        </div>
                                    </div>
                                </div>

                                <!-- Detailed Metrics Grid -->
                                <div class="grid grid-cols-2 gap-2.5">
                                    <div class="px-3.5 py-2.5 rounded-xl border ${t.statCard}">
                                        <div class="text-[11px] font-semibold ${t.statLabel}">Open EAR (L / R)</div>
                                        <div id="res-open-ear" class="font-mono text-sm font-bold mt-0.5 tabular-nums ${t.statVal}">—</div>
                                    </div>
                                    <div class="px-3.5 py-2.5 rounded-xl border ${t.statCard}">
                                        <div class="text-[11px] font-semibold ${t.statLabel}">Closed EAR (L / R)</div>
                                        <div id="res-closed-ear" class="font-mono text-sm font-bold mt-0.5 tabular-nums ${t.statVal}">—</div>
                                    </div>
                                    <div class="px-3.5 py-2.5 rounded-xl border ${t.statCard}">
                                        <div class="text-[11px] font-semibold ${t.statLabel}">Valid Detection / Sep.</div>
                                        <div id="res-valid-sep" class="font-mono text-sm font-bold mt-0.5 tabular-nums ${t.statVal}">—</div>
                                    </div>
                                    <div class="px-3.5 py-2.5 rounded-xl border ${t.statCard}">
                                        <div class="text-[11px] font-semibold ${t.statLabel}">Val Acc (Open / Closed)</div>
                                        <div id="res-val-acc" class="font-mono text-sm font-bold mt-0.5 tabular-nums ${t.statVal}">—</div>
                                    </div>
                                </div>

                                <!-- Status Banner + Retry Failed Steps Buttons -->
                                <div id="cal-status-banner"></div>
                                <div id="cal-retry-steps-bar" class="hidden flex-wrap items-center justify-center gap-1.5"></div>
                            </div>
                        </div>

                        <!-- Footer Buttons -->
                        <div class="shrink-0 px-6 md:px-8 py-4 flex items-center gap-3 border-t ${t.footerBorder}">
                            <button type="button" onclick="EyeCalibrationClient.resetUI()"
                                class="px-4 py-2.5 rounded-full border text-sm font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0 ${t.resetBtn}">
                                Reset
                            </button>
                            <button type="button" id="btn-cal-export-csv" onclick="EyeCalibrationClient.downloadCalibrationCSV()"
                                class="hidden px-4 py-2.5 rounded-full border text-sm font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0 ${t.defaultBtn}">
                                CSV
                            </button>
                            <button type="button" id="btn-cal-use-default" onclick="EyeCalibrationClient.useDefaultThreshold()"
                                class="px-4 py-2.5 rounded-full border text-sm font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0 ${t.defaultBtn}">
                                ใช้ค่า 0.20
                            </button>
                            <button type="button" id="btn-cal-primary" onclick="EyeCalibrationClient.handlePrimaryButton()"
                                class="flex-1 py-2.5 px-6 rounded-full text-sm font-bold transition-all cursor-pointer whitespace-nowrap ${t.primaryBtn}">
                                เริ่มขั้นที่ 1
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        `;

        const canvas = document.getElementById("cal-modal-canvas");
        const graphCanvas = document.getElementById("cal-ear-graph");
        this._dom = {
            canvas,
            ctx: canvas ? canvas.getContext("2d", { alpha: false }) : null,
            graphCanvas,
            graphCtx: graphCanvas ? graphCanvas.getContext("2d") : null,
            warn: document.getElementById("cal-state-warning"),
            faceDot: document.getElementById("cal-face-dot"),
            faceLabel: document.getElementById("cal-face-label"),
            leftEar: document.getElementById("cal-left-ear-val"),
            rightEar: document.getElementById("cal-right-ear-val"),
            defaultBtn: document.getElementById("btn-cal-use-default"),
            csvBtn: document.getElementById("btn-cal-export-csv")
        };
        this._lastFaceState = null;
        this._lastWarnMsg = null;
    },

    onStepperClick(step) {
        if (this.subMode !== "IDLE") return;
        if (step < 1 || step > 4) return;
        if (this.currentStep === 5 || this.completedSteps[step]) {
            this.retryStep(step);
        }
    },

    retryStep(step) {
        if (step < 1 || step > 4) return;
        this.stopTimer();
        this.isRetryingSingleStep = (this.currentStep === 5 || Boolean(this.completedSteps[4]));
        this.currentStep = step;
        this.subMode = "IDLE";
        this.valPhase = "OPEN";
        this.wrongStateFrames = 0;

        if (step === 1) this.samples.align = [];
        else if (step === 2) this.samples.open = [];
        else if (step === 3) this.samples.closed = [];
        else if (step === 4) {
            this.samples.valOpen = [];
            this.samples.valClosed = [];
        }

        document.getElementById("cal-active-panel")?.classList.remove("hidden");
        document.getElementById("cal-summary-panel")?.classList.add("hidden");
        document.getElementById("cal-countdown-box")?.classList.add("hidden");
        this._dom.defaultBtn?.classList.remove("hidden");
        this._dom.csvBtn?.classList.add("hidden");
        this.setWarningBanner(null);
        this.resetEarDisplay();

        this.renderStepperUI();
        this.renderInstructionForStep(step);
    },

    openBeforeStimulus(callback) {
        const saved = sessionStorage.getItem("ssvep_eye_calibration");
        if (saved) {
            try {
                const parsed = JSON.parse(saved);
                if (parsed.calibration_status === "PASS" || parsed.calibration_status === "DEFAULT") {
                    if (typeof EyeTrackerClient !== "undefined") {
                        EyeTrackerClient.applyCalibratedThresholds(
                            parsed.left_ear_threshold ?? 0.20,
                            parsed.right_ear_threshold ?? 0.20
                        );
                    }
                    if (typeof callback === "function") callback();
                    return;
                }
            } catch (_) {
                sessionStorage.removeItem("ssvep_eye_calibration");
            }
        }
        this.onCompleteCallback = typeof callback === "function" ? callback : null;
        this.openModal();
    },

    useDefaultThreshold() {
        const defaultResult = {
            participant_id: (typeof state !== "undefined" && state.subject?.id) ? state.subject.id : "SUB-01",
            session_id: (typeof state !== "undefined" && state.sessionId) ? state.sessionId : "SES-01",
            left_ear_threshold: 0.20,
            right_ear_threshold: 0.20,
            avg_ear_threshold: 0.20,
            default_ear_threshold: 0.20,
            calibration_status: "DEFAULT",
            calibrated_at: new Date().toISOString()
        };

        this.needsRecalibration = false;
        this.result = defaultResult;
        sessionStorage.setItem("ssvep_eye_calibration", JSON.stringify(defaultResult));

        if (typeof window.updateEyeCalibrationDisplay === "function") {
            window.updateEyeCalibrationDisplay();
        }
        if (typeof EyeTrackerClient !== "undefined") {
            EyeTrackerClient.applyCalibratedThresholds(0.20, 0.20);
        }
        if (typeof showToast === "function") {
            showToast("ใช้ค่ามาตรฐาน Default Threshold (0.20) แล้ว");
        }

        const cb = this.onCompleteCallback;
        this.onCompleteCallback = null;
        this.closeModal();
        if (typeof cb === "function") cb();
    },

    openModal() {
        if (typeof state !== "undefined" && state.isRunning) {
            if (typeof showToast === "function") {
                showToast("ไม่สามารถเปิด Eye Calibration ระหว่างกำลังรันการทดลองได้");
            }
            return;
        }
        this.ensureHorizontalModalDOM();
        const modal = document.getElementById("eye-calibration-modal");
        if (!modal) return;
        modal.classList.remove("hidden");
        this.isOpen = true;
        this.resetUI();

        if (typeof EyeTrackerClient !== "undefined" && !EyeTrackerClient.isCamRunning) {
            const videoEl = document.getElementById("eye-webcam-video");
            const canvasEl = document.getElementById("eye-overlay-canvas");
            const btnEl = document.getElementById("btn-toggle-eye-cam");
            EyeTrackerClient.toggleRealWebcam(videoEl, canvasEl, btnEl);
        }
    },

    closeModal() {
        this.stopTimer();
        this.isOpen = false;
        this.subMode = "IDLE";
        const modal = document.getElementById("eye-calibration-modal");
        if (modal) modal.classList.add("hidden");
    },

    stopTimer() {
        if (this.timerId) {
            clearInterval(this.timerId);
            this.timerId = null;
        }
    },

    resetEarDisplay() {
        if (this._dom.leftEar) this._dom.leftEar.textContent = "—";
        if (this._dom.rightEar) this._dom.rightEar.textContent = "—";
    },

    resetUI() {
        this.stopTimer();
        this.currentStep = 1;
        this.completedSteps = {};
        this.isRetryingSingleStep = false;
        this.subMode = "IDLE";
        this.valPhase = "OPEN";
        this.wrongStateFrames = 0;
        this.graphStarted = false;
        this.earHistory = [];
        this.samples = { align: [], open: [], closed: [], valOpen: [], valClosed: [] };
        this.result = null;

        document.getElementById("cal-active-panel")?.classList.remove("hidden");
        document.getElementById("cal-summary-panel")?.classList.add("hidden");
        document.getElementById("cal-countdown-box")?.classList.add("hidden");
        this._dom.defaultBtn?.classList.remove("hidden");
        this._dom.csvBtn?.classList.add("hidden");
        this.setWarningBanner(null);
        this.resetEarDisplay();
        this.renderEarGraph();

        this.renderStepperUI();
        this.renderInstructionForStep(1);
    },

    renderStepperUI() {
        const t = this.getThemeClasses();
        const counter = document.getElementById("cal-step-counter");
        if (counter) counter.textContent = `Step ${Math.min(5, this.currentStep)}/5`;

        for (let s = 1; s <= 5; s++) {
            const el = document.getElementById(`cal-step-item-${s}`);
            if (!el) continue;
            const label = this.STEP_META[s]?.short || `${s}`;
            const isDone = Boolean(this.completedSteps[s]) || (s < this.currentStep);

            if (isDone && s !== this.currentStep) {
                el.className = `flex items-center gap-1.5 text-xs font-bold shrink-0 ${t.stepLabelDone} ${s < 5 ? "cursor-pointer hover:opacity-80" : ""}`;
                el.innerHTML = `${this.getCheckBadgeSVG("w-6 h-6 rounded-[8px]", 13, 3.2)}<span class="hidden sm:inline">${label}</span>`;
            } else if (s === this.currentStep) {
                el.className = `flex items-center gap-1.5 text-xs font-bold shrink-0 ${t.stepLabelActive}`;
                el.innerHTML = `<span class="w-6 h-6 rounded-[8px] inline-flex items-center justify-center text-[11px] font-bold shrink-0 ${t.stepDotActive}">${s}</span><span class="hidden sm:inline">${label}</span>`;
            } else {
                el.className = `flex items-center gap-1.5 text-xs font-semibold shrink-0 ${t.stepLabelIdle}`;
                el.innerHTML = `<span class="w-6 h-6 rounded-[8px] inline-flex items-center justify-center text-[11px] font-bold shrink-0 ${t.stepDotIdle}">${s}</span><span class="hidden sm:inline">${label}</span>`;
            }
        }
    },

    renderInstructionForStep(step) {
        const meta = this.STEP_META[step];
        if (!meta) return;
        const t = this.getThemeClasses();

        const titleEl = document.getElementById("cal-phase-title");
        const descEl = document.getElementById("cal-phase-desc");
        const bigIcon = document.getElementById("cal-step-big-icon");
        const btn = document.getElementById("btn-cal-primary");

        if (titleEl) {
            if (meta.subtitle) {
                titleEl.innerHTML = `${meta.title}<span class="block text-sm font-semibold mt-1 ${t.subtitle}">${meta.subtitle}</span>`;
            } else {
                titleEl.textContent = meta.title;
            }
        }
        if (descEl) descEl.textContent = meta.desc;

        if (bigIcon) {
            if (!this.isRetryingSingleStep && this.completedSteps[step - 1] && step > 1) {
                bigIcon.className = "mb-1";
                bigIcon.innerHTML = this.getCheckBadgeSVG("w-12 h-12 rounded-[14px]", 24, 3);
            } else {
                bigIcon.className = "hidden";
                bigIcon.innerHTML = "";
            }
        }

        if (btn) {
            btn.disabled = false;
            btn.textContent = this.isRetryingSingleStep ? `วัดขั้นที่ ${step} ใหม่` : meta.btnLabel;
            btn.className = `flex-1 py-2.5 px-6 rounded-full text-sm font-bold transition-all cursor-pointer whitespace-nowrap ${t.primaryBtn}`;
        }
    },

    handlePrimaryButton() {
        if (this.currentStep >= 5) {
            if (this.result?.calibration_status === "FAIL") {
                this.useDefaultThreshold();
                return;
            }
            const cb = this.onCompleteCallback;
            this.onCompleteCallback = null;
            this.closeModal();
            if (typeof cb === "function") cb();
            return;
        }
        if (this.subMode !== "IDLE") return;
        this.startPrepCountdown(this.currentStep);
    },

    startPrepCountdown(step) {
        this.stopTimer();
        this.subMode = "PREP";
        this.timeLeft = 3;
        this.wrongStateFrames = 0;
        this.resetEarDisplay();

        const btn = document.getElementById("btn-cal-primary");
        if (btn) {
            btn.disabled = true;
            btn.textContent = "กำลังเตรียม...";
        }

        const bigIcon = document.getElementById("cal-step-big-icon");
        if (bigIcon) {
            bigIcon.className = "hidden";
            bigIcon.innerHTML = "";
        }

        const cdBox = document.getElementById("cal-countdown-box");
        const cdNum = document.getElementById("cal-countdown");
        if (cdBox) cdBox.classList.remove("hidden");
        if (cdNum) {
            cdNum.textContent = `เริ่มใน ${this.timeLeft} วินาที`;
            cdNum.className = "font-mono text-2xl sm:text-3xl font-extrabold text-amber-500";
        }

        this.timerId = setInterval(() => {
            this.timeLeft -= 1;
            if (this.timeLeft > 0) {
                if (cdNum) cdNum.textContent = `เริ่มใน ${this.timeLeft} วินาที`;
            } else {
                this.stopTimer();
                this.startMeasurePhase(step);
            }
        }, 1000);
    },

    startMeasurePhase(step) {
        const meta = this.STEP_META[step];
        const t = this.getThemeClasses();
        this.subMode = "MEASURE";
        this.timeLeft = meta.measureSec;
        this.valPhase = "OPEN";
        this.wrongStateFrames = 0;

        if (step === 1 && !this.graphStarted) {
            this.graphStarted = true;
            this.earHistory = [];
            this.renderEarGraph();
        }

        const cdNum = document.getElementById("cal-countdown");
        const titleEl = document.getElementById("cal-phase-title");
        const descEl = document.getElementById("cal-phase-desc");
        const btn = document.getElementById("btn-cal-primary");

        if (btn) btn.textContent = `กำลังวัด (${step}/4)...`;

        if (step === 4) {
            if (titleEl) titleEl.innerHTML = `ทดสอบ: ลืมตาปกติ<span class="block text-sm font-semibold mt-1 ${t.subtitle}">(Validation - Open)</span>`;
            if (descEl) descEl.textContent = "ลืมตามองตรงไปที่กล้อง 5 วินาที";
        }

        if (cdNum) {
            cdNum.textContent = `${this.timeLeft} s`;
            cdNum.className = "font-mono text-4xl font-extrabold tabular-nums text-[#087f8c] dark:text-teal-400";
        }

        this.timerId = setInterval(() => {
            this.timeLeft -= 1;

            if (step === 4 && this.timeLeft === 5) {
                this.valPhase = "CLOSED";
                this.wrongStateFrames = 0;
                if (titleEl) titleEl.innerHTML = `ทดสอบ: หลับตาสนิท<span class="block text-sm font-semibold mt-1 text-rose-500">(Validation - Closed)</span>`;
                if (descEl) descEl.textContent = "หลับตาให้สนิทค้างไว้ 5 วินาที";
                if (cdNum) cdNum.className = "font-mono text-4xl font-extrabold tabular-nums text-rose-500";
            }

            if (this.timeLeft > 0) {
                if (cdNum) cdNum.textContent = `${this.timeLeft} s`;
            } else {
                this.stopTimer();
                this.completeCurrentStep(step);
            }
        }, 1000);
    },

    completeCurrentStep(step) {
        this.completedSteps[step] = true;
        this.subMode = "IDLE";
        this.wrongStateFrames = 0;

        document.getElementById("cal-countdown-box")?.classList.add("hidden");
        this.setWarningBanner(null);
        this.resetEarDisplay();

        if (step === 2) {
            const openValid = this.samples.open.filter(s => s.detected);
            if (openValid.length > 0) {
                this.lastOpenMedianL = this.median(openValid.map(s => s.l)) || 0.30;
                this.lastOpenMedianR = this.median(openValid.map(s => s.r)) || 0.30;
            }
        }

        if (this.isRetryingSingleStep) {
            this.isRetryingSingleStep = false;
            this.currentStep = 5;
            this.renderStepperUI();
            this.computeCalibrationResult();
            return;
        }

        if (step < 4) {
            this.currentStep = step + 1;
            this.renderStepperUI();
            this.renderInstructionForStep(this.currentStep);
        } else {
            this.currentStep = 5;
            this.renderStepperUI();
            this.computeCalibrationResult();
        }
    },

    setWarningBanner(msg) {
        const key = msg || "";
        if (this._lastWarnMsg === key) return;
        this._lastWarnMsg = key;

        const warnEl = this._dom.warn;
        if (!warnEl) return;
        if (!msg) {
            warnEl.classList.add("hidden");
        } else {
            warnEl.textContent = msg;
            warnEl.classList.remove("hidden");
        }
    },

    onFrameFromTracker(videoEl, landmarks, leftEAR, rightEAR, detected) {
        if (!this.isOpen) return;

        this.renderModalCamera(videoEl, landmarks, detected);

        if (this.graphStarted) {
            if (detected) {
                this.earHistory.push({ l: leftEAR, r: rightEAR });
                if (this.earHistory.length > this.maxHistoryLen) this.earHistory.shift();
            }
            this.renderEarGraph();
        }

        if (this._lastFaceState !== detected) {
            this._lastFaceState = detected;
            if (this._dom.faceDot && this._dom.faceLabel) {
                if (detected) {
                    this._dom.faceDot.className = "w-2 h-2 rounded-full bg-emerald-400";
                    this._dom.faceLabel.className = "text-emerald-300";
                    this._dom.faceLabel.textContent = "ตรวจพบใบหน้า";
                } else {
                    this._dom.faceDot.className = "w-2 h-2 rounded-full bg-rose-400";
                    this._dom.faceLabel.className = "text-rose-300";
                    this._dom.faceLabel.textContent = "ไม่พบใบหน้า";
                }
            }
        }

        if (this.subMode !== "MEASURE") {
            this.setWarningBanner(null);
            return;
        }

        if (this._dom.leftEar) this._dom.leftEar.textContent = detected ? leftEAR.toFixed(3) : "—";
        if (this._dom.rightEar) this._dom.rightEar.textContent = detected ? rightEAR.toFixed(3) : "—";

        let isWrongState = false;
        if (detected) {
            const avgEar = (leftEAR + rightEAR) * 0.5;
            const openRefAvg = (this.lastOpenMedianL + this.lastOpenMedianR) * 0.5;

            if (this.currentStep === 2) {
                if (avgEar < 0.15) {
                    this.wrongStateFrames++;
                    isWrongState = true;
                    if (this.wrongStateFrames >= 3) this.setWarningBanner("กรุณาลืมตาปกติ!");
                } else {
                    this.wrongStateFrames = 0;
                    this.setWarningBanner(null);
                }
            } else if (this.currentStep === 3) {
                if (avgEar > openRefAvg * 0.85) {
                    this.wrongStateFrames++;
                    isWrongState = true;
                    if (this.wrongStateFrames >= 3) this.setWarningBanner("กรุณาหลับตาให้สนิท!");
                } else {
                    this.wrongStateFrames = 0;
                    this.setWarningBanner(null);
                }
            } else {
                this.setWarningBanner(null);
            }
        } else {
            this.setWarningBanner("ไม่พบใบหน้า กรุณามองตรงกล้อง");
        }

        const sample = { detected, l: leftEAR, r: rightEAR, t: Date.now() };
        if (this.currentStep === 1) {
            this.samples.align.push(sample);
        } else if (this.currentStep === 2) {
            if (!isWrongState) this.samples.open.push(sample);
        } else if (this.currentStep === 3) {
            if (!isWrongState) this.samples.closed.push(sample);
        } else if (this.currentStep === 4) {
            if (this.valPhase === "OPEN") this.samples.valOpen.push(sample);
            else this.samples.valClosed.push(sample);
        }
    },

    renderEarGraph() {
        const canvas = this._dom.graphCanvas;
        const ctx = this._dom.graphCtx;
        if (!canvas || !ctx) return;

        const w = canvas.width;
        const h = canvas.height;
        const dark = this.isDarkMode();

        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = dark ? "#18181b" : "#f8fafc";
        ctx.fillRect(0, 0, w, h);

        const minY = 0.0;
        const maxY = 0.45;
        const mapY = (val) => h - Math.max(0, Math.min(1, (val - minY) / (maxY - minY))) * h;

        ctx.strokeStyle = dark ? "rgba(255,255,255,0.06)" : "rgba(15,23,42,0.06)";
        ctx.lineWidth = 1;
        [0.1, 0.2, 0.3, 0.4].forEach(v => {
            const y = mapY(v);
            ctx.beginPath();
            ctx.moveTo(0, y);
            ctx.lineTo(w, y);
            ctx.stroke();
        });

        const activeTh = this.result?.avg_ear_threshold ?? 0.20;
        const thY = mapY(activeTh);
        ctx.save();
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = "#f43f5e";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(0, thY);
        ctx.lineTo(w, thY);
        ctx.stroke();
        ctx.restore();

        if (!this.graphStarted || this.earHistory.length < 2) return;
        const stepX = w / (this.maxHistoryLen - 1);

        ctx.strokeStyle = dark ? "#2dd4bf" : "#087f8c";
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        this.earHistory.forEach((pt, idx) => {
            const x = idx * stepX;
            const y = mapY(pt.l);
            if (idx === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        });
        ctx.stroke();

        ctx.strokeStyle = "#f59e0b";
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        this.earHistory.forEach((pt, idx) => {
            const x = idx * stepX;
            const y = mapY(pt.r);
            if (idx === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        });
        ctx.stroke();
    },

    renderModalCamera(videoEl, landmarks, detected) {
        const canvas = this._dom.canvas;
        const ctx = this._dom.ctx;
        if (!canvas || !ctx || !videoEl || videoEl.readyState < 2) return;

        const w = canvas.width;
        const h = canvas.height;
        const vw = videoEl.videoWidth || 640;
        const vh = videoEl.videoHeight || 480;

        if (detected && landmarks && landmarks.length > 263) {
            const leftEye = landmarks[33];
            const rightEye = landmarks[263];
            const targetX = (leftEye.x + rightEye.x) * 0.5;
            const targetY = (leftEye.y + rightEye.y) * 0.5;
            this.smoothX += (targetX - this.smoothX) * 0.65;
            this.smoothY += (targetY - this.smoothY) * 0.65;
        } else {
            this.smoothX += (0.5 - this.smoothX) * 0.4;
            this.smoothY += (0.45 - this.smoothY) * 0.4;
        }

        const cropW = vw / this.calZoomFactor;
        const cropH = vh / this.calZoomFactor;
        const sx = Math.max(0, Math.min(vw - cropW, (this.smoothX * vw) - (cropW * 0.5)));
        const sy = Math.max(0, Math.min(vh - cropH, (this.smoothY * vh) - (cropH * 0.5)));

        ctx.save();
        ctx.translate(w, 0);
        ctx.scale(-1, 1);
        ctx.drawImage(videoEl, sx, sy, cropW, cropH, 0, 0, w, h);
        ctx.restore();

        if (detected && landmarks && landmarks.length > 468) {
            const invCropW = w / cropW;
            const invCropH = h / cropH;

            const drawEye = (indices) => {
                ctx.beginPath();
                let started = false;
                for (let k = 0; k < indices.length; k++) {
                    const pt = landmarks[indices[k]];
                    if (!pt) continue;
                    const x = w - (((pt.x * vw) - sx) * invCropW);
                    const y = ((pt.y * vh) - sy) * invCropH;
                    if (!started) { ctx.moveTo(x, y); started = true; }
                    else { ctx.lineTo(x, y); }
                }
                if (!started) return;
                ctx.closePath();
                ctx.strokeStyle = "#2dd4bf";
                ctx.lineWidth = 2.0;
                ctx.stroke();

                ctx.fillStyle = "#5eead4";
                for (let k = 0; k < indices.length; k++) {
                    const pt = landmarks[indices[k]];
                    if (!pt) continue;
                    const x = w - (((pt.x * vw) - sx) * invCropW);
                    const y = ((pt.y * vh) - sy) * invCropH;
                    ctx.beginPath();
                    ctx.arc(x, y, 2.4, 0, Math.PI * 2);
                    ctx.fill();
                }
            };

            drawEye([33, 160, 158, 133, 153, 144]);
            drawEye([362, 385, 387, 263, 373, 380]);
        }
    },

    median(arr) {
        if (!arr.length) return 0;
        const s = [...arr].sort((a, b) => a - b);
        const mid = Math.floor(s.length / 2);
        return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
    },

    computeCalibrationResult() {
        const allSamples = [
            ...this.samples.align,
            ...this.samples.open,
            ...this.samples.closed,
            ...this.samples.valOpen,
            ...this.samples.valClosed
        ];
        const validAll = allSamples.filter(s => s.detected);
        const validRatePct = allSamples.length > 0 ? (validAll.length / allSamples.length) * 100 : 0;

        const openValid = this.samples.open.filter(s => s.detected);
        const closedValid = this.samples.closed.filter(s => s.detected);

        const openL = this.median(openValid.map(s => s.l)) || 0.30;
        const openR = this.median(openValid.map(s => s.r)) || 0.30;
        const closedL = this.median(closedValid.map(s => s.l)) || 0.10;
        const closedR = this.median(closedValid.map(s => s.r)) || 0.10;

        const openGtClosed = (openL > closedL) && (openR > closedR);

        const thL = openL - 0.8 * (openL - closedL);
        const thR = openR - 0.8 * (openR - closedR);

        const sepL = openL > 0 ? ((openL - closedL) / openL) * 100 : 0;
        const sepR = openR > 0 ? ((openR - closedR) / openR) * 100 : 0;
        const minSeparationPct = Math.min(sepL, sepR);

        const valOpenDet = this.samples.valOpen.filter(s => s.detected);
        const valClosedDet = this.samples.valClosed.filter(s => s.detected);

        const openAccPct = valOpenDet.length > 0
            ? (valOpenDet.filter(s => s.l >= thL && s.r >= thR).length / valOpenDet.length) * 100
            : 0;
        const closedAccPct = valClosedDet.length > 0
            ? (valClosedDet.filter(s => s.l < thL && s.r < thR).length / valClosedDet.length) * 100
            : 0;

        const failReasons = [];
        const failedSteps = new Set();

        if (validRatePct < 95) {
            failReasons.push(`Detection ${validRatePct.toFixed(1)}% (<95%)`);
            failedSteps.add(1);
        }
        if (!openGtClosed) {
            failReasons.push("Open EAR ≤ Closed EAR");
            failedSteps.add(2);
            failedSteps.add(3);
        }
        if (minSeparationPct < 50) {
            failReasons.push(`Separation ${minSeparationPct.toFixed(1)}% (<50%)`);
            failedSteps.add(2);
            failedSteps.add(3);
        }
        if (openAccPct < 95) {
            failReasons.push(`Val Open ${openAccPct.toFixed(1)}% (<95%)`);
            failedSteps.add(4);
        }
        if (closedAccPct < 95) {
            failReasons.push(`Val Closed ${closedAccPct.toFixed(1)}% (<95%)`);
            failedSteps.add(4);
        }

        const isPass = failReasons.length === 0;

        this.result = {
            participant_id: (typeof state !== "undefined" && state.subject?.id) ? state.subject.id : "SUB-01",
            session_id: (typeof state !== "undefined" && state.sessionId) ? state.sessionId : "SES-01",
            left_open_ear: Number(openL.toFixed(4)),
            right_open_ear: Number(openR.toFixed(4)),
            left_closed_ear: Number(closedL.toFixed(4)),
            right_closed_ear: Number(closedR.toFixed(4)),
            left_ear_threshold: Number(thL.toFixed(4)),
            right_ear_threshold: Number(thR.toFixed(4)),
            avg_ear_threshold: Number(((thL + thR) / 2).toFixed(4)),
            default_ear_threshold: 0.20,
            valid_detection_rate_pct: Number(validRatePct.toFixed(2)),
            open_closed_separation_pct: Number(minSeparationPct.toFixed(2)),
            validation_open_acc_pct: Number(openAccPct.toFixed(2)),
            validation_closed_acc_pct: Number(closedAccPct.toFixed(2)),
            calibration_status: isPass ? "PASS" : "FAIL",
            fail_reasons: failReasons,
            failed_steps: Array.from(failedSteps).sort((a, b) => a - b),
            calibrated_at: new Date().toISOString()
        };

        this.completedSteps[5] = isPass;
        this.renderStepperUI();
        this.renderSummaryUI();
    },

    renderSummaryUI() {
        const r = this.result;
        if (!r) return;
        const t = this.getThemeClasses();

        document.getElementById("cal-active-panel")?.classList.add("hidden");
        document.getElementById("cal-summary-panel")?.classList.remove("hidden");
        this._dom.defaultBtn?.classList.add("hidden");
        this._dom.csvBtn?.classList.remove("hidden");

        document.getElementById("res-open-ear").textContent = `${r.left_open_ear.toFixed(3)} / ${r.right_open_ear.toFixed(3)}`;
        document.getElementById("res-closed-ear").textContent = `${r.left_closed_ear.toFixed(3)} / ${r.right_closed_ear.toFixed(3)}`;
        document.getElementById("res-threshold").textContent = `${r.left_ear_threshold.toFixed(3)} / ${r.right_ear_threshold.toFixed(3)}`;
        document.getElementById("res-valid-sep").textContent = `${r.valid_detection_rate_pct.toFixed(1)}% / ${r.open_closed_separation_pct.toFixed(1)}%`;
        document.getElementById("res-val-acc").textContent = `${r.validation_open_acc_pct.toFixed(1)}% / ${r.validation_closed_acc_pct.toFixed(1)}%`;

        const heroCard = document.getElementById("cal-hero-card");
        const heroIcon = document.getElementById("cal-hero-icon");
        const heroLabel = document.getElementById("cal-hero-label");
        const statusPill = document.getElementById("cal-status-pill");
        const resTh = document.getElementById("res-threshold");
        const banner = document.getElementById("cal-status-banner");
        const retryBar = document.getElementById("cal-retry-steps-bar");
        const btn = document.getElementById("btn-cal-primary");

        if (r.calibration_status === "PASS") {
            this.needsRecalibration = false;
            sessionStorage.setItem("ssvep_eye_calibration", JSON.stringify(r));
            if (typeof window.updateEyeCalibrationDisplay === "function") {
                window.updateEyeCalibrationDisplay();
            }
            if (typeof EyeTrackerClient !== "undefined") {
                EyeTrackerClient.applyCalibratedThresholds(r.left_ear_threshold, r.right_ear_threshold);
            }
            if (heroCard) heroCard.className = `px-4 py-3 rounded-2xl border flex items-center gap-3.5 ${t.heroPass}`;
            if (heroIcon) heroIcon.innerHTML = this.getCheckBadgeSVG("w-11 h-11 rounded-[12px]", 22, 3.2);
            if (heroLabel) heroLabel.className = `text-[11px] font-bold tracking-wide uppercase ${t.heroPassLabel}`;
            if (statusPill) {
                statusPill.textContent = "PASS";
                statusPill.className = "text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300";
            }
            if (resTh) resTh.className = `font-mono text-2xl font-extrabold tracking-tight tabular-nums leading-tight mt-0.5 ${t.heroPassVal}`;

            if (banner) {
                banner.innerHTML = `<div class="px-3 py-1.5 rounded-xl border text-xs font-bold text-center truncate ${t.passBanner}">บันทึกค่าเกณฑ์ส่วนบุคคลเรียบร้อยแล้ว</div>`;
            }
            if (retryBar) {
                retryBar.classList.add("hidden");
                retryBar.innerHTML = "";
            }
            if (btn) {
                btn.disabled = false;
                btn.textContent = "บันทึก & ปิด";
                btn.className = `flex-1 py-2.5 px-6 rounded-full text-sm font-bold transition-all cursor-pointer whitespace-nowrap ${t.saveBtn}`;
            }
        } else {
            this.needsRecalibration = true;
            sessionStorage.removeItem("ssvep_eye_calibration");
            if (typeof window.updateEyeCalibrationDisplay === "function") {
                window.updateEyeCalibrationDisplay();
            }
            if (typeof EyeTrackerClient !== "undefined") {
                EyeTrackerClient.applyCalibratedThresholds(0.20, 0.20);
            }
            if (heroCard) heroCard.className = `px-4 py-3 rounded-2xl border flex items-center gap-3.5 ${t.heroFail}`;
            if (heroIcon) {
                heroIcon.innerHTML = `
                    <span class="w-11 h-11 rounded-[12px] bg-rose-100 dark:bg-rose-950/70 border border-rose-200 dark:border-rose-700/60 text-rose-600 dark:text-rose-400 inline-flex items-center justify-center shrink-0">
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
                            <line x1="18" y1="6" x2="6" y2="18"></line>
                            <line x1="6" y1="6" x2="18" y2="18"></line>
                        </svg>
                    </span>
                `;
            }
            if (heroLabel) heroLabel.className = `text-[11px] font-bold tracking-wide uppercase ${t.heroFailLabel}`;
            if (statusPill) {
                statusPill.textContent = "FAIL";
                statusPill.className = "text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-700 dark:text-rose-300";
            }
            if (resTh) resTh.className = `font-mono text-2xl font-extrabold tracking-tight tabular-nums leading-tight mt-0.5 ${t.heroFailVal}`;

            const reasonText = (r.fail_reasons && r.fail_reasons.length > 0)
                ? r.fail_reasons.join(" • ")
                : "ไม่ผ่านเกณฑ์คุณภาพ";

            if (banner) {
                banner.innerHTML = `<div class="px-3 py-1.5 rounded-xl border text-[11px] font-bold text-center truncate ${t.failBanner}">สาเหตุ: ${reasonText}</div>`;
            }

            if (retryBar) {
                const steps = (r.failed_steps && r.failed_steps.length > 0) ? r.failed_steps : [1, 2, 3, 4];
                retryBar.classList.remove("hidden");
                retryBar.classList.add("flex");
                retryBar.innerHTML = steps.map(s => `
                    <button type="button" onclick="EyeCalibrationClient.retryStep(${s})"
                        class="px-2.5 py-1 rounded-full bg-amber-50 hover:bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200 dark:border-amber-700/60 text-[11px] font-bold cursor-pointer transition-all">
                        ↻ แก้ขั้น ${s} (${this.STEP_META[s]?.short || s})
                    </button>
                `).join("");
            }

            if (btn) {
                btn.disabled = false;
                btn.textContent = "ใช้ค่ามาตรฐาน 0.20";
                btn.className = `flex-1 py-2.5 px-6 rounded-full text-sm font-bold transition-all cursor-pointer whitespace-nowrap ${t.fallbackBtn}`;
            }
        }
    },

    downloadCalibrationCSV() {
        const r = this.result || JSON.parse(sessionStorage.getItem("ssvep_eye_calibration") || "null");
        if (!r) return;

        const headers = [
            "Participant ID",
            "Session ID",
            "Timestamp",
            "Left Open EAR",
            "Right Open EAR",
            "Left Closed EAR",
            "Right Closed EAR",
            "Left EAR Threshold",
            "Right EAR Threshold",
            "Valid Frame Rate (%)",
            "Open-Closed Separation (%)",
            "Validation Open Accuracy (%)",
            "Validation Closed Accuracy (%)",
            "Calibration Status"
        ];
        const row = [
            r.participant_id ?? "",
            r.session_id ?? "",
            r.calibrated_at ?? new Date().toISOString(),
            r.left_open_ear ?? "",
            r.right_open_ear ?? "",
            r.left_closed_ear ?? "",
            r.right_closed_ear ?? "",
            r.left_ear_threshold ?? "",
            r.right_ear_threshold ?? "",
            r.valid_detection_rate_pct ?? "",
            r.open_closed_separation_pct ?? "",
            r.validation_open_acc_pct ?? "",
            r.validation_closed_acc_pct ?? "",
            r.calibration_status ?? ""
        ];

        const csvContent = `${headers.join(",")}\n${row.join(",")}\n`;
        const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "eye_calibration.csv";
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }
};

window.updateEyeCalibrationDisplay = function () {
    const badge = document.getElementById("eye-cal-status-badge");
    const disp = document.getElementById("eye-cal-threshold-disp");
    if (!badge || !disp) return;

    const savedCal = JSON.parse(sessionStorage.getItem("ssvep_eye_calibration") || "null");

    if (!savedCal || (savedCal.calibration_status !== "PASS" && savedCal.calibration_status !== "DEFAULT")) {
        badge.textContent = "ยังไม่คาลิเบต";
        badge.className = "px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200";
        disp.textContent = "L: — / R: —";
        return;
    }

    const thL = Number(savedCal.left_ear_threshold ?? 0.20).toFixed(2);
    const thR = Number(savedCal.right_ear_threshold ?? 0.20).toFixed(2);
    disp.textContent = `L: ${thL} / R: ${thR}`;

    if (savedCal.calibration_status === "PASS") {
        badge.textContent = "PASS (คาลิเบตแล้ว)";
        badge.className = "px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200";
    } else {
        badge.textContent = "Default (0.20)";
        badge.className = "px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200";
    }
};

document.addEventListener("DOMContentLoaded", () => {
    sessionStorage.removeItem("ssvep_eye_calibration");
    window.updateEyeCalibrationDisplay();
});