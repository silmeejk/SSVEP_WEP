let eegSocket = null;
let reconnectTimer = null;

window.latestRealEEGResult = {
    predictedPos: null,
    confidence: 0,
    fatigueProb: null,
    fatigueLabel: "Normal",
    trialNum: null,
    timestamp: 0,
    processingLatencyMs: 0
};

function getBackendBaseUrl() {
    if (window.location.protocol === "file:") {
        return "http://127.0.0.1:8000";
    }
    return `${window.location.protocol}//${window.location.host}`;
}

function getBackendWsUrl() {
    if (window.location.protocol === "file:") {
        return "ws://127.0.0.1:8000/ws/eeg";
    }
    const wsProto = window.location.protocol === "https:" ? "wss:" : "ws:";
    return `${wsProto}//${window.location.host}/ws/eeg`;
}

/**
 * Helper สำหรับ Escape ค่าใน CSV อย่างปลอดภัย ป้องกันปัญหาเครื่องหมาย , หรือ " ทำให้คอลัมน์เพี้ยน
 */
function escapeCsv(val) {
    if (val === null || val === undefined) return '""';
    const str = String(val);
    return `"${str.replace(/"/g, '""')}"`;
}

/**
 * Helper สำหรับส่งข้อมูลเซสชันไปบันทึกเป็น Excel (.xlsx) ที่ Backend อัตโนมัติ
 */
async function uploadSessionToServer(filename, subjectInfo, trialLogs, fatigueCheckpoints, mentalScore, eyeScore) {
    try {
        await fetch(`${getBackendBaseUrl()}/api/save-session`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                filename: filename.replace(/\.csv$/i, ".xlsx"),
                subject_info: subjectInfo,
                trial_logs: trialLogs,
                fatigue_checkpoints: fatigueCheckpoints,
                fatigue_score: mentalScore,
                eye_fatigue_score: eyeScore
            })
        });
    } catch (err) {
        console.warn("[API] ไม่สามารถบันทึกไฟล์ Excel ลงเซิร์ฟเวอร์อัตโนมัติ:", err);
    }
}

/**
 * Helper สำหรับสร้าง Blob และดาวน์โหลดไฟล์ CSV ฝั่ง Browser
 */
function downloadCSVBlob(filename, csvContent) {
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
}

/**
 * Helper สำหรับสร้างแถวของตาราง Trial-by-Trial Log (ใช้ร่วมกันระหว่าง Full Report และ Separated Trial Log)
 */
function buildTrialLogRows(logs, subId, fbMode, N) {
    const header = [
        "Participant_ID", "Feedback_Condition", "Condition", "Stimulus_Pattern",
        "Block_No", "Trial_No", "Actual_Target", "Predicted_Target", "Target_Frequency",
        "Correct_0_1", "Trial_Start_Time", "Trial_End_Time",
        "Stimulation_Duration_Sec", "Total_Trial_Duration_Sec", "Processing_Latency_Ms",
        "Cumulative_Accuracy_Pct", "Cumulative_Stim_ITR_bits_min", "Cumulative_Trial_ITR_bits_min",
        "PERCLOS", "Vigilance_Level", "Eye_State",
        "Calibrated_Threshold_L", "Calibrated_Threshold_R", "Default_Threshold"
    ];

    const timeline = typeof ITRCalculator !== "undefined" ? ITRCalculator.computeCumulativeTimeline(logs, N) : [];
    const dataRows = logs.map((t, idx) => {
        const cum = timeline[idx] || {};
        return [
            escapeCsv(t.participantId || subId),
            escapeCsv(t.feedbackCondition || fbMode),
            escapeCsv(t.condition || "-"),
            escapeCsv(t.pattern || "-"),
            t.blockNum || Math.ceil((t.trialNum || 1) / 5),
            t.trialNum || (idx + 1),
            escapeCsv(t.actualTarget || t.pos || "-"),
            escapeCsv(t.predictedTarget || "no_signal"),
            escapeCsv(t.freq || "-"),
            t.isCorrect ? 1 : 0,
            escapeCsv(t.trialStartTime || "-"),
            escapeCsv(t.trialEndTime || "-"),
            Number(t.stimDurationSec || t.duration || 0).toFixed(3),
            Number(t.totalTrialDurationSec || t.duration || 0).toFixed(3),
            Number(t.processingLatencyMs || 0).toFixed(1),
            cum.accuracyPct !== null && cum.accuracyPct !== undefined ? cum.accuracyPct.toFixed(2) : "",
            cum.stimBasedITR !== null && cum.stimBasedITR !== undefined ? cum.stimBasedITR.toFixed(4) : "",
            cum.trialBasedITR !== null && cum.trialBasedITR !== undefined ? cum.trialBasedITR.toFixed(4) : "",
            t.perclos ?? "0.0000",
            escapeCsv(t.vigilanceLevel || "High Vigilance"),
            escapeCsv(t.eyeState || "Fixation"),
            t.calibratedThresholdL ?? 0.20,
            t.calibratedThresholdR ?? 0.20,
            t.defaultThreshold ?? 0.20
        ];
    });

    return [header, ...dataRows];
}

