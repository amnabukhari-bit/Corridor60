import csv
import io
import json
import os
import shutil
import subprocess
import sys
import numpy as np
from datetime import datetime
from flask import Flask, jsonify, render_template, request

BENCH_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "benchmarks")
if BENCH_DIR not in sys.path:
    sys.path.insert(0, BENCH_DIR)

from traffic_generator import HIGHWAY_ZONES, WEATHER_LIMIT_FACTOR, generate_traffic_data
from speed_sequential import run_sequential, run_sequential_pure_loop
from speed_cuda import run_cuda_benchmark

app = Flask(__name__)

# In-memory driver offense history & last runs leaderboard
DRIVER_HISTORY = {}
RUN_LEADERBOARD = []

# Smart City 6-Zone Irregular Loop Config (2.0 km per zone = 12.0 km total)
CITY_ZONES = [
    {"id": 0, "cam": "A", "name": "CAM A → B", "type": "School Zone",   "dist_km": 2.0, "base_limit": 30.0, "has_hump": True,  "color": "#f59e0b"},
    {"id": 1, "cam": "B", "name": "CAM B → C", "type": "Hospital Zone", "dist_km": 2.0, "base_limit": 40.0, "has_hump": True,  "color": "#38bdf8"},
    {"id": 2, "cam": "C", "name": "CAM C → D", "type": "Residential",   "dist_km": 2.0, "base_limit": 50.0, "has_hump": False, "color": "#34d399"},
    {"id": 3, "cam": "D", "name": "CAM D → E", "type": "Downtown",      "dist_km": 2.0, "base_limit": 60.0, "has_hump": False, "color": "#818cf8"},
    {"id": 4, "cam": "E", "name": "CAM E → F", "type": "School Zone 2", "dist_km": 2.0, "base_limit": 30.0, "has_hump": True,  "color": "#f59e0b"},
    {"id": 5, "cam": "F", "name": "CAM F → A", "type": "Arterial Loop", "dist_km": 2.0, "base_limit": 70.0, "has_hump": False, "color": "#2dd4bf"},
]


def find_mpiexec():
    win_default = r"C:\Program Files\Microsoft MPI\Bin\mpiexec.exe"
    if os.path.exists(win_default):
        return win_default
    return shutil.which("mpiexec") or shutil.which("mpirun")


def run_mpi_once(num_vehicles: int, ranks: int, weather: str):
    mpi_bin = find_mpiexec()
    if not mpi_bin:
        return None
    script = os.path.join(BENCH_DIR, "speed_mpi.py")
    cmd = [mpi_bin, "-n", str(ranks), sys.executable, script, "--vehicles", str(num_vehicles), "--weather", weather]
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=35)
        if proc.returncode == 0 and proc.stdout.strip():
            return json.loads(proc.stdout.strip().splitlines()[-1])
    except Exception:
        pass
    return None


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/api/zones", methods=["GET"])
def get_zones():
    weather = str(request.args.get("weather", "clear"))
    factor = float(WEATHER_LIMIT_FACTOR.get(weather, 1.0))
    zones_out = []
    for z in CITY_ZONES:
        adj_limit = max(20.0, round(z["base_limit"] * factor, 1))
        zones_out.append({**z, "active_limit": adj_limit})
    return jsonify({"weather": weather, "factor": factor, "zones": zones_out})


@app.route("/api/leaderboard", methods=["GET"])
def get_leaderboard():
    return jsonify({"runs": RUN_LEADERBOARD[-5:][::-1]})


