# Corridor60 — Smart City 3D Traffic Enforcement & P&DC Scaling Lab

A multi-paradigm parallel speed-enforcement simulation and Parallel & Distributed Computing (P&DC) scaling lab built with **Three.js**, **Flask**, **NumPy**, **MS-MPI (`mpi4py`)**, and **Numba CUDA**.

## Overview

Corridor60 simulates a 3D smart city traffic corridor and benchmarks speed-enforcement calculations across sequential and parallel computing paradigms to evaluate speedup and scaling behavior.

## Key Components

* **3D Frontend:** Interactive traffic corridor visualization powered by Three.js.
* **Backend API:** Python Flask server bridging the simulation UI and computation modules.
* **Parallel Benchmarks (`Corridor60-3D-PDC-v5/benchmarks/`):**
  * **Sequential Baseline:** Single-threaded Python implementation (`speed_sequential.py`)
  * **Distributed Memory:** MS-MPI (`mpi4py`) parallel implementation
  * **GPU Acceleration:** Numba CUDA kernel (`speed_cuda.py`)
  * **Synthetic Workload:** Traffic generator (`traffic_generator.py`)

## Tech Stack

* **Languages:** Python, JavaScript
* **Frontend:** Three.js
* **Backend:** Flask
* **Parallel & Scientific Computing:** NumPy, MS-MPI (`mpi4py`), Numba CUDA

## Getting Started

1. Clone the repository:
   ```bash
   git clone [https://github.com/amnabukhari-bit/Corridor60.git](https://github.com/amnabukhari-bit/Corridor60.git)
   cd Corridor60/Corridor60-3D-PDC-v5
