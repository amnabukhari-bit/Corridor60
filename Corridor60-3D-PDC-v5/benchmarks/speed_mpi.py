import argparse
import json
import time
import numpy as np
from mpi4py import MPI
from traffic_generator import generate_traffic_data


def run_mpi_benchmark(num_vehicles: int, weather: str = "clear"):
    comm = MPI.COMM_WORLD
    rank = comm.Get_rank()
    size = comm.Get_size()

    chunk_size = num_vehicles // size
    total_n = chunk_size * size
    num_zones = 9

    if rank == 0:
        t_gen = time.perf_counter()
        zone_ids, t_entry, t_exit, zone_distances, zone_limits, is_em, is_clone = generate_traffic_data(
            total_n, weather=weather
        )
        serial_gen_ms = (time.perf_counter() - t_gen) * 1000.0
    else:
        zone_ids = t_entry = t_exit = is_em = is_clone = None
        zone_distances = np.empty(num_zones, dtype=np.float32)
        zone_limits = np.empty(num_zones, dtype=np.float32)
        serial_gen_ms = 0.0

    comm.Barrier()
    t_par_start = time.perf_counter()

    # 1. Broadcast dynamic weather-adjusted speed limits to all worker ranks
    comm.Bcast(zone_distances, root=0)
    comm.Bcast(zone_limits, root=0)

    # 2. Scatter vehicle camera logs evenly across MPI ranks
    local_zones = np.empty(chunk_size, dtype=np.int32)
    local_entry = np.empty(chunk_size, dtype=np.float32)
    local_exit = np.empty(chunk_size, dtype=np.float32)
    local_em = np.empty(chunk_size, dtype=np.uint8)
    local_clone = np.empty(chunk_size, dtype=np.uint8)

    t_comm = time.perf_counter()
    comm.Scatter(zone_ids, local_zones, root=0)
    comm.Scatter(t_entry, local_entry, root=0)
    comm.Scatter(t_exit, local_exit, root=0)
    comm.Scatter(is_em, local_em, root=0)
    comm.Scatter(is_clone, local_clone, root=0)

    # 3. Halo / Boundary Exchange (comm.send / comm.recv) for tailgating headway across rank borders
    t_halo_start = time.perf_counter()
    prev_last_entry = -1.0
    if size > 1:
        if rank < size - 1:
            comm.send(float(local_entry[-1]), dest=rank + 1, tag=77)
        if rank > 0:
            prev_last_entry = float(comm.recv(source=rank - 1, tag=77))
    local_halo_ms = (time.perf_counter() - t_halo_start) * 1000.0
    scatter_halo_ms = (time.perf_counter() - t_comm) * 1000.0

    # 4. Local Computation
    t_comp = time.perf_counter()
    dt = np.maximum(local_exit - local_entry, 1e-6)
    local_speeds = zone_distances[local_zones] / dt
    local_limits = zone_limits[local_zones]

    local_violations = int(np.sum((local_speeds > local_limits) & (local_em == 0)))
    local_exempt = int(np.sum(local_em))
    local_clones = int(np.sum((local_speeds > 250.0) | (local_clone == 1)))
    local_max_speed = float(np.max(local_speeds))

    headway = np.diff(local_entry, prepend=prev_last_entry)
    local_tailgating = int(np.sum(headway < (1.5 / 3600.0)))
    compute_ms = (time.perf_counter() - t_comp) * 1000.0

    # 5. Distributed Reduction + Per-Rank Breakdown Gather
    global_violations = comm.reduce(local_violations, op=MPI.SUM, root=0)
    global_exempt = comm.reduce(local_exempt, op=MPI.SUM, root=0)
    global_clones = comm.reduce(local_clones, op=MPI.SUM, root=0)
    global_tailgating = comm.reduce(local_tailgating, op=MPI.SUM, root=0)
    global_max_speed = comm.reduce(local_max_speed, op=MPI.MAX, root=0)

    rank_info = {
        "rank": rank,
        "vehicles": chunk_size,
        "violations": local_violations,
        "tailgating": local_tailgating,
        "halo_ms": round(local_halo_ms, 3),
        "compute_ms": round(compute_ms, 3),
    }
    all_ranks = comm.gather(rank_info, root=0)

    comm.Barrier()
    total_par_ms = (time.perf_counter() - t_par_start) * 1000.0

    if rank == 0:
        print(json.dumps({
            "ranks": size,
            "vehicles": total_n,
            "weather": weather,
            "serial_gen_ms": round(serial_gen_ms, 3),
            "scatter_halo_ms": round(scatter_halo_ms, 3),
            "compute_ms": round(compute_ms, 3),
            "total_parallel_ms": round(total_par_ms, 3),
            "violations": global_violations,
            "emergency_exempt": global_exempt,
            "clone_flags": global_clones,
            "tailgating_flags": global_tailgating,
            "max_speed_kmh": round(global_max_speed, 2),
            "rank_breakdown": all_ranks,
        }))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--vehicles", type=int, default=200_000)
    parser.add_argument("--weather", type=str, default="clear")
    args = parser.parse_args()
    run_mpi_benchmark(args.vehicles, args.weather)
