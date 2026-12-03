// Hotel booking replay on REAL data: "Hotel booking demand datasets" (Antonio, Almeida & Nunes,
// Data in Brief 22, 2019, doi:10.1016/j.dib.2018.11.126). Two Portuguese hotels, 119,390 bookings
// with arrival dates between 2015-07-01 and 2017-08-31. Each booking is replayed as a request on its
// real booking date (arrival - lead_time) with its real stay, cancellation date, deposit and price.
const fs = require('fs');
const path = require('path');
const csv = require('csv-parser');

const HOTEL_PATH = path.resolve(__dirname, '../../data/hotel/hotel_bookings.csv');
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAY_MS = 86400000;
const HOTEL_STRATEGIES = ['FCFS', 'Waitlist', 'Overbooking', 'DepositPriority', 'RevenueThreshold', 'MinStay'];

const dayIndex = (iso) => Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY_MS);
const isoOf = (day) => new Date(day * DAY_MS).toISOString().slice(0, 10);

function hashUnit(value) {
  let hash = 2166136261;
  for (const character of String(value)) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  return (hash >>> 0) / 4294967296;
}

let dataPromise;

function loadHotelData() {
  if (!dataPromise) {
    dataPromise = new Promise((resolve, reject) => {
      if (!fs.existsSync(HOTEL_PATH)) { reject(new Error('data/hotel/hotel_bookings.csv is missing.')); return; }
      const bookings = [];
      const excluded = { zeroNights: 0, zeroGuests: 0, negativePrice: 0 };
      let rawRows = 0;
      fs.createReadStream(HOTEL_PATH).on('error', reject).pipe(csv())
        .on('data', (row) => {
          rawRows++;
          const nights = Number(row.stays_in_weekend_nights) + Number(row.stays_in_week_nights);
          const children = row.children === 'NA' ? 0 : Number(row.children) || 0;
          const guests = Number(row.adults) + children + Number(row.babies);
          const adr = Number(row.adr);
          // Data cleaning (documented in data/hotel/DATA_CARD.md): a booking must occupy at least one
          // night, carry at least one guest and have a non-negative price.
          if (nights <= 0) { excluded.zeroNights++; return; }
          if (guests <= 0) { excluded.zeroGuests++; return; }
          if (adr < 0) { excluded.negativePrice++; return; }
          const month = String(MONTHS.indexOf(row.arrival_date_month) + 1).padStart(2, '0');
          const arrivalIso = `${row.arrival_date_year}-${month}-${String(row.arrival_date_day_of_month).padStart(2, '0')}`;
          const arrival = dayIndex(arrivalIso);
          const leadTime = Number(row.lead_time) || 0;
          const status = row.reservation_status;                     // Check-Out | Canceled | No-Show
          const statusDay = dayIndex(row.reservation_status_date);
          bookings.push({
            id: `${row.hotel === 'City Hotel' ? 'CITY' : 'RESORT'}-${String(rawRows).padStart(6, '0')}`,
            hotel: row.hotel,
            bookingDay: arrival - leadTime,
            arrival,
            checkout: arrival + nights,
            nights,
            leadTime,
            guests,
            adults: Number(row.adults),
            children,
            babies: Number(row.babies),
            status,
            // Canceled: rooms are released on the real cancellation date; No-Show: on the arrival day.
            releaseDay: status === 'Canceled' ? Math.min(statusDay, arrival) : status === 'No-Show' ? arrival : null,
            deposit: row.deposit_type,
            customerType: row.customer_type,
            marketSegment: row.market_segment,
            channel: row.distribution_channel,
            repeated: row.is_repeated_guest === '1',
            roomType: row.reserved_room_type,
            meal: row.meal,
            country: row.country,
            waitingDays: Number(row.days_in_waiting_list) || 0,
            adr,
            specialRequests: Number(row.total_of_special_requests) || 0,
          });
        })
        .on('error', reject)
        .on('end', () => {
          bookings.sort((a, b) => a.bookingDay - b.bookingDay || a.id.localeCompare(b.id));
          // Derived capacity: peak number of rooms occupied on any night by guests who stayed.
          // The dataset does not publish room counts (hotels are anonymised), so this is a lower bound.
          const capacity = {};
          const monthlyMedianAdr = {};
          for (const hotel of ['City Hotel', 'Resort Hotel']) {
            const occupied = new Map();
            const prices = new Map();
            for (const booking of bookings) {
              if (booking.hotel !== hotel) continue;
              const monthKey = isoOf(booking.arrival).slice(0, 7);
              if (!prices.has(monthKey)) prices.set(monthKey, []);
              prices.get(monthKey).push(booking.adr);
              if (booking.status !== 'Check-Out') continue;
              for (let night = booking.arrival; night < booking.checkout; night++) occupied.set(night, (occupied.get(night) || 0) + 1);
            }
            let peak = 0;
            for (const value of occupied.values()) if (value > peak) peak = value;
            capacity[hotel] = peak;
            monthlyMedianAdr[hotel] = {};
            for (const [monthKey, values] of prices) {
              values.sort((a, b) => a - b);
              monthlyMedianAdr[hotel][monthKey] = values[Math.floor(values.length / 2)];
            }
          }
          resolve({ bookings, capacity, monthlyMedianAdr, rawRows, excluded });
        });
    }).catch((error) => { dataPromise = null; throw error; });
  }
  return dataPromise;
}

