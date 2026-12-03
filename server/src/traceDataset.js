const fs = require('fs');
const path = require('path');
const csv = require('csv-parser');
const { simulateBookingWindow, STRATEGIES } = require('./bookingSimulation');

const DATA_DIR = path.resolve(__dirname, '../../data');
const TRACE_PATH = path.join(DATA_DIR, 'synthetic_irctc_trace_1000_1200.csv');
const QUOTAS = ['TQ', 'PT', 'GN', 'LD', 'SS', 'DF'];
const CATALOG_PATH = path.join(DATA_DIR, 'synthetic_train_catalog.csv');
// Seats still free at the start of the window per train/class/date (general quotas for near dates are
// largely pre-sold before 10:00). Without it the simulator would wrongly start every quota empty.
const INVENTORY_PATH = path.join(DATA_DIR, 'synthetic_inventory_at_1000.csv');
const CLASS_LAYOUTS = {
  SL: { coachCode: 'S', seatsPerCoach: 72, columns: 6 },
  '3A': { coachCode: 'B', seatsPerCoach: 72, columns: 6 },
  '3E': { coachCode: 'M', seatsPerCoach: 80, columns: 8 },
  '2A': { coachCode: 'A', seatsPerCoach: 46, columns: 4 },
  '1A': { coachCode: 'H', seatsPerCoach: 18, columns: 3 },
  CC: { coachCode: 'C', seatsPerCoach: 78, columns: 6 },
  EC: { coachCode: 'E', seatsPerCoach: 52, columns: 4 },
  '2S': { coachCode: 'D', seatsPerCoach: 108, columns: 9 },
};

let dataPromise;

function readCsv(filePath, onRow) {
  return new Promise((resolve, reject) => {
    let rows = 0;
    fs.createReadStream(filePath)
      .on('error', reject)
      .pipe(csv())
      .on('data', (row) => { rows++; onRow(row); })
      .on('error', reject)
      .on('end', () => resolve(rows));
  });
}

function loadTraceData() {
  if (!dataPromise) {
    dataPromise = (async () => {
      if (!fs.existsSync(TRACE_PATH) || !fs.existsSync(CATALOG_PATH)) {
        throw new Error('The synthetic IRCTC trace or train catalog is missing from the project data folder.');
      }
      const sessions = new Map();
      const catalog = new Map();
      const attemptRows = await readCsv(TRACE_PATH, (row) => {
        const key = row.session_id;
        const current = sessions.get(key);
        if (!current) {
          sessions.set(key, { ...row, attempts: 1, first_timestamp: row.request_timestamp, last_timestamp: row.request_timestamp });
        } else {
          // A retry describes the session's final booking (it may switch class), so take every field
          // from the latest attempt but keep the first attempt's id and arrival time.
          Object.assign(current, row, {
            request_id: current.request_id,
            request_timestamp: current.request_timestamp,
            first_timestamp: current.first_timestamp,
            attempts: current.attempts + 1,
            last_timestamp: row.request_timestamp,
          });
        }
      });
      const catalogRows = await readCsv(CATALOG_PATH, (row) => {
        const layout = CLASS_LAYOUTS[row.class] || { coachCode: 'C', seatsPerCoach: 72, columns: 6 };
        catalog.set(`${row.train}|${row.class}`, {
          train: row.train,
          trainName: row.train_name || '',
          fromStation: row.from_station || '',
          toStation: row.to_station || '',
          distanceKm: Number(row.distance_km) || 0,
          departure: row.departure || '',
          coaches: Number(row.coaches) || 0,
          class: row.class,
          trainType: row.train_type,
          totalSeats: Number(row.total_seats) || 0,
          quotaSeats: {
            GN: Number(row.gn_seats) || 0,
            LD: Number(row.ld_seats) || 0,
            SS: Number(row.ss_seats) || 0,
            DF: Number(row.df_seats) || 0,
            TQ: Number(row.tq_seats) || 0,
            PT: Number(row.pt_seats) || 0,
          },
          racCapacity: Number(row.rac_cap) || 0,
          waitlistCapacity: Number(row.wl_cap) || 0,
          tatkalWaitlistCapacity: Number(row.tqwl_cap) || 0,
          popularity: Number(row.relative_popularity) || 0,
          coachCode: layout.coachCode,
          seatsPerCoach: layout.seatsPerCoach,
          seatColumns: layout.columns,
          coachCount: Math.ceil((Number(row.total_seats) || 0) / layout.seatsPerCoach),
        });
      });
      const inventory = new Map();
      if (fs.existsSync(INVENTORY_PATH)) {
        await readCsv(INVENTORY_PATH, (row) => {
          inventory.set(`${row.train}|${row.class}|${row.journey_date}`, {
            GN: Number(row.gn_avail) || 0, LD: Number(row.ld_avail) || 0, SS: Number(row.ss_avail) || 0, DF: Number(row.df_avail) || 0,
            TQ: Number(row.tq_avail) || 0, PT: Number(row.pt_avail) || 0,
            RAC: Number(row.rac_avail) || 0, WL: Number(row.wl_avail) || 0, TQWL: Number(row.tqwl_avail) || 0,
          });
        });
      }
      const requests = [...sessions.values()].map((row) => ({
        ...row,
        passengers: Number(row.num_passengers) || 1,
        queueWaitSeconds: Number(row.queue_wait_s) || 0,
        timestampMs: Date.parse(row.first_timestamp),
      }));
      // Booking window = whole hours spanned by the trace (e.g. 10:00-12:00).
      // (a loop, not Math.min(...array): spreading ~350k values overflows the call stack)
      let startHour = 24;
      let endHour = 0;
      for (const row of requests) {
        const hour = Number(row.request_timestamp.slice(11, 13));
        if (hour < startHour) startHour = hour;
        if (hour + 1 > endHour) endHour = hour + 1;
      }
      const window = { start: `${String(startHour).padStart(2, '0')}:00`, end: `${String(endHour).padStart(2, '0')}:00` };
      return { requests, catalog, attemptRows, catalogRows, window, inventory };
    })().catch((error) => {
      dataPromise = null;
      throw error;
    });
  }
  return dataPromise;
}

