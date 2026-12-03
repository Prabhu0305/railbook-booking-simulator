'use strict';

// ─── Helpers ────────────────────────────────────────────────────────────────

function safeParse(jsonStr) {
  if (!jsonStr) return {};
  if (typeof jsonStr === 'object') return jsonStr;
  try {
    return JSON.parse(jsonStr);
  } catch (_) {
    return {};
  }
}

function median(sorted) {
  if (!sorted.length) return 0;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, idx)];
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

// ─── 1. analyzeTrace ────────────────────────────────────────────────────────

function analyzeTrace(traceEvents) {
  if (!traceEvents || !traceEvents.length) {
    return _emptyAnalysis();
  }

  // ── Pre-parse details for every event ──
  const events = traceEvents.map(e => ({
    ...e,
    _details: safeParse(e.details),
    _ts: new Date(e.timestamp).getTime(),
  }));

  events.sort((a, b) => a._ts - b._ts);

  const startMs = events[0]._ts;
  const endMs = events[events.length - 1]._ts;

  // ── Summary ──
  const bookingConfirmed = events.filter(e => e.eventType === 'booking_confirmed');
  const bookingRejected = events.filter(e => e.eventType === 'booking_rejected');
  const bookingRequests = events.filter(e =>
    e.eventType === 'booking_requested' ||
    e.eventType === 'booking_confirmed' ||
    e.eventType === 'booking_rejected'
  );

  // Count total requests: prefer booking_requested count; fall back to confirmed+rejected
  const requestedEvents = events.filter(e => e.eventType === 'booking_requested');
  const totalRequests = requestedEvents.length > 0
    ? requestedEvents.length
    : bookingConfirmed.length + bookingRejected.length;

  const successfulBookings = bookingConfirmed.length;
  const failedBookings = bookingRejected.length;
  const successRate = totalRequests > 0 ? round2(successfulBookings / totalRequests) : 0;

  // Wait times from confirmed + rejected events
  const bookingEvents = [...bookingConfirmed, ...bookingRejected];
  const waitTimes = bookingEvents
    .map(e => (e.waitTime != null ? Number(e.waitTime) : null))
    .filter(w => w !== null && !isNaN(w));
  waitTimes.sort((a, b) => a - b);

  const avgWaitTime = waitTimes.length > 0
    ? round2(waitTimes.reduce((s, w) => s + w, 0) / waitTimes.length)
    : 0;
  const medianWaitTime = round2(median(waitTimes));
  const p95WaitTime = round2(percentile(waitTimes, 95));
  const p99WaitTime = round2(percentile(waitTimes, 99));
  const maxWaitTime = waitTimes.length > 0 ? waitTimes[waitTimes.length - 1] : 0;

  // Revenue: sum amounts from confirmed bookings or payment_completed events
  let totalRevenue = 0;
  const paymentCompleted = events.filter(e => e.eventType === 'payment_completed' || e.eventType === 'booking_confirmed');
  if (paymentCompleted.length > 0) {
    totalRevenue = paymentCompleted.reduce((s, e) => {
      const amt = Number(e._details.amount || e._details.price || 0);
      const st = (e._details.status || '').toLowerCase();
      if (st === 'success' || st === 'approved' || st === 'completed' || e.eventType === 'booking_confirmed' || !e._details.status) {
        return s + amt;
      }
      return s;
    }, 0);
    // If we included both payment_completed and booking_confirmed, avoid double counting
    const hasBoth = events.some(e => e.eventType === 'payment_completed') && events.some(e => e.eventType === 'booking_confirmed');
    if (hasBoth) {
      // count only booking_confirmed
      totalRevenue = events.filter(e => e.eventType === 'booking_confirmed').reduce((s, e) => {
        return s + Number(e._details.amount || e._details.price || 0);
      }, 0);
    }
  } else {
    totalRevenue = bookingConfirmed.reduce((s, e) => {
      return s + Number(e._details.amount || e._details.price || 0);
    }, 0);
  }
  totalRevenue = round2(totalRevenue);

  const avgPrice = successfulBookings > 0 ? round2(totalRevenue / successfulBookings) : 0;

  const summary = {
    totalRequests,
    successfulBookings,
    failedBookings,
    successRate,
    avgWaitTime,
    medianWaitTime,
    p95WaitTime,
    p99WaitTime,
    maxWaitTime,
    totalRevenue,
    avgPrice,
  };

  // ── Queue Analysis ──
  const queueLengths = events
    .map(e => (e.queueLength != null ? Number(e.queueLength) : null))
    .filter(q => q !== null && !isNaN(q));

  const maxQueueLength = queueLengths.length > 0 ? Math.max(...queueLengths) : 0;
  const avgQueueLength = queueLengths.length > 0
    ? round2(queueLengths.reduce((s, q) => s + q, 0) / queueLengths.length)
    : 0;

  // Queue length sampled every second
  const queueLengthOverTime = [];
  if (events.length > 0) {
    const durationSec = Math.ceil((endMs - startMs) / 1000);
    const maxSamples = Math.min(durationSec + 1, 3600); // cap at 1 hour of samples
    for (let s = 0; s <= Math.min(durationSec, maxSamples - 1); s++) {
      const targetMs = startMs + s * 1000;
      // Find the last event at or before this timestamp
      let ql = 0;
      for (let i = events.length - 1; i >= 0; i--) {
        if (events[i]._ts <= targetMs && events[i].queueLength != null) {
          ql = Number(events[i].queueLength);
          break;
        }
      }
      queueLengthOverTime.push({
        time: new Date(targetMs).toISOString(),
        length: ql,
      });
    }
  }

  // Average service time: time from queued to processed per userId
  const queuedTimes = {};
  const processedTimes = {};
  events.forEach(e => {
    const key = e.userId || e._details.userId;
    if (!key) return;
    if (e.eventType === 'booking_requested' || e.eventType === 'queue_joined') {
      if (!queuedTimes[key]) queuedTimes[key] = e._ts;
    }
    if (
      e.eventType === 'booking_confirmed' ||
      e.eventType === 'booking_rejected' ||
      e.eventType === 'queue_processed'
    ) {
      processedTimes[key] = e._ts;
    }
  });

  const serviceTimes = [];
  for (const key of Object.keys(queuedTimes)) {
    if (processedTimes[key] && processedTimes[key] >= queuedTimes[key]) {
      serviceTimes.push(processedTimes[key] - queuedTimes[key]);
    }
  }
  const avgServiceTime = serviceTimes.length > 0
    ? round2(serviceTimes.reduce((s, t) => s + t, 0) / serviceTimes.length)
    : 0;

  const queueAnalysis = {
    maxQueueLength,
    avgQueueLength,
    queueLengthOverTime,
    avgServiceTime,
  };

  // ── Payment Analysis ──
  const paymentEvents = events.filter(e =>
    e.eventType === 'payment_completed' ||
    e.eventType === 'payment_processed' ||
    e.eventType === 'payment_initiated'
  );

  const paymentResults = events.filter(e =>
    e.eventType === 'payment_completed' || e.eventType === 'payment_processed'
  );

  let paySuccessCount = 0;
  let payFailureCount = 0;
  let payTimeoutCount = 0;

  paymentResults.forEach(e => {
    const status = (e._details.status || '').toLowerCase();
    if (status === 'success' || status === 'completed' || status === 'approved') {
      paySuccessCount++;
    } else if (status === 'timeout' || status === 'timed_out') {
      payTimeoutCount++;
    } else if (status === 'failure' || status === 'failed' || status === 'declined' || status === 'error') {
      payFailureCount++;
    } else {
      // If no explicit status, count as success by default for payment_completed
      if (e.eventType === 'payment_completed') {
        paySuccessCount++;
      } else {
        payFailureCount++;
      }
    }
  });

  const totalPayments = paymentResults.length || paymentEvents.length;
  const paymentSuccessRate = totalPayments > 0 ? round2(paySuccessCount / totalPayments) : 0;

  // Processing times for payments
  const paymentInitTimes = {};
  const paymentEndTimes = {};
  const userMethods = {};

  events.forEach(e => {
    const txnId = e._details.transactionId || e._details.paymentId || e.userId;
    const m = e._details.paymentMethod || e._details.method;
    if (e.userId && m) {
      userMethods[e.userId] = m;
    }
    if (!txnId) return;
    if (e.eventType === 'payment_initiated') {
      if (!paymentInitTimes[txnId]) paymentInitTimes[txnId] = e._ts;
    }
    if (e.eventType === 'payment_completed' || e.eventType === 'payment_processed') {
      paymentEndTimes[txnId] = e._ts;
    }
  });

  const payProcessingTimes = [];
  for (const txnId of Object.keys(paymentInitTimes)) {
    if (paymentEndTimes[txnId] && paymentEndTimes[txnId] >= paymentInitTimes[txnId]) {
      payProcessingTimes.push(paymentEndTimes[txnId] - paymentInitTimes[txnId]);
    }
  }
  const avgProcessingTime = payProcessingTimes.length > 0
    ? round2(payProcessingTimes.reduce((s, t) => s + t, 0) / payProcessingTimes.length)
    : 0;

  // Payment method breakdown
  const paymentMethodBreakdown = { 'Credit Card': 0, 'Debit Card': 0, 'Contactless': 0 };
  const methodRecords = events.filter(e => e.eventType === 'payment_initiated' || e.eventType === 'request_received');
  
  if (methodRecords.length > 0) {
    const countedUsers = new Set();
    methodRecords.forEach(e => {
      if (countedUsers.has(e.userId)) return;
      const method = e._details.paymentMethod || e._details.method || '';
      if (!method) return;
      countedUsers.add(e.userId);
      if (method in paymentMethodBreakdown) {
        paymentMethodBreakdown[method]++;
      } else {
        const lc = method.toLowerCase().replace(/[_-]/g, ' ');
        if (lc.includes('credit')) paymentMethodBreakdown['Credit Card']++;
        else if (lc.includes('debit')) paymentMethodBreakdown['Debit Card']++;
        else if (lc.includes('contactless') || lc.includes('tap') || lc.includes('nfc')) {
          paymentMethodBreakdown['Contactless']++;
        }
      }
    });
  } else {
    paymentResults.forEach(e => {
      const method = e._details.paymentMethod || e._details.method || userMethods[e.userId] || '';
      if (method in paymentMethodBreakdown) {
        paymentMethodBreakdown[method]++;
      } else {
        const lc = method.toLowerCase().replace(/[_-]/g, ' ');
        if (lc.includes('credit')) paymentMethodBreakdown['Credit Card']++;
        else if (lc.includes('debit')) paymentMethodBreakdown['Debit Card']++;
        else if (lc.includes('contactless') || lc.includes('tap') || lc.includes('nfc')) {
          paymentMethodBreakdown['Contactless']++;
        }
      }
    });
  }

  const paymentAnalysis = {
    totalPayments,
    successCount: paySuccessCount,
    failureCount: payFailureCount,
    timeoutCount: payTimeoutCount,
    successRate: paymentSuccessRate,
    avgProcessingTime,
    paymentMethodBreakdown,
  };

  // ── Seat Analysis ──
  const seatEvents = events.filter(e =>
    e.eventType === 'seat_allocated' || e.eventType === 'seat_assignment'
  );

  let totalSeatsAvailable = 0;
  let totalSeatsBooked = 0;
  const classBuckets = {
    standard: { available: 0, booked: 0 },
    first: { available: 0, booked: 0 },
  };
  const routeMap = {}; // 'route' -> { booked, available }

  // Also look at capacity events to get available info
  const capacityEvents = events.filter(e =>
    e.eventType === 'capacity_initialized' ||
    e.eventType === 'train_initialized' ||
    e.eventType === 'capacity_set'
  );

  capacityEvents.forEach(e => {
    const d = e._details;
    const cap = Number(d.totalSeats || d.capacity || d.seats || 0);
    totalSeatsAvailable += cap;
    const stdCap = Number(d.standardSeats || d.standardCapacity || 0);
    const firstCap = Number(d.firstClassSeats || d.firstCapacity || 0);
    if (stdCap || firstCap) {
      classBuckets.standard.available += stdCap;
      classBuckets.first.available += firstCap;
    } else {
      // Default split 80/20
      classBuckets.standard.available += Math.round(cap * 0.8);
      classBuckets.first.available += cap - Math.round(cap * 0.8);
    }

    const route = d.route || (d.from && d.to ? d.from + ' → ' + d.to : '');
    if (route) {
      if (!routeMap[route]) routeMap[route] = { booked: 0, available: 0 };
      routeMap[route].available += cap;
    }
  });

  seatEvents.forEach(e => {
    const d = e._details;
    totalSeatsBooked++;

    const seatClass = (d.class || d.seatClass || d.ticketClass || 'standard').toLowerCase();
    if (seatClass.includes('first')) {
      classBuckets.first.booked++;
    } else {
      classBuckets.standard.booked++;
    }

    const route = d.route || (d.from && d.to ? d.from + ' → ' + d.to : '');
    if (route) {
      if (!routeMap[route]) routeMap[route] = { booked: 0, available: 0 };
      routeMap[route].booked++;
    }
  });

  // If no capacity events, estimate available from booked + success rate
  if (totalSeatsAvailable === 0 && totalSeatsBooked > 0) {
    totalSeatsAvailable = totalSeatsBooked; // at minimum
  }

  const utilizationRate = totalSeatsAvailable > 0
    ? round2(totalSeatsBooked / totalSeatsAvailable)
    : 0;

  const byRoute = Object.entries(routeMap).map(([route, data]) => ({
    route,
    booked: data.booked,
    available: data.available,
    utilization: data.available > 0 ? round2(data.booked / data.available) : 0,
  }));
  byRoute.sort((a, b) => b.booked - a.booked);

  const seatAnalysis = {
    totalSeatsAvailable,
    totalSeatsBooked,
    utilizationRate,
    byClass: {
      standard: {
        available: classBuckets.standard.available,
        booked: classBuckets.standard.booked,
        rate: classBuckets.standard.available > 0
          ? round2(classBuckets.standard.booked / classBuckets.standard.available)
          : 0,
      },
      first: {
        available: classBuckets.first.available,
        booked: classBuckets.first.booked,
        rate: classBuckets.first.available > 0
          ? round2(classBuckets.first.booked / classBuckets.first.available)
          : 0,
      },
    },
    byRoute,
  };

  // ── Throughput Analysis ──
  const durationSec = Math.max(1, Math.ceil((endMs - startMs) / 1000));

  // Bucket all events into 1-second windows
  const requestBuckets = {};
  const bookingBuckets = {};

  events.forEach(e => {
    const sec = Math.floor((e._ts - startMs) / 1000);
    requestBuckets[sec] = (requestBuckets[sec] || 0) + 1;
    if (e.eventType === 'booking_confirmed') {
      bookingBuckets[sec] = (bookingBuckets[sec] || 0) + 1;
    }
  });

  const requestsPerSecond = [];
  const bookingsPerSecond = [];
  for (let s = 0; s < durationSec; s++) {
    requestsPerSecond.push({ time: s, count: requestBuckets[s] || 0 });
    bookingsPerSecond.push({ time: s, count: bookingBuckets[s] || 0 });
  }

  const rateValues = requestsPerSecond.map(r => r.count);
  const peakRequestRate = rateValues.length > 0 ? Math.max(...rateValues) : 0;
  const avgRequestRate = rateValues.length > 0
    ? round2(rateValues.reduce((s, v) => s + v, 0) / rateValues.length)
    : 0;

  const throughputAnalysis = {
    requestsPerSecond,
    bookingsPerSecond,
    peakRequestRate,
    avgRequestRate,
  };

  // ── Wait Time Distribution ──
  const buckets = [
    { bucket: '0-100ms', min: 0, max: 100, count: 0 },
    { bucket: '100-500ms', min: 100, max: 500, count: 0 },
    { bucket: '500ms-1s', min: 500, max: 1000, count: 0 },
    { bucket: '1-2s', min: 1000, max: 2000, count: 0 },
    { bucket: '2-5s', min: 2000, max: 5000, count: 0 },
    { bucket: '5-10s', min: 5000, max: 10000, count: 0 },
    { bucket: '10s+', min: 10000, max: Infinity, count: 0 },
  ];

  waitTimes.forEach(w => {
    for (const b of buckets) {
      if (w >= b.min && w < b.max) {
        b.count++;
        break;
      }
    }
  });

  const waitTimeDistribution = buckets.map(b => ({
    bucket: b.bucket,
    count: b.count,
  }));

  // ── Timeline Events (first 500) ──
  const timelineEvents = events.slice(0, 500).map(e => ({
    time: new Date(e._ts).toISOString(),
    event: e.eventType,
    details: typeof e.details === 'string' ? e.details : JSON.stringify(e._details),
  }));

  return {
    summary,
    queueAnalysis,
    paymentAnalysis,
    seatAnalysis,
    throughputAnalysis,
    waitTimeDistribution,
    timelineEvents,
  };
}