const countBy = (rows, key) => {
  const counts = new Map();
  for (const row of rows) counts.set(row[key], (counts.get(row[key]) || 0) + 1);
  return [...counts].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);
};

const SOURCE = {
  label: 'REAL',
  name: 'Hotel booking demand datasets (Antonio, Almeida & Nunes, 2019)',
  citation: 'N. Antonio, A. de Almeida, L. Nunes. Hotel booking demand datasets. Data in Brief 22 (2019) 41-49. doi:10.1016/j.dib.2018.11.126',
  url: 'https://doi.org/10.1016/j.dib.2018.11.126',
};

async function getHotelOptions() {
  const { bookings, capacity, rawRows, excluded } = await loadHotelData();
  const months = {};
  for (const hotel of Object.keys(capacity)) {
    const counts = new Map();
    for (const booking of bookings) if (booking.hotel === hotel) {
      const key = isoOf(booking.arrival).slice(0, 7);
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    months[hotel] = [...counts].map(([value, count]) => ({ value, count })).sort((a, b) => a.value.localeCompare(b.value));
  }
  return { source: { ...SOURCE, rawRows, bookings: bookings.length, excluded }, hotels: Object.keys(capacity), capacity, months, strategies: HOTEL_STRATEGIES };
}

async function getHotelOverview() {
  const { bookings, capacity, rawRows, excluded } = await loadHotelData();
  const perHotel = {};
  for (const hotel of Object.keys(capacity)) {
    const rows = bookings.filter((booking) => booking.hotel === hotel);
    const byBookingMonth = new Map();
    const byArrivalMonth = new Map();
    for (const booking of rows) {
      const bookingMonth = isoOf(booking.bookingDay).slice(0, 7);
      byBookingMonth.set(bookingMonth, (byBookingMonth.get(bookingMonth) || 0) + 1);
      const arrivalMonth = isoOf(booking.arrival).slice(0, 7);
      if (!byArrivalMonth.has(arrivalMonth)) byArrivalMonth.set(arrivalMonth, { month: arrivalMonth, bookings: 0, canceled: 0, adrSum: 0, stayed: 0 });
      const item = byArrivalMonth.get(arrivalMonth);
      item.bookings++;
      if (booking.status === 'Canceled') item.canceled++;
      if (booking.status === 'Check-Out') { item.stayed++; item.adrSum += booking.adr; }
    }
    const leadBuckets = [[0, 7], [7, 30], [30, 90], [90, 180], [180, 365], [365, 10000]].map(([lo, hi]) => {
      const inBucket = rows.filter((booking) => booking.leadTime >= lo && booking.leadTime < hi);
      return { bucket: hi > 1000 ? `${lo}+ days` : `${lo}-${hi} days`, bookings: inBucket.length,
        cancelRate: inBucket.length ? inBucket.filter((booking) => booking.status === 'Canceled').length / inBucket.length * 100 : 0 };
    });
    const depositCancel = ['No Deposit', 'Non Refund', 'Refundable'].map((deposit) => {
      const inGroup = rows.filter((booking) => booking.deposit === deposit);
      return { deposit, bookings: inGroup.length, cancelRate: inGroup.length ? inGroup.filter((booking) => booking.status === 'Canceled').length / inGroup.length * 100 : 0 };
    });
    const waitlisted = rows.filter((booking) => booking.waitingDays > 0);
    const waits = waitlisted.map((booking) => booking.waitingDays).sort((a, b) => a - b);
    const leads = rows.map((booking) => booking.leadTime).sort((a, b) => a - b);
    perHotel[hotel] = {
      bookings: rows.length,
      capacity: capacity[hotel],
      cancelRate: rows.filter((booking) => booking.status === 'Canceled').length / rows.length * 100,
      noShowRate: rows.filter((booking) => booking.status === 'No-Show').length / rows.length * 100,
      medianLeadTime: leads[Math.floor(leads.length / 2)],
      averageNights: rows.reduce((sum, booking) => sum + booking.nights, 0) / rows.length,
      waitlistedBookings: waitlisted.length,
      medianWaitingDays: waits.length ? waits[Math.floor(waits.length / 2)] : 0,
      maxWaitingDays: waits.length ? waits[waits.length - 1] : 0,
      bookingsPerBookingMonth: [...byBookingMonth].map(([month, count]) => ({ month, count })).sort((a, b) => a.month.localeCompare(b.month)),
      arrivalMonths: [...byArrivalMonth.values()].sort((a, b) => a.month.localeCompare(b.month))
        .map((item) => ({ month: item.month, bookings: item.bookings, cancelRate: item.canceled / item.bookings * 100, avgAdr: item.stayed ? item.adrSum / item.stayed : 0 })),
      leadBuckets,
      depositCancel,
      status: countBy(rows, 'status'),
      customerTypes: countBy(rows, 'customerType'),
      marketSegments: countBy(rows, 'marketSegment'),
      channels: countBy(rows, 'channel'),
      deposits: countBy(rows, 'deposit'),
      countries: countBy(rows, 'country').slice(0, 10),
    };
  }
  return { source: { ...SOURCE, rawRows, bookings: bookings.length, excluded }, hotels: perHotel };
}

function percentile(values, ratio) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * ratio) - 1)];
}

