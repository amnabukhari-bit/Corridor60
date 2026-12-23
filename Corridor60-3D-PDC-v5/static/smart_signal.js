// Corridor60 v8 — Side-by-Side Adaptive vs. Fixed 60s Roundabout Race
// Features: real curved roundabout driving, continuous uneven spawning, radar scan ripples,
// floating "+XXs SAVED!" popups, and Emergency Ambulance instant green corridor override.

(function () {
  const cAdaptive = document.getElementById('sigAdaptiveCanvas');
  const cFixed = document.getElementById('sigFixedCanvas');
  if (!cAdaptive || !cFixed) return;
  const ctxA = cAdaptive.getContext('2d');
  const ctxF = cFixed.getContext('2d');

  const APPROACHES = [
    { id: 0, name: 'Lane 1 (North)', short: 'N', color: '#38bdf8' },
    { id: 1, name: 'Lane 2 (East)',  short: 'E', color: '#34d399' },
    { id: 2, name: 'Lane 3 (South)', short: 'S', color: '#f59e0b' },
    { id: 3, name: 'Lane 4 (West)',  short: 'W', color: '#a78bfa' },
  ];

  // Shared parameters
  let maxGreenSec = 60;
  let minGreenSec = 5;
  let yellowSec = 2.5;
  let sensorDistPx = 108; // visual sensor length on compact dual canvas
  let simSpeed = 4;
  let running = true;
  let autoSpawn = true;
  let spawnTimer = 0;
  let radarPulse = 0;
  let nextCarId = 1;

  // Uneven spawn weights matching user's scenario: Heavy N/S, Light E/W
  const SPAWN_WEIGHTS = [0.36, 0.12, 0.36, 0.16];
  const CAR_COLORS = ['#38bdf8', '#f97316', '#e2e8f0', '#fbbf24', '#10b981', '#ec4899', '#818cf8'];

  // Angles in canvas coords (0 = East/+x, PI/2 = South/+y, -PI/2 = North/-y, PI = West/-x)
  // Approach i=0 (North) comes from top (-PI/2), i=1 (East) from right (0), i=2 (South) from bottom (PI/2), i=3 (West) from left (PI)
  const APPROACH_ANGLES = [-Math.PI / 2, 0, Math.PI / 2, Math.PI];

  class IntersectionSim {
    constructor(isAdaptive, label) {
      this.isAdaptive = isAdaptive;
      this.label = label;
      this.resetState();
    }

    resetState() {
      this.activeIdx = 0;
      this.phase = 'GREEN'; // 'GREEN' | 'YELLOW'
      this.timerSec = 0;
      this.allocatedSec = this.isAdaptive ? 10 : maxGreenSec;
      this.emptyHoldSec = 0;
      this.simElapsedSec = 0;
      this.timeSavedSec = 0;
      this.timeWastedSec = 0;
      this.carsCleared = 0;
      this.waitSecAccum = 0;
      this.cycleHistory = [];
      this.popups = []; // { text, x, y, life, maxLife, color }
      this.queues = [[], [], [], []]; // cars in 'approach' state
      this.ringCars = [];             // cars currently curving around island or exiting
      this.ambulanceLane = -1;
      this.overrideFlash = 0;
    }

    spawnCar(laneIdx, exitOffset, color, isAmbulance = false, forcedDist = null) {
      const q = this.queues[laneIdx];
      let maxD = 8;
      for (const c of q) if (c.dist > maxD) maxD = c.dist;
      const dist = forcedDist !== null ? forcedDist : Math.max(18, maxD + 26);
      q.push({
        id: nextCarId++,
        laneIdx,
        exitIdx: (laneIdx + exitOffset) % 4,
        state: 'approach',
        dist,
        speed: 0,
        color: isAmbulance ? '#ffffff' : color,
        isAmbulance,
        waitSec: 0,
        cleared: false,
      });
    }

    countInSensor(idx) {
      return this.queues[idx].filter(c => c.dist >= 0 && c.dist <= sensorDistPx).length;
    }

    countWaiting(idx) {
      return this.queues[idx].filter(c => c.dist >= 0).length;
    }

    computeGreenTime(idx) {
      if (!this.isAdaptive) return maxGreenSec;
      const hasAmb = this.queues[idx].some(c => c.isAmbulance);
      const detected = this.countInSensor(idx);
      if (hasAmb) return Math.max(12, Math.min(maxGreenSec, Math.round(6 + detected * 4)));
      if (detected === 0) return minGreenSec;
      return Math.max(minGreenSec, Math.min(maxGreenSec, Math.round(2 + detected * 4.5)));
    }

    addPopup(text, color = '#34d399', yOffset = -18) {
      this.popups.push({
        text,
        x: cAdaptive.width / 2,
        y: cAdaptive.height / 2 + yOffset,
        life: 0,
        maxLife: 2.2,
        color,
      });
    }

    advancePhase(reasonText, overrideNextIdx = null) {
      const unused = Math.max(0, maxGreenSec - this.timerSec);
      if (this.isAdaptive && unused > 1.5) {
        this.timeSavedSec += unused;
        this.addPopup(`+${unused.toFixed(0)}s SAVED!`, '#34d399', -22);
      } else if (!this.isAdaptive && this.countInSensor(this.activeIdx) === 0) {
        this.addPopup('WASTED TIME', '#f87171', -22);
      }

      this.cycleHistory.unshift({
        lane: APPROACHES[this.activeIdx].short,
        used: this.timerSec.toFixed(1),
        alloc: this.allocatedSec,
        saved: this.isAdaptive ? unused.toFixed(1) : '0.0',
        reason: reasonText,
      });
      if (this.cycleHistory.length > 5) this.cycleHistory.pop();

      this.pendingNextIdx = overrideNextIdx;
      this.phase = 'YELLOW';
      this.timerSec = 0;
    }

    switchToNextLane() {
      if (this.pendingNextIdx !== null && this.pendingNextIdx !== undefined) {
        this.activeIdx = this.pendingNextIdx;
        this.pendingNextIdx = null;
      } else {
        this.activeIdx = (this.activeIdx + 1) % 4;
      }
      this.phase = 'GREEN';
      this.timerSec = 0;
      this.emptyHoldSec = 0;
      this.allocatedSec = this.computeGreenTime(this.activeIdx);
    }

    step(dtReal) {
      const dt = dtReal * simSpeed;
      this.simElapsedSec += dt;
      this.timerSec += dt;
      if (this.overrideFlash > 0) this.overrideFlash = Math.max(0, this.overrideFlash - dtReal * 2.2);

      // Update popups
      for (const p of this.popups) {
        p.life += dtReal;
        p.y -= 26 * dtReal;
      }
      this.popups = this.popups.filter(p => p.life < p.maxLife);

      // Check for Emergency Ambulance override in Adaptive mode
      let ambLane = -1;
      for (let i = 0; i < 4; i++) {
        if (this.queues[i].some(c => c.isAmbulance)) {
          ambLane = i;
          break;
        }
      }
      this.ambulanceLane = ambLane;
      if (this.isAdaptive && ambLane !== -1 && ambLane !== this.activeIdx && this.phase === 'GREEN') {
        this.overrideFlash = 1.0;
        this.addPopup('🚑 GREEN CORRIDOR!', '#f87171', -46);
        this.advancePhase('Ambulance Override', ambLane);
      }

      // 1. Move approach queues
      for (let i = 0; i < 4; i++) {
        const q = this.queues[i];
        q.sort((a, b) => a.dist - b.dist);
        const isGreen = (this.activeIdx === i && this.phase === 'GREEN');
        const nextQueue = [];

        for (let j = 0; j < q.length; j++) {
          const car = q[j];
          const minFront = j === 0 ? (isGreen ? -99 : 4) : q[j - 1].dist + 24;
          if (car.dist > minFront) {
            car.speed = Math.min(car.isAmbulance ? 46 : 36, car.speed + 50 * dtReal);
            car.dist = Math.max(minFront, car.dist - car.speed * dt);
          } else {
            car.speed = 0;
          }

          if (!isGreen && car.dist >= 0) {
            car.waitSec += dt;
            this.waitSecAccum += dt;
          }

          if (car.dist <= -2) {
            // Enter the roundabout ring!
            car.state = 'ring';
            car.angle = APPROACH_ANGLES[car.laneIdx];
            car.exitDist = 0;
            this.ringCars.push(car);
          } else {
            nextQueue.push(car);
          }
        }
        this.queues[i] = nextQueue;
      }

      // 2. Move cars curving around the roundabout & exiting
      const nextRing = [];
      for (const car of this.ringCars) {
        if (car.state === 'ring') {
          const angularSpeed = (car.isAmbulance ? 2.4 : 1.7) * dt;
          // Drive clockwise/counter-clockwise smoothly around center island
          car.angle += angularSpeed;
          const targetAngle = APPROACH_ANGLES[car.exitIdx];
          let diff = (targetAngle - car.angle) % (Math.PI * 2);
          if (diff < 0) diff += Math.PI * 2;
          if (diff < angularSpeed * 1.4 || diff > Math.PI * 2 - angularSpeed * 0.5) {
            car.state = 'exit';
            car.angle = targetAngle;
            car.exitDist = 0;
          }
          nextRing.push(car);
        } else {
          car.exitDist += (car.isAmbulance ? 52 : 40) * dt;
          if (car.exitDist > 160) {
            if (!car.cleared) {
              car.cleared = true;
              this.carsCleared++;
            }
          } else {
            nextRing.push(car);
          }
        }
      }
      this.ringCars = nextRing;

      // 3. Signal phase logic
      if (this.phase === 'GREEN') {
        const carsInZone = this.countInSensor(this.activeIdx);
        if (carsInZone === 0) {
          this.emptyHoldSec += dt;
          if (!this.isAdaptive) this.timeWastedSec += dt;
        } else {
          this.emptyHoldSec = 0;
        }

        if (this.isAdaptive) {
          if (this.timerSec >= minGreenSec && this.emptyHoldSec >= 1.8) {
            this.advancePhase('Sensor Empty (Early Cut-Off)');
          } else if (this.timerSec >= this.allocatedSec) {
            this.advancePhase(this.allocatedSec >= maxGreenSec ? 'Max 60s Reached' : 'Dynamic Timer Done');
          }
        } else {
          if (this.timerSec >= maxGreenSec) {
            this.advancePhase('Fixed 60s Expired');
          }
        }
      } else {
        if (this.timerSec >= yellowSec) {
          this.switchToNextLane();
        }
      }
    }

    draw(ctx, W, H) {
      const cx = W / 2;
      const cy = H / 2;
      const roadW = 68;
      const stopOff = 78;
      const islandR = 32;
      const ringR = 52;

      // Grass background
      ctx.fillStyle = '#0f2920';
      ctx.fillRect(0, 0, W, H);

      // Decorative green corner parks
      ctx.fillStyle = '#14382b';
      [[55, 55], [W - 55, 55], [55, H - 55], [W - 55, H - 55]].forEach(([x, y]) => {
        ctx.beginPath(); ctx.arc(x, y, 42, 0, Math.PI * 2); ctx.fill();
      });

      // Emergency override subtle border flash
      if (this.overrideFlash > 0) {
        ctx.strokeStyle = `rgba(239,68,68,${this.overrideFlash * 0.85})`;
        ctx.lineWidth = 8;
        ctx.strokeRect(4, 4, W - 8, H - 8);
      }

      // Cross roads
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(cx - roadW / 2, 0, roadW, H);
      ctx.fillRect(0, cy - roadW / 2, W, roadW);

      // Roundabout asphalt
      ctx.beginPath();
      ctx.arc(cx, cy, stopOff - 5, 0, Math.PI * 2);
      ctx.fillStyle = '#1e293b';
      ctx.fill();

      // Dashed lane dividers
      ctx.strokeStyle = 'rgba(241, 245, 249, 0.5)';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([10, 9]);
      ctx.beginPath(); ctx.moveTo(cx, 0); ctx.lineTo(cx, cy - stopOff); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(cx, cy + stopOff); ctx.lineTo(cx, H); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, cy); ctx.lineTo(cx - stopOff, cy); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(cx + stopOff, cy); ctx.lineTo(W, cy); ctx.stroke();
      ctx.beginPath(); ctx.arc(cx, cy, ringR, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);

      // Green center roundabout island
      ctx.beginPath(); ctx.arc(cx, cy, islandR, 0, Math.PI * 2);
      ctx.fillStyle = '#166534'; ctx.fill();
      ctx.lineWidth = 4; ctx.strokeStyle = '#92400e'; ctx.stroke();
      [[cx - 9, cy - 8, 10, '#15803d'], [cx + 10, cy + 6, 9, '#22c55e'], [cx + 4, cy - 11, 7, '#14532d']].forEach(([tx, ty, r, col]) => {
        ctx.beginPath(); ctx.arc(tx, ty, r, 0, Math.PI * 2);
        ctx.fillStyle = col; ctx.fill();
      });

      // Draw approaches, sensors, signals, waiting cars
      for (let i = 0; i < 4; i++) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate((i * Math.PI) / 2);

        const laneX = -16;
        const sensed = this.countInSensor(i);
        const sensorActive = sensed > 0;

        // Road loop sensor pad (only highlighted brightly on Adaptive side)
        if (this.isAdaptive) {
          ctx.fillStyle = sensorActive ? 'rgba(56, 189, 248, 0.28)' : 'rgba(148, 163, 184, 0.10)';
          ctx.strokeStyle = sensorActive ? '#38bdf8' : 'rgba(148, 163, 184, 0.35)';
          ctx.lineWidth = 1.6;
          ctx.fillRect(laneX - 13, -stopOff - sensorDistPx, 26, sensorDistPx - 8);
          ctx.strokeRect(laneX - 13, -stopOff - sensorDistPx, 26, sensorDistPx - 8);

          // Radar scan ripple traveling across sensor zone
          if (sensorActive) {
            const waveY = -stopOff - 10 - ((radarPulse % 1) * (sensorDistPx - 20));
            ctx.strokeStyle = 'rgba(125, 211, 252, 0.85)';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(laneX - 11, waveY);
            ctx.lineTo(laneX + 11, waveY);
            ctx.stroke();
          }
        } else {
          // Subtle ghost outline showing no sensor in legacy mode
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
          ctx.setLineDash([4, 4]);
          ctx.strokeRect(laneX - 13, -stopOff - sensorDistPx, 26, sensorDistPx - 8);
          ctx.setLineDash([]);
        }

        // Zebra crosswalk
        ctx.fillStyle = 'rgba(248, 250, 252, 0.78)';
        for (let zx = -roadW / 2 + 4; zx < roadW / 2 - 4; zx += 10) {
          ctx.fillRect(zx, -stopOff - 7, 5.5, 11);
        }

        // Stop line
        ctx.fillStyle = '#facc15';
        ctx.fillRect(-roadW / 2 + 3, -stopOff - 10, roadW / 2 - 4, 2.5);

        // Traffic signal lamp
        const lightColor = this.activeIdx !== i ? '#ef4444' : (this.phase === 'GREEN' ? '#22c55e' : '#f59e0b');
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(-roadW / 2 - 14, -stopOff - 22, 11, 26);
        ctx.beginPath(); ctx.arc(-roadW / 2 - 8.5, -stopOff - 9, 4.2, 0, Math.PI * 2);
        ctx.fillStyle = lightColor;
        ctx.shadowColor = lightColor;
        ctx.shadowBlur = 10;
        ctx.fill();
        ctx.shadowBlur = 0;

        // Approach queue badge
        ctx.save();
        ctx.translate(laneX - 1, -stopOff - sensorDistPx - 12);
        ctx.rotate(-(i * Math.PI) / 2);
        ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
        ctx.fillRect(-26, -8, 52, 16);
        ctx.strokeStyle = APPROACHES[i].color;
        ctx.lineWidth = 1.2;
        ctx.strokeRect(-26, -8, 52, 16);
        ctx.fillStyle = '#f8fafc';
        ctx.font = 'bold 9.5px Segoe UI, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`${APPROACHES[i].short}: ${this.countWaiting(i)}`, 0, 3.5);
        ctx.restore();

        // Waiting/approaching cars
        for (const car of this.queues[i]) {
          const yPos = -stopOff - 16 - car.dist;
          if (yPos < -H || yPos > 20) continue;
          this.drawCarShape(ctx, laneX, yPos, car, 0);
        }

        ctx.restore();
      }

      // Draw cars curving around the roundabout & exiting
      for (const car of this.ringCars) {
        if (car.state === 'ring') {
          const px = cx + Math.cos(car.angle) * ringR;
          const py = cy + Math.sin(car.angle) * ringR;
          this.drawCarShape(ctx, px, py, car, car.angle + Math.PI);
        } else {
          // Exiting along outward lane (offset right of centerline)
          const ang = car.angle;
          const perpX = -Math.sin(ang);
          const perpY = Math.cos(ang);
          const r = stopOff + car.exitDist;
          const px = cx + Math.cos(ang) * r + perpX * -16;
          const py = cy + Math.sin(ang) * r + perpY * -16;
          if (px > -20 && px < W + 20 && py > -20 && py < H + 20) {
            this.drawCarShape(ctx, px, py, car, ang + Math.PI / 2);
          }
        }
      }

      // Center countdown badge
      ctx.beginPath(); ctx.arc(cx, cy, 20, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.92)'; ctx.fill();
      const ringCol = this.phase === 'GREEN' ? '#22c55e' : '#f59e0b';
      ctx.lineWidth = 2.6; ctx.strokeStyle = ringCol; ctx.stroke();
      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 11.5px Segoe UI, sans-serif';
      ctx.textAlign = 'center';
      const target = this.phase === 'GREEN' ? this.allocatedSec : yellowSec;
      ctx.fillText(`${Math.max(0, target - this.timerSec).toFixed(0)}s`, cx, cy + 4);
      ctx.fillStyle = ringCol;
      ctx.font = 'bold 7.5px Segoe UI, sans-serif';
      ctx.fillText(APPROACHES[this.activeIdx].short, cx, cy - 8);

      // Top-left mode status pill inside canvas
      const badgeBg = this.isAdaptive ? 'rgba(6,95,70,0.88)' : 'rgba(127,29,29,0.88)';
      ctx.fillStyle = badgeBg;
      ctx.fillRect(10, 10, 152, 22);
      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 10.5px Segoe UI, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(this.isAdaptive ? 'ADAPTIVE (SENSOR)' : 'FIXED 60s (LEGACY)', 18, 25);

      // Wasted-empty warning pill on Fixed side
      if (!this.isAdaptive && this.phase === 'GREEN' && this.countInSensor(this.activeIdx) === 0) {
        ctx.fillStyle = 'rgba(239,68,68,0.92)';
        ctx.fillRect(W - 142, 10, 132, 22);
        ctx.fillStyle = '#fff';
        ctx.font = 'bold 9.5px Segoe UI, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('WASTING EMPTY GREEN!', W - 76, 25);
      }

      // Floating "+XXs SAVED!" popups
      for (const p of this.popups) {
        const alpha = Math.max(0, 1 - p.life / p.maxLife);
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.font = 'bold 15px Segoe UI, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#0f172a';
        ctx.fillText(p.text, p.x + 1, p.y + 1);
        ctx.fillStyle = p.color;
        ctx.fillText(p.text, p.x, p.y);
        ctx.restore();
      }
    }

    drawCarShape(ctx, x, y, car, rot) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.fillStyle = car.color;
      ctx.beginPath();
      ctx.roundRect(-7, -9, 14, 18, 3);
      ctx.fill();
      if (car.isAmbulance) {
        const blinkRed = Math.floor(performance.now() / 120) % 2 === 0;
        ctx.fillStyle = '#ef4444';
        ctx.fillRect(-2, -3, 4, 6);
        ctx.fillRect(-4, -1, 8, 2);
        ctx.fillStyle = blinkRed ? '#ef4444' : '#38bdf8';
        ctx.beginPath(); ctx.arc(0, 5, 3.2, 0, Math.PI * 2); ctx.fill();
      } else {
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(-5, 1, 10, 4.5);
        ctx.fillStyle = '#fef08a';
        ctx.fillRect(-5.5, 7, 3, 1.6);
        ctx.fillRect(2.5, 7, 3, 1.6);
      }
      ctx.restore();
    }
  }

  const adaptiveSim = new IntersectionSim(true, 'Adaptive');
  const fixedSim = new IntersectionSim(false, 'Fixed 60s');

  function spawnIdenticalCar(laneIdx, isAmbulance = false, forcedDist = null) {
    const exitOffset = 1 + Math.floor(Math.random() * 3); // 1=right/left/straight
    const color = CAR_COLORS[Math.floor(Math.random() * CAR_COLORS.length)];
    adaptiveSim.spawnCar(laneIdx, exitOffset, color, isAmbulance, forcedDist);
    fixedSim.spawnCar(laneIdx, exitOffset, color, isAmbulance, forcedDist);
  }

  function loadPreset(preset) {
    adaptiveSim.resetState();
    fixedSim.resetState();
    let counts = [9, 1, 8, 2]; // User's exact uneven example
    if (preset === 'rush') counts = [8, 9, 7, 8];
    else if (preset === 'sparse') counts = [1, 0, 2, 1];
    counts.forEach((cnt, lane) => {
      for (let i = 0; i < cnt; i++) {
        spawnIdenticalCar(lane, false, 18 + i * 26);
      }
    });
    adaptiveSim.allocatedSec = adaptiveSim.computeGreenTime(0);
    fixedSim.allocatedSec = maxGreenSec;
    updateScoreboardUI();
  }

  function pickWeightedLane() {
    const r = Math.random();
    let acc = 0;
    for (let i = 0; i < 4; i++) {
      acc += SPAWN_WEIGHTS[i];
      if (r <= acc) return i;
    }
    return 0;
  }

  // Bind UI controls
  document.getElementById('sigToggleRun')?.addEventListener('click', e => {
    running = !running;
    e.target.textContent = running ? 'Pause' : 'Resume';
  });
  document.getElementById('sigAutoSpawn')?.addEventListener('change', e => {
    autoSpawn = e.target.checked;
  });
  document.getElementById('sigPresetUneven')?.addEventListener('click', () => loadPreset('uneven'));
  document.getElementById('sigPresetRush')?.addEventListener('click', () => loadPreset('rush'));
  document.getElementById('sigPresetSparse')?.addEventListener('click', () => loadPreset('sparse'));
  document.getElementById('sigResetStats')?.addEventListener('click', () => loadPreset('uneven'));
  document.getElementById('sigDispatchAmb')?.addEventListener('click', () => {
    const lane = Math.floor(Math.random() * 4);
    spawnIdenticalCar(lane, true);
  });

  [0, 1, 2, 3].forEach(idx => {
    document.getElementById(`sigAddLane${idx}`)?.addEventListener('click', () => {
      spawnIdenticalCar(idx);
      spawnIdenticalCar(idx);
    });
  });

  document.getElementById('sigSensorDist')?.addEventListener('input', e => {
    const m = Number(e.target.value);
    sensorDistPx = Math.round(m * 1.65);
    document.getElementById('sigSensorDistVal').textContent = `${m} m`;
  });
  document.getElementById('sigMaxGreen')?.addEventListener('input', e => {
    maxGreenSec = Number(e.target.value);
    document.getElementById('sigMaxGreenVal').textContent = `${maxGreenSec} s`;
    fixedSim.allocatedSec = maxGreenSec;
  });
  document.getElementById('sigSimSpeed')?.addEventListener('input', e => {
    simSpeed = Number(e.target.value);
    document.getElementById('sigSimSpeedVal').textContent = `${simSpeed}×`;
  });

  function updateScoreboardUI() {
    const aWait = adaptiveSim.carsCleared > 0 ? (adaptiveSim.waitSecAccum / adaptiveSim.carsCleared).toFixed(1) : '0.0';
    const fWait = fixedSim.carsCleared > 0 ? (fixedSim.waitSecAccum / fixedSim.carsCleared).toFixed(1) : '0.0';

    const setText = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
    setText('raceAdaptCleared', adaptiveSim.carsCleared);
    setText('raceAdaptWait', `${aWait}s`);
    setText('raceAdaptSaved', `${adaptiveSim.timeSavedSec.toFixed(0)}s`);
    setText('raceFixedCleared', fixedSim.carsCleared);
    setText('raceFixedWait', `${fWait}s`);
    setText('raceFixedWasted', `${fixedSim.timeWastedSec.toFixed(0)}s`);

    const leadEl = document.getElementById('raceWinnerPill');
    if (leadEl) {
      const diff = adaptiveSim.carsCleared - fixedSim.carsCleared;
      if (diff > 0) {
        leadEl.textContent = `Adaptive leads by +${diff} car${diff === 1 ? '' : 's'}!`;
        leadEl.style.background = '#065f46';
      } else if (diff === 0) {
        leadEl.textContent = 'Tie — Watch Empty Cut-Offs!';
        leadEl.style.background = '#1e293b';
      } else {
        leadEl.textContent = `Fixed leads by +${Math.abs(diff)} car${Math.abs(diff) === 1 ? '' : 's'}`;
        leadEl.style.background = '#92400e';
      }
    }

    const logBody = document.querySelector('#sigLogTable tbody');
    if (logBody && adaptiveSim.cycleHistory.length) {
      logBody.innerHTML = adaptiveSim.cycleHistory.map(r => `
        <tr>
          <td><b>${r.lane}</b></td>
          <td>${r.used}s / ${r.alloc}s</td>
          <td style="color:#34d399;font-weight:700;">+${r.saved}s</td>
          <td>${r.reason}</td>
        </tr>
      `).join('');
    }

    const laneBody = document.querySelector('#sigLaneTable tbody');
    if (laneBody) {
      laneBody.innerHTML = APPROACHES.map((ap, i) => {
        const w = adaptiveSim.countWaiting(i);
        const s = adaptiveSim.countInSensor(i);
        const st = adaptiveSim.activeIdx === i ? adaptiveSim.phase : 'RED';
        const col = st === 'GREEN' ? '#34d399' : (st === 'YELLOW' ? '#fbbf24' : '#f87171');
        return `
          <tr>
            <td><b>${ap.short}</b></td>
            <td>${w}</td>
            <td style="color:${s > 0 ? '#38bdf8' : '#64748b'};font-weight:700;">${s > 0 ? `ON (${s})` : 'CLEAR'}</td>
            <td style="color:${col};font-weight:700;">${st}</td>
          </tr>
        `;
      }).join('');
    }
  }

  let lastTs = performance.now();
  function loop(now) {
    requestAnimationFrame(loop);
    const dtReal = Math.min((now - lastTs) / 1000, 0.05);
    lastTs = now;

    const tabEl = document.getElementById('signalTab');
    if (!tabEl || !tabEl.classList.contains('active')) return;

    if (running) {
      radarPulse += dtReal * 1.4;
      if (autoSpawn) {
        spawnTimer += dtReal * simSpeed;
        if (spawnTimer >= 7.5) {
          spawnTimer = 0;
          const lane = pickWeightedLane();
          if (adaptiveSim.countWaiting(lane) < 10) spawnIdenticalCar(lane);
        }
      }
      adaptiveSim.step(dtReal);
      fixedSim.step(dtReal);
    }

    adaptiveSim.draw(ctxA, cAdaptive.width, cAdaptive.height);
    fixedSim.draw(ctxF, cFixed.width, cFixed.height);
    updateScoreboardUI();
  }

  loadPreset('uneven');
  requestAnimationFrame(loop);
})();
