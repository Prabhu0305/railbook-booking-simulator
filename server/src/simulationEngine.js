const { v4: uuidv4 } = require('uuid');

// ============================================================================
// BOOKING STRATEGIES
// ============================================================================

const BookingStrategies = {
  /**
   * First Come First Served - process requests strictly in arrival order.
   */
  FCFS: {
    name: 'FCFS',
    sort(queue) {
      // Already in arrival order; just return a shallow copy sorted by timestamp
      return queue.slice().sort((a, b) => {
        const tA = new Date(a.timestamp).getTime();
        const tB = new Date(b.timestamp).getTime();
        return tA - tB;
      });
    },
    selectNext(queue) {
      if (queue.length === 0) return null;
      const sorted = this.sort(queue);
      return sorted[0];
    }
  },

  /**
   * Priority Queue - assign priority scores based on class, railcard, ticket type.
   * Higher priority processed first; ties broken by FCFS.
   */
  PriorityQueue: {
    name: 'PriorityQueue',
    getPriority(request) {
      let score = 0;
      if (request.seatClass === 'First Class') score += 3;
      if (request.railcard && request.railcard !== 'None') score += 2;
      if (request.ticketType === 'Advance') score += 1;
      return score;
    },
    sort(queue) {
      return queue.slice().sort((a, b) => {
        const pA = this.getPriority(a);
        const pB = this.getPriority(b);
        if (pB !== pA) return pB - pA; // higher priority first
        // fall back to FCFS
        return new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime();
      });
    },
    selectNext(queue) {
      if (queue.length === 0) return null;
      const sorted = this.sort(queue);
      return sorted[0];
    }
  },

  /**
   * Round Robin - distribute requests across trains in round-robin fashion.
   * Each train gets served one request before cycling back.
   */
  RoundRobin: {
    name: 'RoundRobin',
    _trainIndex: 0,
    _trainOrder: [],
    setTrains(trainIds) {
      this._trainOrder = trainIds.slice();
      this._trainIndex = 0;
    },
    sort(queue) {
      // Group by train, then cycle through trains
      const byTrain = {};
      for (const req of queue) {
        if (!byTrain[req.trainId]) byTrain[req.trainId] = [];
        byTrain[req.trainId].push(req);
      }
      // Sort each group by arrival time
      for (const tid of Object.keys(byTrain)) {
        byTrain[tid].sort((a, b) =>
          new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
        );
      }
      const result = [];
      let remaining = queue.length;
      const trainIds = this._trainOrder.length > 0
        ? this._trainOrder
        : Object.keys(byTrain);
      let idx = this._trainIndex % (trainIds.length || 1);
      while (remaining > 0) {
        const tid = trainIds[idx % trainIds.length];
        if (byTrain[tid] && byTrain[tid].length > 0) {
          result.push(byTrain[tid].shift());
          remaining--;
        }
        idx++;
        // If we've gone full circle without finding anything, break to avoid infinite loop
        if (result.length === 0 && idx - this._trainIndex >= trainIds.length) break;
        if (idx - this._trainIndex > remaining + trainIds.length) break;
      }
      return result;
    },
    selectNext(queue) {
      if (queue.length === 0) return null;
      // Find the next train in rotation that has a pending request
      const byTrain = {};
      for (const req of queue) {
        if (!byTrain[req.trainId]) byTrain[req.trainId] = [];
        byTrain[req.trainId].push(req);
      }
      for (const tid of Object.keys(byTrain)) {
        byTrain[tid].sort((a, b) =>
          new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
        );
      }
      const trainIds = this._trainOrder.length > 0
        ? this._trainOrder
        : Object.keys(byTrain);
      if (trainIds.length === 0) return null;

      for (let i = 0; i < trainIds.length; i++) {
        const tid = trainIds[(this._trainIndex + i) % trainIds.length];
        if (byTrain[tid] && byTrain[tid].length > 0) {
          this._trainIndex = ((this._trainIndex + i + 1) % trainIds.length);
          return byTrain[tid][0];
        }
      }
      return null;
    }
  },

  /**
   * Lottery Based - when demand exceeds supply, randomly select winners.
   * Each request gets a lottery number; winners are drawn randomly.
   */
  LotteryBased: {
    name: 'LotteryBased',
    sort(queue) {
      // Assign random lottery numbers and sort by them
      const withLottery = queue.map(req => ({
        req,
        lottery: Math.random()
      }));
      withLottery.sort((a, b) => a.lottery - b.lottery);
      return withLottery.map(item => item.req);
    },
    selectNext(queue) {
      if (queue.length === 0) return null;
      // Pick a random request from the queue
      const idx = Math.floor(Math.random() * queue.length);
      return queue[idx];
    }
  }
};