function _emptyAnalysis() {
  return {
    summary: {
      totalRequests: 0,
      successfulBookings: 0,
      failedBookings: 0,
      successRate: 0,
      avgWaitTime: 0,
      medianWaitTime: 0,
      p95WaitTime: 0,
      p99WaitTime: 0,
      maxWaitTime: 0,
      totalRevenue: 0,
      avgPrice: 0,
    },
    queueAnalysis: {
      maxQueueLength: 0,
      avgQueueLength: 0,
      queueLengthOverTime: [],
      avgServiceTime: 0,
    },
    paymentAnalysis: {
      totalPayments: 0,
      successCount: 0,
      failureCount: 0,
      timeoutCount: 0,
      successRate: 0,
      avgProcessingTime: 0,
      paymentMethodBreakdown: { 'Credit Card': 0, 'Debit Card': 0, 'Contactless': 0 },
    },
    seatAnalysis: {
      totalSeatsAvailable: 0,
      totalSeatsBooked: 0,
      utilizationRate: 0,
      byClass: {
        standard: { available: 0, booked: 0, rate: 0 },
        first: { available: 0, booked: 0, rate: 0 },
      },
      byRoute: [],
    },
    throughputAnalysis: {
      requestsPerSecond: [],
      bookingsPerSecond: [],
      peakRequestRate: 0,
      avgRequestRate: 0,
    },
    waitTimeDistribution: [
      { bucket: '0-100ms', count: 0 },
      { bucket: '100-500ms', count: 0 },
      { bucket: '500ms-1s', count: 0 },
      { bucket: '1-2s', count: 0 },
      { bucket: '2-5s', count: 0 },
      { bucket: '5-10s', count: 0 },
      { bucket: '10s+', count: 0 },
    ],
    timelineEvents: [],
  };
}

