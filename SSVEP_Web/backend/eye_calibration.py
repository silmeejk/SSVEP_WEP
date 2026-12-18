import os
import csv
from datetime import datetime
import numpy as np


class EyeCalibrationEngine:
    def __init__(self, csv_path="data/eye_calibration.csv"):
        self.csv_path = csv_path
        self.default_threshold = 0.20
        self.active_calibration = None  # เก็บค่าที่ PASS ล่าสุดใช้ร่วมกันทั้ง With / Without Feedback
        self.recent_validity = []       # Sliding window 60 เฟรมล่าสุดสำหรับเช็กก่อนเริ่มแต่ละ Set
        self.reset_session()

    def reset_session(self):
        self.samples = {
            "camera_check": {"total": 0, "valid": 0},
            "open_eyes":    {"total": 0, "valid": 0, "left": [], "right": []},
            "closed_eyes":  {"total": 0, "valid": 0, "left": [], "right": []},
            "val_open":     {"total": 0, "valid": 0, "left": [], "right": []},
            "val_closed":   {"total": 0, "valid": 0, "left": [], "right": []},
        }

    def add_frame(self, phase: str, elapsed_sec: float, left_ear: float, right_ear: float, is_valid: bool):
        """
        รับข้อมูลทีละเฟรมจาก Frontend ระหว่างทำ Calibration (30 วินาที)
        และตัดช่วงเปลี่ยนผ่าน (Transition 1.0 วินาทีแรก) ออกอัตโนมัติ
        """
        # กรองค่าผิดปกติ (Outlier)
        valid_frame = (
            bool(is_valid)
            and left_ear is not None
            and right_ear is not None
            and (0.02 < left_ear < 0.65)
            and (0.02 < right_ear < 0.65)
        )

        # เก็บ Sliding Window สำหรับตรวจคุณภาพก่อนเริ่มแต่ละ Set
        self.recent_validity.append(1 if valid_frame else 0)
        if len(self.recent_validity) > 60:
            self.recent_validity.pop(0)

        if phase == "camera_check":
            self.samples["camera_check"]["total"] += 1
            if valid_frame:
                self.samples["camera_check"]["valid"] += 1

        elif phase == "open_eyes" and elapsed_sec >= 1.0:
            self.samples["open_eyes"]["total"] += 1
            if valid_frame:
                self.samples["open_eyes"]["valid"] += 1
                self.samples["open_eyes"]["left"].append(left_ear)
                self.samples["open_eyes"]["right"].append(right_ear)

        elif phase == "closed_eyes" and elapsed_sec >= 1.0:
            self.samples["closed_eyes"]["total"] += 1
            if valid_frame:
                self.samples["closed_eyes"]["valid"] += 1
                self.samples["closed_eyes"]["left"].append(left_ear)
                self.samples["closed_eyes"]["right"].append(right_ear)

        elif phase == "validation":
            # 0–5 วินาที: สภาวะลืมตา (ตัด 1.0 วิแรก)
            if 1.0 <= elapsed_sec < 4.8:
                self.samples["val_open"]["total"] += 1
                if valid_frame:
                    self.samples["val_open"]["valid"] += 1
                    self.samples["val_open"]["left"].append(left_ear)
                    self.samples["val_open"]["right"].append(right_ear)
            # 5–10 วินาที: สภาวะหลับตา (ตัด 1.0 วิแรกหลังเปลี่ยนคำสั่ง)
            elif 6.0 <= elapsed_sec <= 10.0:
                self.samples["val_closed"]["total"] += 1
                if valid_frame:
                    self.samples["val_closed"]["valid"] += 1
                    self.samples["val_closed"]["left"].append(left_ear)
                    self.samples["val_closed"]["right"].append(right_ear)

    def evaluate_and_save(self, participant_id: str, session_id: str) -> dict:
        """
        คำนวณค่ามัธยฐาน, Threshold 80%, ประเมินเกณฑ์ PASS/FAIL และบันทึกลง CSV
        """
        # 1. คำนวณค่ามัธยฐาน (Median) แยกตาซ้าย-ขวา
        l_open = float(np.median(self.samples["open_eyes"]["left"])) if self.samples["open_eyes"]["left"] else 0.0
        r_open = float(np.median(self.samples["open_eyes"]["right"])) if self.samples["open_eyes"]["right"] else 0.0
        l_closed = float(np.median(self.samples["closed_eyes"]["left"])) if self.samples["closed_eyes"]["left"] else 0.0
        r_closed = float(np.median(self.samples["closed_eyes"]["right"])) if self.samples["closed_eyes"]["right"] else 0.0

        # 2. สูตร Individual EAR Threshold (80% Closure)
        l_thresh = l_open - 0.8 * (l_open - l_closed)
        r_thresh = r_open - 0.8 * (r_open - r_closed)

        # 3. คำนวณ Valid Eye Detection Rate (%)
        total_frames = sum(p["total"] for p in self.samples.values())
        valid_frames = sum(p["valid"] for p in self.samples.values())
        valid_rate = (valid_frames / total_frames * 100.0) if total_frames > 0 else 0.0

        # 4. คำนวณ Open–Closed EAR Separation (%)
        l_sep = ((l_open - l_closed) / l_open * 100.0) if l_open > 0 else 0.0
        r_sep = ((r_open - r_closed) / r_open * 100.0) if r_open > 0 else 0.0
        min_separation = min(l_sep, r_sep)

        # 5. คำนวณ Validation Accuracy แยกแต่ละสภาวะ (ข้อมูลคนละช่วงกับ Calibration)
        vo_l = np.array(self.samples["val_open"]["left"])
        vo_r = np.array(self.samples["val_open"]["right"])
        open_acc = float(np.mean((vo_l >= l_thresh) & (vo_r >= r_thresh)) * 100.0) if len(vo_l) > 0 else 0.0

        vc_l = np.array(self.samples["val_closed"]["left"])
        vc_r = np.array(self.samples["val_closed"]["right"])
        closed_acc = float(np.mean((vc_l < l_thresh) & (vc_r < r_thresh)) * 100.0) if len(vc_l) > 0 else 0.0
        overall_val_acc = (open_acc + closed_acc) / 2.0

        # 6. ตรวจสอบเกณฑ์ PASS / FAIL
        fail_reasons = []
        if l_open <= l_closed or r_open <= r_closed:
            fail_reasons.append("Open EAR ไม่มากกว่า Closed EAR")
        if valid_rate < 95.0:
            fail_reasons.append(f"Valid Eye Detection ต่ำกว่า 95% ({valid_rate:.1f}%)")
        if min_separation < 50.0:
            fail_reasons.append(f"Open–Closed Separation ต่ำกว่า 50% ({min_separation:.1f}%)")
        if open_acc < 95.0 or closed_acc < 95.0:
            fail_reasons.append(f"Validation Accuracy ต่ำกว่า 95% (Open: {open_acc:.1f}%, Closed: {closed_acc:.1f}%)")

        status = "PASS" if len(fail_reasons) == 0 else "FAIL"

        result = {
            "participant_id": participant_id,
            "session_id": session_id,
            "timestamp": datetime.now().isoformat(),
            "left_open_ear": round(l_open, 4),
            "right_open_ear": round(r_open, 4),
            "left_closed_ear": round(l_closed, 4),
            "right_closed_ear": round(r_closed, 4),
            "left_ear_threshold": round(l_thresh, 4),
            "right_ear_threshold": round(r_thresh, 4),
            "default_ear_threshold": self.default_threshold,
            "valid_frame_rate": round(valid_rate, 2),
            "separation_rate": round(min_separation, 2),
            "open_val_accuracy": round(open_acc, 2),
            "closed_val_accuracy": round(closed_acc, 2),
            "validation_accuracy": round(overall_val_acc, 2),
            "calibration_status": status,
            "fail_reasons": fail_reasons,
        }

        if status == "PASS":
            self.active_calibration = result

        self._append_to_csv(result)
        return result

    def verify_before_set(self) -> dict:
        """ใช้ตรวจสอบก่อนเริ่ม Set (With Feedback / Without Feedback)"""
        if not self.active_calibration or self.active_calibration["calibration_status"] != "PASS":
            return {"ok": False, "reason": "ยังไม่มีผล Calibration ที่ผ่านเกณฑ์ (PASS)"}
        current_valid = (sum(self.recent_validity) / len(self.recent_validity) * 100.0) if self.recent_validity else 0.0
        if current_valid < 95.0:
            return {"ok": False, "reason": f"คุณภาพการตรวจจับดวงตาปัจจุบันต่ำกว่า 95% ({current_valid:.1f}%)"}
        return {"ok": True, "calibration": self.active_calibration}

    def compute_trial_perclos(self, ear_frames: list) -> dict:
        """
        คำนวณ PERCLOS ในแต่ละ Trial เทียบทั้ง Individual Threshold และ Default 0.20
        โดยใช้เกณฑ์ตัดสินเดียวกันคือ ตาซ้ายและตาขวาต้องต่ำกว่าเกณฑ์พร้อมกัน
        ear_frames: list of tuple (left_ear, right_ear)
        """
        if not ear_frames:
            return {"perclos_calibrated": 0.0, "perclos_default": 0.0}

        l_th = self.active_calibration["left_ear_threshold"] if self.active_calibration else self.default_threshold
        r_th = self.active_calibration["right_ear_threshold"] if self.active_calibration else self.default_threshold

        arr = np.array(ear_frames)  # shape: (N, 2)
        closed_cal = np.sum((arr[:, 0] < l_th) & (arr[:, 1] < r_th))
        closed_def = np.sum((arr[:, 0] < self.default_threshold) & (arr[:, 1] < self.default_threshold))
        total = len(arr)

        return {
            "perclos_calibrated": round(float(closed_cal / total * 100.0), 2),
            "perclos_default": round(float(closed_def / total * 100.0), 2),
        }

    def _append_to_csv(self, res: dict):
        os.makedirs(os.path.dirname(self.csv_path) or ".", exist_ok=True)
        file_exists = os.path.isfile(self.csv_path)
        headers = [
            "Participant ID", "Session ID", "Timestamp",
            "Left Open EAR", "Right Open EAR",
            "Left Closed EAR", "Right Closed EAR",
            "Left EAR Threshold", "Right EAR Threshold",
            "Valid Frame Rate", "Validation Accuracy", "Calibration Status"
        ]
        row = [
            res["participant_id"], res["session_id"], res["timestamp"],
            res["left_open_ear"], res["right_open_ear"],
            res["left_closed_ear"], res["right_closed_ear"],
            res["left_ear_threshold"], res["right_ear_threshold"],
            res["valid_frame_rate"], res["validation_accuracy"], res["calibration_status"]
        ]
        with open(self.csv_path, mode="a", newline="", encoding="utf-8-sig") as f:
            writer = csv.writer(f)
            if not file_exists:
                writer.writerow(headers)
            writer.writerow(row)