function updateUnicornBadgeUI(status, message) {
    const badge = document.getElementById("unicorn-conn-badge");
    const dot = document.getElementById("unicorn-conn-dot");
    const text = document.getElementById("unicorn-conn-text");
    if (!badge || !dot || !text) return;

    badge.className = "inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border whitespace-nowrap shrink-0 transition-all";

    if (status === "connected") {
        badge.classList.add("bg-emerald-50", "border-emerald-200", "text-emerald-700");
        dot.className = "w-2 h-2 rounded-full bg-emerald-500 animate-pulse";
        text.textContent = message || "Unicorn EEG (Connected)";
    } else if (status === "waiting") {
        badge.classList.add("bg-amber-50", "border-amber-200", "text-amber-700");
        dot.className = "w-2 h-2 rounded-full bg-amber-500 animate-pulse";
        text.textContent = message || "Waiting Unicorn";
    } else {
        badge.classList.add("bg-rose-50", "border-rose-200", "text-rose-700");
        dot.className = "w-2 h-2 rounded-full bg-rose-500";
        text.textContent = message || "Unicorn EEG (Disconnected)";
    }
}

function updateChannelQualityCards(isConnected, qualityArr) {
    const qualities = Array.isArray(qualityArr) && qualityArr.length >= 4
        ? qualityArr
        : [0, 0, 0, 0];

    let sumQ = 0;
    for (let i = 0; i < 4; i++) {
        const q = isConnected ? Math.max(0, Math.min(100, Number(qualities[i] || 0))) : 0;
        sumQ += q;

        const pctEl = document.getElementById(`ch${i + 1}-pct`);
        const barEl = document.getElementById(`ch${i + 1}-bar`);
        if (pctEl) {
            pctEl.textContent = isConnected ? `${Math.round(q)}%` : "—%";
            pctEl.className = isConnected
                ? (q >= 75 ? "font-bold text-emerald-600" : q >= 45 ? "font-bold text-amber-600" : "font-bold text-rose-600")
                : "font-bold text-slate-400";
        }
        if (barEl) {
            barEl.style.width = `${isConnected ? q : 0}%`;
            barEl.className = isConnected
                ? (q >= 75 ? "h-full bg-emerald-500 rounded-full transition-all" : q >= 45 ? "h-full bg-amber-500 rounded-full transition-all" : "h-full bg-rose-500 rounded-full transition-all")
                : "h-full bg-slate-300 rounded-full transition-all";
        }
    }
    return Math.round(sumQ / 4);
}

function updateEEGQualityBadge(isConnected, signalQualityOk, avgQualityPct = 0) {
    const qBadge = document.getElementById("eeg-quality-badge");
    if (!qBadge) return;

    qBadge.className = "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-mono font-bold border whitespace-nowrap shrink-0 transition-all";

    if (!isConnected) {
        qBadge.classList.add("bg-rose-50", "border-rose-200", "text-rose-700");
        qBadge.innerHTML = `<span class="w-1.5 h-1.5 rounded-full bg-rose-500"></span> ความสมบูรณ์: 0% (ยังไม่เชื่อมต่อ)`;
    } else if (signalQualityOk === false || avgQualityPct < 60) {
        qBadge.classList.add("bg-amber-50", "border-amber-200", "text-amber-700");
        qBadge.innerHTML = `<span class="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse"></span> ความสมบูรณ์: ${avgQualityPct}% (สัญญาณรบกวน)`;
    } else {
        qBadge.classList.add("bg-emerald-50", "border-emerald-200", "text-emerald-700");
        qBadge.innerHTML = `<span class="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span> ความสมบูรณ์: ${avgQualityPct}% (ปกติ)`;
    }
}