// ============================================================================
// QUEUE MANAGER
// ============================================================================

class QueueManager {
  constructor(maxSize = 500) {
    this._maxSize = maxSize;
    this._queue = [];
    this._strategy = BookingStrategies.FCFS;
    this._totalEnqueued = 0;
    this._totalDequeued = 0;
    this._maxLength = 0;
    this._waitTimes = [];
    this._lengthHistory = [];
    this._enqueueTimestamps = new Map(); // id -> enqueue time
  }

  enqueue(request) {
    if (this._queue.length >= this._maxSize) {
      return { success: false, position: -1, reason: 'Queue is full' };
    }

    // Ensure request has an id
    if (!request.id) {
      request.id = uuidv4();
    }
    request.enqueuedAt = Date.now();

    this._queue.push(request);
    this._totalEnqueued++;
    this._enqueueTimestamps.set(request.id, request.enqueuedAt);

    if (this._queue.length > this._maxLength) {
      this._maxLength = this._queue.length;
    }

    this._lengthHistory.push({
      timestamp: new Date().toISOString(),
      length: this._queue.length
    });

    const position = this._queue.length;
    return { success: true, position };
  }

  dequeue() {
    if (this._queue.length === 0) return null;

    const selected = this._strategy.selectNext(this._queue);
    if (!selected) return null;

    // Remove the selected item from the queue
    const idx = this._queue.findIndex(r => r.id === selected.id);
    if (idx === -1) return null;
    this._queue.splice(idx, 1);

    this._totalDequeued++;

    const enqueueTime = this._enqueueTimestamps.get(selected.id);
    if (enqueueTime) {
      const waitTime = Date.now() - enqueueTime;
      this._waitTimes.push(waitTime);
      selected.waitTime = waitTime;
      this._enqueueTimestamps.delete(selected.id);
    }

    this._lengthHistory.push({
      timestamp: new Date().toISOString(),
      length: this._queue.length
    });

    return selected;
  }

  peek() {
    if (this._queue.length === 0) return null;
    return this._strategy.selectNext(this._queue);
  }

  size() {
    return this._queue.length;
  }

  isEmpty() {
    return this._queue.length === 0;
  }

  getStats() {
    const avgWaitTime = this._waitTimes.length > 0
      ? this._waitTimes.reduce((sum, t) => sum + t, 0) / this._waitTimes.length
      : 0;

    return {
      currentLength: this._queue.length,
      totalEnqueued: this._totalEnqueued,
      totalDequeued: this._totalDequeued,
      maxLength: this._maxLength,
      avgWaitTime: Math.round(avgWaitTime)
    };
  }

  setStrategy(strategyName) {
    const strategy = BookingStrategies[strategyName];
    if (!strategy) {
      throw new Error(`Unknown strategy: ${strategyName}. Available: ${Object.keys(BookingStrategies).join(', ')}`);
    }
    this._strategy = strategy;
  }

  getQueueSnapshot() {
    const now = Date.now();
    const sorted = this._strategy.sort ? this._strategy.sort(this._queue) : this._queue.slice();

    return sorted.map((req, index) => {
      const enqueueTime = this._enqueueTimestamps.get(req.id) || req.enqueuedAt || now;
      let priority = 0;
      if (this._strategy.getPriority) {
        priority = this._strategy.getPriority(req);
      }
      return {
        position: index + 1,
        userId: req.userId,
        waitTime: now - enqueueTime,
        priority
      };
    });
  }

  getLengthHistory() {
    return this._lengthHistory.slice();
  }

  reset() {
    this._queue = [];
    this._totalEnqueued = 0;
    this._totalDequeued = 0;
    this._maxLength = 0;
    this._waitTimes = [];
    this._lengthHistory = [];
    this._enqueueTimestamps.clear();
  }
}


