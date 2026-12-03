import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { getTraceOverview } from '../services/api';
import './TraceOverview.css';

const STATUS = { CNF: '#17816e', RAC: '#518cbd', WL: '#e4a34d', regret: '#d77878' };
const fmt = (value) => Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: 1 });

export default function TraceOverview() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    getTraceOverview().then((response) => setData(response.data)).catch((err) => setError(err.response?.data?.error || 'Could not load the trace summary.'));
  }, []);

  if (error) return <div className="trace-page"><div className="trace-alert">{error}</div></div>;
  if (!data) return <div className="trace-loading"><span className="trace-loader" />Building your trace overview…</div>;

  const pieData = data.statusBreakdown.map((row) => ({ name: row.name, value: row.value, color: STATUS[row.name] || '#a4b0bf' }));
  const paymentRate = data.paymentBreakdown.find((row) => row.name === 'success')?.value / data.source.sessions * 100 || 0;

  return (
    <div className="trace-page overview-page">
      <header className="trace-header">
        <div><div className="trace-eyebrow"><span className="eyebrow-dot" /> DATASET INTELLIGENCE <span className="source-pill">SYNTHETIC TRACE</span></div><h1>The Tatkal rush. {fmt(data.source.attempts)} attempts.</h1><p>Explore the demand shape, booking outcomes, queue pressure and user mix behind the reproducible IRCTC-style Tatkal window (AC opens 10:00, non-AC 11:00), replayed on real Indian Railways trains and routes.</p></div>
        <Link to="/" className="overview-action">Open trace replay <span>↗</span></Link>
      </header>

      <section className="dataset-ribbon">
        <div className="ribbon-mark">IR</div><div className="ribbon-copy"><strong>{data.source.name}</strong><span>Seeded, reproducible workload · {data.source.bookingDay} · {data.source.bookingWindow}</span></div>
        <div className="ribbon-stats"><span><strong>{fmt(data.source.trains)}</strong><small>train/class records</small></span><i /><span><strong>{fmt(data.source.trainCount)}</strong><small>real trains (timetable)</small></span><i /><span><strong>{fmt(data.source.sessions)}</strong><small>unique sessions</small></span></div>
      </section>

      <section className="overview-metrics">
        <article className="metric-tile"><span>Booking attempts</span><strong>{fmt(data.source.attempts)}</strong><small>Includes retry attempts</small><i className="metric-icon icon-blue">↻</i></article>
        <article className="metric-tile"><span>Unique sessions</span><strong>{fmt(data.source.sessions)}</strong><small>Retries grouped by session</small><i className="metric-icon icon-green">◎</i></article>
        <article className="metric-tile"><span>Issued tickets</span><strong>{fmt(data.issuedSessions)}</strong><small>{fmt(data.issuedPassengers)} passengers · CNF, RAC or WL</small><i className="metric-icon icon-amber">✓</i></article>
        <article className="metric-tile"><span>Average queue wait</span><strong>{fmt(data.averageWaitSeconds)}s</strong><small>P95 {fmt(data.p95WaitSeconds)}s across the trace</small><i className="metric-icon icon-violet">◷</i></article>
      </section>

      <div className="overview-charts">
        <section className="chart-card overview-arrivals"><div className="chart-title"><div><span className="panel-kicker">DEMAND INTENSITY</span><h3>Arrivals through the Tatkal window</h3></div><span className="chart-unit">requests / 15 min</span></div><div className="chart-box overview-chart-tall"><ResponsiveContainer width="100%" height="100%"><BarChart data={data.arrivalBuckets} margin={{ top: 14, right: 15, left: -16, bottom: 0 }}><CartesianGrid stroke="#e9edf2" vertical={false} /><XAxis dataKey="time" axisLine={false} tickLine={false} tick={{ fill: '#718197', fontSize: 11 }} /><YAxis axisLine={false} tickLine={false} tick={{ fill: '#91a0b2', fontSize: 10 }} /><Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #e6ebf1' }} /><Bar dataKey="count" name="Requests" fill="#419a8b" radius={[7, 7, 2, 2]} /></BarChart></ResponsiveContainer></div></section>
        <section className="chart-card overview-status"><div className="chart-title"><div><span className="panel-kicker">RECORDED TRACE OUTCOMES</span><h3>Ticket issue mix</h3></div></div><div className="overview-donut"><ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={pieData} dataKey="value" nameKey="name" innerRadius={61} outerRadius={88} paddingAngle={3} stroke="none">{pieData.map((row) => <Cell key={row.name} fill={row.color} />)}</Pie><Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #e6ebf1' }} /></PieChart></ResponsiveContainer><div className="overview-donut-center"><strong>{fmt(data.source.sessions)}</strong><small>sessions</small></div></div><div className="overview-legend">{pieData.map((row) => <span key={row.name}><i style={{ background: row.color }} />{row.name}<b>{fmt(row.value)}</b></span>)}</div><div className="payment-note"><span>Payment success</span><strong>{paymentRate.toFixed(1)}%</strong></div></section>
      </div>

      <div className="overview-charts secondary-charts">
        <section className="chart-card"><div className="chart-title"><div><span className="panel-kicker">ACCESS MIX</span><h3>Who is making requests?</h3></div></div><div className="chart-box overview-chart-short"><ResponsiveContainer width="100%" height="100%"><BarChart data={data.userTypes} layout="vertical" margin={{ top: 5, right: 20, left: 10, bottom: 0 }}><CartesianGrid stroke="#e9edf2" horizontal={false} /><XAxis type="number" axisLine={false} tickLine={false} tick={{ fill: '#91a0b2', fontSize: 10 }} /><YAxis type="category" dataKey="name" width={130} axisLine={false} tickLine={false} tick={{ fill: '#718197', fontSize: 11 }} /><Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #e6ebf1' }} /><Bar dataKey="value" name="Sessions" fill="#6883be" radius={[0, 6, 6, 0]} /></BarChart></ResponsiveContainer></div></section>
        <section className="chart-card"><div className="chart-title"><div><span className="panel-kicker">QUOTA DISTRIBUTION</span><h3>Demand by reservation pool</h3></div></div><div className="chart-box overview-chart-short"><ResponsiveContainer width="100%" height="100%"><BarChart data={data.quotas} margin={{ top: 8, right: 10, left: -15, bottom: 0 }}><CartesianGrid stroke="#e9edf2" vertical={false} /><XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: '#718197', fontSize: 11 }} /><YAxis axisLine={false} tickLine={false} tick={{ fill: '#91a0b2', fontSize: 10 }} /><Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #e6ebf1' }} /><Bar dataKey="value" name="Sessions" fill="#e2a34d" radius={[6, 6, 0, 0]} /></BarChart></ResponsiveContainer></div></section>
      </div>

      {(data.paymentModes?.length > 0 || data.channels?.length > 0) && <div className="overview-charts secondary-charts">
        <section className="chart-card"><div className="chart-title"><div><span className="panel-kicker">PAYMENT MIX</span><h3>Payment mode of the final attempt</h3></div></div><div className="chart-box overview-chart-short"><ResponsiveContainer width="100%" height="100%"><BarChart data={data.paymentModes} margin={{ top: 8, right: 10, left: -15, bottom: 0 }}><CartesianGrid stroke="#e9edf2" vertical={false} /><XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: '#718197', fontSize: 11 }} /><YAxis axisLine={false} tickLine={false} tick={{ fill: '#91a0b2', fontSize: 10 }} /><Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #e6ebf1' }} /><Bar dataKey="value" name="Sessions" fill="#419a8b" radius={[6, 6, 0, 0]} /></BarChart></ResponsiveContainer></div></section>
        <section className="chart-card"><div className="chart-title"><div><span className="panel-kicker">CHANNEL & TRAIN TYPE</span><h3>Web vs app, and train categories</h3></div></div><div className="chart-box overview-chart-short"><ResponsiveContainer width="100%" height="100%"><BarChart data={[...(data.channels || []), ...(data.trainTypes || [])]} margin={{ top: 8, right: 10, left: -15, bottom: 0 }}><CartesianGrid stroke="#e9edf2" vertical={false} /><XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: '#718197', fontSize: 10 }} /><YAxis axisLine={false} tickLine={false} tick={{ fill: '#91a0b2', fontSize: 10 }} /><Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #e6ebf1' }} /><Bar dataKey="value" name="Sessions" fill="#6883be" radius={[6, 6, 0, 0]} /></BarChart></ResponsiveContainer></div></section>
      </div>}

      <section className="chart-card top-trains-card"><div className="chart-title"><div><span className="panel-kicker">BUSIEST SERVICES</span><h3>Most requested synthetic trains</h3></div><span className="table-note">Real train numbers and names · synthetic demand and capacity</span></div><div className="top-trains-grid">{data.topTrains.slice(0, 8).map((row, index) => <div className="top-train-row" key={row.name}><span className="train-rank">{String(index + 1).padStart(2, '0')}</span><span className="train-code" title={row.trainName}>{row.name}{row.trainName ? ` · ${row.trainName}` : ''}</span><div className="train-bar-track"><i style={{ width: `${Math.max(4, row.value / data.topTrains[0].value * 100)}%` }} /></div><strong>{fmt(row.value)}</strong></div>)}</div></section>

      <aside className="data-integrity-note"><span className="integrity-icon">i</span><div><strong>Interpret the source accurately</strong><p>The booking requests are synthetic, not individual IRCTC or Indian Railways booking records. Train numbers, names, classes and routes come from a real public timetable (datameet, CC0). Its total volume, opening-hour share, early peak and selected access rules are calibrated to published aggregate figures; queue, payment, passenger mix, train popularity and capacity details are modeling assumptions. Read <code>data/DATA_CARD.md</code> before using results in a report.</p></div></aside>
    </div>
  );
}