@app.route("/api/evaluate", methods=["POST"])
def evaluate_run():
    payload = request.get_json(force=True)
    plate = str(payload.get("plate", "ICT-2026")).strip().upper() or "ICT-2026"
    weather = str(payload.get("weather", "clear"))
    is_emergency = bool(payload.get("is_emergency", False))
    isa_used = bool(payload.get("isa_enabled", False))
    peak_speed = float(payload.get("peak_speed", 60.0))
    lane_weaving = bool(payload.get("lane_weaving", False))
    wrong_way = bool(payload.get("wrong_way", False))
    batch_size = int(payload.get("batch_size", 100_000))
    mpi_ranks = int(payload.get("mpi_ranks", 4))

    factor = float(WEATHER_LIMIT_FACTOR.get(weather, 1.0))
    zone_inputs = payload.get("zone_stats")  # list of {id, t_min, exit_speed}

    zone_results = []
    total_dist = 0.0
    total_time_min = 0.0
    any_overspeed = False
    any_brake_trap = False
    max_over = 0.0

    if isinstance(zone_inputs, list) and len(zone_inputs) > 0:
        for z_in in zone_inputs:
            zid = int(z_in.get("id", 0)) % len(CITY_ZONES)
            z_cfg = CITY_ZONES[zid]
            dist_km = float(z_in.get("dist_km", z_cfg["dist_km"]))
            t_min = max(0.05, float(z_in.get("t_min", 2.0)))
            exit_spd = float(z_in.get("exit_speed", 30.0))
            lim = max(20.0, round(z_cfg["base_limit"] * factor, 1))
            avg_spd = dist_km / (t_min / 60.0)
            overspeed = avg_spd > lim
            brake_trap = (exit_spd <= lim) and (avg_spd > lim)
            if overspeed:
                any_overspeed = True
                max_over = max(max_over, avg_spd - lim)
            if brake_trap:
                any_brake_trap = True
            total_dist += dist_km
            total_time_min += t_min
            zone_results.append({
                "id": zid,
                "name": z_cfg["name"],
                "type": z_cfg["type"],
                "limit_kmh": lim,
                "avg_speed_kmh": round(avg_spd, 2),
                "exit_speed_kmh": round(exit_spd, 2),
                "t_min": round(t_min, 2),
                "overspeed": overspeed,
                "brake_trap": brake_trap,
            })
        avg_overall = total_dist / max(total_time_min / 60.0, 1e-4)
        overall_limit = round(sum(z["limit_kmh"] for z in zone_results) / len(zone_results), 1)
    else:
        # Backward compatible v3 payload
        seg1_km = float(payload.get("seg1_km", 5.0))
        seg2_km = float(payload.get("seg2_km", 5.0))
        t_ab_min = max(0.05, float(payload.get("t_ab_min", 5.0)))
        t_bc_min = max(0.05, float(payload.get("t_bc_min", 5.0)))
        exit_b_speed = float(payload.get("exit_b_speed", 55.0))
        exit_c_speed = float(payload.get("exit_c_speed", 55.0))
        overall_limit = max(30.0, round(60.0 * factor, 1))
        avg_ab = seg1_km / (t_ab_min / 60.0)
        avg_bc = seg2_km / (t_bc_min / 60.0)
        avg_overall = (seg1_km + seg2_km) / ((t_ab_min + t_bc_min) / 60.0)
        any_brake_trap = ((exit_b_speed <= overall_limit) and (avg_ab > overall_limit)) or (
            (exit_c_speed <= overall_limit) and (avg_bc > overall_limit)
        )
        any_overspeed = (avg_ab > overall_limit) or (avg_bc > overall_limit) or (avg_overall > overall_limit)
        max_over = max(0.0, avg_ab - overall_limit, avg_bc - overall_limit, avg_overall - overall_limit)
        total_time_min = t_ab_min + t_bc_min

    clone_suspect = (avg_overall > 250.0) or (peak_speed > 260.0)
    violated_zones = sum(1 for z in zone_results if z["overspeed"])
    yoyo_driver = any_brake_trap and violated_zones >= 2

    reasons = []
    if any_brake_trap:
        reasons.append("Brake-Trap")
    if yoyo_driver:
        reasons.append("Multi-Zone Yo-Yo")
    if clone_suspect:
        reasons.append("Clone-Plate (>250 km/h)")
    if lane_weaving:
        reasons.append("Lane-Weaving")
    if wrong_way:
        reasons.append("Wrong-Way")
    if any_overspeed and not reasons:
        reasons.append("Overspeeding")
    if isa_used and not any_overspeed:
        reasons.append("ISA Shield Active")

    history = DRIVER_HISTORY.setdefault(plate, {"offenses": 0, "points": 100, "total_fine": 0})
    fine = 0
    points_lost = 0
    verdict = "CLEARED"

    if is_emergency:
        verdict = "EXEMPT (GREEN WAVE)"
        reasons = ["Emergency Vehicle"]
    elif clone_suspect:
        verdict = "CLONE-PLATE / IMPOSSIBLE TRAVEL"
        history["offenses"] += 1
        fine = 15000
        points_lost = 35
    elif wrong_way:
        verdict = "WRONG-WAY VIOLATION"
        history["offenses"] += 1
        fine = 8000
        points_lost = 25
    elif any_overspeed or lane_weaving:
        history["offenses"] += 1
        weave_extra = 2500 if lane_weaving else 0
        school_penalty = sum(1500 for z in zone_results if z["overspeed"] and "School" in z["type"])
        if history["offenses"] == 1:
            verdict = "FIRST OFFENSE E-CHALLAN"
            fine = int(2000 + max_over * 60 + weave_extra + school_penalty)
            points_lost = 10 + (5 if lane_weaving else 0) + (5 if school_penalty > 0 else 0)
        elif history["offenses"] == 2:
            verdict = "STANDARD E-CHALLAN"
            fine = int(3500 + max_over * 85 + weave_extra + school_penalty)
            points_lost = 20 + (5 if lane_weaving else 0)
        else:
            verdict = f"REPEAT OFFENDER (#{history['offenses']}) 1.5x"
            fine = int((4000 + max_over * 100 + weave_extra + school_penalty) * 1.5)
            points_lost = 30

    history["points"] = max(0, history["points"] - points_lost)
    history["total_fine"] += fine

    ts_now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    run_entry = {
        "plate": plate,
        "timestamp": ts_now,
        "weather": weather,
        "avg_speed": round(avg_overall, 1),
        "limit": overall_limit,
        "fine": fine,
        "verdict": verdict,
        "reasons": reasons,
    }
    RUN_LEADERBOARD.append(run_entry)
    if len(RUN_LEADERBOARD) > 20:
        RUN_LEADERBOARD.pop(0)

    # Real P&DC backend execution
    z_ids, t_in, t_out, dists, lims, em, cl = generate_traffic_data(batch_size, weather=weather)
    seq_res = run_sequential(z_ids, t_in, t_out, dists, lims, em, cl)
    mpi_res = run_mpi_once(batch_size, mpi_ranks, weather)

    return jsonify({
        "player": {
            "plate": plate,
            "timestamp": ts_now,
            "weather": weather,
            "limit_kmh": overall_limit,
            "avg_ac": round(avg_overall, 2),
            "t_ac_min": round(total_time_min, 2),
            "zone_results": zone_results,
            "violated_zones": violated_zones,
            "brake_trap": any_brake_trap,
            "yoyo_driver": yoyo_driver,
            "clone_suspect": clone_suspect,
            "lane_weaving": lane_weaving,
            "wrong_way": wrong_way,
            "is_emergency": is_emergency,
            "isa_enabled": isa_used,
            "reasons": reasons,
            "verdict": verdict,
            "fine_pkr": fine,
            "points_lost": points_lost,
            "points_remaining": history["points"],
            "offense_count": history["offenses"],
            "license_status": "SUSPENDED" if history["points"] == 0 else "ACTIVE",
        },
        "leaderboard": RUN_LEADERBOARD[-5:][::-1],
        "pdc": {
            "batch_size": batch_size,
            "sequential_numpy": seq_res,
            "mpi": mpi_res,
            "mpi_available": mpi_res is not None,
        },
    })


