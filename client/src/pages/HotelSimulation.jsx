import React, { useEffect, useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { compareHotel, getHotelOptions } from '../services/api';
import './TraceReplay.css';

const POLICIES = [
  { id: 'FCFS', name: 'First come, first served', short: 'FCFS', note: 'Accept every request while a room is free for all its nights.', color: '#17816e' },
  { id: 'Waitlist', name: 'FCFS + waitlist', short: 'Waitlist', note: 'Full? Join a waitlist; rooms freed by real cancellations go to the longest-waiting request.', color: '#518cbd' },
  { id: 'Overbooking', name: 'Overbooking', short: 'Overbook', note: 'Sell more rooms than exist, expecting cancellations; guests without a room at check-in are walked.', color: '#e4a34d' },
  { id: 'DepositPriority', name: 'Deposit priority', short: 'Deposit', note: 'When nearly full, accept only prepaid (non-refundable / refundable) or repeat guests.', color: '#8a79b9' },
  { id: 'RevenueThreshold', name: 'Revenue threshold (bid price)', short: 'Revenue', note: 'When nearly full, accept only bookings paying at least the month\'s median price.', color: '#d77878' },
  { id: 'MinStay', name: 'Minimum stay', short: 'Min stay', note: 'When nearly full, reject stays shorter than the minimum number of nights.', color: '#5f9e6e' },
];
const OUTCOMES = [
  { key: 'stayed', name: 'Stayed', color: '#17816e' },
  { key: 'canceled', name: 'Cancelled (real)', color: '#e4a34d' },
  { key: 'noShows', name: 'No-show (real)', color: '#b08a4a' },
  { key: 'walked', name: 'Walked at check-in', color: '#d77878' },
  { key: 'rejected', name: 'Rejected', color: '#8594a6' },
];
const fmt = (value, digits = 1) => Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: digits });
const pct = (value) => `${Number(value || 0).toFixed(1)}%`;
const money = (value) => `€${fmt(value, 0)}`;