function simulateHotel(requests, config) {
  const { strategy, capacity, windowStart, windowEnd, overbookingPercent = 10, occupancyThreshold = 85,
    minStayNights = 2, walkCostNights = 1, seed = 42, monthlyMedianAdr = {} } = config;
  if (!HOTEL_STRATEGIES.includes(strategy)) throw new Error(`Unsupported hotel strategy: ${strategy}`);
  const limit = strategy === 'Overbooking' ? Math.floor(capacity * (1 + Math.max(0, Number(overbookingPercent) || 0) / 100)) : capacity;
  const threshold = Math.max(0, Math.min(100, Number(occupancyThreshold) || 0)) / 100;
  const held = new Map();        // night -> rooms promised (accepted, not yet released)
  const inHouse = new Map();     // night -> rooms physically occupied
  const heldOn = (night) => held.get(night) || 0;
  const add = (map, from, to, delta) => { for (let night = from; night < to; night++) map.set(night, (map.get(night) || 0) + delta); };
  const peakHeld = (job, from = job.arrival) => { let peak = 0; for (let night = from; night < job.checkout; night++) peak = Math.max(peak, heldOn(night)); return peak; };
  const events = [];
  const emit = (day, type, job, extra = {}) => events.push({ sequence: events.length, day: isoOf(day), type, booking: job.id, arrival: isoOf(job.arrival), nights: job.nights, adr: job.adr, ...extra });

  const jobs = requests.map((booking) => ({ ...booking, sim: 'PENDING', simReason: '', waitlistedDay: null, promotedDay: null, released: false }));
  // Real booking dates have day resolution; requests on the same day are replayed in a seeded random order.
  jobs.sort((a, b) => a.bookingDay - b.bookingDay || hashUnit(`${seed}:${a.id}`) - hashUnit(`${seed}:${b.id}`));
  const byRelease = new Map();
  const byArrival = new Map();
  for (const job of jobs) {
    if (!byArrival.has(job.arrival)) byArrival.set(job.arrival, []);
    byArrival.get(job.arrival).push(job);
  }
  const waitlist = [];
  let cursor = 0;
  const firstDay = jobs.length ? jobs[0].bookingDay : windowStart;
  const lastDay = jobs.reduce((max, job) => Math.max(max, job.checkout), windowEnd);

  function admissible(job) {
    const peak = peakHeld(job);
    if (peak >= limit) return { ok: false, reason: 'NO_ROOM' };
    const occupancy = peak / capacity;
    if (occupancy < threshold) return { ok: true };
    if (strategy === 'DepositPriority' && job.deposit === 'No Deposit' && !job.repeated) return { ok: false, reason: 'DEPOSIT_REQUIRED_WHEN_BUSY' };
    if (strategy === 'RevenueThreshold') {
      const bid = monthlyMedianAdr[isoOf(job.arrival).slice(0, 7)] ?? 0;
      if (job.adr < bid) return { ok: false, reason: 'PRICE_BELOW_BID_WHEN_BUSY' };
    }
    if (strategy === 'MinStay' && job.nights < minStayNights) return { ok: false, reason: 'MIN_STAY_WHEN_BUSY' };
    return { ok: true };
  }

  function accept(job, day, promoted) {
    job.sim = 'ACCEPTED';
    if (promoted) { job.promotedDay = day; job.simWaitDays = day - job.waitlistedDay; }
    add(held, job.arrival, job.checkout, 1);
    emit(day, promoted ? 'waitlist_promoted' : 'request_accepted', job, { heldPeak: peakHeld(job) });
    if (job.releaseDay != null) {
      // Today's releases have already been processed, so a same-day cancellation is released now.
      if (job.releaseDay <= day) release(job, day);
      else {
        if (!byRelease.has(job.releaseDay)) byRelease.set(job.releaseDay, []);
        byRelease.get(job.releaseDay).push(job);
      }
    }
  }

  function release(job, day) {
    add(held, Math.max(day, job.arrival), job.checkout, -1);
    job.released = true;
    emit(day, job.status === 'No-Show' ? 'no_show' : 'cancellation', job);
  }

  for (let day = firstDay; day <= lastDay; day++) {
    // 1. Real cancellations / no-shows release their promised rooms.
    for (const job of byRelease.get(day) || []) release(job, day);
    // 2. Waitlist: freed rooms go to the longest-waiting request that still fits (arrival not yet passed).
    if (strategy === 'Waitlist' && waitlist.length) {
      for (let index = 0; index < waitlist.length;) {
        const job = waitlist[index];
        if (job.arrival <= day) { waitlist.splice(index, 1); job.sim = 'REJECTED'; job.simReason = 'WAITLIST_EXPIRED'; emit(day, 'waitlist_expired', job); continue; }
        if (admissible(job).ok) { waitlist.splice(index, 1); accept(job, day, true); continue; }
        index++;
      }
    }
    // 3. New booking requests made today.
    while (cursor < jobs.length && jobs[cursor].bookingDay <= day) {
      const job = jobs[cursor++];
      emit(day, 'request', job, { deposit: job.deposit, customerType: job.customerType });
      const decision = admissible(job);
      if (decision.ok) accept(job, day, false);
      else if (strategy === 'Waitlist' && job.arrival > day) {
        job.sim = 'WAITLISTED'; job.waitlistedDay = day; waitlist.push(job);
        emit(day, 'waitlist_join', job, { reason: decision.reason });
      } else {
        job.sim = 'REJECTED'; job.simReason = decision.reason;
        emit(day, 'request_rejected', job, { reason: decision.reason });
      }
    }
    // 4. Check-in: accepted guests who really stayed need a physical room; extra guests are walked.
    for (const job of byArrival.get(day) || []) {
      if (job.sim !== 'ACCEPTED' || job.status !== 'Check-Out') continue;
      let peak = 0;
      for (let night = job.arrival; night < job.checkout; night++) peak = Math.max(peak, inHouse.get(night) || 0);
      if (peak >= capacity) {
        job.sim = 'WALKED';
        add(held, job.arrival, job.checkout, -1);
        emit(day, 'guest_walked', job, { reason: 'OVERBOOKED' });
      } else {
        job.sim = 'STAYED';
        add(inHouse, job.arrival, job.checkout, 1);
        emit(day, 'check_in', job);
      }
    }
  }
  for (const job of waitlist) { job.sim = 'REJECTED'; job.simReason = 'WAITLIST_EXPIRED'; }

  // Metrics over the selected arrival window.
  const inWindow = (night) => night >= windowStart && night < windowEnd;
  const windowNights = Math.max(1, windowEnd - windowStart);
  const results = jobs.map((job) => {
    let stayedNightsInWindow = 0;
    if (job.sim === 'STAYED') for (let night = job.arrival; night < job.checkout; night++) if (inWindow(night)) stayedNightsInWindow++;
    const accepted = ['STAYED', 'WALKED'].includes(job.sim) || (job.sim === 'ACCEPTED');
    // Revenue: nights stayed; a non-refundable deposit is kept when the guest cancels or does not show.
    const penaltyRevenue = accepted && job.status !== 'Check-Out' && job.deposit === 'Non Refund' && inWindow(job.arrival) ? job.adr * job.nights : 0;
    const outcome = job.sim === 'ACCEPTED' ? (job.status === 'Canceled' ? 'CANCELED' : 'NO_SHOW') : job.sim;
    return { ...job, simOutcome: outcome, accepted, revenue: job.adr * stayedNightsInWindow + penaltyRevenue, stayedNightsInWindow,
      bookingDate: isoOf(job.bookingDay), arrivalDate: isoOf(job.arrival) };
  });
  const scoped = results.filter((job) => inWindow(job.arrival));
  let occupiedRoomNights = 0;
  const nightly = [];
  for (let night = windowStart; night < windowEnd; night++) {
    const rooms = inHouse.get(night) || 0;
    occupiedRoomNights += rooms;
    nightly.push({ night: isoOf(night), rooms, promised: held.get(night) || 0 });
  }
  const revenue = results.reduce((sum, job) => sum + job.revenue, 0);
  const groups = new Map();
  for (const job of scoped) {
    if (!groups.has(job.customerType)) groups.set(job.customerType, { total: 0, accepted: 0 });
    groups.get(job.customerType).total++;
    if (job.accepted) groups.get(job.customerType).accepted++;
  }
  const rates = [...groups.values()].map((item) => item.total ? item.accepted / item.total : 0);
  const sum = rates.reduce((a, b) => a + b, 0);
  const sumSquares = rates.reduce((a, b) => a + b * b, 0);
  const promoted = scoped.filter((job) => job.promotedDay != null);
  const rejectedWouldStay = scoped.filter((job) => !job.accepted && job.status === 'Check-Out');
  const summary = {
    strategy,
    requests: scoped.length,
    accepted: scoped.filter((job) => job.accepted).length,
    rejected: scoped.filter((job) => job.simOutcome === 'REJECTED').length,
    acceptanceRate: scoped.length ? scoped.filter((job) => job.accepted).length / scoped.length * 100 : 0,
    stayed: scoped.filter((job) => job.simOutcome === 'STAYED').length,
    canceled: scoped.filter((job) => job.simOutcome === 'CANCELED').length,
    noShows: scoped.filter((job) => job.simOutcome === 'NO_SHOW').length,
    walked: scoped.filter((job) => job.simOutcome === 'WALKED').length,
    waitlistPromoted: promoted.length,
    waitlistExpired: scoped.filter((job) => job.simReason === 'WAITLIST_EXPIRED').length,
    avgWaitlistDays: promoted.length ? promoted.reduce((total, job) => total + job.simWaitDays, 0) / promoted.length : 0,
    occupancyPercent: occupiedRoomNights / (capacity * windowNights) * 100,
    roomNightsSold: occupiedRoomNights,
    revenue,
    revPar: revenue / (capacity * windowNights),
    adrRealised: occupiedRoomNights ? results.reduce((total, job) => total + job.adr * job.stayedNightsInWindow, 0) / occupiedRoomNights : 0,
    lostRevenueRejected: rejectedWouldStay.reduce((total, job) => total + job.adr * job.nights, 0),
    walkCost: scoped.filter((job) => job.simOutcome === 'WALKED').reduce((total, job) => total + job.adr * Number(walkCostNights || 0), 0),
    medianLeadTimeAccepted: percentile(scoped.filter((job) => job.accepted).map((job) => job.leadTime), 0.5),
    fairnessIndex: sumSquares ? sum * sum / (rates.length * sumSquares) : 1,
    peakPromised: nightly.reduce((max, item) => Math.max(max, item.promised), 0),
  };
  summary.netRevenue = summary.revenue - summary.walkCost;
  const byCustomerType = [...groups].map(([name, item]) => ({ name, total: item.total, acceptanceRate: item.total ? item.accepted / item.total * 100 : 0 }));
  return { strategy, summary, results: scoped, nightly, byCustomerType, events: events.filter((event) => inWindow(dayIndex(event.arrival))) };
}

