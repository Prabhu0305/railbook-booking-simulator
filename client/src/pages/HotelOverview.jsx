import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { getHotelOverview } from '../services/api';
import './TraceOverview.css';

const fmt = (value, digits = 1) => Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: digits });

function SmallBar({ title, kicker, data, dataKey = 'value', nameKey = 'name', color = '#6883be', unit }) {
  return <section className="chart-card"><div className="chart-title"><div><span className="panel-kicker">{kicker}</span><h3>{title}</h3></div>{unit && <span className="chart-unit">{unit}</span>}</div>
    <div className="chart-box overview-chart-short"><ResponsiveContainer width="100%" height="100%"><BarChart data={data} margin={{ top: 8, right: 10, left: -10, bottom: 0 }}><CartesianGrid stroke="#e9edf2" vertical={false} /><XAxis dataKey={nameKey} tick={{ fill: '#718197', fontSize: 10 }} /><YAxis tick={{ fill: '#91a0b2', fontSize: 10 }} /><Tooltip formatter={(value) => fmt(value)} /><Bar dataKey={dataKey} fill={color} radius={[6, 6, 0, 0]} /></BarChart></ResponsiveContainer></div></section>;
}

export default function HotelOverview() {
  const [data, setData] = useState(null);
  const [hotel, setHotel] = useState('City Hotel');
  const [error, setError] = useState('');
  useEffect(() => {
    getHotelOverview().then((response) => setData(response.data)).catch((err) => setError(err.response?.data?.error || 'Could not load the hotel dataset.'));
  }, []);
  if (error) return <div className="trace-page"><div className="trace-alert">{error}</div></div>;
  if (!data) return <div className="trace-loading"><span className="trace-loader" />Analysing the real hotel bookings…</div>;
  const h = data.hotels[hotel];

  return (
    <div className="trace-page overview-page">
      <header className="trace-header">
        <div><div className="trace-eyebrow"><span className="eyebrow-dot" /> HOTEL TRACE ANALYSIS <span className="source-pill">REAL DATA</span></div><h1>{fmt(data.source.bookings, 0)} real hotel bookings.</h1><p>Booking requests, lead times, cancellations, waiting lists, prices and customer mix of two real hotels in Portugal (arrivals July 2015 – August 2017).</p></div>
        <Link to="/hotel" className="overview-action">Open hotel simulation <span>↗</span></Link>
      </header>

      <section className="dataset-ribbon">
        <div className="ribbon-mark">H</div><div className="ribbon-copy"><strong>{data.source.name}</strong><span>{data.source.citation}</span></div>
        <div className="ribbon-stats"><span><strong>{fmt(data.source.rawRows, 0)}</strong><small>rows in source</small></span><i /><span><strong>{fmt(data.source.bookings, 0)}</strong><small>used after cleaning</small></span></div>
      </section>

      <div className="time-range" style={{ margin: '0 0 18px' }}>{Object.keys(data.hotels).map((name) => <button type="button" key={name} className={`export-button ${name === hotel ? 'is-active' : ''}`} style={name === hotel ? { background: '#17816e', color: '#fff' } : {}} onClick={() => setHotel(name)}>{name}</button>)}</div>

      <section className="overview-metrics">
        <article className="metric-tile"><span>Bookings</span><strong>{fmt(h.bookings, 0)}</strong><small>{fmt(h.capacity, 0)} rooms (derived peak occupancy)</small><i className="metric-icon icon-blue">▤</i></article>
        <article className="metric-tile"><span>Cancelled</span><strong>{fmt(h.cancelRate)}%</strong><small>No-shows {fmt(h.noShowRate)}%</small><i className="metric-icon icon-amber">↺</i></article>
        <article className="metric-tile"><span>Median lead time</span><strong>{fmt(h.medianLeadTime, 0)} days</strong><small>Average stay {fmt(h.averageNights)} nights</small><i className="metric-icon icon-green">◷</i></article>
        <article className="metric-tile"><span>Waiting list</span><strong>{fmt(h.waitlistedBookings, 0)}</strong><small>bookings waited · median {fmt(h.medianWaitingDays, 0)} d, max {fmt(h.maxWaitingDays, 0)} d</small><i className="metric-icon icon-violet">⧗</i></article>
      </section>

      <div className="overview-charts">
        <section className="chart-card overview-arrivals"><div className="chart-title"><div><span className="panel-kicker">REQUEST ARRIVALS</span><h3>Booking requests per month they were made</h3></div><span className="chart-unit">bookings</span></div>
          <div className="chart-box overview-chart-tall"><ResponsiveContainer width="100%" height="100%"><BarChart data={h.bookingsPerBookingMonth} margin={{ top: 14, right: 15, left: -10, bottom: 0 }}><CartesianGrid stroke="#e9edf2" vertical={false} /><XAxis dataKey="month" tick={{ fill: '#718197', fontSize: 10 }} /><YAxis tick={{ fill: '#91a0b2', fontSize: 10 }} /><Tooltip /><Bar dataKey="count" name="Requests" fill="#419a8b" radius={[5, 5, 0, 0]} /></BarChart></ResponsiveContainer></div></section>
        <section className="chart-card overview-status"><div className="chart-title"><div><span className="panel-kicker">DEMAND & PRICE BY ARRIVAL MONTH</span><h3>Bookings, cancellation rate, average price</h3></div></div>
          <div className="chart-box overview-chart-tall"><ResponsiveContainer width="100%" height="100%"><ComposedChart data={h.arrivalMonths} margin={{ top: 14, right: 5, left: -10, bottom: 0 }}><CartesianGrid stroke="#e9edf2" vertical={false} /><XAxis dataKey="month" tick={{ fill: '#718197', fontSize: 9 }} /><YAxis yAxisId="left" tick={{ fill: '#91a0b2', fontSize: 10 }} /><YAxis yAxisId="right" orientation="right" tick={{ fill: '#91a0b2', fontSize: 10 }} /><Tooltip formatter={(value) => fmt(value)} /><Legend iconSize={8} wrapperStyle={{ fontSize: 11 }} /><Bar yAxisId="left" dataKey="bookings" name="Bookings" fill="#6883be" /><Line yAxisId="right" dataKey="cancelRate" name="Cancel %" stroke="#d77878" dot={false} /><Line yAxisId="right" dataKey="avgAdr" name="Avg price €" stroke="#e2a34d" dot={false} /></ComposedChart></ResponsiveContainer></div></section>
      </div>

      <div className="overview-charts secondary-charts">
        <SmallBar kicker="LEAD TIME" title="Cancellation rate by how early people book" data={h.leadBuckets} nameKey="bucket" dataKey="cancelRate" color="#d77878" unit="% cancelled" />
        <SmallBar kicker="PAYMENT" title="Cancellation rate by deposit type" data={h.depositCancel} nameKey="deposit" dataKey="cancelRate" color="#e2a34d" unit="% cancelled" />
      </div>
      <div className="overview-charts secondary-charts">
        <SmallBar kicker="CUSTOMERS" title="Customer types" data={h.customerTypes} />
        <SmallBar kicker="CHANNELS" title="Market segments" data={h.marketSegments} color="#419a8b" />
      </div>
      <div className="overview-charts secondary-charts">
        <SmallBar kicker="OUTCOMES" title="Real reservation status" data={h.status} color="#8a79b9" />
        <SmallBar kicker="ORIGIN" title="Top guest countries (ISO code)" data={h.countries} color="#5f9e6e" />
      </div>

      <aside className="data-integrity-note"><span className="integrity-icon">i</span><div><strong>About this data</strong><p>Real bookings published by Antonio, Almeida & Nunes (Data in Brief, 2019, open access); hotel and guest identities were removed by the authors. Room counts are not published, so capacity is derived from the peak observed occupancy. Booking dates have day resolution. Prices are average daily rates as recorded by the hotels. Read <code>data/hotel/DATA_CARD.md</code> before using results in a report.</p></div></aside>
    </div>
  );
}