function toCsv(rows, columns) {
  const esc = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`;
  return [columns.join(','), ...rows.map((row) => columns.map((column) => esc(row[column])).join(','))].join('\n');
}
function download(name, text) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  link.download = name; link.click(); URL.revokeObjectURL(link.href);
}

export default function HotelSimulation() {
  const [options, setOptions] = useState(null);
  const [hotel, setHotel] = useState('City Hotel');
  const [month, setMonth] = useState('');
  const [capacity, setCapacity] = useState(0);
  const [overbookingPercent, setOverbookingPercent] = useState(10);
  const [occupancyThreshold, setOccupancyThreshold] = useState(85);
  const [minStayNights, setMinStayNights] = useState(2);
  const [walkCostNights, setWalkCostNights] = useState(1);
  const [seed, setSeed] = useState(42);
  const [selection, setSelection] = useState(POLICIES.map((policy) => policy.id));
  const [result, setResult] = useState(null);
  const [inspect, setInspect] = useState('FCFS');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    getHotelOptions().then(({ data }) => {
      setOptions(data);
      const busiest = [...(data.months['City Hotel'] || [])].sort((a, b) => b.count - a.count)[0];
      setMonth(busiest?.value || '');
      setCapacity(data.capacity['City Hotel']);
    }).catch((err) => setError(err.response?.data?.error || 'Could not load the hotel dataset.'));
  }, []);

  useEffect(() => {
    if (!options) return;
    setCapacity(options.capacity[hotel]);
    if (!(options.months[hotel] || []).some((item) => item.value === month)) setMonth(options.months[hotel]?.[0]?.value || '');
  }, [hotel]);

  async function run(event) {
    event.preventDefault();
    setRunning(true); setError('');
    try {
      const { data } = await compareHotel({ hotel, month, capacity: Number(capacity), strategies: selection, overbookingPercent: Number(overbookingPercent),
        occupancyThreshold: Number(occupancyThreshold), minStayNights: Number(minStayNights), walkCostNights: Number(walkCostNights), seed: Number(seed) });
      setResult(data);
      if (!data.strategies.some((item) => item.strategy === inspect)) setInspect(data.strategies[0]?.strategy);
    } catch (err) {
      setError(err.response?.data?.error || 'The hotel simulation could not be completed.');
      setResult(null);
    } finally { setRunning(false); }
  }

  const policy = (id) => POLICIES.find((item) => item.id === id);
  const focused = result?.strategies.find((item) => item.strategy === inspect) || result?.strategies[0];
  const nightlyData = useMemo(() => {
    if (!result) return [];
    const nights = result.strategies[0]?.nightly || [];
    return nights.map((night, index) => {
      const row = { night: night.night.slice(5), capacity: result.filters.capacity };
      for (const item of result.strategies) row[item.strategy] = item.nightly[index]?.rooms;
      return row;
    });
  }, [result]);
  const outcomeData = (result?.summary || []).map((item) => ({ name: policy(item.strategy)?.short || item.strategy, ...Object.fromEntries(OUTCOMES.map((o) => [o.name, item[o.key]])) }));
  const fairnessData = useMemo(() => {
    if (!result) return [];
    const types = new Map();
    for (const item of result.strategies) for (const group of item.byCustomerType) {
      if (!types.has(group.name)) types.set(group.name, { type: group.name });
      types.get(group.name)[item.strategy] = group.acceptanceRate;
    }
    return [...types.values()];
  }, [result]);
  const best = (key) => result ? [...result.summary].sort((a, b) => b[key] - a[key])[0] : null;
  const toggle = (id) => setSelection((current) => current.includes(id) ? (current.length > 1 ? current.filter((value) => value !== id) : current) : [...current, id]);

  if (!options && !error) return <div className="trace-loading"><span className="trace-loader" />Loading the real hotel dataset…</div>;

  return (
    <div className="trace-page">
      <header className="trace-header">
        <div>
          <div className="trace-eyebrow"><span className="eyebrow-dot" /> HOTEL BOOKING LAB <span className="source-pill">REAL DATA</span></div>
          <h1>Fill the hotel, fairly and profitably.</h1>
          <p>Replay every real booking request in its real order of booking dates, with its real stay, price, deposit and cancellation, and compare how six booking policies would have allocated the rooms.</p>
        </div>
        <div className="header-context"><span className="context-icon">▤</span><div><strong>{fmt(options?.source.bookings, 0)} real bookings</strong><small>2 hotels · arrivals Jul 2015 – Aug 2017</small></div></div>
      </header>

      <section className="dataset-ribbon">
        <div className="ribbon-mark">H</div>
        <div className="ribbon-copy"><strong>{options?.source.name}</strong><span>{options?.source.citation} · {fmt(options?.source.rawRows, 0)} rows; {fmt((options?.source.excluded?.zeroNights || 0) + (options?.source.excluded?.zeroGuests || 0) + (options?.source.excluded?.negativePrice || 0), 0)} excluded (zero nights, zero guests or negative price).</span></div>
        <div className="ribbon-stats"><span><strong>{fmt(options?.capacity?.['City Hotel'], 0)}</strong><small>City rooms*</small></span><i /><span><strong>{fmt(options?.capacity?.['Resort Hotel'], 0)}</strong><small>Resort rooms*</small></span></div>
      </section>

      {error && <div className="trace-alert"><span>!</span>{error}<button type="button" onClick={() => setError('')}>Dismiss</button></div>}

      <div className="trace-workspace">
        <aside className="setup-panel">
          <div className="panel-heading"><div><span className="panel-kicker">SCENARIO BUILDER</span><h2>Set the conditions</h2></div><span className="step-badge">01 / 02</span></div>
          <form onSubmit={run}>
            <div className="field-grid">
              <label className="field"><span>Hotel</span><select value={hotel} onChange={(e) => setHotel(e.target.value)}>{(options?.hotels || []).map((item) => <option key={item}>{item}</option>)}</select></label>
              <label className="field"><span>Arrival month</span><select value={month} onChange={(e) => setMonth(e.target.value)}>{(options?.months?.[hotel] || []).map((item) => <option key={item.value} value={item.value}>{item.value} · {fmt(item.count, 0)} bookings</option>)}</select></label>
            </div>
            <div className="capacity-control">
              <div className="control-heading"><div><span>Rooms available</span><small>Derived from the real data: {fmt(options?.capacity?.[hotel], 0)} (peak rooms occupied)*</small></div><strong>{fmt(capacity, 0)}</strong></div>
              <input aria-label="Rooms available" type="range" min="20" max={Math.max(20, options?.capacity?.[hotel] || 200)} value={capacity} onChange={(e) => setCapacity(Number(e.target.value))} />
              <div className="capacity-foot"><span>Fewer rooms (more pressure)</span><span>Real capacity</span></div>
            </div>
            <div className="field-grid minor-controls">
              <label className="field"><span>Overbooking (%)</span><input type="number" min="0" max="50" value={overbookingPercent} onChange={(e) => setOverbookingPercent(e.target.value)} /></label>
              <label className="field"><span>"Nearly full" threshold (%)</span><input type="number" min="0" max="100" value={occupancyThreshold} onChange={(e) => setOccupancyThreshold(e.target.value)} /></label>
              <label className="field"><span>Minimum stay (nights)</span><input type="number" min="1" max="7" value={minStayNights} onChange={(e) => setMinStayNights(e.target.value)} /></label>
              <label className="field"><span>Cost of walking a guest (nights of price)</span><input type="number" min="0" step="0.5" value={walkCostNights} onChange={(e) => setWalkCostNights(e.target.value)} /></label>
              <label className="field"><span>Same-day order seed</span><input type="number" min="0" value={seed} onChange={(e) => setSeed(e.target.value)} /></label>
            </div>
            <div className="strategy-picker">
              <div className="control-heading"><div><span>Booking policies</span><small>Choose one or more to compare</small></div><span className="strategy-count">{selection.length} selected</span></div>
              <div className="policy-list">{POLICIES.map((item) => <button type="button" key={item.id} onClick={() => toggle(item.id)} className={`policy-option ${selection.includes(item.id) ? 'is-selected' : ''} tone-mint`}><span className="policy-check">{selection.includes(item.id) ? '✓' : ''}</span><span><strong>{item.name}</strong><small>{item.note}</small></span></button>)}</div>
            </div>
            <button className="run-button" type="submit" disabled={running || !month}>{running ? <><span className="button-spinner" /> Replaying bookings…</> : <>Run hotel comparison <span>↗</span></>}</button>
            <p className="run-footnote">Same real requests · same real cancellations · controlled room count</p>
          </form>
        </aside>

        <main className="results-panel">
          {!result ? (
            <div className="empty-state"><span className="panel-kicker">READY WHEN YOU ARE</span><h2>Your comparison will appear here</h2><p>Pick a hotel and an arrival month. At the real room count FCFS reproduces history; lower the rooms to see the policies diverge.</p></div>
          ) : (
            <>
              <div className="result-heading"><div><span className="panel-kicker">SIMULATION RESULTS · ARRIVALS IN {result.filters.month}</span><h2>{result.filters.hotel} <span>{fmt(result.filters.capacity, 0)} rooms</span></h2></div>
                <div className="export-actions">
                  <button type="button" className="export-button" onClick={() => download(`${result.filters.hotel}-${result.filters.month}-${focused.strategy}-bookings.csv`, toCsv(focused.results, ['id', 'bookingDate', 'arrivalDate', 'nights', 'leadTime', 'guests', 'customerType', 'marketSegment', 'channel', 'deposit', 'adr', 'status', 'simOutcome', 'simReason', 'simWaitDays', 'revenue']))}>↓ Export bookings</button>
                  <button type="button" className="export-button" onClick={() => download(`${result.filters.hotel}-${result.filters.month}-${focused.strategy}-events.csv`, toCsv(focused.events, ['sequence', 'day', 'type', 'booking', 'arrival', 'nights', 'adr', 'reason', 'deposit', 'customerType', 'heldPeak']))}>↓ Export event trace ({fmt(focused.events.length, 0)})</button>
                </div>
              </div>
              <div className="metric-grid">
                <article className="metric-tile"><span>Requests for this month</span><strong>{fmt(result.source.requestsInWindow, 0)}</strong><small>Real: {fmt(result.source.historical.checkOut, 0)} stayed · {fmt(result.source.historical.canceled, 0)} cancelled · {fmt(result.source.historical.noShow, 0)} no-show</small><i className="metric-icon icon-blue">↗</i></article>
                <article className="metric-tile"><span>Best revenue per room-night</span><strong>{money(best('revPar')?.revPar)}</strong><small>{policy(best('revPar')?.strategy)?.name}</small><i className="metric-icon icon-green">€</i></article>
                <article className="metric-tile"><span>Best occupancy</span><strong>{pct(best('occupancyPercent')?.occupancyPercent)}</strong><small>{policy(best('occupancyPercent')?.strategy)?.name}</small><i className="metric-icon icon-amber">▦</i></article>
                <article className="metric-tile"><span>Fairest acceptance</span><strong>{pct(best('fairnessIndex')?.fairnessIndex * 100)}</strong><small>{policy(best('fairnessIndex')?.strategy)?.name} · Jain index over customer types</small><i className="metric-icon icon-violet">⚖</i></article>
              </div>

              <section className="chart-card"><div className="chart-title"><div><span className="panel-kicker">ROOMS OCCUPIED EACH NIGHT</span><h3>Occupancy through the month</h3></div><span className="chart-unit">rooms</span></div>
                <div className="chart-box"><ResponsiveContainer width="100%" height="100%"><LineChart data={nightlyData} margin={{ top: 8, right: 12, left: -10, bottom: 2 }}><CartesianGrid stroke="#e9edf2" vertical={false} /><XAxis dataKey="night" tick={{ fill: '#64758a', fontSize: 10 }} /><YAxis tick={{ fill: '#91a0b2', fontSize: 10 }} /><Tooltip /><Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 11 }} /><Line dataKey="capacity" name="Rooms" stroke="#1d2b3a" strokeDasharray="4 4" dot={false} />{result.strategies.map((item) => <Line key={item.strategy} dataKey={item.strategy} name={policy(item.strategy)?.short} stroke={policy(item.strategy)?.color} dot={false} strokeWidth={2} />)}</LineChart></ResponsiveContainer></div></section>

              <div className="chart-grid">
                <section className="chart-card outcomes-chart"><div className="chart-title"><div><span className="panel-kicker">OUTCOMES</span><h3>Every request, accounted for</h3></div><span className="chart-unit">bookings</span></div>
                  <div className="chart-box"><ResponsiveContainer width="100%" height="100%"><BarChart data={outcomeData} margin={{ top: 8, right: 12, left: -18, bottom: 2 }}><CartesianGrid stroke="#e9edf2" vertical={false} /><XAxis dataKey="name" tick={{ fill: '#64758a', fontSize: 11 }} /><YAxis tick={{ fill: '#91a0b2', fontSize: 10 }} /><Tooltip /><Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 11 }} />{OUTCOMES.map((o) => <Bar key={o.key} dataKey={o.name} stackId="a" fill={o.color} />)}</BarChart></ResponsiveContainer></div></section>
                <section className="chart-card mix-chart"><div className="chart-title"><div><span className="panel-kicker">ACCESS EQUITY</span><h3>Acceptance by customer type</h3></div></div>
                  <div className="chart-box"><ResponsiveContainer width="100%" height="100%"><BarChart data={fairnessData} margin={{ top: 8, right: 12, left: -18, bottom: 2 }}><CartesianGrid stroke="#e9edf2" vertical={false} /><XAxis dataKey="type" tick={{ fill: '#64758a', fontSize: 10 }} /><YAxis domain={[0, 100]} tick={{ fill: '#91a0b2', fontSize: 10 }} /><Tooltip formatter={(value) => pct(value)} /><Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 11 }} />{result.strategies.map((item) => <Bar key={item.strategy} dataKey={item.strategy} name={policy(item.strategy)?.short} fill={policy(item.strategy)?.color} />)}</BarChart></ResponsiveContainer></div></section>
              </div>

              <section className="summary-table-card"><div className="chart-title"><div><span className="panel-kicker">POLICY SCORECARD</span><h3>Side-by-side performance</h3></div><span className="table-note">Same real bookings, cancellations and prices for every policy</span></div>
                <div className="table-scroll"><table><thead><tr><th>Policy</th><th>Accepted</th><th>Rejected</th><th>Stayed</th><th>Walked</th><th>Waitlist promoted</th><th>Occupancy</th><th>Revenue</th><th>Walk cost</th><th>RevPAR</th><th>Lost (rejected stayers)</th><th>Fairness</th></tr></thead>
                  <tbody>{result.summary.map((item) => <tr key={item.strategy}><td>{policy(item.strategy)?.name}</td><td>{pct(item.acceptanceRate)}</td><td>{fmt(item.rejected, 0)}</td><td className="strong-cell">{fmt(item.stayed, 0)}</td><td>{fmt(item.walked, 0)}</td><td>{fmt(item.waitlistPromoted, 0)}{item.waitlistPromoted ? ` · ${fmt(item.avgWaitlistDays)} d` : ''}</td><td>{pct(item.occupancyPercent)}</td><td>{money(item.revenue)}</td><td>{money(item.walkCost)}</td><td>{money(item.revPar)}</td><td>{money(item.lostRevenueRejected)}</td><td>{pct(item.fairnessIndex * 100)}</td></tr>)}</tbody></table></div>
                <p className="table-caption">Revenue = price × nights stayed in the month, plus the full price of non-refundable bookings that cancelled or did not show. RevPAR = revenue ÷ (rooms × nights in month). Walk cost = the configured nights of price per walked guest.</p></section>

              <section className="request-table-card"><div className="chart-title"><div><span className="panel-kicker">BOOKING TRACE</span><h3>Every request and its outcome</h3></div><div className="table-tools"><label className="strategy-inspect-label">Policy<select className="inline-strategy" value={focused?.strategy} onChange={(e) => setInspect(e.target.value)}>{result.strategies.map((item) => <option key={item.strategy} value={item.strategy}>{policy(item.strategy)?.name}</option>)}</select></label><span className="table-note">showing first 1,000 · full list in the CSV export</span></div></div>
                <div className="table-scroll"><table><thead><tr><th>Booking</th><th>Booked on</th><th>Arrival</th><th>Nights</th><th>Lead (d)</th><th>Customer</th><th>Deposit</th><th>Price/night</th><th>Real status</th><th>Simulated</th><th>Reason</th></tr></thead>
                  <tbody>{(focused?.results || []).slice(0, 1000).map((row) => <tr key={row.id}><td className="request-id">{row.id}</td><td>{row.bookingDate}</td><td>{row.arrivalDate}</td><td>{row.nights}</td><td>{row.leadTime}</td><td>{row.customerType}</td><td>{row.deposit}</td><td>€{fmt(row.adr)}</td><td>{row.status}</td><td><span className={`status-chip status-${row.simOutcome === 'STAYED' ? 'cnf' : row.simOutcome === 'REJECTED' || row.simOutcome === 'WALKED' ? 'regret' : 'wl'}`}>{row.simOutcome}</span></td><td>{row.simReason ? row.simReason.replaceAll('_', ' ').toLowerCase() : '—'}</td></tr>)}</tbody></table></div></section>

              <section className="event-trace-card"><div className="chart-title"><div><span className="panel-kicker">EVENT TRACE</span><h3>Chronological booking events</h3></div><span className="table-note">{fmt(focused?.events.length, 0)} events · showing first 2,000</span></div>
                <div className="table-scroll event-table-scroll"><table><thead><tr><th>#</th><th>Day</th><th>Event</th><th>Booking</th><th>Arrival</th><th>Nights</th><th>Detail</th></tr></thead>
                  <tbody>{(focused?.events || []).slice(0, 2000).map((event) => <tr key={event.sequence}><td>{event.sequence + 1}</td><td>{event.day}</td><td>{event.type.replaceAll('_', ' ')}</td><td>{event.booking}</td><td>{event.arrival}</td><td>{event.nights}</td><td>{event.reason ? event.reason.replaceAll('_', ' ').toLowerCase() : event.deposit || (event.heldPeak != null ? `${event.heldPeak} rooms promised at peak` : '—')}</td></tr>)}</tbody></table></div></section>

              <p className="results-footnote">* The dataset does not publish room counts (hotels are anonymised), so capacity is derived as the peak number of rooms occupied on any night by guests who stayed. Booking dates are real but have day resolution; requests made on the same day are replayed in a seeded random order.</p>
            </>
          )}
        </main>
      </div>
    </div>
  );
}