function initEEGWebSocket() {
    if (eegSocket && (eegSocket.readyState === WebSocket.OPEN || eegSocket.readyState === WebSocket.CONNECTING)) {
        return;
    }

    const wsUrl = getBackendWsUrl();
    try {
        eegSocket = new WebSocket(wsUrl);
    } catch (e) {
        updateUnicornBadgeUI("disconnected", "Unicorn EEG (Disconnected)");
        updateChannelQualityCards(false, [0, 0, 0, 0]);
        updateEEGQualityBadge(false, false, 0);
        return;
    }

    eegSocket.onopen = () => {
        clearTimeout(reconnectTimer); // เคลียร์ Timer ค้างทันทีที่เชื่อมต่อสำเร็จ
        updateUnicornBadgeUI("waiting", "Waiting Unicorn)");
        sendSubjectInfoToBackend();
    };

    eegSocket.onmessage = (event) => {
        try {
            const payload = JSON.parse(event.data);

            if (payload.type === "STATUS") {
                const connected = Boolean(payload.unicorn_connected);
                if (connected) {
                    updateUnicornBadgeUI("connected", "Unicorn EEG (Connected)");
                } else {
                    updateUnicornBadgeUI("waiting", "Waiting Unicorn)");
                }
                const avgQ = updateChannelQualityCards(connected, payload.quality);
                updateEEGQualityBadge(connected, connected, avgQ);
            }
            else if (payload.type === "EEG_DATA") {
                const connected = Boolean(payload.unicorn_connected);
                if (connected) {
                    updateUnicornBadgeUI("connected", "Unicorn EEG (Connected)");
                } else {
                    updateUnicornBadgeUI("waiting", "Waiting Unicorn)");
                }

                const avgQ = updateChannelQualityCards(connected, payload.quality);
                updateEEGQualityBadge(connected, payload.signal_quality_ok !== false, avgQ);

                if (connected && Array.isArray(payload.channels) && typeof window.ingestRealEEGChannels === "function") {
                    window.ingestRealEEGChannels(payload.channels);
                }

                if (payload.fatigue_prob !== undefined && payload.fatigue_prob !== null) {
                    const prob = Number(payload.fatigue_prob);
                    window.latestRealEEGResult.fatigueProb = prob;
                    window.latestRealEEGResult.fatigueLabel = payload.fatigue_label || (prob >= 0.5 ? "Fatigue" : "Normal");
                    if (typeof window.updateEEGFatigueBadge === "function") {
                        window.updateEEGFatigueBadge(prob, window.latestRealEEGResult.fatigueLabel);
                    }
                }
            }
            else if (payload.type === "TRIAL_RESULT") {
                const nowPerf = performance.now();
                window.latestRealEEGResult.processingLatencyMs = window._lastStimEndSentAt
                    ? Math.max(0, nowPerf - window._lastStimEndSentAt)
                    : 0;
                window._lastStimEndSentAt = null; // รีเซ็ตหลังคำนวณเสร็จ เพื่อไม่ให้ใช้ค่าซ้ำในรอบถัดไป

                window.latestRealEEGResult.trialNum = payload.trial_num !== undefined ? Number(payload.trial_num) : null;
                window.latestRealEEGResult.predictedPos = payload.predicted_pos || null;
                window.latestRealEEGResult.confidence = Number(payload.confidence || 0);
                if (payload.fatigue_prob !== undefined && payload.fatigue_prob !== null) {
                    window.latestRealEEGResult.fatigueProb = Number(payload.fatigue_prob);
                    window.latestRealEEGResult.fatigueLabel = payload.fatigue_label || "Normal";
                }
                window.latestRealEEGResult.timestamp = Date.now();
            }
        } catch (err) {
            console.error("[WS] Parse error:", err);
        }
    };

    eegSocket.onclose = () => {
        updateUnicornBadgeUI("disconnected", "Unicorn EEG (Disconnected)");
        updateChannelQualityCards(false, [0, 0, 0, 0]);
        updateEEGQualityBadge(false, false, 0);
        clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(initEEGWebSocket, 3000);
    };

    eegSocket.onerror = () => {
        updateUnicornBadgeUI("disconnected", "Unicorn EEG (Disconnected)");
        updateChannelQualityCards(false, [0, 0, 0, 0]);
        updateEEGQualityBadge(false, false, 0);
    };
}

