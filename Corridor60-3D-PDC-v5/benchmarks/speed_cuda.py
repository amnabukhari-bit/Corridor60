import time
import numpy as np

try:
    from numba import cuda, float32
    CUDA_AVAILABLE = cuda.is_available()
except Exception:
    CUDA_AVAILABLE = False


if CUDA_AVAILABLE:
    @cuda.jit
    def speed_kernel_naive(zone_ids, t_entry, t_exit, zone_distances, zone_limits, is_em, avg_speeds, violations, clones):
        idx = cuda.grid(1)
        if idx < zone_ids.shape[0]:
            z = zone_ids[idx]
            dt = t_exit[idx] - t_entry[idx]
            if dt < 1e-6:
                dt = 1e-6
            spd = zone_distances[z] / dt
            avg_speeds[idx] = spd
            violations[idx] = 1 if (spd > zone_limits[z] and is_em[idx] == 0) else 0
            clones[idx] = 1 if spd > 250.0 else 0

    @cuda.jit
    def speed_kernel_shared(zone_ids, t_entry, t_exit, zone_distances, zone_limits, is_em, avg_speeds, violations, clones):
        s_dist = cuda.shared.array(shape=16, dtype=float32)
        s_lim = cuda.shared.array(shape=16, dtype=float32)

        tid = cuda.threadIdx.x
        if tid < zone_distances.shape[0]:
            s_dist[tid] = zone_distances[tid]
            s_lim[tid] = zone_limits[tid]
        cuda.syncthreads()

        idx = cuda.grid(1)
        if idx < zone_ids.shape[0]:
            z = zone_ids[idx]
            dt = t_exit[idx] - t_entry[idx]
            if dt < 1e-6:
                dt = 1e-6
            spd = s_dist[z] / dt
            avg_speeds[idx] = spd
            violations[idx] = 1 if (spd > s_lim[z] and is_em[idx] == 0) else 0
            clones[idx] = 1 if spd > 250.0 else 0


def run_cuda_benchmark(zone_ids, t_entry, t_exit, zone_distances, zone_limits, is_em):
    if not CUDA_AVAILABLE:
        return {
            "available": False,
            "message": "No local NVIDIA CUDA GPU detected. Upload benchmarks/traffic_generator.py and benchmarks/speed_cuda.py to Google Colab (T4 GPU) to capture real GPU timings.",
        }

    n = len(zone_ids)
    tpb = 256
    bpg = (n + tpb - 1) // tpb

    d_z = cuda.to_device(zone_ids[:1024])
    d_in = cuda.to_device(t_entry[:1024])
    d_out = cuda.to_device(t_exit[:1024])
    d_dist = cuda.to_device(zone_distances)
    d_lim = cuda.to_device(zone_limits)
    d_em = cuda.to_device(is_em[:1024])
    d_spd = cuda.device_array(1024, dtype=np.float32)
    d_vio = cuda.device_array(1024, dtype=np.uint8)
    d_cln = cuda.device_array(1024, dtype=np.uint8)
    speed_kernel_naive[4, tpb](d_z, d_in, d_out, d_dist, d_lim, d_em, d_spd, d_vio, d_cln)
    speed_kernel_shared[4, tpb](d_z, d_in, d_out, d_dist, d_lim, d_em, d_spd, d_vio, d_cln)
    cuda.synchronize()

    t0 = time.perf_counter()
    d_z = cuda.to_device(zone_ids)
    d_in = cuda.to_device(t_entry)
    d_out = cuda.to_device(t_exit)
    d_dist = cuda.to_device(zone_distances)
    d_lim = cuda.to_device(zone_limits)
    d_em = cuda.to_device(is_em)
    d_spd = cuda.device_array(n, dtype=np.float32)
    d_vio = cuda.device_array(n, dtype=np.uint8)
    d_cln = cuda.device_array(n, dtype=np.uint8)
    cuda.synchronize()
    h2d_ms = (time.perf_counter() - t0) * 1000.0

    t1 = time.perf_counter()
    speed_kernel_naive[bpg, tpb](d_z, d_in, d_out, d_dist, d_lim, d_em, d_spd, d_vio, d_cln)
    cuda.synchronize()
    naive_ms = (time.perf_counter() - t1) * 1000.0

    t2 = time.perf_counter()
    speed_kernel_shared[bpg, tpb](d_z, d_in, d_out, d_dist, d_lim, d_em, d_spd, d_vio, d_cln)
    cuda.synchronize()
    shared_ms = (time.perf_counter() - t2) * 1000.0

    t3 = time.perf_counter()
    avg_speeds = d_spd.copy_to_host()
    violations = d_vio.copy_to_host()
    clones = d_cln.copy_to_host()
    d2h_ms = (time.perf_counter() - t3) * 1000.0

    return {
        "available": True,
        "h2d_ms": round(h2d_ms, 3),
        "naive_kernel_ms": round(naive_ms, 3),
        "shared_kernel_ms": round(shared_ms, 3),
        "d2h_ms": round(d2h_ms, 3),
        "total_gpu_ms": round(h2d_ms + shared_ms + d2h_ms, 3),
        "violations": int(np.sum(violations)),
        "clone_flags": int(np.sum(clones)),
        "max_speed_kmh": round(float(np.max(avg_speeds)), 2),
    }


if __name__ == "__main__":
    from traffic_generator import generate_traffic_data
    z_ids, t_in, t_out, dists, lims, em, _ = generate_traffic_data(500_000)
    print(run_cuda_benchmark(z_ids, t_in, t_out, dists, lims, em))
