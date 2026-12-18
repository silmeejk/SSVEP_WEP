import os
import sys
import time
import socket
import asyncio
import subprocess
import traceback
from pathlib import Path
from datetime import datetime
from typing import Optional, Dict, Any, List
from contextlib import asynccontextmanager

from fastapi import FastAPI, WebSocket, WebSocketDisconnect, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from pydantic import BaseModel

# เพิ่ม Path ของโฟลเดอร์ backend, devices, services และโฟลเดอร์ราก
BACKEND_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = BACKEND_DIR.parent
for p in [
    str(BACKEND_DIR),
    str(BACKEND_DIR / "devices"),
    str(BACKEND_DIR / "services"),
    str(PROJECT_ROOT),
]:
    if p not in sys.path:
        sys.path.insert(0, p)

try:
    import config
    EEG_SAMPLING_RATE = getattr(config, "EEG_SAMPLING_RATE", 250)
except Exception:
    EEG_SAMPLING_RATE = 250

DATA_EXPORTS_DIR = BACKEND_DIR / "data_exports"
DATA_EXPORTS_DIR.mkdir(parents=True, exist_ok=True)

from eye_calibration import EyeCalibrationEngine
from services.session_logger import SessionLogger

cal_engine = EyeCalibrationEngine(csv_path=str(DATA_EXPORTS_DIR / "eye_calibration.csv"))
session_logger = SessionLogger(export_dir=str(DATA_EXPORTS_DIR))


class CalFramePayload(BaseModel):
    phase: str
    elapsed_sec: float
    left_ear: Optional[float] = None
    right_ear: Optional[float] = None
    is_valid: bool = False


class CalFinishPayload(BaseModel):
    participant_id: str = "SUB-01"
    session_id: str = "SESSION-01"


