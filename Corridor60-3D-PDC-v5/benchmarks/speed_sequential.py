import time
import numpy as np
from traffic_generator import generate_traffic_data


def run_sequential(zone_ids, t_entry, t_exit, zone_distances, zone_limits, is_emergency=None, is_clone_suspect=None):
    """Single-core vectorized CPU baseline with full advanced enforcement checks."""
    t0 = time.perf_counter()
    n = len(zone_ids)
    if is_emergency is None:
        is_emergency = np.zeros(n, dtype=np.uint8)
    if is_clone_suspect is None:
        is_clone_suspect = np.zeros(n, dtype=np.uint8)

    dt = np.maximum(t_exit - t_entry, 1e-6)
    avg_speeds = zone_distances[zone_ids] / dt
    limits = zone_limits[zone_ids]

    violations = ((avg_speeds > limits) & (is_emergency == 0)).astype(np.uint8)
    impossible = ((avg_speeds > 250.0) | (is_clone_suspect == 1)).astype(np.uint8)
    headway_hr = np.diff(t_entry, prepend=t_entry[0] - 1.0)
    tailgating = (headway_hr < (1.5 / 3600.0)).astype(np.uint8)

    result = {
        "violations": int(np.sum(violations)),
        "emergency_exempt": int(np.sum(is_emergency)),
        "clone_flags": int(np.sum(impossible)),
        "tailgating_flags": int(np.sum(tailgating)),
        "max_speed_kmh": round(float(np.max(avg_speeds)), 2) if n > 0 else 0.0,
        "elapsed_ms": round((time.perf_counter() - t0) * 1000.0, 3),
    }
    return result


def run_sequential_pure_loop(zone_ids, t_entry, t_exit, zone_distances, zone_limits, is_emergency=None):
    t0 = time.perf_counter()
    n = len(zone_ids)
    violations = 0
    max_speed = 0.0
    tailgating = 0
    threshold = 1.5 / 3600.0
    has_em = is_emergency is not None

    for i in range(n):
        z = zone_ids[i]
        dt = t_exit[i] - t_entry[i]
        if dt <= 0:
            dt = 1e-6
        spd = zone_distances[z] / dt
        if spd > zone_limits[z] and (not has_em or is_emergency[i] == 0):
            violations += 1
        if spd > max_speed:
            max_speed = spd
        if i > 0 and (t_entry[i] - t_entry[i - 1]) < threshold:
            tailgating += 1

    return {
        "violations": violations,
        "tailgating_flags": tailgating,
        "max_speed_kmh": round(float(max_speed), 2),
        "elapsed_ms": round((time.perf_counter() - t0) * 1000.0, 3),
    }


if __name__ == "__main__":
    z_ids, t_in, t_out, dists, lims, em, cl = generate_traffic_data(100_000)
    print("NumPy CPU:", run_sequential(z_ids, t_in, t_out, dists, lims, em, cl))
    print("Pure Loop:", run_sequential_pure_loop(z_ids, t_in, t_out, dists, lims, em))