// ============================================================================
// PAYMENT SIMULATOR
// ============================================================================

class PaymentSimulator {
  constructor(config = {}) {
    this._successRate = config.successRate !== undefined ? config.successRate : 0.92;
    this._timeoutRate = config.timeoutRate !== undefined ? config.timeoutRate : 0.03;
    this._declineRate = config.declineRate !== undefined ? config.declineRate : 0.05;
    this._totalProcessed = 0;
    this._outcomes = { approved: 0, declined: 0, timeout: 0, error: 0 };
  }

  async processPayment(amount, method) {
    // Simulate processing delay (100-2000ms)
    const processingTime = Math.floor(Math.random() * 1900) + 100;

    // Wait for the simulated processing time
    await new Promise(resolve => setTimeout(resolve, Math.min(processingTime, 50)));

    // Determine outcome probabilistically
    const roll = Math.random();
    let status;
    let success;

    if (roll < this._successRate) {
      status = 'approved';
      success = true;
    } else if (roll < this._successRate + this._timeoutRate) {
      status = 'timeout';
      success = false;
    } else if (roll < this._successRate + this._timeoutRate + this._declineRate) {
      status = 'declined';
      success = false;
    } else {
      status = 'error';
      success = false;
    }

    this._totalProcessed++;
    this._outcomes[status]++;

    return {
      success,
      status,
      transactionId: uuidv4(),
      processingTime,
      amount,
      method
    };
  }

  /**
   * Synchronous version for simulated-time runs (no actual delay).
   */
  processPaymentSync(amount, method) {
    const processingTime = Math.floor(Math.random() * 1900) + 100;

    const roll = Math.random();
    let status;
    let success;

    if (roll < this._successRate) {
      status = 'approved';
      success = true;
    } else if (roll < this._successRate + this._timeoutRate) {
      status = 'timeout';
      success = false;
    } else if (roll < this._successRate + this._timeoutRate + this._declineRate) {
      status = 'declined';
      success = false;
    } else {
      status = 'error';
      success = false;
    }

    this._totalProcessed++;
    this._outcomes[status]++;

    return {
      success,
      status,
      transactionId: uuidv4(),
      processingTime,
      amount,
      method
    };
  }

  getStats() {
    return {
      totalProcessed: this._totalProcessed,
      outcomes: { ...this._outcomes },
      successRate: this._totalProcessed > 0
        ? this._outcomes.approved / this._totalProcessed
        : 0
    };
  }

  reset() {
    this._totalProcessed = 0;
    this._outcomes = { approved: 0, declined: 0, timeout: 0, error: 0 };
  }
}


// ============================================================================
// SEAT ALLOCATOR
// ============================================================================

class SeatAllocator {
  constructor() {
    this._trains = new Map(); // trainId -> { standard: { total, seats: Set }, first: { total, seats: Set } }
  }

  loadTrains(trains) {
    for (const train of trains) {
      const standardTotal = train.standardSeats || 200;
      const firstTotal = train.firstClassSeats || 50;

      this._trains.set(train.id || train.trainId, {
        name: train.name || train.trainId || train.id,
        standard: {
          total: standardTotal,
          allocated: new Set() // seat numbers 1 .. standardTotal
        },
        first: {
          total: firstTotal,
          allocated: new Set() // seat numbers (standardTotal+1) .. (standardTotal+firstTotal)
        }
      });
    }
  }

  allocateSeat(trainId, seatClass) {
    const train = this._trains.get(trainId);
    if (!train) {
      return { success: false, reason: `Train ${trainId} not found` };
    }

    const classKey = seatClass === 'First Class' ? 'first' : 'standard';
    const classData = train[classKey];

    if (classData.allocated.size >= classData.total) {
      return { success: false, reason: `No ${seatClass} seats available on train ${trainId}` };
    }

    // Determine seat number range
    let seatStart, seatEnd;
    if (classKey === 'standard') {
      seatStart = 1;
      seatEnd = classData.total;
    } else {
      seatStart = train.standard.total + 1;
      seatEnd = train.standard.total + classData.total;
    }

    // Find next available seat
    let seatNumber = null;
    for (let s = seatStart; s <= seatEnd; s++) {
      if (!classData.allocated.has(s)) {
        seatNumber = s;
        break;
      }
    }

    if (seatNumber === null) {
      return { success: false, reason: `No ${seatClass} seats available on train ${trainId}` };
    }

    classData.allocated.add(seatNumber);

    return {
      success: true,
      seatNumber,
      trainId,
      class: seatClass
    };
  }