# ==============================================================================
# 1. ระบบเชื่อมต่อบอร์ดรับสัญญาณสมอง (Unicorn Hybrid Black + Auto LSL Launcher)
# ==============================================================================
class UnicornManager:
    def __init__(self):
        self.device = None
        self.lsl_process: Optional[subprocess.Popen] = None
        self.connected = False
        self.mode = "DISCONNECTED"
        self.device_name = "Unicorn EEG (Disconnected)"
        self.error_msg = ""
        self.latest_fatigue_pct: Optional[float] = None

    def _find_lsl_streamer_script(self) -> Optional[Path]:
        candidates = [
            PROJECT_ROOT / "s3e1_bci_core.py",
            BACKEND_DIR / "s3e1_bci_core.py",
            BACKEND_DIR / "services" / "s3e1_bci_core.py",
        ]
        for path in candidates:
            if path.exists():
                return path
        return None

    def _start_lsl_streamer_background(self):
        """เปิดสคริปต์ดึงสัญญาณหมวก Unicorn -> LSL ในเบื้องหลังอัตโนมัติ"""
        script_path = self._find_lsl_streamer_script()
        if not script_path:
            print("[EEG] ไม่พบไฟล์ s3e1_bci_core.py")
            return
        try:
            env = os.environ.copy()
            env["PYTHONIOENCODING"] = "utf-8"
            self.lsl_process = subprocess.Popen(
                [sys.executable, "-u", str(script_path)],
                cwd=str(script_path.parent),
                env=env,
            )
            print(f"[EEG] เปิดตัวรับสัญญาณเบื้องหลัง ({script_path.name}) อัตโนมัติแล้ว")
            time.sleep(2.0)
        except Exception as e:
            print(f"[EEG] ไม่สามารถเปิดสคริปต์เบื้องหลังอัตโนมัติ: {e}")

    def initialize(self):
        self._start_lsl_streamer_background()

        try:
            from unicorn_eeg import UnicornEEGDevice  # type: ignore
            self.device = UnicornEEGDevice()
            self.device.connect(allow_simulation=False)
            raw_mode = getattr(self.device, "mode", "DISCONNECTED")
            self.connected = (raw_mode == "UNICORN_LIVE")
            self.mode = "UNICORN_LIVE" if self.connected else "DISCONNECTED"
            if self.connected:
                self.device_name = getattr(self.device, "device_name", "Core4_EEG (LSL: O1, Pz, Fz, O2)")
                print(f"[EEG] เชื่อมต่อ {self.device_name} สำเร็จ")
            else:
                self.device_name = "Unicorn EEG (Disconnected)"
                print("[EEG] ยังไม่พบหมวก Unicorn กำลังรอสัญญาณเชื่อมต่อจริง...")
        except Exception as e:
            self.connected = False
            self.mode = "DISCONNECTED"
            self.error_msg = str(e)
            print(f"[EEG] ยังไม่พบหมวก Unicorn: {e}")

    def _try_reconnect_if_needed(self):
        if self.connected and self.device is not None and getattr(self.device, "mode", "") == "UNICORN_LIVE":
            return
        try:
            if self.device is None:
                from unicorn_eeg import UnicornEEGDevice  # type: ignore
                self.device = UnicornEEGDevice()
            self.device.connect(allow_simulation=False)
            if getattr(self.device, "mode", "") == "UNICORN_LIVE":
                self.connected = True
                self.mode = "UNICORN_LIVE"
                self.device_name = getattr(self.device, "device_name", "Core4_EEG (LSL: O1, Pz, Fz, O2)")
                print(f"[EEG] เชื่อมต่อ LSL '{self.device_name}' สำเร็จแล้ว")
        except Exception:
            self.connected = False
            self.mode = "DISCONNECTED"

    def get_latest_packet(self) -> Dict[str, Any]:
        if self.device is not None:
            try:
                pkt = self.device.read_sample()
                if isinstance(pkt, dict) and "channels" in pkt:
                    is_live = (pkt.get("mode") == "UNICORN_LIVE")
                    self.mode = "UNICORN_LIVE" if is_live else "DISCONNECTED"
                    self.connected = is_live
                    qualities = pkt.get("quality", [0, 0, 0, 0]) if is_live else [0, 0, 0, 0]
                    avg_q = sum(qualities) / len(qualities) if qualities else 0
                    return {
                        "channels": pkt["channels"] if is_live else [0.0, 0.0, 0.0, 0.0],
                        "quality": qualities,
                        "signal_quality_ok": is_live and (avg_q >= 60),
                        "mode": self.mode,
                        "connected": self.connected,
                        "fatigue_prob": (self.latest_fatigue_pct / 100.0) if self.latest_fatigue_pct is not None else None,
                        "fatigue_label": (
                            "Fatigue" if (self.latest_fatigue_pct is not None and self.latest_fatigue_pct >= 50.0)
                            else "Normal"
                        ),
                    }
            except Exception:
                pass

        self.connected = False
        self.mode = "DISCONNECTED"
        return {
            "channels": [0.0, 0.0, 0.0, 0.0],
            "quality": [0, 0, 0, 0],
            "signal_quality_ok": False,
            "mode": "DISCONNECTED",
            "connected": False,
            "fatigue_prob": None,
            "fatigue_label": "Normal",
        }

    def start_trial(self):
        if self.device is not None and hasattr(self.device, "start_trial_capture"):
            try:
                self.device.start_trial_capture()
            except Exception as e:
                print(f"[EEG] start_trial_capture error: {e}")

    def analyze_trial(self, condition: str, target_pos: str) -> Dict[str, Any]:
        freq_mode = "Mixed" if ("Mixed" in condition or "Harmonic" in condition or "ผสม" in condition) else "Fundamental"

        if self.connected and self.device is not None and hasattr(self.device, "stop_and_analyze_trial"):
            try:
                res = self.device.stop_and_analyze_trial(freq_mode=freq_mode)
                if isinstance(res, dict) and res.get("predicted_pos"):
                    f_pct = float(res.get("eeg_fatigue_pct", 0.0))
                    self.latest_fatigue_pct = f_pct
                    return {
                        "predicted_pos": res["predicted_pos"],
                        "confidence": res.get("cca_score", 0.0),
                        "cca_score": res.get("cca_score", 0.0),
                        "eeg_fatigue_pct": f_pct,
                        "fatigue_prob": round(f_pct / 100.0, 4),
                        "fatigue_label": "Fatigue" if f_pct >= 50.0 else "Normal",
                        "source": "UNICORN_LIVE",
                    }
            except Exception as e:
                print(f"[EEG] stop_and_analyze_trial error: {e}")

        return {
            "predicted_pos": None,
            "confidence": 0.0,
            "cca_score": 0.0,
            "eeg_fatigue_pct": 0.0,
            "fatigue_prob": None,
            "fatigue_label": "Normal",
            "source": "DISCONNECTED",
        }

    def close(self):
        if self.device is not None and hasattr(self.device, "disconnect"):
            try:
                self.device.disconnect()
            except Exception:
                pass
        if self.lsl_process is not None:
            try:
                self.lsl_process.terminate()
                self.lsl_process.wait(timeout=2)
            except Exception:
                try:
                    self.lsl_process.kill()
                except Exception:
                    pass
            self.lsl_process = None