// ─── 2. compareStrategies ───────────────────────────────────────────────────

function compareStrategies(rawResults) {
  let results = rawResults;
  if (rawResults && typeof rawResults === 'object' && !Array.isArray(rawResults)) {
    results = Object.keys(rawResults).map(strategy => ({
      strategy,
      metrics: rawResults[strategy].metrics || rawResults[strategy].analysis || rawResults[strategy]
    }));
  }

  if (!results || !results.length) {
    return {
      strategies: [],
      metrics: {
        successRate: [],
        avgWaitTime: [],
        p95WaitTime: [],
        fairnessIndex: [],
        throughput: [],
        revenue: [],
        seatUtilization: [],
      },
      recommendation: 'No strategies to compare.',
    };
  }

  // Normalize metrics on each item
  results = results.map(r => ({
    strategy: r.strategy,
    metrics: r.metrics || r.analysis || r
  }));

  const strategies = results.map(r => r.strategy);
  const successRates = [];
  const avgWaitTimes = [];
  const p95WaitTimes = [];
  const fairnessIndices = [];
  const throughputs = [];
  const revenues = [];
  const seatUtilizations = [];

  results.forEach(r => {
    const m = r.metrics;
    successRates.push(m.summary.successRate);
    avgWaitTimes.push(m.summary.avgWaitTime);
    p95WaitTimes.push(m.summary.p95WaitTime);

    // Jain's fairness index on per-user wait times
    const fairness = computeJainsFairness(m);
    fairnessIndices.push(fairness);

    // Throughput: bookings per second
    const rps = m.throughputAnalysis.bookingsPerSecond || [];
    const totalBookings = rps.reduce((s, b) => s + b.count, 0);
    const durationSec = rps.length || 1;
    throughputs.push(round2(totalBookings / durationSec));

    revenues.push(m.summary.totalRevenue);
    seatUtilizations.push(m.seatAnalysis.utilizationRate);
  });

  // Generate recommendation
  const recommendation = generateRecommendation(
    strategies,
    successRates,
    avgWaitTimes,
    p95WaitTimes,
    fairnessIndices,
    throughputs,
    revenues,
    seatUtilizations
  );

  return {
    strategies,
    metrics: {
      successRate: successRates,
      avgWaitTime: avgWaitTimes,
      p95WaitTime: p95WaitTimes,
      fairnessIndex: fairnessIndices,
      throughput: throughputs,
      revenue: revenues,
      seatUtilization: seatUtilizations,
    },
    recommendation,
  };
}