@app.route("/api/benchmark", methods=["POST"])
def run_scaling_benchmark():
    payload = request.get_json(force=True)
    num_vehicles = int(payload.get("vehicles", 200_000))
    weather = str(payload.get("weather", "clear"))

    z_ids, t_in, t_out, dists, lims, em, cl = generate_traffic_data(num_vehicles, weather=weather)
    pure_loop = run_sequential_pure_loop(z_ids, t_in, t_out, dists, lims, em)
    numpy_cpu = run_sequential(z_ids, t_in, t_out, dists, lims, em, cl)
    cuda_res = run_cuda_benchmark(z_ids, t_in, t_out, dists, lims, em)

    mpi_scaling = []
    for r in [1, 2, 4]:
        res = run_mpi_once(num_vehicles, r, weather)
        if res:
            mpi_scaling.append(res)

    return jsonify({
        "vehicles": num_vehicles,
        "weather": weather,
        "pure_loop": pure_loop,
        "numpy_cpu": numpy_cpu,
        "mpi_scaling": mpi_scaling,
        "cuda": cuda_res,
    })


@app.route("/api/upload_csv", methods=["POST"])
def upload_csv():
    """Evaluates a user-uploaded CSV traffic log across highway zones."""
    weather = str(request.form.get("weather", "clear"))
    factor = float(WEATHER_LIMIT_FACTOR.get(weather, 1.0))

    if "file" not in request.files:
        return jsonify({"error": "No CSV file uploaded."}), 400
    file = request.files["file"]
    if not file.filename.endswith(".csv"):
        return jsonify({"error": "Please upload a .csv file."}), 400

    try:
        text = file.read().decode("utf-8-sig")
        reader = csv.DictReader(io.StringIO(text))
        plates, zone_ids, t_entry, t_exit, is_em = [], [], [], [], []
        for row in reader:
            plates.append(row.get("plate", "UNK").strip().upper())
            zone_ids.append(max(0, min(len(HIGHWAY_ZONES) - 1, int(row.get("zone_id", 7)))))
            t_entry.append(float(row.get("t_entry_hr", 0.0)))
            t_exit.append(float(row.get("t_exit_hr", 0.1)))
            is_em.append(int(row.get("is_emergency", 0)))

        if not plates:
            return jsonify({"error": "CSV file has no data rows."}), 400

        z_arr = np.array(zone_ids, dtype=np.int32)
        in_arr = np.array(t_entry, dtype=np.float32)
        out_arr = np.array(t_exit, dtype=np.float32)
        em_arr = np.array(is_em, dtype=np.uint8)
        dists = np.array([z[1] for z in HIGHWAY_ZONES], dtype=np.float32)
        lims = np.array([max(30.0, round(z[2] * factor, 1)) for z in HIGHWAY_ZONES], dtype=np.float32)

        stats = run_sequential(z_arr, in_arr, out_arr, dists, lims, em_arr, np.zeros(len(plates), dtype=np.uint8))

        sample_rows = []
        for i in range(min(15, len(plates))):
            dt = max(out_arr[i] - in_arr[i], 1e-6)
            z = z_arr[i]
            spd = float(dists[z] / dt)
            lim = float(lims[z])
            if em_arr[i] == 1:
                status = "EXEMPT"
            elif spd > 250.0:
                status = "CLONE-PLATE"
            elif spd > lim:
                status = "VIOLATION"
            else:
                status = "LEGAL"
            sample_rows.append({
                "plate": plates[i],
                "zone": HIGHWAY_ZONES[z][0],
                "avg_speed": round(spd, 1),
                "limit": lim,
                "status": status,
            })

        return jsonify({
            "filename": file.filename,
            "total_records": len(plates),
            "weather": weather,
            "stats": stats,
            "rows": sample_rows,
        })
    except Exception as e:
        return jsonify({"error": f"Failed to parse CSV: {str(e)}"}), 400


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=False)