eeg_manager = UnicornManager()


@asynccontextmanager
async def lifespan(app: FastAPI):
    print("=" * 64)
    print("กำลังเริ่มต้นระบบ SSVEP BCI & Fatigue Assessment Server...")
    eeg_manager.initialize()
    print(f"โฟลเดอร์จัดเก็บข้อมูล Excel: {DATA_EXPORTS_DIR}")
    print("เปิดหน้าเว็บได้ที่: http://127.0.0.1:8000")
    print("=" * 64)
    yield
    print("กำลังปิดการเชื่อมต่ออุปกรณ์และโปรเซสทั้งหมด...")
    eeg_manager.close()


app = FastAPI(
    title="SSVEP BCI & Mental Fatigue Assessment API",
    version="2.6.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class SessionExportPayload(BaseModel):
    filename: Optional[str] = None
    csv_content: Optional[str] = None
    subject_info: Optional[Dict[str, Any]] = None
    trial_logs: Optional[List[Dict[str, Any]]] = None
    fatigue_checkpoints: Optional[List[Dict[str, Any]]] = None
    fatigue_score: Optional[int] = None
    eye_fatigue_score: Optional[int] = None


# ==============================================================================
# 2. REST API ENDPOINTS
# ==============================================================================
@app.post("/api/cal/reset")
def cal_reset():
    cal_engine.reset_session()
    return {"status": "reset"}


@app.post("/api/cal/frame")
def cal_add_frame(payload: CalFramePayload):
    cal_engine.add_frame(
        phase=payload.phase,
        elapsed_sec=payload.elapsed_sec,
        left_ear=payload.left_ear,
        right_ear=payload.right_ear,
        is_valid=payload.is_valid,
    )
    return {"ok": True}


@app.post("/api/cal/finish")
def cal_finish(payload: CalFinishPayload):
    return cal_engine.evaluate_and_save(
        participant_id=payload.participant_id,
        session_id=payload.session_id,
    )


@app.get("/api/cal/verify-set")
def cal_verify_set():
    return cal_engine.verify_before_set()


@app.get("/api/health")
def health_check():
    return {
        "status": "ok",
        "eeg_mode": eeg_manager.mode,
        "connected": eeg_manager.connected,
        "device": eeg_manager.device_name,
        "sampling_rate": EEG_SAMPLING_RATE,
    }


@app.post("/api/save-session")
def save_experiment_session(payload: SessionExportPayload):
    try:
        data = payload.model_dump() if hasattr(payload, "model_dump") else payload.dict()
        file_path = session_logger.save_session_excel(data)
        return {
            "status": "saved",
            "filename": os.path.basename(file_path),
            "path": str(file_path),
        }
    except Exception as e:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"บันทึกไฟล์ Excel ไม่สำเร็จ: {e}")


