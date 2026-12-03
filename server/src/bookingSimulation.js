const STRATEGIES = ['FCFS', 'RoundRobin', 'SJF', 'SRTF', 'Priority', 'MultiPriorityQueue', 'MLFQ', 'LotteryBased', 'VirtualWaitingRoom', 'TokenBucket'];

function hashUnit(value) {
  let hash = 2166136261;
  for (const character of String(value)) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  return (hash >>> 0) / 4294967296;
}

function seatLabel(index, layout) {
  const coachNumber = Math.floor((index - 1) / layout.seatsPerCoach) + 1;
  const seatNumber = ((index - 1) % layout.seatsPerCoach) + 1;
  const coach = `${layout.coachCode}${String(coachNumber).padStart(2, '0')}`;
  return { id: `${coach}-${String(seatNumber).padStart(2, '0')}`, coach, coachNumber, seatNumber };
}

function percentile(values, ratio) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * ratio) - 1)];
}

function simulateBookingWindow(requests, config) {
  const {
    strategy, seats, racCapacity, waitlistCapacity, fare, layout, workers = 4,
    paymentDurationSeconds = 10, durationVariancePercent = 30, agingSeconds = 0, seed = 42, windowEndMs, windowStartMs,
    paymentDurationSource = 'trace', holdTimeoutSeconds = 0,
    tokenRatePerSecond = 1, tokenBucketSize = 20, rateLimitRetries = 4, rateLimitBackoffSeconds = 5,
    waitingRoomSeconds = 120, waitingRoomStartMs, fareSource = 'trace',
  } = config;
  if (!STRATEGIES.includes(strategy)) throw new Error(`Unsupported booking strategy: ${strategy}`);

  const ordered = [...requests].sort((a, b) => a.timestampMs - b.timestampMs || a.request_id.localeCompare(b.request_id));
  if (!ordered.length) return { strategy, summary: emptySummary(strategy), results: [], replayEvents: [] };

  // Payment service time: the trace's recorded payment_duration_s (default), or the seeded model.
  const traceDurationMs = (request) => {
    const value = Number.parseFloat(request.payment_duration_s);
    return Number.isFinite(value) && value > 0 ? Math.max(100, Math.round(value * 1000)) : null;
  };
  const useTrace = paymentDurationSource === 'trace' && ordered.every((request) => traceDurationMs(request) != null);
  const traceDurations = useTrace ? ordered.map(traceDurationMs).sort((a, b) => a - b) : [];
  const basePaymentMs = useTrace
    ? traceDurations[Math.floor(traceDurations.length / 2)]
    : Math.max(100, Number(paymentDurationSeconds) * 1000);
  const variance = Math.max(0, Math.min(100, Number(durationVariancePercent) || 0)) / 100;
  // The waiting room opens when bookings open: the Tatkal opening for this class, else the window start.
  const vwrStartMs = Number.isFinite(Number(waitingRoomStartMs)) ? Number(waitingRoomStartMs)
    : Number.isFinite(Number(windowStartMs)) ? Number(windowStartMs) : ordered[0].timestampMs;
  const vwrCutoffMs = vwrStartMs + Math.max(0, Number(waitingRoomSeconds) || 0) * 1000;
  const jobs = ordered.map((request, arrivalIndex) => {
    const sample = hashUnit(`${seed}:${request.session_id}`) * 2 - 1;
    const retryFactor = 1 + Math.min(4, Math.max(0, request.attempts - 1)) * 0.2;
    const paymentMs = useTrace ? traceDurationMs(request)
      : Math.max(100, Math.round(basePaymentMs * retryFactor * (1 + sample * variance)));
    const urgency = Date.parse(`${request.journey_date}T00:00:00Z`) || 0;
    const multilevel = paymentMs <= basePaymentMs * 0.8 ? 0 : paymentMs <= basePaymentMs * 1.6 ? 1 : 2;
    return {
      ...request,
      arrivalIndex,
      arrivalMs: request.timestampMs,
      estimatedPaymentMs: paymentMs,
      sim_status: 'QUEUED',
      sim_seat: '',
      sim_seatIds: [],
      sim_holdSeatIds: [],
      seatAttemptIds: [],
      queue_position: 0,
      modeled_fare: 0,
      sim_paymentAttempted: false,
      sim_promoted: false,
      sim_lockMs: null,
      sim_completeMs: null,
      sim_waitSeconds: 0,
      sim_responseSeconds: 0,
      sim_priorityTime: urgency,
      sim_mlfqLevel: multilevel,
      sim_agingBoosted: false,
      // Virtual waiting room: requests arriving in the first waitingRoomSeconds are treated as already
      // waiting at opening time and get a seeded random position; later arrivals queue behind them FIFO.
      sim_inWaitingRoom: request.timestampMs < vwrCutoffMs,
      sim_waitingRoomDraw: hashUnit(`${seed}:vwr:${request.session_id}`),
      sim_rateLimited: 0,
      sim_holdExpired: false,
    };
  });

  const availableSeats = Array.from({ length: seats }, (_, index) => index + 1);
  const serverCount = Math.max(1, Math.floor(Number(workers) || 1));
  const workerPool = Array.from({ length: serverCount }, (_, index) => ({ id: `W${String(index + 1).padStart(2, '0')}`, active: null, busyMs: 0 }));
  const serviceQueue = [];
  const inventoryQueue = [];
  const replayEvents = [];
  let racLeft = Math.max(0, Number(racCapacity) || 0);
  let wlLeft = Math.max(0, Number(waitlistCapacity) || 0);
  let nextQueuePosition = 0;
  let now = jobs[0].arrivalMs;
  let arrivalCursor = 0;
  let eventSequence = 0;
  let queuePeak = 0;
  let agingOverrides = 0;
  let rrLastGroup = '';
  let randomState = (Number(seed) || 1) >>> 0;
  const random = () => { randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0; return randomState / 4294967296; };
  // agingSeconds <= 0 disables aging, so each policy's own ordering is visible.
  const agingMs = Number(agingSeconds) > 0 ? Number(agingSeconds) * 1000 : Infinity;
  const starvationMs = Number.isFinite(agingMs) ? agingMs : 60000;
  const holdMs = Number(holdTimeoutSeconds) > 0 ? Number(holdTimeoutSeconds) * 1000 : Infinity;
  // Token bucket (admission control for the TokenBucket strategy).
  const tokenRate = Math.max(0.001, Number(tokenRatePerSecond) || 1);
  const bucketSize = Math.max(1, Number(tokenBucketSize) || 1);
  const maxRateLimitRetries = Math.max(0, Math.floor(Number(rateLimitRetries) || 0));
  const backoffMs = Math.max(0.1, Number(rateLimitBackoffSeconds) || 5) * 1000;
  let tokens = bucketSize;
  let tokenClockMs = jobs[0].arrivalMs;
  const retryQueue = [];
  let rateLimitedEvents = 0;
  let rateLimitRejected = 0;
  let holdExpiredCount = 0;

  // Fare: the trace's recorded fare for the party when present, else the configured fare per passenger.
  const fareFor = (job) => {
    const recorded = Number.parseFloat(job.fare_inr);
    return Number.isFinite(recorded) && recorded > 0 && fareSource !== 'flat' ? recorded : job.passengers * fare;
  };
  const eventRequest = (job) => ({
    request_id: job.request_id, session_id: job.session_id, request_timestamp: job.request_timestamp,
    user_type: job.user_type, passengers: job.passengers, payment_outcome: job.payment_outcome,
    queue_position: job.queue_position, serviceSeconds: job.estimatedPaymentMs / 1000,
  });
  const emit = (type, job, extra = {}) => {
    replayEvents.push({ sequence: eventSequence++, atMs: now, at: new Date(now).toISOString(), type, request: job ? eventRequest(job) : null, queueLength: serviceQueue.length + inventoryQueue.length, ...extra });
  };
  const refreshQueuePeak = () => { queuePeak = Math.max(queuePeak, serviceQueue.length + inventoryQueue.length); };

  function assignQueueStatus(job, reason) {
    nextQueuePosition++;
    job.queue_position = nextQueuePosition;
    job.queueEnteredMs ??= now;
    job.queueKind = 'inventory';
    if (racLeft >= job.passengers) {
      racLeft -= job.passengers;
      job.sim_status = 'RAC';
      job.queueClass = 'RAC';
    } else if (wlLeft >= job.passengers) {
      wlLeft -= job.passengers;
      job.sim_status = 'WL';
      job.queueClass = 'WL';
    } else {
      job.sim_status = 'regret';
      job.sim_completeMs = now;
      job.sim_rejectReason = 'QUEUE_CAPACITY';
      emit('queue_reject', job, { reason, status: 'regret' });
      return false;
    }
    inventoryQueue.push(job);
    emit('waitlist_enter', job, { reason, status: job.sim_status, queuePosition: job.queue_position });
    refreshQueuePeak();
    return true;
  }

  function chooseRequest(eligible) {
    const policyChoice = choosePolicyRequest(eligible);
    const aged = eligible.filter((job) => now - job.arrivalMs >= agingMs)
      .sort((a, b) => a.arrivalMs - b.arrivalMs || a.arrivalIndex - b.arrivalIndex);
    let chosen = policyChoice;
    // Aging only counts as an override when it changes the policy's decision.
    if (aged.length && aged[0] !== policyChoice) {
      agingOverrides++;
      aged[0].sim_agingBoosted = true;
      chosen = aged[0];
    }
    if (strategy === 'RoundRobin') rrLastGroup = chosen.user_type;
    return chosen;
  }

  function choosePolicyRequest(eligible) {
    const arrivalOrder = (a, b) => a.arrivalMs - b.arrivalMs || a.arrivalIndex - b.arrivalIndex;
    if (strategy === 'FCFS') return [...eligible].sort(arrivalOrder)[0];
    if (strategy === 'RoundRobin') {
      const groups = [...new Set(eligible.map((job) => job.user_type))].sort();
      const group = groups.find((item) => item > rrLastGroup) || groups[0];
      return [...eligible].filter((job) => job.user_type === group).sort(arrivalOrder)[0];
    }
    if (strategy === 'SJF') return [...eligible].sort((a, b) => a.estimatedPaymentMs - b.estimatedPaymentMs || arrivalOrder(a, b))[0];
    if (strategy === 'SRTF') {
      // A passenger's payment is atomic: do not preempt an active bank transaction or its seat lock.
      // For queued requests, remaining time is therefore the full modeled service estimate.
      return [...eligible].sort((a, b) => a.estimatedPaymentMs - b.estimatedPaymentMs || arrivalOrder(a, b))[0];
    }
    if (strategy === 'Priority') return [...eligible].sort((a, b) => b.queueWaitSeconds - a.queueWaitSeconds || arrivalOrder(a, b))[0];
    if (strategy === 'MultiPriorityQueue') {
      const rank = { INDIVIDUAL: 0, AGENT: 1 };   // individuals are served before agents
      return [...eligible].sort((a, b) => (rank[a.user_type] ?? 3) - (rank[b.user_type] ?? 3) || arrivalOrder(a, b))[0];
    }
    if (strategy === 'MLFQ') return [...eligible].sort((a, b) => {
      // MLFQ's own feedback: a request moves up one level for every starvation interval it waits.
      const levelA = Math.max(0, a.sim_mlfqLevel - Math.floor((now - a.arrivalMs) / starvationMs));
      const levelB = Math.max(0, b.sim_mlfqLevel - Math.floor((now - b.arrivalMs) / starvationMs));
      return levelA - levelB || arrivalOrder(a, b);
    })[0];
    if (strategy === 'VirtualWaitingRoom') return [...eligible].sort((a, b) =>
      (a.sim_inWaitingRoom ? 0 : 1) - (b.sim_inWaitingRoom ? 0 : 1)
      || (a.sim_inWaitingRoom ? a.sim_waitingRoomDraw - b.sim_waitingRoomDraw : 0)
      || arrivalOrder(a, b))[0];
    // TokenBucket throttles admission at arrival; admitted requests are then served in arrival order.
    if (strategy === 'TokenBucket') return [...eligible].sort(arrivalOrder)[0];
    return eligible[Math.floor(random() * eligible.length)];
  }

  function releaseQuota(job) {
    if (job.queueClass === 'RAC') racLeft += job.passengers;
    if (job.queueClass === 'WL') wlLeft += job.passengers;
    job.queueClass = null;
  }

  function startPayment(job, worker, promoted) {
    const seatNumbers = availableSeats.splice(0, job.passengers);
    const seatsLocked = seatNumbers.map((number) => seatLabel(number, layout));
    const seatIds = seatsLocked.map((seat) => seat.id);
    if (job.queueKind === 'inventory') releaseQuota(job);
    job.queueKind = null;
    job.sim_promoted ||= promoted;
    job.sim_status = 'PAYMENT';
    job.sim_seatIds = seatIds;
    job.sim_holdSeatIds = seatIds;
    job.sim_seat = seatIds.join(', ');
    job.sim_paymentAttempted = true;
    job.sim_lockMs = now;
    job.sim_waitSeconds = Math.max(0, (now - job.arrivalMs) / 1000);
    // Seat-hold timeout: the lock is released when the hold expires, even if the payment is still running.
    const expires = job.estimatedPaymentMs > holdMs;
    job.sim_dueMs = now + (expires ? holdMs : job.estimatedPaymentMs);
    job.sim_worker = worker.id;
    worker.active = { job, seatNumbers, seatsLocked, dueMs: job.sim_dueMs, expires };
    for (const seat of seatsLocked) {
      job.seatAttemptIds.push(seat.id);
      emit('seat_locked', job, { seatIds: [seat.id], workerId: worker.id, paymentDueMs: job.sim_dueMs, promoted });
    }
    emit('payment_started', job, { seatIds, workerId: worker.id, durationSeconds: job.estimatedPaymentMs / 1000, paymentDueMs: job.sim_dueMs, promoted });
  }

  function dispatch() {
    let changed = true;
    while (changed) {
      changed = false;
      const worker = workerPool.find((item) => !item.active);
      if (!worker) break;
      const combined = [...serviceQueue, ...inventoryQueue];
      const eligible = combined.filter((job) => job.passengers <= availableSeats.length);
      if (eligible.length) {
        const chosen = chooseRequest(eligible);
        const serviceIndex = serviceQueue.indexOf(chosen);
        if (serviceIndex >= 0) serviceQueue.splice(serviceIndex, 1);
        else inventoryQueue.splice(inventoryQueue.indexOf(chosen), 1);
        startPayment(chosen, worker, Boolean(chosen.queueClass));
        changed = true;
        continue;
      }
      while (serviceQueue.length) {
        const job = serviceQueue.shift();
        assignQueueStatus(job, 'No free seat was available when a booking worker reached this request.');
      }
    }
  }

  function enqueue(job) {
    job.sim_status = 'QUEUED';
    job.queueKind = 'service';
    job.sim_queueEnteredMs ??= now;
    serviceQueue.push(job);
    emit('scheduler_queue_enter', job, { lane: 'booking-workers' });
    refreshQueuePeak();
  }

  // Token bucket: each admission costs one token; tokens refill at tokenRate up to bucketSize.
  // A request without a token gets "429 retry later" and retries with exponential backoff.
  function admit(job) {
    if (strategy !== 'TokenBucket') { enqueue(job); return; }
    tokens = Math.min(bucketSize, tokens + (now - tokenClockMs) / 1000 * tokenRate);
    tokenClockMs = now;
    if (tokens >= 1) {
      tokens -= 1;
      enqueue(job);
      return;
    }
    rateLimitedEvents++;
    job.sim_rateLimited++;
    if (job.sim_rateLimited <= maxRateLimitRetries) {
      const jitter = 0.5 + hashUnit(`${seed}:rl:${job.session_id}:${job.sim_rateLimited}`);
      const retryAt = now + backoffMs * 2 ** (job.sim_rateLimited - 1) * jitter;
      job.sim_status = 'RATE_LIMITED';
      emit('rate_limited', job, { retryAtMs: retryAt, retry: job.sim_rateLimited, tokens: Number(tokens.toFixed(2)) });
      const index = retryQueue.findIndex((item) => item.atMs > retryAt);
      retryQueue.splice(index < 0 ? retryQueue.length : index, 0, { atMs: retryAt, job });
    } else {
      rateLimitRejected++;
      job.sim_status = 'regret';
      job.sim_rejectReason = 'RATE_LIMITED';
      job.sim_failureReason = 'RATE_LIMITED';
      job.sim_completeMs = now;
      emit('rate_limit_reject', job, { status: 'regret', retries: maxRateLimitRetries });
    }
  }

  while (arrivalCursor < jobs.length || workerPool.some((worker) => worker.active) || serviceQueue.length || retryQueue.length) {
    const nextArrival = arrivalCursor < jobs.length ? jobs[arrivalCursor].arrivalMs : Infinity;
    const nextCompletion = Math.min(...workerPool.map((worker) => worker.active?.dueMs ?? Infinity));
    const nextRetry = retryQueue.length ? retryQueue[0].atMs : Infinity;
    now = Math.min(nextArrival, nextCompletion, nextRetry);
    if (!Number.isFinite(now)) break;

    const dueWorkers = workerPool.filter((worker) => worker.active && worker.active.dueMs <= now)
      .sort((a, b) => a.active.dueMs - b.active.dueMs || a.id.localeCompare(b.id));
    for (const worker of dueWorkers) {
      const transaction = worker.active;
      const job = transaction.job;
      const paid = job.payment_outcome === 'success' && !transaction.expires;
      job.sim_holdExpired = transaction.expires;
      if (transaction.expires) holdExpiredCount++;
      job.sim_completeMs = now;
      job.sim_responseSeconds = Math.max(0, (now - job.arrivalMs) / 1000);
      worker.busyMs += Math.max(0, now - job.sim_lockMs);
      worker.active = null;
      if (paid) {
        job.sim_status = 'CNF';
        job.modeled_fare = fareFor(job);
        for (const seat of transaction.seatsLocked) emit('payment_success', job, { seatIds: [seat.id], workerId: worker.id, promoted: job.sim_promoted });
        emit('request_completed', job, { result: 'CNF', workerId: worker.id });
      } else {
        job.sim_status = 'regret';
        job.sim_failureReason = transaction.expires ? 'HOLD_EXPIRED'
          : job.payment_outcome === 'timeout' ? 'PAYMENT_TIMEOUT' : 'PAYMENT_FAILURE';
        // The seats were released, so the request no longer holds them (they stay in sim_holdSeatIds).
        job.sim_seatIds = [];
        job.sim_seat = '';
        for (const number of transaction.seatNumbers) {
          availableSeats.push(number);
          const seat = seatLabel(number, layout);
          emit(transaction.expires ? 'hold_expired' : 'payment_failure', job, { seatIds: [seat.id], workerId: worker.id, outcome: transaction.expires ? 'hold_expired' : job.payment_outcome, promoted: job.sim_promoted });
        }
        availableSeats.sort((a, b) => a - b);
        emit('request_completed', job, { result: 'regret', workerId: worker.id, reason: job.sim_failureReason });
      }
    }

    while (arrivalCursor < jobs.length && jobs[arrivalCursor].arrivalMs <= now) {
      const job = jobs[arrivalCursor++];
      emit('request_arrival', job, { arrivalIndex: job.arrivalIndex });
      admit(job);
    }
    while (retryQueue.length && retryQueue[0].atMs <= now) {
      const { job } = retryQueue.shift();
      emit('request_retry', job, { retry: job.sim_rateLimited });
      admit(job);
    }
    dispatch();
  }

  // Requests still waiting are censored when the booking window closes (or at the last
  // payment completion, if an in-flight payment finishes after the window closes).
  const windowEnd = Number.isFinite(Number(windowEndMs)) ? Number(windowEndMs) : -Infinity;
  const simulationEndMs = Math.max(now, windowEnd, ...jobs.map((job) => job.sim_completeMs ?? job.queueEnteredMs ?? job.arrivalMs));
  const results = jobs.map((job) => {
    const censored = job.sim_completeMs == null;
    const endAt = censored ? simulationEndMs : job.sim_completeMs;
    const waitSeconds = job.sim_lockMs == null ? Math.max(0, (endAt - job.arrivalMs) / 1000) : job.sim_waitSeconds;
    const responseSeconds = Math.max(0, (endAt - job.arrivalMs) / 1000);
    return {
      ...job,
      sim_waitSeconds: waitSeconds,
      sim_responseSeconds: responseSeconds,
      sim_censored: censored,
      sim_paymentDurationSeconds: job.estimatedPaymentMs / 1000,
      modeled_fare: job.sim_status === 'CNF' ? fareFor(job) : 0,
    };
  });

  const confirmed = results.filter((row) => row.sim_status === 'CNF');
  const waits = results.map((row) => row.sim_waitSeconds);
  const responses = results.map((row) => row.sim_responseSeconds);
  const paymentTimes = results.filter((row) => row.sim_paymentAttempted).map((row) => row.sim_paymentDurationSeconds);
  const elapsedSeconds = Math.max(0.001, (simulationEndMs - jobs[0].arrivalMs) / 1000);
  const paymentCompletions = results.filter((row) => row.sim_paymentAttempted && row.sim_completeMs != null).length;
  const workerMs = workerPool.reduce((sum, worker) => sum + worker.busyMs, 0);
  const waitlist = results.filter((row) => row.sim_status === 'WL').length;
  const rac = results.filter((row) => row.sim_status === 'RAC').length;
  const regret = results.filter((row) => row.sim_status === 'regret').length;
  const userGroups = new Map();
  for (const row of results) {
    if (!userGroups.has(row.user_type)) userGroups.set(row.user_type, { total: 0, confirmed: 0 });
    userGroups.get(row.user_type).total++;
    if (row.sim_status === 'CNF') userGroups.get(row.user_type).confirmed++;
  }
  const rates = [...userGroups.values()].map((item) => item.total ? item.confirmed / item.total : 0);
  const sum = rates.reduce((a, b) => a + b, 0);
  const sumSquares = rates.reduce((a, b) => a + b * b, 0);
  const summary = {
    strategy,
    requests: results.length,
    attempts: results.reduce((total, row) => total + row.attempts, 0),
    passengers: results.reduce((total, row) => total + row.passengers, 0),
    confirmed: confirmed.length,
    confirmedPassengers: confirmed.reduce((total, row) => total + row.passengers, 0),
    rac, waitlisted: waitlist, regret,
    paymentFailed: results.filter((row) => row.sim_paymentAttempted && !row.sim_holdExpired && row.payment_outcome === 'failure').length,
    paymentTimeout: results.filter((row) => row.sim_paymentAttempted && !row.sim_holdExpired && row.payment_outcome === 'timeout').length,
    holdExpired: holdExpiredCount,
    holdExpiredPaidLate: results.filter((row) => row.sim_holdExpired && row.payment_outcome === 'success').length,
    rateLimitedEvents,
    rateLimitRejected,
    waitingRoomRequests: strategy === 'VirtualWaitingRoom' ? results.filter((row) => row.sim_inWaitingRoom).length : 0,
    paymentDurationSource: useTrace ? 'trace' : 'model',
    notAttempted: results.filter((row) => !row.sim_paymentAttempted && row.sim_status !== 'CNF').length,
    confirmationRate: results.length ? confirmed.length / results.length * 100 : 0,
    avgQueueWaitSeconds: waits.length ? waits.reduce((sumWait, value) => sumWait + value, 0) / waits.length : 0,
    p95QueueWaitSeconds: percentile(waits, 0.95),
    maxQueueWaitSeconds: waits.length ? Math.max(...waits) : 0,
    avgResponseSeconds: responses.length ? responses.reduce((sumResponse, value) => sumResponse + value, 0) / responses.length : 0,
    p95ResponseSeconds: percentile(responses, 0.95),
    maxResponseSeconds: responses.length ? Math.max(...responses) : 0,
    avgPaymentSeconds: paymentTimes.length ? paymentTimes.reduce((sumPayment, value) => sumPayment + value, 0) / paymentTimes.length : 0,
    throughputRequestsPerMinute: paymentCompletions / elapsedSeconds * 60,
    throughputPassengersPerMinute: confirmed.reduce((sumPax, row) => sumPax + row.passengers, 0) / elapsedSeconds * 60,
    paymentThroughputPerMinute: paymentCompletions / elapsedSeconds * 60,
    serverUtilization: workerMs / (serverCount * elapsedSeconds * 1000) * 100,
    simulationDurationSeconds: elapsedSeconds,
    queuePeak,
    agingOverrides,
    // Requests that reached a booking worker only after waiting longer than the aging limit (60 s if aging is off).
    starvationCount: results.filter((row) => row.sim_paymentAttempted && row.sim_waitSeconds * 1000 > starvationMs).length,
    inventoryBlocked: results.filter((row) => row.sim_censored && ['RAC', 'WL'].includes(row.sim_status)).length,
    revenue: results.reduce((total, row) => total + row.modeled_fare, 0),
    utilization: seats ? confirmed.reduce((total, row) => total + row.passengers, 0) / seats * 100 : 0,
    fairnessIndex: sumSquares ? sum * sum / (rates.length * sumSquares) : 1,
  };
  return { strategy, summary, results, replayEvents };
}

function emptySummary(strategy) {
  return { strategy, requests: 0, attempts: 0, passengers: 0, confirmed: 0, confirmedPassengers: 0, rac: 0, waitlisted: 0, regret: 0, paymentFailed: 0, paymentTimeout: 0, notAttempted: 0, confirmationRate: 0, avgQueueWaitSeconds: 0, p95QueueWaitSeconds: 0, maxQueueWaitSeconds: 0, avgResponseSeconds: 0, p95ResponseSeconds: 0, maxResponseSeconds: 0, avgPaymentSeconds: 0, throughputRequestsPerMinute: 0, throughputPassengersPerMinute: 0, paymentThroughputPerMinute: 0, serverUtilization: 0, simulationDurationSeconds: 0, queuePeak: 0, agingOverrides: 0, starvationCount: 0, holdExpired: 0, holdExpiredPaidLate: 0, rateLimitedEvents: 0, rateLimitRejected: 0, waitingRoomRequests: 0, paymentDurationSource: 'trace', inventoryBlocked: 0, revenue: 0, utilization: 0, fairnessIndex: 1 };
}

module.exports = { simulateBookingWindow, STRATEGIES };