function computeJainsFairness(metrics) {
  // Extract per-user wait times from timeline events or wait time distribution
  // If we have timeline events with wait time info, use those
  // Otherwise approximate from the distribution

  // We will reconstruct per-user wait times from the waitTimeDistribution buckets
  // by using bucket midpoints and counts
  const dist = metrics.waitTimeDistribution || [];
  const bucketMidpoints = {
    '0-100ms': 50,
    '100-500ms': 300,
    '500ms-1s': 750,
    '1-2s': 1500,
    '2-5s': 3500,
    '5-10s': 7500,
    '10s+': 15000,
  };

  const values = [];
  dist.forEach(d => {
    const mid = bucketMidpoints[d.bucket] || 0;
    for (let i = 0; i < d.count; i++) {
      values.push(mid);
    }
  });

  if (values.length === 0) return 1;

  return jainsIndex(values);
}

function jainsIndex(values) {
  const n = values.length;
  if (n === 0) return 1;

  const sum = values.reduce((s, x) => s + x, 0);
  const sumSq = values.reduce((s, x) => s + x * x, 0);

  if (sumSq === 0) return 1; // all zero, perfectly fair

  return round2((sum * sum) / (n * sumSq));
}

function generateRecommendation(
  strategies, successRates, avgWaitTimes, p95WaitTimes,
  fairnessIndices, throughputs, revenues, seatUtilizations
) {
  if (strategies.length === 0) return 'No data available for recommendation.';
  if (strategies.length === 1) {
    return `Only one strategy (${strategies[0]}) was tested. ` +
      `Success rate: ${(successRates[0] * 100).toFixed(1)}%, ` +
      `Avg wait: ${avgWaitTimes[0]}ms, ` +
      `Fairness: ${fairnessIndices[0]}.`;
  }

  // Score each strategy (lower is better for wait times; higher is better for rest)
  const scores = strategies.map((_, i) => {
    let score = 0;

    // Normalize each metric: rank among all strategies (0 = best, n-1 = worst)
    // Higher success rate is better
    const srRank = rankDesc(successRates, i);
    score += srRank;

    // Lower avg wait time is better
    const awRank = rankAsc(avgWaitTimes, i);
    score += awRank;

    // Lower p95 is better
    const p95Rank = rankAsc(p95WaitTimes, i);
    score += p95Rank;

    // Higher fairness is better
    const fRank = rankDesc(fairnessIndices, i);
    score += fRank;

    // Higher throughput is better
    const tRank = rankDesc(throughputs, i);
    score += tRank;

    // Higher revenue is better
    const rRank = rankDesc(revenues, i);
    score += rRank;

    // Higher utilization is better
    const uRank = rankDesc(seatUtilizations, i);
    score += uRank;

    return score;
  });

  const bestIdx = scores.indexOf(Math.min(...scores));
  const best = strategies[bestIdx];

  const parts = [];
  parts.push(`"${best}" is the recommended strategy based on overall performance.`);
  parts.push('');
  parts.push('Comparative highlights:');

  // Find best in each category
  const bestSR = strategies[successRates.indexOf(Math.max(...successRates))];
  const bestAW = strategies[avgWaitTimes.indexOf(Math.min(...avgWaitTimes))];
  const bestP95 = strategies[p95WaitTimes.indexOf(Math.min(...p95WaitTimes))];
  const bestFair = strategies[fairnessIndices.indexOf(Math.max(...fairnessIndices))];
  const bestTP = strategies[throughputs.indexOf(Math.max(...throughputs))];
  const bestRev = strategies[revenues.indexOf(Math.max(...revenues))];
  const bestUtil = strategies[seatUtilizations.indexOf(Math.max(...seatUtilizations))];

  parts.push(`  - Best success rate: "${bestSR}" (${(successRates[strategies.indexOf(bestSR)] * 100).toFixed(1)}%)`);
  parts.push(`  - Lowest avg wait time: "${bestAW}" (${avgWaitTimes[strategies.indexOf(bestAW)]}ms)`);
  parts.push(`  - Lowest P95 wait time: "${bestP95}" (${p95WaitTimes[strategies.indexOf(bestP95)]}ms)`);
  parts.push(`  - Most fair (Jain's index): "${bestFair}" (${fairnessIndices[strategies.indexOf(bestFair)]})`);
  parts.push(`  - Highest throughput: "${bestTP}" (${throughputs[strategies.indexOf(bestTP)]} bookings/sec)`);
  parts.push(`  - Highest revenue: "${bestRev}" ($${revenues[strategies.indexOf(bestRev)]})`);
  parts.push(`  - Best seat utilization: "${bestUtil}" (${(seatUtilizations[strategies.indexOf(bestUtil)] * 100).toFixed(1)}%)`);

  parts.push('');
  parts.push(`"${best}" achieves the best balance across all metrics with ` +
    `a success rate of ${(successRates[bestIdx] * 100).toFixed(1)}%, ` +
    `average wait time of ${avgWaitTimes[bestIdx]}ms, ` +
    `and a fairness index of ${fairnessIndices[bestIdx]}.`);

  return parts.join('\n');
}