  getAvailability(trainId) {
    const train = this._trains.get(trainId);
    if (!train) return null;

    return {
      standard: {
        total: train.standard.total,
        available: train.standard.total - train.standard.allocated.size
      },
      first: {
        total: train.first.total,
        available: train.first.total - train.first.allocated.size
      }
    };
  }

  getAllAvailability() {
    const result = {};
    for (const [trainId, _train] of this._trains) {
      result[trainId] = this.getAvailability(trainId);
    }
    return result;
  }

  releaseSeat(trainId, seatNumber, seatClass) {
    const train = this._trains.get(trainId);
    if (!train) return { success: false, reason: `Train ${trainId} not found` };

    const classKey = seatClass === 'First Class' ? 'first' : 'standard';
    const classData = train[classKey];

    if (!classData.allocated.has(seatNumber)) {
      return { success: false, reason: `Seat ${seatNumber} is not allocated` };
    }

    classData.allocated.delete(seatNumber);
    return { success: true, seatNumber, trainId, class: seatClass };
  }

  getUtilization() {
    const result = {};
    for (const [trainId, train] of this._trains) {
      const stdTotal = train.standard.total;
      const stdUsed = train.standard.allocated.size;
      const firstTotal = train.first.total;
      const firstUsed = train.first.allocated.size;
      const totalSeats = stdTotal + firstTotal;
      const totalUsed = stdUsed + firstUsed;

      result[trainId] = {
        name: train.name,
        standard: {
          total: stdTotal,
          allocated: stdUsed,
          utilization: stdTotal > 0 ? (stdUsed / stdTotal * 100).toFixed(1) + '%' : '0%'
        },
        first: {
          total: firstTotal,
          allocated: firstUsed,
          utilization: firstTotal > 0 ? (firstUsed / firstTotal * 100).toFixed(1) + '%' : '0%'
        },
        overall: {
          total: totalSeats,
          allocated: totalUsed,
          utilization: totalSeats > 0 ? (totalUsed / totalSeats * 100).toFixed(1) + '%' : '0%'
        }
      };
    }
    return result;
  }

  reset() {
    this._trains.clear();
  }
}


// ============================================================================
// DEMAND GENERATOR
// ============================================================================