function countBy(rows, key) {
  const counts = new Map();
  for (const row of rows) counts.set(row[key], (counts.get(row[key]) || 0) + 1);
  return counts;
}

async function getTraceOptions({ train, seatClass } = {}) {
  const { requests, catalog, attemptRows, catalogRows, window, inventory } = await loadTraceData();
  const scoped = requests.filter((row) => (!train || row.train === train) && (!seatClass || row.class === seatClass));
  const allTrainCounts = countBy(requests, 'train');
  const trainNames = new Map([...catalog.values()].map((item) => [item.train, { name: item.trainName, type: item.trainType, from: item.fromStation, to: item.toStation }]));
  const trainOptions = [...allTrainCounts].map(([value, count]) => ({ value, count, ...(trainNames.get(value) || {}) }))
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
  const classCounts = countBy(requests.filter((row) => !train || row.train === train), 'class');
  const dateCounts = countBy(scoped, 'journey_date');
  const bookingDay = requests[0]?.request_timestamp?.slice(0, 10) || '2026-11-23';
  return {
    source: {
      label: 'SYNTHETIC',
      name: 'IRCTC-style advance reservation opening trace',
      trainSource: 'Real public Indian Railways timetable (datameet, CC0); bookings synthetic',
      bookingDay,
      bookingWindow: `${window.start}–${window.end} IST`,
      windowStart: window.start,
      windowEnd: window.end,
      sessions: requests.length,
      attempts: attemptRows,
      trains: catalogRows,
    },
    trains: trainOptions,
    classes: [...classCounts].map(([value, count]) => ({ value, count })).sort((a, b) => a.value.localeCompare(b.value)),
    journeyDates: [...dateCounts].map(([value, count]) => ({ value, count })).sort((a, b) => a.value.localeCompare(b.value)),
    quotas: QUOTAS.filter((quota) => scoped.some((row) => row.quota === quota)),
    catalog: train && seatClass ? catalog.get(`${train}|${seatClass}`) || null : null,
    // seats still free at the window start, per journey date (train + class selected)
    availability: train && seatClass ? Object.fromEntries([...dateCounts.keys()].map((date) => [date, inventory.get(`${train}|${seatClass}|${date}`) || null])) : null,
  };
}

