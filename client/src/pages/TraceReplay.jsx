import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer,
  Tooltip, XAxis, YAxis
} from 'recharts';
import { compareTraceWindow, getTraceOptions } from '../services/api';
import './TraceReplay.css';

const POLICIES = [
  { id: 'FCFS', name: 'First come, first served', short: 'FCFS', note: 'Arrival order; aged eligible requests retain fairness.', tone: 'mint' },
  { id: 'RoundRobin', name: 'Round robin', short: 'Round robin', note: 'Rotate fairly across passenger groups.', tone: 'blue' },
  { id: 'SJF', name: 'Shortest job first', short: 'SJF', note: 'Shortest modeled payment first.', tone: 'amber' },
  { id: 'SRTF', name: 'Shortest remaining time', short: 'SRTF', note: 'Non-preemptive: choose the shortest remaining estimate at dispatch.', tone: 'violet' },
  { id: 'Priority', name: 'Priority scheduling', short: 'Priority', note: 'Give priority to requests with higher recorded queue delay.', tone: 'blue' },
  { id: 'MultiPriorityQueue', name: 'Multi-priority queue', short: 'Multi queue', note: 'Serve individual travellers before agents; aging (if on) protects agents from starvation.', tone: 'mint' },
  { id: 'MLFQ', name: 'Multilevel feedback queue', short: 'MLFQ', note: 'Use service-time tiers and promote long-waiting requests.', tone: 'amber' },
  { id: 'LotteryBased', name: 'Seeded lottery', short: 'Lottery', note: 'Reproducible randomized selection among eligible requests.', tone: 'violet' },
  { id: 'VirtualWaitingRoom', name: 'Virtual waiting room', short: 'Waiting room', note: 'Ticketmaster-style: opening-rush arrivals get a random queue position; later arrivals queue FIFO.', tone: 'blue' },
  { id: 'TokenBucket', name: 'Token-bucket rate limiting', short: 'Token bucket', note: 'Admission control: requests without a token get "retry later" with exponential backoff.', tone: 'amber' },
];
const QUOTA_NAMES = { TQ: 'TQ · Tatkal', PT: 'PT · Premium Tatkal', GN: 'GN · General', LD: 'LD · Ladies', SS: 'SS · Senior citizen', DF: 'DF · Divyang' };
const STATUS_COLORS = { CNF: '#17816e', RAC: '#518cbd', WL: '#e4a34d', regret: '#d77878' };
const STATUS_NAMES = { CNF: 'Confirmed', RAC: 'RAC', WL: 'Waitlist', regret: 'Regret' };
// 15-minute steps across the trace's booking window (read from the data, e.g. 10:00-12:00).
function windowSteps(start = '10:00', end = '12:00') {
  const toMin = (value) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
  const steps = [];
  for (let minute = toMin(start); minute <= toMin(end); minute += 15) steps.push(`${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`);
  return steps;
}

function fmt(value) {
  return Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: 1 });
}
function pct(value) { return `${Number(value || 0).toFixed(1)}%`; }
function simTime(value) {
  const date = new Date(value);
  return `${date.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}.${String(date.getMilliseconds()).padStart(3, '0')}`;
}
function emptyReplayState() { return { owners: {}, holds: {}, failedSeats: {}, pressure: {}, queue: [], seenRequests: new Set(), failedCount: 0, latestEvent: null }; }
function applyReplayEvent(current, event) {
  if (!event) return current;
  const next = { ...current, owners: { ...current.owners }, holds: { ...current.holds }, failedSeats: { ...current.failedSeats }, pressure: { ...current.pressure }, queue: [...current.queue], seenRequests: new Set(current.seenRequests), latestEvent: event };
  const request = event.request;
  if (request?.request_id) next.seenRequests.add(request.request_id);
  if (event.type === 'payment_failure' || event.type === 'hold_expired') next.failedCount++;
  if (event.type === 'rate_limit_reject') next.failedSeats[`request:${request.request_id}`] = request;
  if (event.type === 'scheduler_queue_enter') next.queue.push({ ...request, queueStatus: 'BOOKING' });
  if (event.type === 'waitlist_enter') { next.queue = next.queue.filter((item) => item.request_id !== request.request_id); next.queue.push({ ...request, queueStatus: event.status }); }
  if (event.type === 'queue_reject') next.failedSeats[`request:${request.request_id}`] = request;
  if (event.type === 'seat_locked') next.queue = next.queue.filter((item) => item.request_id !== request.request_id);
  if (event.type === 'seat_locked') for (const seat of event.seatIds || []) {
    next.holds[seat] = request;
    delete next.failedSeats[seat];
    next.pressure[seat] = (next.pressure[seat] || 0) + 1;
  }
  if (event.type === 'payment_success') for (const seat of event.seatIds || []) {
    delete next.holds[seat]; next.owners[seat] = request; delete next.failedSeats[seat];
  }
  if (event.type === 'payment_failure' || event.type === 'hold_expired') for (const seat of event.seatIds || []) {
    delete next.holds[seat]; delete next.owners[seat]; next.failedSeats[seat] = request;
  }
  return next;
}
function replayEventLabel(event) {
  if (!event) return '';
  return ({ request_arrival: 'REQUEST ARRIVED', scheduler_queue_enter: 'BOOKING WORKER QUEUE', waitlist_enter: `IN ${event.status} QUEUE`, seat_locked: 'SEAT LOCKED · PAYMENT STARTED', payment_started: 'PAYMENT IN PROGRESS', payment_success: 'PAYMENT SUCCESS · CONFIRMED', payment_failure: 'PAYMENT FAILED · SEAT RELEASED', hold_expired: 'SEAT HOLD EXPIRED · SEAT RELEASED', rate_limited: 'RATE LIMITED · RETRY LATER', request_retry: 'RETRY AFTER BACKOFF', rate_limit_reject: 'RATE LIMIT · GAVE UP', request_completed: `BOOKING COMPLETE · ${event.result}`, queue_reject: 'QUEUE LIMIT REACHED' })[event.type] || event.type;
}
function replayEventTone(event) {
  if (!event) return 'status-wl';
  if (['seat_locked', 'payment_started'].includes(event.type)) return 'status-payment';
  if (event.type === 'payment_success') return 'status-cnf';
  if (['payment_failure', 'queue_reject', 'hold_expired', 'rate_limit_reject'].includes(event.type)) return 'status-regret';
  if (['rate_limited', 'request_retry'].includes(event.type)) return 'status-wl';
  return `status-${String(event.status || 'wl').toLowerCase()}`;
}
function toCsv(rows) {
  const columns = ['request_id', 'session_id', 'request_timestamp', 'user_type', 'booking_channel', 'train', 'train_name', 'class', 'quota', 'journey_date', 'boarding_station', 'destination_station', 'passengers', 'payment_mode', 'payment_outcome', 'booking_status', 'pnr', 'sim_status', 'sim_failureReason', 'sim_seat', 'sim_worker', 'sim_lockMs', 'sim_dueMs', 'sim_completeMs', 'sim_paymentDurationSeconds', 'sim_waitSeconds', 'sim_responseSeconds', 'sim_rateLimited', 'sim_holdExpired', 'queue_position', 'modeled_fare'];
  const esc = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`;
  return [columns.join(','), ...rows.map((row) => columns.map((column) => esc(row[column])).join(','))].join('\n');
}
function toEventCsv(events) {
  const columns = ['sequence', 'at', 'atMs', 'type', 'request_id', 'session_id', 'workerId', 'status', 'result', 'reason', 'outcome', 'seatIds', 'queueLength', 'paymentDueMs', 'durationSeconds', 'retry', 'retryAtMs', 'tokens'];
  const esc = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`;
  return [columns.join(','), ...events.map((event) => columns.map((column) => esc(column === 'request_id' ? event.request?.request_id : column === 'session_id' ? event.request?.session_id : column === 'seatIds' ? (event.seatIds || []).join('|') : event[column])).join(','))].join('\n');
}