const DemandGenerator = {
  /**
   * Generate a demand pattern of booking requests.
   * @param {string} pattern - 'steady' | 'burst' | 'peakHour' | 'flashSale'
   * @param {number} duration - Duration in seconds
   * @param {number} baseRate - Base requests per second
   * @param {Array} trains - Array of train objects with id/trainId
   * @returns {Array} Array of request objects sorted by timestamp
   */
  generateDemandPattern(pattern, duration, baseRate, trains) {
    const trainIds = trains.map(t => t.id || t.trainId);
    if (trainIds.length === 0) {
      throw new Error('No trains provided for demand generation');
    }

    let requests = [];
    const startTime = Date.now();

    switch (pattern) {
      case 'steady':
        requests = this._generateSteady(startTime, duration, baseRate, trainIds);
        break;
      case 'burst':
        requests = this._generateBurst(startTime, duration, baseRate, trainIds);
        break;
      case 'peakHour':
        requests = this._generatePeakHour(startTime, duration, baseRate, trainIds);
        break;
      case 'flashSale':
        requests = this._generateFlashSale(startTime, duration, baseRate, trainIds);
        break;
      default:
        requests = this._generateSteady(startTime, duration, baseRate, trainIds);
    }

    // Sort by timestamp
    requests.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

    return requests;
  },

  _generateSteady(startTime, duration, rate, trainIds) {
    const requests = [];
    const totalRequests = Math.floor(rate * duration);
    const interval = (duration * 1000) / totalRequests;

    for (let i = 0; i < totalRequests; i++) {
      const ts = startTime + i * interval;
      requests.push(this._createRequest(ts, trainIds));
    }
    return requests;
  },

  _generateBurst(startTime, duration, rate, trainIds) {
    const requests = [];
    const endTime = startTime + duration * 1000;

    // Generate burst windows scaled to duration
    const bursts = [];
    const burstCycle = Math.max(2500, duration * 250);
    let t = startTime + burstCycle * 0.4;
    while (t < endTime) {
      const burstDuration = Math.min(2500, burstCycle * 0.45);
      bursts.push({ start: t, end: Math.min(t + burstDuration, endTime) });
      t += burstCycle;
    }

    // Generate requests
    let currentTime = startTime;
    while (currentTime < endTime) {
      // Check if we're in a burst
      let currentRate = rate;
      for (const burst of bursts) {
        if (currentTime >= burst.start && currentTime <= burst.end) {
          currentRate = rate * 4.5;
          break;
        }
      }

      // Add some randomness to spacing
      const interval = 1000 / currentRate;
      const jitter = interval * (0.6 + Math.random() * 0.8);
      currentTime += jitter;

      if (currentTime < endTime) {
        requests.push(this._createRequest(currentTime, trainIds));
      }
    }

    return requests;
  },

  _generatePeakHour(startTime, duration, rate, trainIds) {
    const requests = [];
    const endTime = startTime + duration * 1000;

    // Simulate a day cycle over the duration
    // Map duration onto a 24-hour clock
    // Peak hours: 7-9 and 17-19 (in the simulated day)
    let currentTime = startTime;

    while (currentTime < endTime) {
      // Map current position to hour of day (0-24)
      const progress = (currentTime - startTime) / (duration * 1000);
      const hourOfDay = progress * 24;

      let currentRate;
      if ((hourOfDay >= 7 && hourOfDay <= 9) || (hourOfDay >= 17 && hourOfDay <= 19)) {
        // Peak hours: 2x rate
        currentRate = rate * 2;
      } else if (hourOfDay >= 10 && hourOfDay <= 16) {
        // Daytime: normal rate
        currentRate = rate;
      } else {
        // Off-peak: 0.3x rate
        currentRate = rate * 0.3;
      }

      const interval = 1000 / currentRate;
      const jitter = interval * (0.5 + Math.random());
      currentTime += jitter;

      if (currentTime < endTime) {
        requests.push(this._createRequest(currentTime, trainIds));
      }
    }

    return requests;
  },

  _generateFlashSale(startTime, duration, rate, trainIds) {
    const requests = [];
    const endTime = startTime + duration * 1000;
    const halfLife = 15000; // 15 seconds in ms
    const decayConstant = Math.LN2 / halfLife;

    let currentTime = startTime;

    while (currentTime < endTime) {
      const elapsed = currentTime - startTime;
      // Exponential decay from 10x to base rate
      const currentRate = rate + (rate * 9) * Math.exp(-decayConstant * elapsed);

      const interval = 1000 / currentRate;
      const jitter = interval * (0.5 + Math.random());
      currentTime += jitter;

      if (currentTime < endTime) {
        requests.push(this._createRequest(currentTime, trainIds));
      }
    }

    return requests;
  },

  _createRequest(timestampMs, trainIds) {
    const railcardOptions = [
      'None', 'None', 'None', 'None', 'None',          // 50% no railcard
      '16-25 Railcard', '16-25 Railcard',                // 20%
      'Senior Railcard',                                  // 10%
      'Family & Friends Railcard',                        // 10%
      'Network Railcard'                                  // 10%
    ];

    const ticketTypes = ['Advance', 'Off-Peak', 'Anytime'];
    const paymentMethods = ['Credit Card', 'Debit Card', 'Contactless'];

    // Generate random 6-char alphanumeric string
    const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    let randomStr = '';
    for (let i = 0; i < 6; i++) {
      randomStr += chars.charAt(Math.floor(Math.random() * chars.length));
    }

    return {
      id: uuidv4(),
      timestamp: new Date(timestampMs).toISOString(),
      userId: 'user_' + randomStr,
      trainId: trainIds[Math.floor(Math.random() * trainIds.length)],
      seatClass: Math.random() < 0.8 ? 'Standard' : 'First Class',
      ticketType: ticketTypes[Math.floor(Math.random() * ticketTypes.length)],
      paymentMethod: paymentMethods[Math.floor(Math.random() * paymentMethods.length)],
      railcard: railcardOptions[Math.floor(Math.random() * railcardOptions.length)]
    };
  }
};