function sendSubjectInfoToBackend() {
    if (!eegSocket || eegSocket.readyState !== WebSocket.OPEN) return;
    eegSocket.send(JSON.stringify({
        type: "SUBJECT_INFO",
        data: {
            subject_id: state.subject.id || "SUB-01",
            age: state.subject.age || "-",
            gender: state.subject.gender || "-",
            receive_feedback: state.subject.receiveFeedback !== false,
            timestamp: new Date().toISOString()
        }
    }));
}

function sendExperimentStatus(statusObj) {
    // บันทึกเวลาเริ่มต้นวัด Processing Latency เฉพาะตอนจบการกระตุ้น (TRIAL_END) เท่านั้น
    if (statusObj.phase === "TRIAL_END") {
        window._lastStimEndSentAt = performance.now();
    }
    if (!eegSocket || eegSocket.readyState !== WebSocket.OPEN) return;
    eegSocket.send(JSON.stringify({
        type: "EXP_STATUS",
        data: statusObj
    }));
}

async function generateAndExportCSV(kss, eyeScore, note) {
    const subId = (state.subject.id || document.getElementById("sub-id")?.value || "SUB-01").trim() || "SUB-01";
    const subAge = state.subject.age || document.getElementById("sub-age")?.value || "-";
    const subGender = state.subject.gender || document.getElementById("sub-gender")?.value || "-";
    const fbMode = state.subject.receiveFeedback !== false ? "With Feedback" : "Without Feedback";

    const logs = state.trialLogs || [];
    const N = typeof ITRCalculator !== "undefined" ? ITRCalculator.getSystemTargetCount() : 5;
    const grouped = typeof ITRCalculator !== "undefined"
        ? ITRCalculator.computeGroupedSummaries(logs, state.fatigueCheckpointLogs || [], N)
        : null;
    const overall = grouped ? grouped.overallAll : null;

    const totalT = logs.length;
    const correctT = logs.filter(t => t.isCorrect).length;
    const accStr = totalT > 0 ? ((correctT / totalT) * 100).toFixed(2) : "0.00";
    const trialItrStr = overall && overall.trialBasedITR !== null ? overall.trialBasedITR.toFixed(4) : "";
    const stimItrStr = overall && overall.stimBasedITR !== null ? overall.stimBasedITR.toFixed(4) : "";
    const eegFatigueFinal = window.latestRealEEGResult?.fatigueProb !== null
        ? `${(window.latestRealEEGResult.fatigueProb * 100).toFixed(1)}%`
        : "N/A";

    const latestPerclosVal = Number(window.latestPerclosResult?.perclos ?? 0).toFixed(4);
    const latestVigilanceStr = window.latestPerclosResult?.vigilanceLevel || "High Vigilance";
    const latestCamRateStr = Number(window.latestPerclosResult?.detectionRatePct ?? 0).toFixed(1);

    const completedList = Array.isArray(state.completedConditions)
        ? state.completedConditions.join(" | ")
        : Object.keys(state.completedConditions || {}).join(" | ");

    const rows = [
        ["=== EXPERIMENT METADATA & OVERALL SUMMARY ==="],
        [
            "Subject_ID", "Age", "Gender", "Feedback_Mode", "Completed_Conditions",
            "Total_Trials", "Correct_Trials", "Overall_Accuracy_Pct",
            "Overall_Trial_ITR_bits_min", "Overall_Stim_ITR_bits_min",
            "Post_Mental_Fatigue_1to5", "Post_Eye_Fatigue_1to5", "EEG_Model_Fatigue",
            "Latest_PERCLOS_0to1", "Vigilance_Level", "Camera_Detection_Pct", "Notes"
        ],
        [
            escapeCsv(subId), escapeCsv(subAge), escapeCsv(subGender), escapeCsv(fbMode),
            escapeCsv(completedList || (typeof getCurrentConditionCode === "function" ? getCurrentConditionCode() : "-")),
            totalT, correctT, accStr, trialItrStr, stimItrStr,
            kss, eyeScore, escapeCsv(eegFatigueFinal),
            latestPerclosVal, escapeCsv(latestVigilanceStr), latestCamRateStr,
            escapeCsv(note || "-")
        ],
        [],
        ["=== PART 1: TRIAL-BY-TRIAL LOG (WITH ITR & TIMING) ==="],
        ...buildTrialLogRows(logs, subId, fbMode, N),
        [],
        ["=== PART 2: EVERY-5-TRIALS FATIGUE & BLOCK ITR CHECKPOINTS ==="],
        [
            "Trial_Checkpoint", "Condition", "Pattern", "Freq_Mode", "Feedback_Mode",
            "Mental_Fatigue_1to5", "Eye_Fatigue_1to5", "EEG_Fatigue_Pct",
            "PERCLOS_0to1", "Vigilance_Level", "Camera_Detection_Pct",
            "Block_Accuracy_Pct", "Timestamp"
        ]
    ];

    (state.fatigueCheckpointLogs || []).forEach(cp => {
        rows.push([
            cp.trialNum,
            escapeCsv(cp.condition),
            escapeCsv(cp.pattern),
            escapeCsv(cp.freqMode),
            escapeCsv(cp.feedbackMode),
            cp.mentalFatigue,
            cp.eyeFatigue,
            escapeCsv(cp.eegFatiguePct),
            cp.perclos ?? "0.0000",
            escapeCsv(cp.vigilanceLevel || "High Vigilance"),
            cp.cameraDetectionPct ?? "0.0",
            cp.blockAccuracyPct,
            escapeCsv(cp.timestamp)
        ]);
    });

    const csvContent = "\uFEFF" + rows.map(r => r.join(",")).join("\n");
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const filename = `SSVEP_FullReport_${subId}_${timestamp}.csv`;

    await uploadSessionToServer(
        filename,
        {
            subject_id: subId,
            age: subAge,
            gender: subGender,
            feedback_mode: fbMode
        },
        state.trialLogs || [],
        state.fatigueCheckpointLogs || [],
        kss,
        eyeScore
    );
    downloadCSVBlob(filename, csvContent);

    if (typeof showToast === "function") {
        showToast(`บันทึก Excel และดาวน์โหลดรายงาน ${filename} สำเร็จ`);
    }
}