export default function TraceReplay() {
  const [source, setSource] = useState(null);
  const [trains, setTrains] = useState([]);
  const [classes, setClasses] = useState([]);
  const [journeyDates, setJourneyDates] = useState([]);
  const [catalog, setCatalog] = useState(null);
  const [availability, setAvailability] = useState(null);
  const [train, setTrain] = useState('');
  const [seatClass, setSeatClass] = useState('');
  const [journeyDate, setJourneyDate] = useState('');
  const [quota, setQuota] = useState('TQ');
  const [startTime, setStartTime] = useState('10:00');
  const [endTime, setEndTime] = useState('12:00');
  const [capacity, setCapacity] = useState(0);
  const [fare, setFare] = useState(1200);
  const [seed, setSeed] = useState(42);
  const [workers, setWorkers] = useState(4);
  const [paymentDurationSeconds, setPaymentDurationSeconds] = useState(10);
  const [durationVariancePercent, setDurationVariancePercent] = useState(30);
  const [agingSeconds, setAgingSeconds] = useState(0);
  const [paymentDurationSource, setPaymentDurationSource] = useState('trace');
  const [holdTimeoutSeconds, setHoldTimeoutSeconds] = useState(0);
  const [tokenRatePerSecond, setTokenRatePerSecond] = useState(1);
  const [tokenBucketSize, setTokenBucketSize] = useState(20);
  const [rateLimitRetries, setRateLimitRetries] = useState(4);
  const [rateLimitBackoffSeconds, setRateLimitBackoffSeconds] = useState(5);
  const [waitingRoomSeconds, setWaitingRoomSeconds] = useState(120);
  const [selection, setSelection] = useState(POLICIES.map((item) => item.id));
  const [inspectStrategy, setInspectStrategy] = useState('FCFS');
  const [dataLoading, setDataLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const [playback, setPlayback] = useState('idle');
  const [processedCount, setProcessedCount] = useState(0);
  const [activeIndex, setActiveIndex] = useState(0);
  const [replayState, setReplayState] = useState(emptyReplayState);
  const appliedEventIndex = useRef(-1);
  const [playbackSeconds, setPlaybackSeconds] = useState(45);
  const [activeCoach, setActiveCoach] = useState(1);
  const [flashRequest, setFlashRequest] = useState('');

  useEffect(() => {
    let live = true;
    getTraceOptions().then(({ data }) => {
      if (!live) return;
      setSource(data.source);
      if (data.source?.windowStart) { setStartTime(data.source.windowStart); setEndTime(data.source.windowEnd); }
      setTrains(data.trains || []);
      setTrain(data.trains?.[0]?.value || '');
      setDataLoading(false);
    }).catch((err) => {
      if (!live) return;
      setError(err.response?.data?.error || 'Unable to load the booking trace.');
      setDataLoading(false);
    });
    return () => { live = false; };
  }, []);

  useEffect(() => {
    if (!train) return;
    let live = true;
    getTraceOptions({ train }).then(({ data }) => {
      if (!live) return;
      const nextClasses = data.classes || [];
      setClasses(nextClasses);
      setSeatClass((current) => nextClasses.some((item) => item.value === current) ? current : (nextClasses[0]?.value || ''));
    }).catch((err) => setError(err.response?.data?.error || 'Could not load classes for this train.'));
    return () => { live = false; };
  }, [train]);

  useEffect(() => {
    if (!train || !seatClass) return;
    let live = true;
    getTraceOptions({ train, seatClass }).then(({ data }) => {
      if (!live) return;
      const nextDates = data.journeyDates || [];
      setJourneyDates(nextDates);
      setJourneyDate((current) => nextDates.some((item) => item.value === current) ? current : (nextDates[0]?.value || ''));
      setCatalog(data.catalog || null);
      setAvailability(data.availability || null);
    }).catch((err) => setError(err.response?.data?.error || 'Could not load journey dates.'));
    return () => { live = false; };
  }, [train, seatClass]);

  // Seats still free when the window opened (general quotas for near dates are largely pre-sold).
  const openRow = availability?.[journeyDate];
  const freeAtOpen = openRow ? (['GN', 'TQ', 'PT'].includes(quota) ? openRow[quota] : openRow[quota] + openRow.GN) : null;

  // Tatkal quotas exist only for next-day journeys and not in every class (e.g. no Tatkal in 1A).
  useEffect(() => {
    if (catalog && !Number(catalog.quotaSeats?.[quota])) setQuota(Number(catalog.quotaSeats?.TQ) ? 'TQ' : 'GN');
  }, [catalog]);
  useEffect(() => {
    if (['TQ', 'PT'].includes(quota) && journeyDates.length) setJourneyDate(journeyDates[0].value);
  }, [quota, journeyDates]);

  useEffect(() => {
      if (catalog) setCapacity(Math.min(2000, freeAtOpen ?? (Number(catalog.quotaSeats?.[quota]) || 0)));
  }, [catalog, quota, journeyDate, availability]);

  useEffect(() => {
    if (endTime <= startTime) setEndTime(source?.windowEnd || '12:00');
  }, [startTime]);

  const capacityHint = Number(catalog?.quotaSeats?.[quota]) || 0;
  const steps = windowSteps(source?.windowStart, source?.windowEnd);
  const startOptions = steps.slice(0, -1);
  const summary = result?.summary || [];
  const strategyRows = result?.strategies || [];
  const comparisonData = useMemo(() => summary.map((item) => ({
    name: POLICIES.find((policy) => policy.id === item.strategy)?.short || item.strategy,
    strategy: item.strategy,
    Confirmed: item.confirmed,
    RAC: item.rac,
    Waitlist: item.waitlisted,
    Regret: item.regret,
  })), [summary]);
  const best = summary.length ? [...summary].sort((a, b) => b.confirmedPassengers - a.confirmedPassengers)[0] : null;
  const focusedStrategy = result?.strategies?.find((item) => item.strategy === inspectStrategy) || result?.strategies?.[0];
  const timeline = focusedStrategy?.replayEvents || [];
  const confirmedSeatOwners = replayState.owners;
  const seatPressure = replayState.pressure;
  const coachLayout = result?.coachLayout;
  const coachSeats = useMemo(() => (coachLayout?.seatMap || []).filter((seat) => seat.coachNumber === activeCoach), [coachLayout, activeCoach]);
  const coachBays = useMemo(() => {
    const baySize = seatClass === 'SL' || seatClass === '3A' || seatClass === '3E' ? 8 : seatClass === '2A' ? 6 : seatClass === '1A' ? 2 : seatClass === 'CC' ? 5 : seatClass === 'EC' ? 4 : 6;
    const bays = [];
    for (let offset = 0; offset < coachSeats.length; offset += baySize) bays.push(coachSeats.slice(offset, offset + baySize));
    return bays;
  }, [coachSeats, seatClass]);
  const activeEvent = replayState.latestEvent;
  const activeRequest = activeEvent?.request;
  const pendingSeatSet = new Set(Object.keys(replayState.holds));
  const confirmedSeatCount = Object.keys(confirmedSeatOwners).length;
  const heldSeatCount = pendingSeatSet.size;
  const openSeatCount = Math.max(0, Number(result?.filters.capacity || 0) - confirmedSeatCount - heldSeatCount);
  const queueCounts = replayState.queue.reduce((acc, row) => { if (row.queueStatus === 'RAC') acc.rac++; else if (row.queueStatus === 'WL') acc.wl++; else if (row.queueStatus === 'BOOKING') acc.booking++; return acc; }, { booking: 0, rac: 0, wl: 0 });
  const paymentInProgress = ['seat_locked', 'payment_started'].includes(activeEvent?.type);

  useEffect(() => {
    setPlayback('idle'); setProcessedCount(0); setActiveIndex(0); setReplayState(emptyReplayState()); appliedEventIndex.current = -1; setActiveCoach(1); setFlashRequest('');
  }, [result, inspectStrategy]);

  useEffect(() => {
    if (playback !== 'running' || !timeline.length) return undefined;
    if (activeIndex >= timeline.length) { setPlayback('completed'); return undefined; }
    const event = timeline[activeIndex];
    if (appliedEventIndex.current !== activeIndex) {
      setReplayState((current) => applyReplayEvent(current, event));
      appliedEventIndex.current = activeIndex;
    setFlashRequest(event.type === 'payment_failure' ? event.request?.request_id : '');
    }
    const baseDelay = Math.max(55, Math.min(220, playbackSeconds * 1000 / timeline.length));
    const holdMs = event.type === 'seat_locked'
      ? Math.max(120, Math.min(320, playbackSeconds * 1000 / timeline.length * 1.5))
      : event.type === 'payment_failure' ? 420
        : event.type === 'payment_success' ? 180 : baseDelay;
    const timer = window.setTimeout(() => {
      setProcessedCount(activeIndex + 1);
      if (activeIndex + 1 >= timeline.length) setPlayback('completed');
      else setActiveIndex(activeIndex + 1);
    }, holdMs);
    return () => window.clearTimeout(timer);
  }, [playback, timeline, playbackSeconds, activeIndex]);

  function startPlayback() {
    if (!timeline.length) return;
    if (processedCount >= timeline.length) { setProcessedCount(0); setActiveIndex(0); setReplayState(emptyReplayState()); appliedEventIndex.current = -1; }
    setFlashRequest(''); setPlayback('running');
  }
  const statusMix = focusedStrategy ? Object.entries(focusedStrategy.results.reduce((acc, row) => {
    acc[row.sim_status] = (acc[row.sim_status] || 0) + 1;
    return acc;
  }, {})).map(([status, value]) => ({ name: STATUS_NAMES[status] || status, value, color: STATUS_COLORS[status] || '#8594a6' })) : [];
  const byUser = useMemo(() => {
    const cohorts = new Map();
    for (const item of strategyRows) {
      const groups = new Map();
      for (const request of item.results) {
        if (!groups.has(request.user_type)) groups.set(request.user_type, { total: 0, confirmed: 0 });
        const group = groups.get(request.user_type);
        group.total += 1;
        if (request.sim_status === 'CNF') group.confirmed++;
      }
      for (const [userType, group] of groups) {
        if (!cohorts.has(userType)) cohorts.set(userType, { userType });
        cohorts.get(userType)[item.strategy] = group.total ? group.confirmed / group.total * 100 : 0;
      }
    }
    return [...cohorts.values()];
  }, [strategyRows]);

  const togglePolicy = (id) => setSelection((current) => current.includes(id)
    ? current.length > 1 ? current.filter((value) => value !== id) : current
    : [...current, id]);

  async function runComparison(event) {
    event.preventDefault();
    setRunning(true);
    setError('');
    try {
      const { data } = await compareTraceWindow({ train, seatClass, journeyDate, quota, startTime, endTime, strategies: selection, seed: Number(seed), capacity: Number(capacity), fare: Number(fare), workers: Number(workers), paymentDurationSeconds: Number(paymentDurationSeconds), durationVariancePercent: Number(durationVariancePercent), agingSeconds: Number(agingSeconds), paymentDurationSource, holdTimeoutSeconds: Number(holdTimeoutSeconds), tokenRatePerSecond: Number(tokenRatePerSecond), tokenBucketSize: Number(tokenBucketSize), rateLimitRetries: Number(rateLimitRetries), rateLimitBackoffSeconds: Number(rateLimitBackoffSeconds), waitingRoomSeconds: Number(waitingRoomSeconds) });
      setResult(data);
    } catch (err) {
      setError(err.response?.data?.error || 'The trace comparison could not be completed.');
      setResult(null);
    } finally {
      setRunning(false);
    }
  }

  if (dataLoading) return <div className="trace-loading"><span className="trace-loader" />Preparing the trace lab…</div>;

  return (
    <div className="trace-page">
      <header className="trace-header">
        <div>
          <div className="trace-eyebrow"><span className="eyebrow-dot" /> TRACE REPLAY LAB <span className="source-pill">SYNTHETIC DATA</span></div>
          <h1>Stress-test the booking window.</h1>
          <p>Replay passenger requests through booking workers, seat locks and payment outcomes. Compare ten scheduling and admission-control strategies with reproducible traces.</p>
        </div>
        <div className="header-context">
          <span className="context-icon">◷</span>
          <div><strong>{source?.bookingWindow || '10:00–12:00 IST'}</strong><small>Tatkal opening · AC 10:00 · non-AC 11:00</small></div>
        </div>
      </header>

      <section className="dataset-ribbon">
        <div className="ribbon-mark">IR</div>
        <div className="ribbon-copy"><strong>{source?.name || 'IRCTC-style advance reservation trace'}</strong><span>Booking day {source?.bookingDay} · Real Indian Railways trains and routes (public timetable) · Synthetic bookings calibrated to published IRCTC figures · See the data card.</span></div>
        <div className="ribbon-stats"><span><strong>{fmt(source?.sessions)}</strong><small>sessions</small></span><i /><span><strong>{fmt(source?.attempts)}</strong><small>attempts</small></span><i /><span><strong>{fmt(source?.trains)}</strong><small>train classes</small></span></div>
      </section>

      {error && <div className="trace-alert"><span>!</span>{error}<button type="button" onClick={() => setError('')}>Dismiss</button></div>}

      <div className="trace-workspace">
        <aside className="setup-panel">
          <div className="panel-heading"><div><span className="panel-kicker">SCENARIO BUILDER</span><h2>Set the conditions</h2></div><span className="step-badge">01 / 02</span></div>
          <form onSubmit={runComparison}>
            <div className="field-grid">
              <label className="field full-field"><span>Train</span><select value={train} onChange={(e) => setTrain(e.target.value)}>{trains.map((item) => <option key={item.value} value={item.value}>{item.value}{item.name ? ` ${item.name}` : ''} · {fmt(item.count)} requests</option>)}</select></label>
              <label className="field"><span>Class</span><select value={seatClass} onChange={(e) => setSeatClass(e.target.value)}>{classes.map((item) => <option key={item.value} value={item.value}>{item.value}</option>)}</select></label>
              <label className="field"><span>Quota pool</span><select value={quota} onChange={(e) => setQuota(e.target.value)}>{(source?.quotas || ['TQ', 'PT', 'GN', 'LD', 'SS', 'DF']).map((value) => <option key={value} value={value} disabled={catalog ? !Number(catalog.quotaSeats?.[value]) : false}>{QUOTA_NAMES[value] || value}</option>)}</select></label>
              <label className="field full-field"><span>Journey date</span><select value={journeyDate} onChange={(e) => setJourneyDate(e.target.value)}>{journeyDates.map((item) => <option key={item.value} value={item.value}>{item.value} · {fmt(item.count)} requests</option>)}</select></label>
              <div className="field full-field"><span>Booking time window · IST</span><div className="time-range"><select value={startTime} onChange={(e) => setStartTime(e.target.value)}>{startOptions.map((time) => <option key={time}>{time}</option>)}</select><span>to</span><select value={endTime} onChange={(e) => setEndTime(e.target.value)}>{steps.slice(1).filter((time) => time > startTime).map((time) => <option key={time}>{time}</option>)}</select></div></div>
            </div>

            <div className="capacity-control">
              <div className="control-heading"><div><span>Available seats</span><small>{freeAtOpen != null ? `Free at ${source?.windowStart || '10:00'}: ${fmt(freeAtOpen)} · quota allocation ${fmt(capacityHint)}` : `Quota allocation: ${fmt(capacityHint)}`}</small></div><strong>{fmt(capacity)}</strong></div>
              <input aria-label="Available seat capacity" type="range" min="0" max={Math.max(1, Math.min(2000, capacityHint || 100))} value={Math.min(capacity, Math.max(1, Math.min(2000, capacityHint || 100)))} onChange={(e) => setCapacity(Number(e.target.value))} />
              <div className="capacity-foot"><span>Low supply</span><span>Full quota allocation</span></div><p className="capacity-note">Starts from the seats still free when the window opened (data/synthetic_inventory_at_1000.csv). Adjust it to model tighter or looser supply.</p>
            </div>

            <div className="field-grid minor-controls">
              <label className="field"><span>Fare per passenger (₹)</span><input type="number" min="0" step="50" value={fare} onChange={(e) => setFare(e.target.value)} /></label>
              <label className="field"><span>Random seed</span><input type="number" min="0" value={seed} onChange={(e) => setSeed(e.target.value)} /></label>
              <label className="field"><span>Concurrent booking workers</span><input type="number" min="1" max="64" value={workers} onChange={(e) => setWorkers(e.target.value)} /></label>
              <label className="field full-field"><span>Payment service time</span><select value={paymentDurationSource} onChange={(e) => setPaymentDurationSource(e.target.value)}><option value="trace">Recorded in trace (payment_duration_s)</option><option value="model">Modeled (duration ± variation)</option></select></label>
              {paymentDurationSource === 'model' && <>
                <label className="field"><span>Payment duration (seconds)</span><input type="number" min="0.1" step="0.5" value={paymentDurationSeconds} onChange={(e) => setPaymentDurationSeconds(e.target.value)} /></label>
                <label className="field"><span>Payment duration variation (%)</span><input type="number" min="0" max="100" value={durationVariancePercent} onChange={(e) => setDurationVariancePercent(e.target.value)} /></label>
              </>}
              <label className="field"><span>Starvation aging limit (s, 0 = off)</span><input type="number" min="0" step="1" value={agingSeconds} onChange={(e) => setAgingSeconds(e.target.value)} /></label>
              <label className="field"><span>Seat-hold timeout (s, 0 = off)</span><input type="number" min="0" step="10" value={holdTimeoutSeconds} onChange={(e) => setHoldTimeoutSeconds(e.target.value)} /></label>
            </div>

            {(selection.includes('TokenBucket') || selection.includes('VirtualWaitingRoom')) && <div className="field-grid minor-controls">
              {selection.includes('TokenBucket') && <>
                <label className="field"><span>Token refill rate (per second)</span><input type="number" min="0.01" step="0.01" value={tokenRatePerSecond} onChange={(e) => setTokenRatePerSecond(e.target.value)} /></label>
                <label className="field"><span>Token bucket size (burst)</span><input type="number" min="1" step="1" value={tokenBucketSize} onChange={(e) => setTokenBucketSize(e.target.value)} /></label>
                <label className="field"><span>Retries after "retry later"</span><input type="number" min="0" max="10" step="1" value={rateLimitRetries} onChange={(e) => setRateLimitRetries(e.target.value)} /></label>
                <label className="field"><span>First backoff (seconds, doubles)</span><input type="number" min="0.5" step="0.5" value={rateLimitBackoffSeconds} onChange={(e) => setRateLimitBackoffSeconds(e.target.value)} /></label>
              </>}
              {selection.includes('VirtualWaitingRoom') && <label className="field full-field"><span>Waiting-room window after opening (seconds)</span><input type="number" min="0" step="10" value={waitingRoomSeconds} onChange={(e) => setWaitingRoomSeconds(e.target.value)} /></label>}
            </div>}

            <div className="strategy-picker">
              <div className="control-heading"><div><span>Allocation policies</span><small>Choose one or more to compare</small></div><span className="strategy-count">{selection.length} selected</span></div>
              <div className="policy-list">{POLICIES.map((policy) => <button type="button" key={policy.id} onClick={() => togglePolicy(policy.id)} className={`policy-option ${selection.includes(policy.id) ? 'is-selected' : ''} tone-${policy.tone}`}><span className="policy-check">{selection.includes(policy.id) ? '✓' : ''}</span><span><strong>{policy.name}</strong><small>{policy.note}</small></span></button>)}</div>
            </div>
            <button className="run-button" type="submit" disabled={running || !train || !seatClass || !journeyDate}>{running ? <><span className="button-spinner" /> Comparing policies…</> : <>Run strategy comparison <span>↗</span></>}</button>
            <p className="run-footnote">Same requests · same payment outcomes · controlled capacity</p>
          </form>
        </aside>

        <main className="results-panel">
          {!result ? (
            <div className="empty-state"><div className="empty-illustration"><div className="empty-ring ring-one" /><div className="empty-ring ring-two" /><div className="empty-center">↗</div><span className="empty-seat seat-one" /><span className="empty-seat seat-two" /><span className="empty-seat seat-three" /></div><span className="panel-kicker">READY WHEN YOU ARE</span><h2>Your comparison will appear here</h2><p>Pick a train, journey date and demand window. Reduce available seats to see queue pressure build and strategies diverge.</p><div className="empty-tip"><span>✦</span><span><strong>Try a tight-capacity scenario</strong><small>Set seats to 10–20% of the quota to surface fairness and waitlist differences.</small></span></div></div>
          ) : (
            <>
              <div className="result-heading"><div><span className="panel-kicker">SIMULATION RESULTS · {result.filters.startTime}–{result.filters.endTime} IST{result.catalog?.trainName ? ` · ${result.catalog.trainName} (${result.catalog.fromStation}→${result.catalog.toStation})` : ''}</span><h2>{result.filters.train} <span>{result.filters.seatClass}</span><span className="result-separator">/</span>{result.filters.journeyDate}</h2></div><div className="export-actions"><button type="button" className="export-button" onClick={() => { const blob = new Blob([toCsv(focusedStrategy?.results || [])], { type: 'text/csv' }); const link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = `${result.filters.train}-${result.filters.journeyDate}-${focusedStrategy?.strategy}-requests.csv`; link.click(); URL.revokeObjectURL(link.href); }}>↓ Export requests</button><button type="button" className="export-button" onClick={() => { const blob = new Blob([toEventCsv(timeline)], { type: 'text/csv' }); const link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = `${result.filters.train}-${result.filters.journeyDate}-${focusedStrategy?.strategy}-events.csv`; link.click(); URL.revokeObjectURL(link.href); }}>↓ Export full event trace ({fmt(timeline.length)})</button></div></div>
              <div className="metric-grid">
                <article className="metric-tile"><span>Requests in window</span><strong>{fmt(result.source.sessions)}</strong><small>{fmt(result.source.attempts)} attempts · retries grouped</small><i className="metric-icon icon-blue">↗</i></article>
                <article className="metric-tile"><span>Top confirmed passengers</span><strong>{fmt(best?.confirmedPassengers)} <em>pax</em></strong><small>{fmt(best?.confirmed)} booking requests · {POLICIES.find((p) => p.id === best?.strategy)?.name}</small><i className="metric-icon icon-green">✓</i></article>
                <article className="metric-tile"><span>Payment interruptions</span><strong>{fmt((best?.paymentFailed || 0) + (best?.paymentTimeout || 0))}</strong><small>Recorded failures + timeouts</small><i className="metric-icon icon-amber">↻</i></article>
                <article className="metric-tile"><span>Seat utilization</span><strong>{pct(best?.utilization)}</strong><small>{fmt(result.filters.capacity)} available seats</small><i className="metric-icon icon-violet">▦</i></article>
              </div>

              <div className="chart-grid">
                <section className="chart-card outcomes-chart"><div className="chart-title"><div><span className="panel-kicker">ALLOCATION BREAKDOWN</span><h3>Every request, accounted for</h3></div><span className="chart-unit">requests</span></div><div className="chart-box"><ResponsiveContainer width="100%" height="100%"><BarChart data={comparisonData} margin={{ top: 8, right: 12, left: -18, bottom: 2 }} barGap={5}><CartesianGrid stroke="#e9edf2" vertical={false} /><XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: '#64758a', fontSize: 11 }} /><YAxis axisLine={false} tickLine={false} tick={{ fill: '#91a0b2', fontSize: 10 }} /><Tooltip cursor={{ fill: '#f4f7fa' }} contentStyle={{ borderRadius: 12, border: '1px solid #e6ebf1', boxShadow: '0 8px 24px #182b4010' }} /><Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 11, color: '#718197' }} />{['Confirmed', 'RAC', 'Waitlist', 'Regret'].map((name) => <Bar key={name} dataKey={name} stackId="a" fill={STATUS_COLORS[Object.keys(STATUS_NAMES).find((key) => STATUS_NAMES[key] === name)]} radius={name === 'Regret' ? [5, 5, 0, 0] : [0, 0, 0, 0]} />)}</BarChart></ResponsiveContainer></div></section>
                <section className="chart-card mix-chart"><div className="chart-title"><div><span className="panel-kicker">TRACE OUTCOME MIX</span><h3>Selected policy</h3></div><span className="chosen-policy">{POLICIES.find((p) => p.id === focusedStrategy?.strategy)?.short}</span></div><div className="donut-wrap"><ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={statusMix} dataKey="value" nameKey="name" innerRadius={65} outerRadius={91} paddingAngle={3} stroke="none">{statusMix.map((entry) => <Cell key={entry.name} fill={entry.color} />)}</Pie><Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #e6ebf1' }} /></PieChart></ResponsiveContainer><div className="donut-center"><strong>{fmt(result.source.sessions)}</strong><small>requests</small></div></div><div className="mix-legend">{statusMix.map((item) => <span key={item.name}><i style={{ background: item.color }} />{item.name}<b>{fmt(item.value)}</b></span>)}</div></section>
              </div>

              <section className="trace-analysis-card"><div className="chart-title"><div><span className="panel-kicker">TRACE ANALYSIS · {POLICIES.find((p) => p.id === focusedStrategy?.strategy)?.name}</span><h3>Queue, response and system performance</h3></div><span className="table-note">{fmt(result.filters.workers)} booking workers · {fmt(focusedStrategy?.summary.simulationDurationSeconds)}s simulated</span></div><div className="analysis-metrics"><article><span>Completed throughput</span><strong>{fmt(focusedStrategy?.summary.throughputRequestsPerMinute)}</strong><small>payment resolutions / minute</small></article><article><span>Passenger throughput</span><strong>{fmt(focusedStrategy?.summary.throughputPassengersPerMinute)}</strong><small>confirmed passengers / minute</small></article><article><span>Queue wait · mean / p95</span><strong>{fmt(focusedStrategy?.summary.avgQueueWaitSeconds)}s <i>/</i> {fmt(focusedStrategy?.summary.p95QueueWaitSeconds)}s</strong><small>arrival until seat lock; censored waiters counted to end</small></article><article><span>Response · mean / p95</span><strong>{fmt(focusedStrategy?.summary.avgResponseSeconds)}s <i>/</i> {fmt(focusedStrategy?.summary.p95ResponseSeconds)}s</strong><small>arrival until payment resolution or end-of-window censoring</small></article><article><span>Payment service time</span><strong>{fmt(focusedStrategy?.summary.avgPaymentSeconds)}s</strong><small>modeled mean duration</small></article><article><span>Worker utilization</span><strong>{pct(focusedStrategy?.summary.serverUtilization)}</strong><small>active payment time / worker capacity</small></article><article><span>Peak queued requests</span><strong>{fmt(focusedStrategy?.summary.queuePeak)}</strong><small>booking queue plus RAC / waitlist</small></article><article><span>Starvation protection</span><strong>{fmt(focusedStrategy?.summary.agingOverrides)} <i>/</i> {fmt(focusedStrategy?.summary.starvationCount)}</strong><small>aging overrides / eligible starvation events</small></article><article><span>Admission control</span><strong>{fmt(focusedStrategy?.summary.rateLimitedEvents)} <i>/</i> {fmt(focusedStrategy?.summary.rateLimitRejected)}</strong><small>"retry later" responses / requests that gave up (token bucket)</small></article><article><span>Seat-hold expiries</span><strong>{fmt(focusedStrategy?.summary.holdExpired)}</strong><small>{fmt(focusedStrategy?.summary.holdExpiredPaidLate)} of them would have paid successfully later</small></article><article><span>Inventory blocked</span><strong>{fmt(focusedStrategy?.summary.inventoryBlocked)}</strong><small>RAC / WL still waiting when the window ends</small></article><article><span>Payment outcomes</span><strong>{fmt(focusedStrategy?.summary.confirmed)} <i>confirmed</i></strong><small>{fmt(focusedStrategy?.summary.paymentFailed)} failed · {fmt(focusedStrategy?.summary.paymentTimeout)} timed out · {fmt(focusedStrategy?.summary.notAttempted)} no seat reached</small></article></div><p className="model-assumption-note">Payment service time {focusedStrategy?.summary.paymentDurationSource === 'trace' ? "comes from each request's recorded payment_duration_s in the trace" : 'is modeled from the configured duration and variation'}. All strategy runs use the same requests, payment outcomes and durations.</p></section>

              <section className="seat-simulator-card">
                <div className="seat-simulator-heading"><div><span className="panel-kicker">LIVE BOOKING WINDOW</span><h3>Coach-by-coach seat allocation</h3><p>Requests enter a booking-worker queue. As soon as a worker reaches a passenger, their numbered seat locks amber while payment is in progress. At the payment completion timestamp it turns green on success or red on failure; a released seat can then be locked by the next eligible RAC / waitlist request. {fmt(focusedStrategy?.summary.confirmedPassengers)} passengers confirmed into {fmt(result.filters.capacity)} available seats.</p></div><span className="live-badge"><i className={playback === 'running' ? 'is-live' : ''} />{playback === 'running' ? 'WINDOW OPEN' : playback === 'completed' ? 'WINDOW CLOSED' : 'WINDOW READY'}</span></div>
                <div className="playback-controls"><div className="playback-actions"><button type="button" className="play-button" onClick={startPlayback} disabled={!timeline.length || playback === 'running'}>{processedCount && processedCount < timeline.length ? '▶ Resume booking' : playback === 'completed' ? '↻ Replay window' : '▶ Start booking window'}</button>{playback === 'running' && <button type="button" className="pause-button" onClick={() => setPlayback('paused')}>Ⅱ Pause</button>}<button type="button" className="reset-button" onClick={() => { setPlayback('idle'); setProcessedCount(0); setActiveIndex(0); setReplayState(emptyReplayState()); appliedEventIndex.current = -1; setFlashRequest(''); }}>Reset</button></div><label className="speed-control">Replay length <select value={playbackSeconds} onChange={(e) => setPlaybackSeconds(Number(e.target.value))}><option value="20">20 seconds</option><option value="45">45 seconds</option><option value="90">90 seconds</option></select></label></div>
                <div className="playback-progress"><div><span>{fmt(replayState.seenRequests.size)} / {fmt(result.source.sessions)} requests reached</span><strong>{timeline.length ? pct(processedCount / timeline.length * 100) : '0%'}</strong></div><div className="progress-track"><i style={{ width: `${timeline.length ? processedCount / timeline.length * 100 : 0}%` }} /></div></div>
                <div className="seat-live-stats"><span><i className="key-confirmed" />{fmt(confirmedSeatCount)} confirmed seats</span><span><i className="key-payment" />{fmt(heldSeatCount)} held for payment</span><span>{fmt(openSeatCount)} seats available</span><span><i className="key-pressure" />number on each seat = reservation attempts</span><span>Booking queue <b>{fmt(queueCounts.booking)}</b></span><span>RAC <b>{fmt(queueCounts.rac)}</b></span><span>Waitlist <b>{fmt(queueCounts.wl)}</b></span><span>Payment failures <b>{fmt(replayState.failedCount)}</b></span></div>
                <div className="coach-tabs">{Array.from({ length: coachLayout?.availableCoachCount || 0 }, (_, index) => index + 1).map((number) => <button type="button" key={number} className={activeCoach === number ? 'active' : ''} onClick={() => setActiveCoach(number)}>{coachLayout?.coachCode}{String(number).padStart(2, '0')}<small>{(coachLayout?.seatMap || []).filter((seat) => seat.coachNumber === number).length} seats</small></button>)}</div>
                <div className="coach-stage"><div className="coach-label"><span>COACH {coachLayout?.coachCode}{String(activeCoach).padStart(2, '0')}</span><small>{result.filters.seatClass} · {result.filters.quota} quota · {coachSeats.filter((seat) => Object.hasOwn(confirmedSeatOwners, seat.id)).length} / {coachSeats.length} confirmed</small></div><div className="blueprint-direction"><span>FRONT OF TRAIN</span><i /><span>REAR OF TRAIN</span></div><div className="blueprint-scroll"><div className="coach-blueprint"><div className="coach-end"><span className="end-cap">↔</span><span>ENTRY</span><i>DOOR</i></div><div className="coach-interior"><div className="coach-window-line">{coachBays.map((_, index) => <i key={index} />)}</div><div className="coach-bay-row">{coachBays.map((bay, bayIndex) => <div className="blueprint-bay" key={bay[0].id}><span className="bay-number">BAY {String(bayIndex + 1).padStart(2, '0')}</span><div className={`bay-seats ${seatClass === 'SL' || seatClass === '3A' || seatClass === '3E' ? 'sleeper-bay' : seatClass === 'CC' || seatClass === 'EC' || seatClass === '2S' ? 'chair-bay' : 'cabin-bay'}`}>{bay.map((seat) => { const owner = confirmedSeatOwners[seat.id]; const failure = replayState.failedSeats[seat.id]; const pressure = seatPressure[seat.id] || 0; const pending = pendingSeatSet.has(seat.id); const state = pending ? 'payment' : owner ? 'confirmed' : failure ? 'failed' : 'available'; return <button type="button" key={seat.id} className={`seat-cell seat-${state} ${flashRequest && (owner || failure)?.request_id === flashRequest ? 'seat-flash' : ''}`} title={`${seat.id}${owner ? ` · ${owner.request_id} · ${owner.user_type}` : ''} · ${pressure} request${pressure === 1 ? '' : 's'}`}><span>{seat.seatNumber}</span>{pressure > 0 && <b>{pressure}</b>}</button>; })}</div><span className="bay-aisle">AISLE</span></div>)}</div><div className="coach-window-line lower-windows">{coachBays.map((_, index) => <i key={index} />)}</div></div><div className="coach-end rear-end"><span className="end-cap">↔</span><span>EXIT</span><i>DOOR</i></div></div></div><div className="blueprint-caption"><span>SEAT / BERTH NUMBER</span><span>Scroll horizontally to inspect the full coach plan</span><span>{coachSeats.length} numbered positions</span></div></div>
                <div className="seat-status-legend"><span><i className="key-available" />Available</span><span><i className="key-confirmed" />Payment success</span><span><i className="key-payment" />Payment in progress</span><span><i className="key-failed" />Payment failed · released</span><span><i className="key-pressure" />Request pressure</span></div>
                <div className="booking-activity"><div><strong>Latest booking activity</strong><small>{activeEvent ? replayEventLabel(activeEvent) : 'Chronological distributed-system events'} · {POLICIES.find((policy) => policy.id === focusedStrategy?.strategy)?.name}</small></div>{activeRequest ? <div className="activity-request"><span className={replayEventTone(activeEvent)}>{replayEventLabel(activeEvent)}</span><b>{activeRequest.request_id.replace('SYN-REQ-', 'R-')}</b><span>{simTime(activeEvent.atMs)}</span><span>{activeRequest.passengers} pax</span><span>{activeEvent.seatIds?.length ? activeEvent.seatIds.join(', ') : activeEvent.status ? `${activeEvent.status} #${activeRequest.queue_position}` : 'No seat assigned'}</span><span>{activeEvent.workerId || '—'} · {activeRequest.payment_outcome}</span><span>{activeEvent.durationSeconds ? `${activeEvent.durationSeconds}s payment` : activeEvent.paymentDueMs ? `due ${simTime(activeEvent.paymentDueMs)}` : ''}</span></div> : <p>Start the booking window to see arrivals, worker queueing, amber payment holds, and their later outcomes.</p>}</div>
                <p className="seat-model-note">Trains, classes and routes are real public timetable entries; every booking request is synthetic. The simulator re-allocates seats itself, so its seat numbers differ from the berths recorded in the trace. One passenger occupies one seat; a party holds its seats together until its payment resolves. This educational model is not connected to IRCTC or a payment gateway.</p>
              </section>

              <section className="chart-card fairness-card"><div className="chart-title"><div><span className="panel-kicker">ACCESS EQUITY</span><h3>Confirmation rate by user group</h3></div><span className="fairness-note">Who gets a seat?</span></div><div className="chart-box short-chart"><ResponsiveContainer width="100%" height="100%"><BarChart data={byUser} margin={{ top: 8, right: 15, left: -15, bottom: 0 }}><CartesianGrid stroke="#e9edf2" vertical={false} /><XAxis dataKey="userType" axisLine={false} tickLine={false} tick={{ fill: '#68798e', fontSize: 10 }} /><YAxis domain={[0, 100]} axisLine={false} tickLine={false} tick={{ fill: '#91a0b2', fontSize: 10 }} /><Tooltip formatter={(value) => pct(value)} contentStyle={{ borderRadius: 12, border: '1px solid #e6ebf1' }} /><Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 11, color: '#718197' }} />{POLICIES.filter((policy) => selection.includes(policy.id)).map((policy) => <Bar key={policy.id} dataKey={policy.id} name={policy.short} fill={policy.tone === 'mint' ? '#17816e' : policy.tone === 'blue' ? '#518cbd' : policy.tone === 'amber' ? '#e4a34d' : '#8a79b9'} radius={[4, 4, 0, 0]} />)}</BarChart></ResponsiveContainer></div></section>

              <section className="summary-table-card"><div className="chart-title"><div><span className="panel-kicker">POLICY SCORECARD</span><h3>Side-by-side performance</h3></div><span className="table-note">Seed {result.filters.seed} · Same requests, outcomes and durations</span></div><div className="table-scroll"><table><thead><tr><th>Strategy</th><th>Confirmed pax</th><th>Payment fail</th><th>RAC</th><th>Waitlist</th><th>Mean / p95 wait</th><th>Mean / p95 response</th><th>Req/min</th><th>Worker util.</th><th>Rate-limited</th><th>Hold expired</th><th>Revenue</th><th>Fairness</th></tr></thead><tbody>{summary.map((item) => <tr key={item.strategy}><td><span className={`strategy-dot dot-${POLICIES.find((p) => p.id === item.strategy)?.tone}`} />{POLICIES.find((p) => p.id === item.strategy)?.name || item.strategy}</td><td className="strong-cell">{fmt(item.confirmedPassengers)}</td><td>{fmt(item.paymentFailed + item.paymentTimeout)}</td><td>{fmt(item.rac)}</td><td>{fmt(item.waitlisted)}</td><td>{fmt(item.avgQueueWaitSeconds)} / {fmt(item.p95QueueWaitSeconds)}s</td><td>{fmt(item.avgResponseSeconds)} / {fmt(item.p95ResponseSeconds)}s</td><td>{fmt(item.throughputRequestsPerMinute)}</td><td>{pct(item.serverUtilization)}</td><td>{fmt(item.rateLimitRejected)}</td><td>{fmt(item.holdExpired)}</td><td>₹{fmt(item.revenue)}</td><td>{pct(item.fairnessIndex * 100)}</td></tr>)}</tbody></table></div><p className="table-caption">Aging promotion prevents starvation among requests eligible for available inventory. RAC/WL parties can remain blocked if all seats are confirmed and none are released.</p></section>

              <section className="request-table-card"><div className="chart-title"><div><span className="panel-kicker">REQUEST TRACE</span><h3>Every request allocation</h3></div><div className="table-tools"><label className="strategy-inspect-label">Policy<select className="inline-strategy" value={strategyRows.some((item) => item.strategy === inspectStrategy) ? inspectStrategy : strategyRows[0]?.strategy || ''} onChange={(e) => setInspectStrategy(e.target.value)}>{strategyRows.map((item) => <option key={item.strategy} value={item.strategy}>{POLICIES.find((p) => p.id === item.strategy)?.name || item.strategy}</option>)}</select></label><span className="table-note">{fmt(focusedStrategy?.results.length)} requests · full CSV export above</span></div></div><div className="table-scroll"><table><thead><tr><th>Request</th><th>Arrival</th><th>Group</th><th>Pax</th><th>Payment</th><th>Allocation</th><th>Seat(s)</th><th>Worker</th><th>Seat lock</th><th>Payment resolved</th><th>Queue wait</th><th>Response</th></tr></thead><tbody>{(focusedStrategy?.results || []).map((row) => <tr key={row.request_id}><td className="request-id">{row.request_id.replace('SYN-REQ-', 'R-')}</td><td>{new Date(row.first_timestamp).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</td><td>{row.user_type.replaceAll('_', ' ')}</td><td>{row.passengers}</td><td><span className={`status-chip pay-${row.payment_outcome}`}>{row.payment_outcome}</span></td><td><span className={`status-chip status-${row.sim_status.toLowerCase()}`}>{row.sim_status}</span></td><td>{row.sim_seat || (row.sim_failureReason ? row.sim_failureReason.replaceAll('_', ' ').toLowerCase() : '—')}</td><td>{row.sim_worker || '—'}</td><td>{row.sim_lockMs ? simTime(row.sim_lockMs) : '—'}</td><td>{row.sim_completeMs ? simTime(row.sim_completeMs) : '—'}</td><td>{fmt(row.sim_waitSeconds)}s</td><td>{fmt(row.sim_responseSeconds)}s</td></tr>)}</tbody></table></div></section>
              <section className="event-trace-card"><div className="chart-title"><div><span className="panel-kicker">DISTRIBUTED BOOKING EVENT TRACE</span><h3>Chronological event log</h3></div><span className="table-note">{fmt(timeline.length)} events · includes each seat lock, resolution, rate limit and hold expiry</span></div><div className="table-scroll event-table-scroll"><table><thead><tr><th>#</th><th>Simulation time</th><th>Event</th><th>Request</th><th>Worker</th><th>Seats</th><th>Queue</th><th>Payment detail</th></tr></thead><tbody>{timeline.map((event) => <tr key={event.sequence}><td>{event.sequence + 1}</td><td>{simTime(event.atMs)}</td><td><span className={`status-chip ${replayEventTone(event)}`}>{replayEventLabel(event)}</span></td><td>{event.request?.request_id?.replace('SYN-REQ-', 'R-') || '—'}</td><td>{event.workerId || '—'}</td><td>{event.seatIds?.join(', ') || '—'}</td><td>{fmt(event.queueLength)}</td><td>{event.durationSeconds ? `${event.durationSeconds}s · due ${simTime(event.paymentDueMs)}` : event.retryAtMs ? `retry ${event.retry} at ${simTime(event.retryAtMs)}` : event.reason && event.result ? `${event.result} · ${event.reason}` : event.outcome || event.result || event.status || '—'}</td></tr>)}</tbody></table></div></section>
              <p className="results-footnote">Replayed from the bundled synthetic trace · queue waits and payment outcomes are carried from the trace; allocations are recalculated for each policy.</p>
            </>
          )}
        </main>
      </div>
    </div>
  );
}