// ============================================================================
// SIMULATION ENGINE
// ============================================================================

class SimulationEngine {
  constructor(config = {}, trainsArg = null) {
    const trainsList = (config.trains && config.trains.length > 0) ? config.trains : (trainsArg || []);
    this._config = {
      strategy: config.strategy || 'FCFS',
      demandPattern: config.demandPattern || 'steady',
      duration: config.duration || 60,
      requestRate: config.requestRate || 5,
      paymentConfig: config.paymentConfig || { successRate: 0.92, timeoutRate: 0.03, declineRate: 0.05 },
      trains: trainsList
    };

    this._queueManager = new QueueManager(config.maxQueueSize || 500);
    this._queueManager.setStrategy(this._config.strategy);

    // Set train order for RoundRobin strategy
    if (this._config.strategy === 'RoundRobin') {
      const trainIds = this._config.trains.map(t => t.id || t.trainId);
      BookingStrategies.RoundRobin.setTrains(trainIds);
    }

    this._paymentSimulator = new PaymentSimulator(this._config.paymentConfig);
    this._seatAllocator = new SeatAllocator();
    this._seatAllocator.loadTrains(this._config.trains);

    this._traceEvents = [];
    this._metrics = {};
    this._running = false;
    this._stopped = false;
    this._progressCallbacks = [];
    this._startTime = null;
  }

  /**
   * Register a progress callback. Called with { processed, total, percent, currentEvent }.
   */
  onProgress(callback) {
    if (typeof callback === 'function') {
      this._progressCallbacks.push(callback);
    }
  }

  _emitProgress(data) {
    for (const cb of this._progressCallbacks) {
      try {
        cb(data);
      } catch (_e) {
        // Ignore callback errors
      }
    }
  }

  _addTraceEvent(eventType, timestamp, userId, trainId, details, queueLength, waitTime) {
    this._traceEvents.push({
      eventType,
      timestamp: typeof timestamp === 'string' ? timestamp : new Date(timestamp).toISOString(),
      userId: userId || '',
      trainId: trainId || '',
      details: typeof details === 'string' ? details : JSON.stringify(details),
      queueLength: queueLength || 0,
      waitTime: waitTime || 0
    });
  }