# ==============================================================================
# 3. WEBSOCKET REAL-TIME STREAMING (/ws/eeg และ /ws/stream)
# ==============================================================================
async def _handle_eeg_websocket(websocket: WebSocket):
    await websocket.accept()
    send_lock = asyncio.Lock()

    async def safe_send(data: Dict[str, Any]):
        async with send_lock:
            await websocket.send_json(data)

    exp_state = {
        "is_running": False,
        "phase": "IDLE",
        "condition": "",
        "trial_num": 0,
        "target_pos": "center",
    }
    subject_info = {}

    # ส่งสถานะเริ่มต้นทันทีที่เชื่อมต่อ
    await safe_send({
        "type": "STATUS",
        "unicorn_connected": eeg_manager.connected,
        "device": eeg_manager.device_name,
    })

    async def receive_from_frontend():
        try:
            while True:
                msg = await websocket.receive_json()
                if not isinstance(msg, dict):
                    continue

                msg_type = msg.get("type")
                if msg_type == "SUBJECT_INFO" and isinstance(msg.get("data"), dict):
                    subject_info.update(msg["data"])
                    continue

                # รองรับทั้งรูปแบบ {type: "EXP_STATUS", data: {...}} และรูปแบบส่งตรง
                status_data = msg.get("data") if (msg_type == "EXP_STATUS" and isinstance(msg.get("data"), dict)) else msg

                prev_phase = exp_state.get("phase")
                exp_state.update(status_data)
                curr_phase = exp_state.get("phase")

                if curr_phase == "STIM" and prev_phase != "STIM":
                    eeg_manager.start_trial()

                if curr_phase == "TRIAL_END":
                    result = eeg_manager.analyze_trial(
                        condition=exp_state.get("condition", ""),
                        target_pos=exp_state.get("target_pos", "center"),
                    )
                    await safe_send({
                        "type": "TRIAL_RESULT",
                        "trial_num": exp_state.get("trial_num", 0),
                        **result,
                    })
        except WebSocketDisconnect:
            pass
        except Exception:
            pass

    receiver_task = asyncio.create_task(receive_from_frontend())
    reconnect_tick = 0

    try:
        while True:
            # ลองค้นหาสตรีม LSL ใหม่ทุก ๆ ~2 วินาที หากยังไม่เชื่อมต่อ
            if not eeg_manager.connected:
                reconnect_tick += 1
                if reconnect_tick >= 50:
                    reconnect_tick = 0
                    await asyncio.to_thread(eeg_manager._try_reconnect_if_needed)

            eeg_pkt = eeg_manager.get_latest_packet()

            await safe_send({
                "type": "EEG_DATA",
                "timestamp": datetime.now().isoformat(),
                "unicorn_connected": eeg_pkt["connected"],
                "signal_quality_ok": eeg_pkt["signal_quality_ok"],
                "channels": eeg_pkt["channels"],
                "quality": eeg_pkt["quality"],
                "fatigue_prob": eeg_pkt["fatigue_prob"],
                "fatigue_label": eeg_pkt["fatigue_label"],
                "eeg": eeg_pkt,
                "experiment": exp_state,
            })
            # ส่งที่ ~50Hz เพื่อให้กราฟลื่นไหลและอัปเดตสถานะไว
            await asyncio.sleep(0.02)
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        receiver_task.cancel()


@app.websocket("/ws/eeg")
async def websocket_eeg(websocket: WebSocket):
    await _handle_eeg_websocket(websocket)


@app.websocket("/ws/stream")
async def websocket_stream(websocket: WebSocket):
    await _handle_eeg_websocket(websocket)


# ==============================================================================
# 4. SERVE FRONTEND STATIC FILES (HTML / CSS / JS)
# ==============================================================================
FRONTEND_DIR = PROJECT_ROOT / "frontend"
if not FRONTEND_DIR.exists():
    FRONTEND_DIR = PROJECT_ROOT


@app.get("/")
def serve_index():
    index_file = FRONTEND_DIR / "index.html"
    if index_file.exists():
        return FileResponse(str(index_file))
    return {"message": "SSVEP BCI Backend Server is running."}


@app.get("/subject_display.html")
def serve_subject_display():
    sub_file = FRONTEND_DIR / "subject_display.html"
    if sub_file.exists():
        return FileResponse(str(sub_file))
    raise HTTPException(status_code=404, detail="subject_display.html not found")


if FRONTEND_DIR.exists():
    app.mount("/", StaticFiles(directory=str(FRONTEND_DIR), html=True), name="frontend")


def _is_port_in_use(host: str, port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.3)
        return s.connect_ex((host, port)) == 0


if __name__ == "__main__":
    import uvicorn

    HOST = "127.0.0.1"
    PORT = 8000

    if os.name == "nt" and _is_port_in_use(HOST, PORT):
        try:
            cmd = f"Get-NetTCPConnection -LocalPort {PORT} -ErrorAction SilentlyContinue | ForEach-Object {{ Stop-Process -Id $_.OwningProcess -Force }}"
            subprocess.run(["powershell", "-NoProfile", "-Command", cmd], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            time.sleep(0.6)
        except Exception:
            pass

    uvicorn.run("main:app", host=HOST, port=PORT, reload=False)