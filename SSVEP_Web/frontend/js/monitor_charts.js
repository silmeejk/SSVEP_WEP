/**
 * js/monitor_charts.js
 * วาดกราฟคลื่นไฟฟ้าสมอง (EEG 4 Channels: O1, Pz, Fz, O2) แบบเรียลไทม์ 250 Hz
 */

let eegAnimId = null;

const eegBuffers = [
    new Array(500).fill(0),
    new Array(500).fill(0),
    new Array(500).fill(0),
    new Array(500).fill(0)
];

let lastRealPacketAt = 0;

window.ingestRealEEGChannels = function (channels) {
    if (!Array.isArray(channels) || channels.length < 4) return;
    lastRealPacketAt = performance.now();

    // เติม 5 จุดต่อแพ็กเก็ต (50Hz * 5 = 250Hz) เพื่อให้กราฟเลื่อนด้วยความเร็ว 250Hz จริง
    for (let step = 0; step < 5; step++) {
        for (let ch = 0; ch < 4; ch++) {
            const val = Number(channels[ch]) || 0;
            eegBuffers[ch].push(val);
            if (eegBuffers[ch].length > 500) {
                eegBuffers[ch].shift();
            }
        }
    }
};

function startEEGMonitor() {
    if (eegAnimId) return;

    const canvas = document.getElementById("eeg-canvas");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");

    const colors = ["#0284c7", "#059669", "#4f46e5", "#d97706"];

    function drawFrame() {
        const rect = canvas.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
            const dpr = window.devicePixelRatio || 1;
            const targetW = Math.floor(rect.width * dpr);
            const targetH = Math.floor(rect.height * dpr);
            if (canvas.width !== targetW || canvas.height !== targetH) {
                canvas.width = targetW;
                canvas.height = targetH;
            }
        }

        const w = canvas.width;
        const h = canvas.height;
        const isDark = document.documentElement.classList.contains("dark");
        const hasRecentRealData = (performance.now() - lastRealPacketAt) < 1500;

        if (!hasRecentRealData) {
            for (let ch = 0; ch < 4; ch++) {
                eegBuffers[ch].push(0);
                if (eegBuffers[ch].length > 500) eegBuffers[ch].shift();
            }
        }

        ctx.fillStyle = isDark ? "#18181b" : "#ffffff";
        ctx.fillRect(0, 0, w, h);

        const rowH = h / 4;

        for (let ch = 0; ch < 4; ch++) {
            const centerY = rowH * ch + rowH / 2;

            ctx.strokeStyle = isDark ? "#27272a" : "#f1f5f9";
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(0, centerY);
            ctx.lineTo(w, centerY);
            ctx.stroke();

            if (ch > 0) {
                ctx.strokeStyle = isDark ? "#3f3f46" : "#e2e8f0";
                ctx.beginPath();
                ctx.moveTo(0, rowH * ch);
                ctx.lineTo(w, rowH * ch);
                ctx.stroke();
            }

            const buf = eegBuffers[ch];
            ctx.strokeStyle = hasRecentRealData ? colors[ch] : (isDark ? "#52525b" : "#cbd5e1");
            ctx.lineWidth = 1.6;
            ctx.beginPath();

            for (let i = 0; i < buf.length; i++) {
                const x = (i / (buf.length - 1)) * w;
                const clampedUv = Math.max(-100, Math.min(100, buf[i]));
                const y = centerY - (clampedUv / 100) * (rowH * 0.42);
                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
            }
            ctx.stroke();
        }

        eegAnimId = requestAnimationFrame(drawFrame);
    }

    eegAnimId = requestAnimationFrame(drawFrame);
}