  /**
   * Execute the full simulation using simulated time (no real-time delays).
   */
  async run() {
    this._running = true;
    this._stopped = false;
    this._traceEvents = [];
    this._startTime = Date.now();

    // 1. Generate demand requests
    const requests = DemandGenerator.generateDemandPattern(
      this._config.demandPattern,
      this._config.duration,
      this._config.requestRate,
      this._config.trains
    );

    const totalRequests = requests.length;
    let processed = 0;
    let bookingsConfirmed = 0;
    let bookingsRejected = 0;
    let totalWaitTime = 0;
    let totalPaymentTime = 0;
    const paymentOutcomes = { approved: 0, declined: 0, timeout: 0, error: 0 };
    const trainBookings = {};
    const queueLengthOverTime = [];

    // Reset queue manager for fresh run
    this._queueManager.reset();
    this._paymentSimulator.reset();

    // Multi-server discrete-event queuing channels
    const workerCapacity = Math.max(3, Math.round(this._config.requestRate * 0.8));
    const workers = Array.from({ length: workerCapacity }, (_, idx) => ({ id: idx, busyUntil: 0 }));

    const getEarliestWorker = () => {
      let earliest = workers[0];
      for (const w of workers) {
        if (w.busyUntil < earliest.busyUntil) earliest = w;
      }
      return earliest;
    };

    const processItem = (item, serviceStartTime) => {
      const waitTime = Math.max(0, serviceStartTime - item.arrivalMs);
      totalWaitTime += waitTime;

      this._addTraceEvent(
        'processing',
        new Date(serviceStartTime).toISOString(),
        item.userId,
        item.trainId,
        { strategy: this._config.strategy, waitTime },
        this._queueManager.size(),
        waitTime
      );

      // Determine ticket price & payment
      const ticketPrices = { 'Standard': 45.50, 'First Class': 89.00 };
      const amount = ticketPrices[item.seatClass] || 45.50;

      this._addTraceEvent(
        'payment_initiated',
        new Date(serviceStartTime).toISOString(),
        item.userId,
        item.trainId,
        { amount, method: item.paymentMethod },
        this._queueManager.size(),
        waitTime
      );

      const paymentResult = this._paymentSimulator.processPaymentSync(amount, item.paymentMethod);
      totalPaymentTime += paymentResult.processingTime;
      paymentOutcomes[paymentResult.status]++;

      const serviceDuration = Math.round((950 / (workerCapacity / Math.max(1, workerCapacity))) * (0.8 + Math.random() * 0.4));
      const completionTime = serviceStartTime + serviceDuration;
      const completionIso = new Date(completionTime).toISOString();

      this._addTraceEvent(
        'payment_completed',
        completionIso,
        item.userId,
        item.trainId,
        {
          status: paymentResult.status,
          transactionId: paymentResult.transactionId,
          processingTime: paymentResult.processingTime,
          amount: paymentResult.amount
        },
        this._queueManager.size(),
        waitTime
      );

      if (paymentResult.success) {
        const seatResult = this._seatAllocator.allocateSeat(item.trainId, item.seatClass);
        if (seatResult.success) {
          this._addTraceEvent(
            'seat_allocated',
            completionIso,
            item.userId,
            item.trainId,
            { seatNumber: seatResult.seatNumber, class: seatResult.class },
            this._queueManager.size(),
            waitTime
          );

          this._addTraceEvent(
            'booking_confirmed',
            completionIso,
            item.userId,
            item.trainId,
            {
              seatNumber: seatResult.seatNumber,
              class: seatResult.class,
              transactionId: paymentResult.transactionId,
              amount: paymentResult.amount,
              totalProcessingTime: waitTime + serviceDuration
            },
            this._queueManager.size(),
            waitTime
          );
          bookingsConfirmed++;
          trainBookings[item.trainId] = (trainBookings[item.trainId] || 0) + 1;
        } else {
          this._addTraceEvent(
            'booking_rejected',
            completionIso,
            item.userId,
            item.trainId,
            {
              reason: seatResult.reason || 'No seats available',
              paymentStatus: 'refund_required',
              transactionId: paymentResult.transactionId
            },
            this._queueManager.size(),
            waitTime
          );
          bookingsRejected++;
        }
      } else {
        this._addTraceEvent(
          'booking_rejected',
          completionIso,
          item.userId,
          item.trainId,
          {
            reason: `Payment ${paymentResult.status}`,
            paymentStatus: paymentResult.status,
            transactionId: paymentResult.transactionId
          },
          this._queueManager.size(),
          waitTime
        );
        bookingsRejected++;
      }

      processed++;
      return completionTime;
    };

    // 2. Process each request through the pipeline
    for (let i = 0; i < requests.length; i++) {
      if (this._stopped) break;

      const request = requests[i];
      const arrivalMs = new Date(request.timestamp).getTime();
      request.arrivalMs = arrivalMs;

      // Drain workers that completed before arrivalMs
      let draining = true;
      while (draining && this._queueManager.size() > 0) {
        const earliest = getEarliestWorker();
        if (earliest.busyUntil <= arrivalMs) {
          const dequeued = this._queueManager.dequeue();
          const startService = earliest.busyUntil > 0 ? earliest.busyUntil : dequeued.arrivalMs;
          earliest.busyUntil = processItem(dequeued, startService);
        } else {
          draining = false;
        }
      }

      // a. Log 'request_received' trace event
      this._addTraceEvent(
        'request_received',
        request.timestamp,
        request.userId,
        request.trainId,
        {
          seatClass: request.seatClass,
          ticketType: request.ticketType,
          paymentMethod: request.paymentMethod,
          railcard: request.railcard
        },
        this._queueManager.size(),
        0
      );

      // Check queue limit
      if (this._queueManager.size() >= (this._config.maxQueueSize || 500)) {
        this._addTraceEvent(
          'booking_rejected',
          request.timestamp,
          request.userId,
          request.trainId,
          { reason: 'Queue buffer limit exceeded (500)' },
          this._queueManager.size(),
          0
        );
        bookingsRejected++;
        processed++;
        continue;
      }

      // Check if a worker is currently free
      const freeWorker = workers.find(w => w.busyUntil <= arrivalMs);
      if (freeWorker && this._queueManager.isEmpty()) {
        this._addTraceEvent(
          'queued',
          request.timestamp,
          request.userId,
          request.trainId,
          { position: 1, queueSize: 0 },
          0,
          0
        );
        freeWorker.busyUntil = processItem(request, arrivalMs);
      } else {
        const enq = this._queueManager.enqueue(request);
        this._addTraceEvent(
          'queued',
          request.timestamp,
          request.userId,
          request.trainId,
          { position: enq.position, queueSize: this._queueManager.size() },
          this._queueManager.size(),
          0
        );
      }

      // Record queue length
      queueLengthOverTime.push({
        timestamp: request.timestamp,
        length: this._queueManager.size()
      });

      // Emit progress periodically
      if (processed % 10 === 0 || processed === totalRequests) {
        this._emitProgress({
          processed,
          total: totalRequests,
          percent: Math.round(processed / totalRequests * 100),
          currentEvent: 'processing'
        });
      }
    }

    // Drain remaining queued items
    while (this._queueManager.size() > 0 && !this._stopped) {
      const earliest = getEarliestWorker();
      const dequeued = this._queueManager.dequeue();
      const startService = Math.max(earliest.busyUntil, dequeued.arrivalMs);
      earliest.busyUntil = processItem(dequeued, startService);
    }

    // 3. Compute final metrics
    const queueStats = this._queueManager.getStats();
    const utilization = this._seatAllocator.getUtilization();
    const paymentStats = this._paymentSimulator.getStats();

    this._metrics = {
      summary: {
        totalRequests,
        processed,
        bookingsConfirmed,
        bookingsRejected,
        successRate: totalRequests > 0 ? (bookingsConfirmed / totalRequests * 100).toFixed(1) + '%' : '0%',
        successRateNum: totalRequests > 0 ? bookingsConfirmed / totalRequests : 0
      },
      queue: {
        ...queueStats,
        avgWaitTime: processed > 0 ? Math.round(totalWaitTime / processed) : 0,
        lengthOverTime: queueLengthOverTime
      },
      payment: {
        ...paymentStats,
        outcomes: paymentOutcomes,
        avgProcessingTime: processed > 0 ? Math.round(totalPaymentTime / processed) : 0
      },
      seatUtilization: utilization,
      seatAvailability: this._seatAllocator.getAllAvailability(),
      trainBookings,
      simulation: {
        strategy: this._config.strategy,
        demandPattern: this._config.demandPattern,
        duration: this._config.duration,
        requestRate: this._config.requestRate,
        trainsCount: this._config.trains.length,
        executionTime: Date.now() - this._startTime
      }
    };

    this._running = false;
    return this._metrics;
  }

  /**
   * Return all trace events.
   */
  getTraceEvents() {
    return this._traceEvents;
  }

  /**
   * Return computed summary metrics.
   */
  getMetrics() {
    return this._metrics;
  }

  /**
   * Stop a running simulation.
   */
  stop() {
    this._stopped = true;
    this._running = false;
  }

  /**
   * Check if the simulation is currently running.
   */
  isRunning() {
    return this._running;
  }

  /**
   * Get the queue manager instance (for external inspection).
   */
  getQueueManager() {
    return this._queueManager;
  }

  /**
   * Get the seat allocator instance (for external inspection).
   */
  getSeatAllocator() {
    return this._seatAllocator;
  }

  /**
   * Get the payment simulator instance (for external inspection).
   */
  getPaymentSimulator() {
    return this._paymentSimulator;
  }
}


// ============================================================================
// EXPORTS
// ============================================================================

module.exports = {
  SimulationEngine,
  BookingStrategies,
  QueueManager,
  PaymentSimulator,
  SeatAllocator,
  DemandGenerator
};
