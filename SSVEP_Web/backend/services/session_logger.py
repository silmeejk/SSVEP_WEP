import os
from datetime import datetime
from typing import Dict, Any, List
import pandas as pd


class SessionLogger:
    def __init__(self, export_dir: str = "data_exports"):
        self.export_dir = export_dir
        os.makedirs(self.export_dir, exist_ok=True)

    def save_session_excel(self, payload: Dict[str, Any]) -> str:
        subject_info = payload.get("subject_info") or {}
        sub_id = str(subject_info.get("subject_id", "SUB-01")).strip().replace(" ", "_") or "SUB-01"
        timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")

        raw_name = payload.get("filename") or f"{sub_id}_SSVEP_Report_{timestamp}.xlsx"
        safe_name = "".join(
            c for c in os.path.basename(raw_name) if c.isalnum() or c in ("-", "_", ".")
        ).strip()
        if safe_name.endswith(".csv"):
            safe_name = safe_name[:-4] + ".xlsx"
        elif not safe_name.endswith(".xlsx"):
            safe_name += ".xlsx"

        filepath = os.path.join(self.export_dir, safe_name)

        # Sheet 1: Metadata
        meta_row = {
            "Subject_ID": sub_id,
            "Age": subject_info.get("age", "-"),
            "Gender": subject_info.get("gender", "-"),
            "Feedback_Mode": subject_info.get("feedback_mode", "-"),
            "Final_Mental_Fatigue_1to5": payload.get("fatigue_score", "-"),
            "Final_Eye_Fatigue_1to5": payload.get("eye_fatigue_score", "-"),
            "Exported_At": datetime.now().isoformat(),
        }
        df_meta = pd.DataFrame([meta_row])

        # Sheet 2: Fatigue Checkpoints (ทุก 5 รอบ)
        checkpoints: List[Dict[str, Any]] = payload.get("fatigue_checkpoints") or []
        cp_rows = []
        for cp in checkpoints:
            p_val = float(cp.get("perclos", 0.0) or 0.0)
            vig = cp.get("vigilanceLevel") or cp.get("vigilance_level") or (
                "Low Vigilance" if p_val >= 0.5 else "High Vigilance"
            )
            cp_rows.append({
                "Condition": cp.get("condition", "-"),
                "Trial_No": cp.get("trialNum", cp.get("trial_num", 0)),
                "Mental_Fatigue_1to5": cp.get("mentalFatigue", cp.get("mental_fatigue", 3)),
                "Eye_Fatigue_1to5": cp.get("eyeFatigue", cp.get("eye_fatigue", 3)),
                "Will_Continue": "Yes" if cp.get("willContinue", True) else "No",
                "EEG_Fatigue_Pct": cp.get("eegFatiguePct", cp.get("eeg_fatigue_pct", 0)),
                "EEG_Fatigue_Level": cp.get("eegFatigueLevel", cp.get("eeg_fatigue_level", "-")),
                "PERCLOS_0to1": round(p_val, 4),
                "Vigilance_Level": vig,
                "Camera_Detection_Pct": round(
                    float(cp.get("cameraDetectionPct", cp.get("camera_detection_pct", 0)) or 0), 1
                ),
                "Timestamp": cp.get("timestamp", "-"),
            })
        df_checkpoints = pd.DataFrame(cp_rows)

        # Sheet 3: Trial-by-Trial Log (รวม Calibrated Threshold)
        trial_logs: List[Dict[str, Any]] = payload.get("trial_logs") or []
        trial_rows = []
        for idx, t in enumerate(trial_logs):
            trial_rows.append({
                "Participant_ID": t.get("participantId", sub_id),
                "Feedback_Condition": t.get("feedbackCondition", subject_info.get("feedback_mode", "-")),
                "Condition": t.get("condition", "-"),
                "Stimulus_Pattern": t.get("pattern", "-"),
                "Block_No": t.get("blockNum", (idx // 5) + 1),
                "Trial_No": t.get("trialNum", idx + 1),
                "Actual_Target": t.get("actualTarget", t.get("pos", "-")),
                "Predicted_Target": t.get("predictedTarget", "no_signal"),
                "Target_Frequency": t.get("freq", "-"),
                "Correct_0_1": 1 if t.get("isCorrect") else 0,
                "Stim_Duration_Sec": round(float(t.get("stimDurationSec", t.get("duration", 0)) or 0), 3),
                "Total_Trial_Duration_Sec": round(
                    float(t.get("totalTrialDurationSec", t.get("duration", 0)) or 0), 3
                ),
                "Processing_Latency_Ms": round(float(t.get("processingLatencyMs", 0) or 0), 1),
                "PERCLOS": t.get("perclos", "0.0000"),
                "Vigilance_Level": t.get("vigilanceLevel", "High Vigilance"),
                "Eye_State": t.get("eyeState", "Fixation"),
                "Calibrated_Threshold_L": t.get("calibratedThresholdL", 0.20),
                "Calibrated_Threshold_R": t.get("calibratedThresholdR", 0.20),
                "Default_Threshold": t.get("defaultThreshold", 0.20),
                "Trial_End_Time": t.get("trialEndTime", "-"),
            })
        df_trials = pd.DataFrame(trial_rows)

        # เขียนรวมลงไฟล์ Excel เดียว แยกเป็น 3 Sheets
        with pd.ExcelWriter(filepath, engine="openpyxl") as writer:
            df_meta.to_excel(writer, sheet_name="Metadata", index=False)
            df_trials.to_excel(writer, sheet_name="Trial_Log", index=False)
            df_checkpoints.to_excel(writer, sheet_name="Fatigue_Checkpoints", index=False)

        return filepath