async function getTraceOverview() {
  const { requests, catalog, attemptRows, catalogRows, window } = await loadTraceData();
  const count = (field) => {
    const values = new Map();
    for (const row of requests) values.set(row[field], (values.get(row[field]) || 0) + 1);
    return [...values].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);
  };
  const bucketCounts = new Map();
  for (const row of requests) {
    const [hour, minute] = row.request_timestamp.slice(11, 16).split(':').map(Number);
    const minutes = Math.floor(minute / 15) * 15;
    const key = `${String(hour).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
    bucketCounts.set(key, (bucketCounts.get(key) || 0) + 1);
  }
  const statusBreakdown = count('final_status');
  const paymentBreakdown = count('payment_outcome');
  const waits = requests.map((row) => row.queueWaitSeconds).sort((a, b) => a - b);
  const p95Wait = waits.length ? waits[Math.ceil(waits.length * 0.95) - 1] : 0;
  const issued = requests.filter((row) => ['CNF', 'RAC', 'WL'].includes(row.final_status));
  return {
    source: {
      label: 'SYNTHETIC', name: 'IRCTC-style advance reservation opening trace',
      bookingDay: requests[0]?.request_timestamp?.slice(0, 10) || '2026-11-23',
      bookingWindow: `${window.start}–${window.end} IST`, windowStart: window.start, windowEnd: window.end, sessions: requests.length, attempts: attemptRows,
      trains: catalogRows, trainCount: new Set([...catalog.values()].map((item) => item.train)).size,
    },
    issuedSessions: issued.length,
    issuedPassengers: issued.reduce((sum, row) => sum + row.passengers, 0),
    averageWaitSeconds: waits.length ? waits.reduce((sum, wait) => sum + wait, 0) / waits.length : 0,
    p95WaitSeconds: p95Wait,
    statusBreakdown,
    paymentBreakdown,
    userTypes: count('user_type'),
    classes: count('class'),
    quotas: count('quota'),
    arrivalBuckets: [...bucketCounts].map(([time, count]) => ({ time, count })).sort((a, b) => a.time.localeCompare(b.time)),
    topTrains: count('train').slice(0, 12).map((row) => ({ ...row, trainName: [...catalog.values()].find((item) => item.train === row.name)?.trainName || '' })),
    paymentModes: count('payment_mode').filter((row) => row.name),
    channels: count('booking_channel').filter((row) => row.name),
    trainTypes: count('train_type').filter((row) => row.name),
  };
}

function seatLabel(index, layout) {
  const coachNumber = Math.floor((index - 1) / layout.seatsPerCoach) + 1;
  const seatNumber = ((index - 1) % layout.seatsPerCoach) + 1;
  return {
    id: `${layout.coachCode}${String(coachNumber).padStart(2, '0')}-${String(seatNumber).padStart(2, '0')}`,
    coach: `${layout.coachCode}${String(coachNumber).padStart(2, '0')}`,
    coachNumber,
    seatNumber,
  };
}

// Seats, RAC and waitlist places still free at 10:00 for one quota. LD/SS/DF bookings fall back to the
// general pool when their own pool is empty (as in the generator), so their seats include free GN seats.
function availableAtOpen(row, quota) {
  if (!row) return null;
  const seats = quota === 'GN' || quota === 'TQ' || quota === 'PT' ? row[quota] : row[quota] + row.GN;
  return { seats, rac: row.RAC, wl: quota === 'TQ' ? row.TQWL : row.WL };
}

async function compareTraceWindow(config) {
  const { requests, catalog, window, inventory } = await loadTraceData();
  const { train, seatClass, journeyDate, quota = 'GN', startTime = window.start, endTime = window.end, strategies, seed = 42, capacity, fare = 1200,
    workers = 4, paymentDurationSeconds = 10, durationVariancePercent = 30, agingSeconds = 0,
    paymentDurationSource = 'trace', holdTimeoutSeconds = 0, tokenRatePerSecond = 1, tokenBucketSize = 20,
    rateLimitRetries = 4, rateLimitBackoffSeconds = 5, waitingRoomSeconds = 120, fareSource = 'trace' } = config;
  if (!train || !seatClass || !journeyDate) throw new Error('Train, class, and journey date are required.');
  const selected = Array.isArray(strategies) && strategies.length ? strategies : STRATEGIES;
  const unsupported = selected.filter((strategy) => !STRATEGIES.includes(strategy));
  if (unsupported.length) throw new Error(`Unsupported strategy: ${unsupported.join(', ')}`);
  const windowStart = Date.parse(`${requests[0].request_timestamp.slice(0, 10)}T${startTime}:00+05:30`);
  const windowEnd = Date.parse(`${requests[0].request_timestamp.slice(0, 10)}T${endTime}:00+05:30`);
  if (!Number.isFinite(windowStart) || !Number.isFinite(windowEnd) || windowEnd <= windowStart) {
    throw new Error('Choose a valid booking time range.');
  }
  const scoped = requests.filter((row) => row.train === train && row.class === seatClass && row.journey_date === journeyDate && row.quota === quota && row.timestampMs >= windowStart && row.timestampMs < windowEnd);
  const trainInfo = catalog.get(`${train}|${seatClass}`);
  if (!trainInfo) throw new Error('No seat catalog entry exists for this train and class.');
  // A blank/null capacity means "use the catalog quota allocation" (Number(null) and Number('') are 0, not NaN).
  // Default seats = what was still free when the window opened; a sold-out quota (0 seats) is valid.
  const open = availableAtOpen(inventory.get(`${train}|${seatClass}|${journeyDate}`), quota);
  const requestedCapacity = capacity === null || capacity === undefined || capacity === '' ? NaN : Number(capacity);
  const defaultSeats = open ? open.seats : trainInfo.quotaSeats[quota];
  const seats = Math.max(0, Math.floor(Number.isFinite(requestedCapacity) ? requestedCapacity : defaultSeats));
  const tatkal = ['TQ', 'PT'].includes(quota);
  const options = {
    // Tatkal has no RAC and its own waitlist (TQWL); Premium Tatkal has neither.
    seats,
    racCapacity: tatkal ? 0 : open ? open.rac : trainInfo.racCapacity,
    waitlistCapacity: quota === 'PT' ? 0 : open ? open.wl : quota === 'TQ' ? trainInfo.tatkalWaitlistCapacity : trainInfo.waitlistCapacity,
    fare: Math.max(0, Number(fare) || 0), layout: trainInfo, workers,
    paymentDurationSeconds, durationVariancePercent, agingSeconds, windowEndMs: windowEnd, windowStartMs: windowStart,
    paymentDurationSource, holdTimeoutSeconds, tokenRatePerSecond, tokenBucketSize, rateLimitRetries,
    rateLimitBackoffSeconds, waitingRoomSeconds, fareSource,
    // Tatkal opens at 10:00 for AC classes and 11:00 for SL/2S; general quotas open with the window.
    waitingRoomStartMs: ['TQ', 'PT'].includes(quota)
      ? Date.parse(`${requests[0].request_timestamp.slice(0, 10)}T${['SL', '2S'].includes(seatClass) ? '11:00' : '10:00'}:00+05:30`)
      : windowStart,
  };
  const comparisons = selected.map((strategy) => simulateBookingWindow(scoped, { ...options, strategy, seed: Number(seed) }));
  const originalStatuses = scoped.reduce((out, row) => { out[row.final_status] = (out[row.final_status] || 0) + 1; return out; }, {});
  return {
    filters: { train, seatClass, journeyDate, quota, startTime, endTime, seed: Number(seed), capacity: seats, fare: options.fare,
      availableAtOpen: open ? open.seats : null, quotaAllocation: trainInfo.quotaSeats[quota],
      racAvailable: options.racCapacity, waitlistAvailable: options.waitlistCapacity,
      workers: Number(workers), paymentDurationSeconds: Number(paymentDurationSeconds), durationVariancePercent: Number(durationVariancePercent), agingSeconds: Number(agingSeconds),
      paymentDurationSource, holdTimeoutSeconds: Number(holdTimeoutSeconds), tokenRatePerSecond: Number(tokenRatePerSecond),
      tokenBucketSize: Number(tokenBucketSize), rateLimitRetries: Number(rateLimitRetries),
      rateLimitBackoffSeconds: Number(rateLimitBackoffSeconds), waitingRoomSeconds: Number(waitingRoomSeconds), fareSource },
    source: { label: 'SYNTHETIC', sessions: scoped.length, attempts: scoped.reduce((total, row) => total + row.attempts, 0), originalStatuses },
    catalog: trainInfo,
    coachLayout: {
      coachCode: trainInfo.coachCode,
      seatsPerCoach: trainInfo.seatsPerCoach,
      seatColumns: trainInfo.seatColumns,
      totalCoachCount: trainInfo.coachCount,
      availableCoachCount: Math.ceil(seats / trainInfo.seatsPerCoach),
      seatMap: Array.from({ length: seats }, (_, index) => seatLabel(index + 1, trainInfo)),
    },
    strategies: comparisons,
    summary: comparisons.map((item) => item.summary),
  };
}

module.exports = { loadTraceData, getTraceOptions, getTraceOverview, compareTraceWindow, TRACE_PATH, CATALOG_PATH };