function rankAsc(values, idx) {
  // Lower value = better rank (0)
  const val = values[idx];
  let rank = 0;
  for (let i = 0; i < values.length; i++) {
    if (i !== idx && values[i] < val) rank++;
  }
  return rank;
}

function rankDesc(values, idx) {
  // Higher value = better rank (0)
  const val = values[idx];
  let rank = 0;
  for (let i = 0; i < values.length; i++) {
    if (i !== idx && values[i] > val) rank++;
  }
  return rank;
}

// ─── 3. analyzeOriginalDataset ──────────────────────────────────────────────

function analyzeOriginalDataset(rows) {
  if (!rows || !rows.length) {
    return _emptyDatasetAnalysis();
  }

  const totalRecords = rows.length;

  // Date range
  const dates = rows
    .map(r => {
      const raw = r['Date of Purchase'] || r['Purchase Date'] || r['date_of_purchase'] ||
        r['Date of Journey'] || r['date_of_journey'] || r.date || '';
      return raw ? new Date(raw) : null;
    })
    .filter(d => d && !isNaN(d.getTime()));
  dates.sort((a, b) => a - b);

  const dateRange = {
    from: dates.length > 0 ? dates[0].toISOString().split('T')[0] : null,
    to: dates.length > 0 ? dates[dates.length - 1].toISOString().split('T')[0] : null,
  };

  // Route popularity
  const routeCount = {};
  rows.forEach(r => {
    const dep = r['Departure Station'] || r['departure_station'] || r.from || '';
    const arr = r['Arrival Destination'] || r['Arrival Station'] || r['arrival_destination'] || r.to || '';
    if (dep && arr) {
      const route = dep + ' → ' + arr;
      routeCount[route] = (routeCount[route] || 0) + 1;
    }
  });
  const routePopularity = Object.entries(routeCount)
    .map(([route, count]) => ({ route, count, percentage: round2((count / totalRecords) * 100) }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 20);

  // Hourly distribution
  const hourCounts = new Array(24).fill(0);
  rows.forEach(r => {
    const timeStr = r['Departure Time'] || r['departure_time'] || r['Time of Purchase'] ||
      r['time_of_purchase'] || r.time || '';
    if (timeStr) {
      const match = timeStr.match(/(\d{1,2}):/);
      if (match) {
        const h = parseInt(match[1], 10);
        if (h >= 0 && h < 24) hourCounts[h]++;
      }
    }
  });
  const hourlyDistribution = hourCounts.map((count, hour) => ({ hour, count }));

  // Daily distribution
  const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const dayCounts = new Array(7).fill(0);
  rows.forEach(r => {
    // Try a Day of Week column first
    const dow = r['Day of Week'] || r['day_of_week'] || '';
    if (dow) {
      const idx = dayNames.findIndex(d => d.toLowerCase() === dow.toLowerCase());
      if (idx >= 0) { dayCounts[idx]++; return; }
    }
    // Fall back to computing from date
    const raw = r['Date of Purchase'] || r['Purchase Date'] || r['date_of_purchase'] ||
      r['Date of Journey'] || r['date_of_journey'] || r.date || '';
    if (raw) {
      const d = new Date(raw);
      if (!isNaN(d.getTime())) {
        dayCounts[d.getDay()]++;
      }
    }
  });
  // Reorder to Monday-Sunday
  const orderedDays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const dailyDistribution = orderedDays.map(day => {
    const idx = dayNames.indexOf(day);
    return { day, count: dayCounts[idx] };
  });

  // Price stats
  const prices = rows
    .map(r => {
      const raw = r['Price'] || r['price'] || r['Ticket Price'] || r['ticket_price'] || '';
      const val = parseFloat(String(raw).replace(/[£$€,]/g, ''));
      return isNaN(val) ? null : val;
    })
    .filter(p => p !== null);
  prices.sort((a, b) => a - b);

  const priceMin = prices.length > 0 ? prices[0] : 0;
  const priceMax = prices.length > 0 ? prices[prices.length - 1] : 0;
  const priceMean = prices.length > 0
    ? round2(prices.reduce((s, p) => s + p, 0) / prices.length)
    : 0;
  const priceMedian = round2(median(prices));

  // Price by ticket type
  const ticketTypePrices = {};
  rows.forEach(r => {
    const tt = r['Ticket Type'] || r['ticket_type'] || '';
    const raw = r['Price'] || r['price'] || r['Ticket Price'] || r['ticket_price'] || '';
    const val = parseFloat(String(raw).replace(/[£$€,]/g, ''));
    if (tt && !isNaN(val)) {
      if (!ticketTypePrices[tt]) ticketTypePrices[tt] = [];
      ticketTypePrices[tt].push(val);
    }
  });
  const byTicketType = {};
  for (const [tt, pArr] of Object.entries(ticketTypePrices)) {
    pArr.sort((a, b) => a - b);
    byTicketType[tt] = {
      min: pArr[0],
      max: pArr[pArr.length - 1],
      mean: round2(pArr.reduce((s, p) => s + p, 0) / pArr.length),
    };
  }

  // Price by class
  const classPrices = {};
  rows.forEach(r => {
    const cls = r['Ticket Class'] || r['ticket_class'] || r['Class'] || r['class'] || '';
    const raw = r['Price'] || r['price'] || r['Ticket Price'] || r['ticket_price'] || '';
    const val = parseFloat(String(raw).replace(/[£$€,]/g, ''));
    if (cls && !isNaN(val)) {
      if (!classPrices[cls]) classPrices[cls] = [];
      classPrices[cls].push(val);
    }
  });
  const byClass = {};
  for (const [cls, pArr] of Object.entries(classPrices)) {
    pArr.sort((a, b) => a - b);
    byClass[cls] = {
      min: pArr[0],
      max: pArr[pArr.length - 1],
      mean: round2(pArr.reduce((s, p) => s + p, 0) / pArr.length),
    };
  }

  const priceStats = {
    min: priceMin,
    max: priceMax,
    mean: priceMean,
    median: priceMedian,
    byTicketType,
    byClass,
  };

  // Ticket type distribution
  const ticketTypeCount = {};
  rows.forEach(r => {
    const tt = r['Ticket Type'] || r['ticket_type'] || '';
    if (tt) ticketTypeCount[tt] = (ticketTypeCount[tt] || 0) + 1;
  });
  const ticketTypeDistribution = Object.entries(ticketTypeCount)
    .map(([type, count]) => ({ type, count, percentage: round2((count / totalRecords) * 100) }))
    .sort((a, b) => b.count - a.count);

  // Journey status breakdown
  const journeyStatusCount = {};
  rows.forEach(r => {
    const st = r['Journey Status'] || r['journey_status'] || r['Status'] || r['status'] || '';
    if (st) journeyStatusCount[st] = (journeyStatusCount[st] || 0) + 1;
  });
  const journeyStatusBreakdown = Object.entries(journeyStatusCount)
    .map(([status, count]) => ({ status, count, percentage: round2((count / totalRecords) * 100) }))
    .sort((a, b) => b.count - a.count);

  // Payment method distribution
  const payMethodCount = {};
  rows.forEach(r => {
    const pm = r['Payment Method'] || r['payment_method'] || '';
    if (pm) payMethodCount[pm] = (payMethodCount[pm] || 0) + 1;
  });
  const paymentMethodDistribution = Object.entries(payMethodCount)
    .map(([method, count]) => ({ method, count, percentage: round2((count / totalRecords) * 100) }))
    .sort((a, b) => b.count - a.count);

  // Delay cause analysis
  const delayCauseCount = {};
  rows.forEach(r => {
    const cause = r['Reason for Delay'] || r['reason_for_delay'] || r['Delay Cause'] || r['delay_cause'] || '';
    if (cause && cause.trim() && cause.trim().toLowerCase() !== 'n/a' && cause.trim() !== '-') {
      delayCauseCount[cause.trim()] = (delayCauseCount[cause.trim()] || 0) + 1;
    }
  });
  const delayCauseAnalysis = Object.entries(delayCauseCount)
    .map(([cause, count]) => ({ cause, count, percentage: round2((count / totalRecords) * 100) }))
    .sort((a, b) => b.count - a.count);

  // Railcard distribution
  const railcardCount = {};
  rows.forEach(r => {
    const rc = r['Railcard'] || r['railcard'] || '';
    if (rc && rc.trim() && rc.trim().toLowerCase() !== 'none' && rc.trim() !== '-') {
      railcardCount[rc.trim()] = (railcardCount[rc.trim()] || 0) + 1;
    }
  });
  const railcardDistribution = Object.entries(railcardCount)
    .map(([type, count]) => ({ type, count, percentage: round2((count / totalRecords) * 100) }))
    .sort((a, b) => b.count - a.count);

  // Purchase type distribution
  const purchaseTypeCount = {};
  rows.forEach(r => {
    const pt = r['Purchase Type'] || r['purchase_type'] || r['Purchase Method'] || '';
    if (pt) purchaseTypeCount[pt] = (purchaseTypeCount[pt] || 0) + 1;
  });
  const purchaseTypeDistribution = Object.entries(purchaseTypeCount)
    .map(([type, count]) => ({ type, count, percentage: round2((count / totalRecords) * 100) }))
    .sort((a, b) => b.count - a.count);

  // Refund analysis
  const refundRequested = rows.filter(r => {
    const ref = r['Refund Request'] || r['refund_request'] || r['Refund'] || '';
    return ref && (ref.toLowerCase() === 'yes' || ref === '1' || ref.toLowerCase() === 'true');
  });
  const refundTotal = totalRecords;
  const refundCount = refundRequested.length;
  const refundRate = round2((refundCount / refundTotal) * 100);

  // Refund rate by journey status
  const statusRefunds = {};
  const statusTotals = {};
  rows.forEach(r => {
    const st = r['Journey Status'] || r['journey_status'] || r['Status'] || r['status'] || '';
    if (!st) return;
    statusTotals[st] = (statusTotals[st] || 0) + 1;
    const ref = r['Refund Request'] || r['refund_request'] || r['Refund'] || '';
    if (ref && (ref.toLowerCase() === 'yes' || ref === '1' || ref.toLowerCase() === 'true')) {
      statusRefunds[st] = (statusRefunds[st] || 0) + 1;
    }
  });
  const refundByStatus = {};
  for (const st of Object.keys(statusTotals)) {
    refundByStatus[st] = statusTotals[st] > 0
      ? round2(((statusRefunds[st] || 0) / statusTotals[st]) * 100)
      : 0;
  }

  const refundAnalysis = {
    total: refundTotal,
    requested: refundCount,
    rate: refundRate,
    byStatus: refundByStatus,
  };

  // Monthly trend
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthlyBookings = {};
  const monthlyRevenue = {};

  rows.forEach(r => {
    const raw = r['Date of Purchase'] || r['Purchase Date'] || r['date_of_purchase'] ||
      r['Date of Journey'] || r['date_of_journey'] || r.date || '';
    if (!raw) return;
    const d = new Date(raw);
    if (isNaN(d.getTime())) return;
    const monthKey = monthNames[d.getMonth()];
    monthlyBookings[monthKey] = (monthlyBookings[monthKey] || 0) + 1;

    const price = parseFloat(String(r['Price'] || r['price'] || r['Ticket Price'] || r['ticket_price'] || '0').replace(/[£$€,]/g, ''));
    if (!isNaN(price)) {
      monthlyRevenue[monthKey] = (monthlyRevenue[monthKey] || 0) + price;
    }
  });

  // Build monthly trend in calendar order, only including months that have data
  const monthlyTrend = monthNames
    .filter(m => monthlyBookings[m])
    .map(month => ({
      month,
      bookings: monthlyBookings[month] || 0,
      revenue: round2(monthlyRevenue[month] || 0),
    }));

  return {
    totalRecords,
    dateRange,
    routePopularity,
    hourlyDistribution,
    dailyDistribution,
    priceStats,
    ticketTypeDistribution,
    journeyStatusBreakdown,
    paymentMethodDistribution,
    delayCauseAnalysis,
    railcardDistribution,
    purchaseTypeDistribution,
    refundAnalysis,
    monthlyTrend,
  };
}

function _emptyDatasetAnalysis() {
  return {
    totalRecords: 0,
    dateRange: { from: null, to: null },
    routePopularity: [],
    hourlyDistribution: Array.from({ length: 24 }, (_, h) => ({ hour: h, count: 0 })),
    dailyDistribution: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
      .map(day => ({ day, count: 0 })),
    priceStats: { min: 0, max: 0, mean: 0, median: 0, byTicketType: {}, byClass: {} },
    ticketTypeDistribution: [],
    journeyStatusBreakdown: [],
    paymentMethodDistribution: [],
    delayCauseAnalysis: [],
    railcardDistribution: [],
    purchaseTypeDistribution: [],
    refundAnalysis: { total: 0, requested: 0, rate: 0, byStatus: {} },
    monthlyTrend: [],
  };
}

// ─── 4. generateReport ─────────────────────────────────────────────────────

function generateReport(analysis) {
  if (!analysis) return '=== SIMULATION REPORT ===\nNo analysis data available.\n';

  const s = analysis.summary || {};
  const q = analysis.queueAnalysis || {};
  const p = analysis.paymentAnalysis || {};
  const seat = analysis.seatAnalysis || {};
  const tp = analysis.throughputAnalysis || {};
  const wtd = analysis.waitTimeDistribution || [];

  const lines = [];

  lines.push('================================================================================');
  lines.push('                           SIMULATION REPORT');
  lines.push('================================================================================');
  lines.push('');

  // Run Summary
  lines.push('── Run Summary ─────────────────────────────────────────────────────────────────');
  lines.push(`  Total Requests:        ${s.totalRequests || 0}`);
  lines.push(`  Successful Bookings:   ${s.successfulBookings || 0} (${((s.successRate || 0) * 100).toFixed(1)}%)`);
  lines.push(`  Failed Bookings:       ${s.failedBookings || 0}`);
  lines.push(`  Total Revenue:         $${(s.totalRevenue || 0).toFixed(2)}`);
  lines.push(`  Average Price:         $${(s.avgPrice || 0).toFixed(2)}`);
  lines.push('');

  // Wait Time Statistics
  lines.push('── Wait Time Statistics ─────────────────────────────────────────────────────────');
  lines.push(`  Average Wait Time:     ${formatMs(s.avgWaitTime)}`);
  lines.push(`  Median Wait Time:      ${formatMs(s.medianWaitTime)}`);
  lines.push(`  P95 Wait Time:         ${formatMs(s.p95WaitTime)}`);
  lines.push(`  P99 Wait Time:         ${formatMs(s.p99WaitTime)}`);
  lines.push(`  Max Wait Time:         ${formatMs(s.maxWaitTime)}`);
  lines.push('');

  // Wait Time Distribution
  lines.push('  Distribution:');
  wtd.forEach(b => {
    const bar = '█'.repeat(Math.min(50, Math.round((b.count / Math.max(1, s.totalRequests || 1)) * 100)));
    lines.push(`    ${padRight(b.bucket, 12)} ${padLeft(String(b.count), 6)}  ${bar}`);
  });
  lines.push('');

  // Queue Performance
  lines.push('── Queue Performance ───────────────────────────────────────────────────────────');
  lines.push(`  Max Queue Length:      ${q.maxQueueLength || 0}`);
  lines.push(`  Avg Queue Length:      ${q.avgQueueLength || 0}`);
  lines.push(`  Avg Service Time:      ${formatMs(q.avgServiceTime)}`);
  lines.push('');

  // Payment Analysis
  lines.push('── Payment Analysis ───────────────────────────────────────────────────────────');
  lines.push(`  Total Payments:        ${p.totalPayments || 0}`);
  lines.push(`  Successful:            ${p.successCount || 0}`);
  lines.push(`  Failed:                ${p.failureCount || 0}`);
  lines.push(`  Timed Out:             ${p.timeoutCount || 0}`);
  lines.push(`  Success Rate:          ${((p.successRate || 0) * 100).toFixed(1)}%`);
  lines.push(`  Avg Processing Time:   ${formatMs(p.avgProcessingTime)}`);
  lines.push('');

  const pmb = p.paymentMethodBreakdown || {};
  lines.push('  Payment Methods:');
  for (const [method, count] of Object.entries(pmb)) {
    lines.push(`    ${padRight(method, 16)} ${count}`);
  }
  lines.push('');

  // Seat Utilization
  lines.push('── Seat Utilization ───────────────────────────────────────────────────────────');
  lines.push(`  Total Available:       ${seat.totalSeatsAvailable || 0}`);
  lines.push(`  Total Booked:          ${seat.totalSeatsBooked || 0}`);
  lines.push(`  Utilization Rate:      ${((seat.utilizationRate || 0) * 100).toFixed(1)}%`);
  lines.push('');

  if (seat.byClass) {
    lines.push('  By Class:');
    const bc = seat.byClass;
    if (bc.standard) {
      lines.push(`    Standard:  ${bc.standard.booked}/${bc.standard.available} (${((bc.standard.rate || 0) * 100).toFixed(1)}%)`);
    }
    if (bc.first) {
      lines.push(`    First:     ${bc.first.booked}/${bc.first.available} (${((bc.first.rate || 0) * 100).toFixed(1)}%)`);
    }
    lines.push('');
  }

  if (seat.byRoute && seat.byRoute.length > 0) {
    lines.push('  Top Routes by Bookings:');
    seat.byRoute.slice(0, 10).forEach(r => {
      lines.push(`    ${padRight(r.route, 40)} ${r.booked}/${r.available} (${((r.utilization || 0) * 100).toFixed(1)}%)`);
    });
    lines.push('');
  }

  // Throughput
  lines.push('── Throughput ─────────────────────────────────────────────────────────────────');
  lines.push(`  Peak Request Rate:     ${tp.peakRequestRate || 0} req/sec`);
  lines.push(`  Avg Request Rate:      ${tp.avgRequestRate || 0} req/sec`);
  lines.push('');

  lines.push('================================================================================');
  lines.push('                          END OF REPORT');
  lines.push('================================================================================');

  return lines.join('\n');
}

function formatMs(ms) {
  if (ms == null || isNaN(ms)) return '0ms';
  if (ms < 1000) return `${round2(ms)}ms`;
  if (ms < 60000) return `${round2(ms / 1000)}s`;
  return `${round2(ms / 60000)}min`;
}

function padRight(str, len) {
  str = String(str);
  while (str.length < len) str += ' ';
  return str;
}

function padLeft(str, len) {
  str = String(str);
  while (str.length < len) str = ' ' + str;
  return str;
}

// ─── Exports ────────────────────────────────────────────────────────────────

module.exports = {
  analyzeTrace,
  compareStrategies,
  analyzeOriginalDataset,
  generateReport,
};