async function compareHotel(config) {
  const { hotel = 'City Hotel', month, capacity, strategies, overbookingPercent = 10, occupancyThreshold = 85,
    minStayNights = 2, walkCostNights = 1, seed = 42 } = config || {};
  const data = await loadHotelData();
  if (!data.capacity[hotel]) throw new Error(`Unknown hotel: ${hotel}`);
  if (!/^\d{4}-\d{2}$/.test(String(month || ''))) throw new Error('Choose an arrival month (YYYY-MM).');
  const selected = Array.isArray(strategies) && strategies.length ? strategies : HOTEL_STRATEGIES;
  const unsupported = selected.filter((item) => !HOTEL_STRATEGIES.includes(item));
  if (unsupported.length) throw new Error(`Unsupported strategy: ${unsupported.join(', ')}`);
  const windowStart = dayIndex(`${month}-01`);
  const next = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1));
  const windowEnd = Math.round(next.getTime() / DAY_MS);
  const requestedCapacity = capacity === null || capacity === undefined || capacity === '' ? NaN : Number(capacity);
  const rooms = Math.max(1, Math.floor(Number.isFinite(requestedCapacity) ? requestedCapacity : data.capacity[hotel]));
  // Every booking whose stay overlaps the month competes for the same rooms.
  const requests = data.bookings.filter((booking) => booking.hotel === hotel && booking.arrival < windowEnd && booking.checkout > windowStart);
  const options = { capacity: rooms, windowStart, windowEnd, overbookingPercent: Number(overbookingPercent), occupancyThreshold: Number(occupancyThreshold),
    minStayNights: Number(minStayNights), walkCostNights: Number(walkCostNights), seed: Number(seed), monthlyMedianAdr: data.monthlyMedianAdr[hotel] };
  const comparisons = selected.map((strategy) => simulateHotel(requests, { ...options, strategy }));
  const historical = requests.filter((booking) => booking.arrival >= windowStart && booking.arrival < windowEnd);
  return {
    filters: { hotel, month, capacity: rooms, derivedCapacity: data.capacity[hotel], overbookingPercent: Number(overbookingPercent),
      occupancyThreshold: Number(occupancyThreshold), minStayNights: Number(minStayNights), walkCostNights: Number(walkCostNights), seed: Number(seed) },
    source: { ...SOURCE, requestsInWindow: historical.length,
      historical: { checkOut: historical.filter((b) => b.status === 'Check-Out').length, canceled: historical.filter((b) => b.status === 'Canceled').length, noShow: historical.filter((b) => b.status === 'No-Show').length } },
    strategies: comparisons,
    summary: comparisons.map((item) => item.summary),
  };
}

module.exports = { loadHotelData, getHotelOptions, getHotelOverview, compareHotel, simulateHotel, HOTEL_STRATEGIES };