async function exportSeparatedITRCSV(type = "trial") {
    const subId = (state.subject?.id || document.getElementById("sub-id")?.value || "SUB-01").trim() || "SUB-01";
    const fbMode = state.subject?.receiveFeedback !== false ? "With Feedback" : "Without Feedback";
    const logs = state.trialLogs || [];
    const checkpoints = state.fatigueCheckpointLogs || [];
    const N = typeof ITRCalculator !== "undefined" ? ITRCalculator.getSystemTargetCount() : 5;
    const grouped = ITRCalculator.computeGroupedSummaries(logs, checkpoints, N);

    let rows = [];
    let filename = `${subId}_${type}_log.csv`;

    if (type === "trial") {
        filename = `${subId}_trial_log.csv`;
        rows = buildTrialLogRows(logs, subId, fbMode, N);
    } else if (type === "target") {
        filename = `${subId}_target_summary.csv`;
        rows.push([
            "Participant_ID", "Target_Position", "Target_Label", "Fundamental_Freq", "Mixed_Freq",
            "Total_Trials", "Correct_Trials", "Incorrect_Trials", "Accuracy_Pct",
            "Avg_Stim_Time_Sec", "Avg_Total_Trial_Time_Sec",
            "Estimated_Stim_ITR_Score_bits_min", "Estimated_Trial_ITR_Score_bits_min", "Score_Type_Note"
        ]);
        ITRCalculator.computeTargetSummaries(logs, N).forEach(ts => {
            rows.push([
                escapeCsv(subId), escapeCsv(ts.targetPos), escapeCsv(ts.targetLabelTh),
                escapeCsv(ts.fundamentalFreq), escapeCsv(ts.mixedFreq),
                ts.totalTrials, ts.correctTrials, ts.incorrectTrials,
                ts.accuracyPct !== null ? ts.accuracyPct.toFixed(2) : "",
                ts.avgStimTimeSec !== null ? ts.avgStimTimeSec.toFixed(3) : "",
                ts.avgTotalTrialTimeSec !== null ? ts.avgTotalTrialTimeSec.toFixed(3) : "",
                ts.estimatedStimITRScore !== null ? ts.estimatedStimITRScore.toFixed(4) : "",
                ts.estimatedTrialITRScore !== null ? ts.estimatedTrialITRScore.toFixed(4) : "",
                escapeCsv(ts.scoreTypeNote)
            ]);
        });
    } else if (type === "block") {
        filename = `${subId}_block_summary.csv`;
        rows.push([
            "Participant_ID", "Feedback_Condition", "Condition", "Stimulus_Pattern", "Block_No",
            "Total_Trials", "Correct_Trials", "Incorrect_Trials", "Accuracy_Pct",
            "Avg_Stim_Time_Sec", "Avg_Total_Trial_Time_Sec",
            "Block_Stim_ITR_bits_min", "Block_Trial_ITR_bits_min",
            "Mental_Fatigue_1to5", "Eye_Fatigue_1to5", "EEG_Fatigue_Pct", "PERCLOS", "Timestamp"
        ]);
        grouped.blockSummaries.forEach(b => {
            rows.push([
                escapeCsv(b.participantId), escapeCsv(b.feedbackCondition), escapeCsv(b.condition),
                escapeCsv(b.stimulusPattern), b.blockNum,
                b.totalTrials, b.correctTrials, b.incorrectTrials,
                b.accuracyPct !== null ? b.accuracyPct.toFixed(2) : "",
                b.avgStimTimeSec !== null ? b.avgStimTimeSec.toFixed(3) : "",
                b.avgTotalTrialTimeSec !== null ? b.avgTotalTrialTimeSec.toFixed(3) : "",
                b.stimBasedITR !== null ? b.stimBasedITR.toFixed(4) : "",
                b.trialBasedITR !== null ? b.trialBasedITR.toFixed(4) : "",
                b.mentalFatigue ?? "", b.eyeFatigue ?? "", escapeCsv(b.eegFatiguePct ?? ""), b.perclos ?? "",
                escapeCsv(b.timestamp)
            ]);
        });
    } else if (type === "condition") {
        filename = `${subId}_condition_summary.csv`;
        rows.push([
            "Participant_ID", "Feedback_Condition", "Condition", "Stimulus_Pattern", "Frequency_Mode",
            "Total_Trials", "Correct_Trials", "Incorrect_Trials", "Accuracy_Pct",
            "Avg_Stim_Time_Sec", "Avg_Total_Trial_Time_Sec",
            "Condition_Stim_ITR_bits_min", "Condition_Trial_ITR_bits_min", "Timestamp"
        ]);
        grouped.conditionSummaries.forEach(c => {
            rows.push([
                escapeCsv(c.participantId), escapeCsv(c.feedbackCondition), escapeCsv(c.condition),
                escapeCsv(c.stimulusPattern), escapeCsv(c.freqMode),
                c.totalTrials, c.correctTrials, c.incorrectTrials,
                c.accuracyPct !== null ? c.accuracyPct.toFixed(2) : "",
                c.avgStimTimeSec !== null ? c.avgStimTimeSec.toFixed(3) : "",
                c.avgTotalTrialTimeSec !== null ? c.avgTotalTrialTimeSec.toFixed(3) : "",
                c.stimBasedITR !== null ? c.stimBasedITR.toFixed(4) : "",
                c.trialBasedITR !== null ? c.trialBasedITR.toFixed(4) : "",
                escapeCsv(c.timestamp)
            ]);
        });
    }

    const csvContent = "\uFEFF" + rows.map(r => r.join(",")).join("\n");

    await uploadSessionToServer(
        filename,
        { subject_id: subId, feedback_mode: fbMode },
        logs,
        checkpoints,
        null,
        null
    );
    downloadCSVBlob(filename, csvContent);

    if (typeof showToast === "function") {
        showToast(`ส่งออกไฟล์ ${filename} เรียบร้อยแล้ว`);
    }
}