/**
 * js/itr-calculator.js
 * โมดูลคำนวณ Information Transfer Rate (ITR) แบบ Real-time สำหรับ SSVEP-BCI
 */

const ITRCalculator = (() => {
    function calculate(N, P, T) {
        if (typeof N !== "number" || N <= 1) return null;
        if (typeof T !== "number" || T <= 0 || Number.isNaN(T)) return null;
        if (typeof P !== "number" || Number.isNaN(P)) return null;

        const pClamped = Math.max(0, Math.min(1, P));
        const log2 = (val) => Math.log(val) / Math.LN2;

        let bitsPerTrial = 0;
        if (pClamped === 1) {
            bitsPerTrial = log2(N);
        } else if (pClamped === 0) {
            bitsPerTrial = log2(N) + log2(1 / (N - 1));
        } else {
            bitsPerTrial = log2(N) + pClamped * log2(pClamped) + (1 - pClamped) * log2((1 - pClamped) / (N - 1));
        }

        const itr = (60 / T) * bitsPerTrial;
        return Number.isFinite(itr) ? Math.max(0, itr) : null;
    }

    function getTargets() {
        if (typeof StimulusEngine !== "undefined" && Array.isArray(StimulusEngine.TARGETS) && StimulusEngine.TARGETS.length > 1) {
            return StimulusEngine.TARGETS;
        }
        return [
            { pos: "top-center", single: 7, mixed: [7, 14] },
            { pos: "center-right", single: 8, mixed: [8, 16] },
            { pos: "center-bottom", single: 13, mixed: [13, 26] },
            { pos: "center-left", single: 6, mixed: [6, 18] },
            { pos: "center", single: 15, mixed: [15, 7.5] }
        ];
    }

    function getSystemTargetCount() {
        return getTargets().length;
    }

    function computeGroupMetrics(logs, N = getSystemTargetCount(), requireGroup = false) {
        const validLogs = Array.isArray(logs) ? logs : [];
        const total = validLogs.length;

        if (total === 0 || (requireGroup && total < 2)) {
            return {
                totalTrials: total,
                correctTrials: validLogs.filter(l => Number(l.isCorrect) === 1).length,
                incorrectTrials: validLogs.filter(l => Number(l.isCorrect) !== 1).length,
                accuracyPct: null,
                accuracyRatio: null,
                avgStimTimeSec: null,
                avgTotalTrialTimeSec: null,
                avgLatencyMs: null,
                stimBasedITR: null,
                trialBasedITR: null
            };
        }

        const correct = validLogs.filter(l => Number(l.isCorrect) === 1).length;
        const incorrect = total - correct;
        const P = correct / total;

        const sumStim = validLogs.reduce((acc, l) => acc + (Number(l.stimDurationSec) || Number(l.duration) || 0), 0);
        const sumTotal = validLogs.reduce((acc, l) => acc + (Number(l.totalTrialDurationSec) || Number(l.duration) || 0), 0);
        const sumLatency = validLogs.reduce((acc, l) => acc + (Number(l.processingLatencyMs) || 0), 0);

        const avgStimTimeSec = sumStim / total;
        const avgTotalTrialTimeSec = sumTotal / total;
        const avgLatencyMs = sumLatency / total;

        return {
            totalTrials: total,
            correctTrials: correct,
            incorrectTrials: incorrect,
            accuracyPct: P * 100,
            accuracyRatio: P,
            avgStimTimeSec,
            avgTotalTrialTimeSec,
            avgLatencyMs,
            stimBasedITR: calculate(N, P, avgStimTimeSec),
            trialBasedITR: calculate(N, P, avgTotalTrialTimeSec)
        };
    }

    function computeCumulativeTimeline(logs, N = getSystemTargetCount()) {
        const timeline = [];
        const validLogs = Array.isArray(logs) ? logs : [];
        for (let i = 0; i < validLogs.length; i++) {
            const slice = validLogs.slice(0, i + 1);
            const m = computeGroupMetrics(slice, N, false);
            timeline.push({
                stepIndex: i + 1,
                trialNum: validLogs[i].trialNum || (i + 1),
                blockNum: validLogs[i].blockNum || Math.ceil((i + 1) / 5),
                condition: validLogs[i].condition || "-",
                accuracyPct: m.accuracyPct,
                stimBasedITR: m.stimBasedITR,
                trialBasedITR: m.trialBasedITR
            });
        }
        return timeline;
    }

    function computeTargetSummaries(logs, N = getSystemTargetCount()) {
        return getTargets().map(t => {
            const tLogs = (logs || []).filter(l => (l.actualTarget || l.pos) === t.pos);
            const m = computeGroupMetrics(tLogs, N, false);
            return {
                targetPos: t.pos,
                targetLabelTh: (typeof TARGET_POS_THAI !== "undefined" && TARGET_POS_THAI[t.pos]) ? TARGET_POS_THAI[t.pos] : t.pos,
                fundamentalFreq: `${t.single} Hz`,
                mixedFreq: `${t.mixed.join(", ")} Hz`,
                totalTrials: m.totalTrials,
                correctTrials: m.correctTrials,
                incorrectTrials: m.incorrectTrials,
                accuracyPct: m.accuracyPct,
                avgStimTimeSec: m.avgStimTimeSec,
                avgTotalTrialTimeSec: m.avgTotalTrialTimeSec,
                estimatedStimITRScore: m.stimBasedITR,
                estimatedTrialITRScore: m.trialBasedITR,
                scoreTypeNote: "Estimated Target-Specific ITR-based Score (Not System-wide Standard ITR)"
            };
        });
    }

    function computeConfusionMatrix(logs) {
        const targets = getTargets();
        const positions = targets.map(t => t.pos);
        const matrix = {};
        positions.forEach(actual => {
            matrix[actual] = {};
            positions.forEach(p => { matrix[actual][p] = 0; });
            matrix[actual].no_signal = 0;
        });

        (logs || []).forEach(l => {
            const act = l.actualTarget || l.pos;
            const pred = l.predictedTarget || "no_signal";
            if (matrix[act]) {
                if (matrix[act][pred] !== undefined) {
                    matrix[act][pred] += 1;
                } else {
                    matrix[act].no_signal += 1;
                }
            }
        });

        return { positions, targets, matrix };
    }

    function computeGroupedSummaries(logs, checkpoints = [], N = getSystemTargetCount()) {
        const validLogs = Array.isArray(logs) ? logs : [];

        const blockMap = new Map();
        validLogs.forEach(l => {
            const bNum = l.blockNum || Math.ceil((l.trialNum || 1) / 5);
            const key = `${l.condition || "-"}|B${bNum}`;
            if (!blockMap.has(key)) blockMap.set(key, []);
            blockMap.get(key).push(l);
        });

        const blockSummaries = [];
        blockMap.forEach((bLogs) => {
            const first = bLogs[0];
            const bNum = first.blockNum || Math.ceil((first.trialNum || 1) / 5);
            const m = computeGroupMetrics(bLogs, N, false);
            const cp = (checkpoints || []).find(c => c.condition === first.condition && Number(c.trialNum) === bNum * 5);
            blockSummaries.push({
                participantId: first.participantId || "-",
                feedbackCondition: first.feedbackCondition || "With Feedback",
                condition: first.condition || "-",
                stimulusPattern: first.pattern || "-",
                blockNum: bNum,
                ...m,
                mentalFatigue: cp ? cp.mentalFatigue : null,
                eyeFatigue: cp ? cp.eyeFatigue : null,
                eegFatiguePct: cp ? cp.eegFatiguePct : null,
                perclos: cp ? cp.perclos : null,
                timestamp: bLogs[bLogs.length - 1]?.trialEndTime || new Date().toISOString()
            });
        });

        const condMap = new Map();
        validLogs.forEach(l => {
            const cKey = l.condition || "-";
            if (!condMap.has(cKey)) condMap.set(cKey, []);
            condMap.get(cKey).push(l);
        });

        const conditionSummaries = [];
        condMap.forEach((cLogs, condName) => {
            const first = cLogs[0];
            const m = computeGroupMetrics(cLogs, N, false);
            conditionSummaries.push({
                participantId: first.participantId || "-",
                feedbackCondition: first.feedbackCondition || "With Feedback",
                condition: condName,
                stimulusPattern: first.pattern || "-",
                freqMode: first.freqMode || "-",
                ...m,
                timestamp: cLogs[cLogs.length - 1]?.trialEndTime || new Date().toISOString()
            });
        });

        const withFbLogs = validLogs.filter(l => (l.feedbackCondition || "With Feedback") === "With Feedback");
        const withoutFbLogs = validLogs.filter(l => l.feedbackCondition === "Without Feedback");

        return {
            overallAll: computeGroupMetrics(validLogs, N, false),
            withFeedback: computeGroupMetrics(withFbLogs, N, false),
            withoutFeedback: computeGroupMetrics(withoutFbLogs, N, false),
            blockSummaries,
            conditionSummaries
        };
    }

    function computeHFITR(standardITR, factors = {}) {
        if (typeof standardITR !== "number" || Number.isNaN(standardITR)) return null;
        return {
            baseITR: standardITR,
            factors: {
                irritationScore: factors.irritationScore ?? null,
                visualFatigueScore: factors.visualFatigueScore ?? null,
                mentalFatigueScore: factors.mentalFatigueScore ?? null,
                eegFatigueProb: factors.eegFatigueProb ?? null,
                perclos: factors.perclos ?? null
            },
            hfITR: null,
            readyForModel: true
        };
    }

    return {
        calculate,
        getTargets,
        getSystemTargetCount,
        computeGroupMetrics,
        computeCumulativeTimeline,
        computeTargetSummaries,
        computeConfusionMatrix,
        computeGroupedSummaries,
        computeHFITR
    };
})();
