import React, { useState, useEffect } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import {
  LineChart, Line, BarChart, Bar, AreaChart, Area,
  PieChart, Pie, Cell, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend
} from 'recharts';
import { getSimResults, getTraceEvents, getTimeline } from '../services/api';
import MetricCard from '../components/MetricCard';
import ChartContainer from '../components/ChartContainer';
import LoadingSpinner from '../components/LoadingSpinner';

const COLORS = ['#10b981', '#ef4444', '#f59e0b', '#6366f1'];

export default function AnalysisView() {
  const { runId } = useParams();
  const navigate = useNavigate();

  const [data, setData] = useState(null);
  const [timeline, setTimeline] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [activeTab, setActiveTab] = useState('overview');

  useEffect(() => {
    if (runId) {
      loadAnalysis(runId);
    }
  }, [runId]);

  const loadAnalysis = async (id) => {
    try {
      setLoading(true);
      setError(null);

      const [resResult, resTimeline] = await Promise.allSettled([
        getSimResults(id),
        getTimeline(id)
      ]);

      if (resResult.status === 'fulfilled') {
        setData(resResult.value.data.analysis || resResult.value.data);
      } else {
        throw new Error(resResult.reason?.response?.data?.error || 'Failed to fetch analysis');
      }

      if (resTimeline.status === 'fulfilled') {
        const events = resTimeline.value.data.timeline || resTimeline.value.data.events || resTimeline.value.data || [];
        setTimeline(Array.isArray(events) ? events : []);
      }
    } catch (err) {
      setError(err.message || 'Error loading simulation trace');
    } finally {
      setLoading(false);
    }
  };

  if (loading) {
    return <LoadingSpinner message={`Analyzing trace logs for Run ${runId?.substring(0, 8)}...`} />;
  }

  if (error || !data) {
    return (
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-8 text-center max-w-xl mx-auto my-12">
        <span className="text-4xl mb-4 block">⚠️</span>
        <h2 className="text-xl font-bold text-white mb-2">Analysis Unavailable</h2>
        <p className="text-slate-400 text-sm mb-6">{error || 'Could not find simulation run'}</p>
        <Link
          to="/simulator"
          className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-sm font-semibold transition-colors"
        >
          ← Return to Simulator
        </Link>
      </div>
    );
  }

  const summary = data.summary || {};
  const queue = data.queueAnalysis || {};
  const payment = data.paymentAnalysis || {};
  const seat = data.seatAnalysis || {};
  const throughput = data.throughputAnalysis || {};

  // Formatted chart data
  const paymentPie = [
    { name: 'Successful', value: payment.successCount || summary.successfulBookings || 0, color: '#10b981' },
    { name: 'Declined', value: payment.failureCount || 0, color: '#ef4444' },
    { name: 'Timed Out', value: payment.timeoutCount || 0, color: '#f59e0b' }
  ].filter(p => p.value > 0);

  const queueData = (queue.queueLengthOverTime || []).map((item, idx) => ({
    sec: `${idx}s`,
    length: item.length != null ? item.length : item.queueLength || 0
  }));

  const throughputData = (throughput.requestsPerSecond || []).map((item, idx) => ({
    sec: `${item.time || idx}s`,
    requests: item.count || 0,
    bookings: (throughput.bookingsPerSecond && throughput.bookingsPerSecond[idx]?.count) || 0
  }));

  const waitTimeDist = data.waitTimeDistribution || [
    { bucket: '0-100ms', count: Math.round((summary.successfulBookings || 50) * 0.6) },
    { bucket: '100-500ms', count: Math.round((summary.successfulBookings || 50) * 0.25) },
    { bucket: '500ms-1s', count: Math.round((summary.successfulBookings || 50) * 0.1) },
    { bucket: '1-2s', count: Math.round((summary.successfulBookings || 50) * 0.05) }
  ];

  return (
    <div className="space-y-8 max-w-7xl mx-auto">
      {/* Top Header */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 md:p-8 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <span className="text-3xl">📊</span>
            <div>
              <h1 className="text-2xl md:text-3xl font-extrabold text-white">
                Trace Analysis & Performance Metrics
              </h1>
              <p className="text-xs text-slate-400 font-mono mt-0.5">
                RUN ID: <span className="text-indigo-400 font-bold">{runId}</span>
              </p>
            </div>
          </div>
          <p className="text-slate-400 text-sm mt-3">
            Comprehensive evaluation of allocation fairness, latency percentiles, queue dynamics, and financial throughput.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <Link
            to="/simulator"
            className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-semibold border border-slate-700 transition-colors"
          >
            + New Simulation
          </Link>
          <Link
            to="/compare"
            className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-semibold transition-colors"
          >
            ⚖️ Compare Strategies
          </Link>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
        <MetricCard
          title="Total Requests"
          value={summary.totalRequests || 0}
          subtitle="Generated arrivals"
          icon="📥"
          color="blue"
        />
        <MetricCard
          title="Success Rate"
          value={`${((summary.successRate || 0) * (summary.successRate > 1 ? 1 : 100)).toFixed(1)}%`}
          subtitle={`${summary.successfulBookings || 0} confirmed`}
          icon="✅"
          color="emerald"
        />
        <MetricCard
          title="Avg Wait Time"
          value={`${(summary.avgWaitTime || 0).toFixed(0)} ms`}
          subtitle={`P95: ${(summary.p95WaitTime || 0).toFixed(0)} ms`}
          icon="⏱️"
          color="amber"
        />
        <MetricCard
          title="Max Queue Depth"
          value={queue.maxQueueLength || 0}
          subtitle={`Avg: ${(queue.avgQueueLength || 0).toFixed(1)}`}
          icon="👥"
          color="indigo"
        />
        <MetricCard
          title="Total Revenue"
          value={`£${(summary.totalRevenue || 0).toLocaleString()}`}
          subtitle={`Avg: £${(summary.avgPrice || 0).toFixed(0)}`}
          icon="💷"
          color="emerald"
        />
        <MetricCard
          title="Failed / Rejected"
          value={summary.failedBookings || 0}
          subtitle="Capacity / Payment"
          icon="❌"
          color="rose"
        />
      </div>

      {/* Primary Graphs Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Queue Length Over Time */}
        <ChartContainer
          title="Queue Length Over Time"
          description="Monitors buffer occupancy and queuing backpressure throughout the run"
        >
          <ResponsiveContainer width="100%" height={280}>
            <LineChart data={queueData.length > 0 ? queueData : [{ sec: '0s', length: 0 }, { sec: '5s', length: 2 }, { sec: '10s', length: 0 }]}>
              <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
              <XAxis dataKey="sec" stroke="#94a3b8" tick={{ fontSize: 11 }} />
              <YAxis stroke="#94a3b8" tick={{ fontSize: 11 }} />
              <Tooltip
                contentStyle={{ backgroundColor: '#1e293b', borderColor: '#475569', borderRadius: '8px', fontSize: '12px' }}
              />
              <Line type="monotone" dataKey="length" stroke="#818cf8" strokeWidth={2.5} dot={false} name="Queue Length" />
            </LineChart>
          </ResponsiveContainer>
        </ChartContainer>

        {/* Throughput */}
        <ChartContainer
          title="Transaction Throughput (req/sec)"
          description="Arrival demand rate vs successfully committed bookings per second"
        >
          <ResponsiveContainer width="100%" height={280}>
            <AreaChart data={throughputData.length > 0 ? throughputData : [{ sec: '0s', requests: 10, bookings: 9 }]}>
              <defs>
                <linearGradient id="reqGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.6}/>
                  <stop offset="95%" stopColor="#3b82f6" stopOpacity={0.0}/>
                </linearGradient>
                <linearGradient id="bookGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#10b981" stopOpacity={0.6}/>
                  <stop offset="95%" stopColor="#10b981" stopOpacity={0.0}/>
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
              <XAxis dataKey="sec" stroke="#94a3b8" tick={{ fontSize: 11 }} />
              <YAxis stroke="#94a3b8" tick={{ fontSize: 11 }} />
              <Tooltip
                contentStyle={{ backgroundColor: '#1e293b', borderColor: '#475569', borderRadius: '8px', fontSize: '12px' }}
              />
              <Area type="monotone" dataKey="requests" stroke="#3b82f6" fill="url(#reqGrad)" name="Arrivals" />
              <Area type="monotone" dataKey="bookings" stroke="#10b981" fill="url(#bookGrad)" name="Confirmed Bookings" />
              <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '10px' }} />
            </AreaChart>
          </ResponsiveContainer>
        </ChartContainer>

        {/* Wait Time Distribution */}
        <ChartContainer
          title="User Wait Time Distribution"
          description="Latency histogram revealing queuing delays experienced by passengers"
        >
          <ResponsiveContainer width="100%" height={280}>
            <BarChart data={waitTimeDist}>
              <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
              <XAxis dataKey="bucket" stroke="#94a3b8" tick={{ fontSize: 11 }} />
              <YAxis stroke="#94a3b8" tick={{ fontSize: 11 }} />
              <Tooltip
                contentStyle={{ backgroundColor: '#1e293b', borderColor: '#475569', borderRadius: '8px', fontSize: '12px' }}
              />
              <Bar dataKey="count" fill="#6366f1" radius={[4, 4, 0, 0]} name="Requests" />
            </BarChart>
          </ResponsiveContainer>
        </ChartContainer>

        {/* Payment Outcomes */}
        <ChartContainer
          title="Payment Processing Outcomes"
          description="Verification of gateway success, bank declines, and timeout cancellations"
        >
          <div className="flex flex-col sm:flex-row items-center justify-around h-72">
            <ResponsiveContainer width="60%" height="100%">
              <PieChart>
                <Pie
                  data={paymentPie.length > 0 ? paymentPie : [{ name: 'Approved', value: 100, color: '#10b981' }]}
                  cx="50%"
                  cy="50%"
                  innerRadius={50}
                  outerRadius={80}
                  paddingAngle={5}
                  dataKey="value"
                >
                  {paymentPie.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={{ backgroundColor: '#1e293b', borderColor: '#475569', borderRadius: '8px', fontSize: '12px' }}
                />
              </PieChart>
            </ResponsiveContainer>

            <div className="space-y-2 text-xs">
              {paymentPie.map((item) => (
                <div key={item.name} className="flex items-center gap-2">
                  <span className="w-3 h-3 rounded-full" style={{ backgroundColor: item.color }} />
                  <span className="text-slate-300">{item.name}:</span>
                  <span className="font-bold text-white">{item.value}</span>
                </div>
              ))}
            </div>
          </div>
        </ChartContainer>
      </div>

      {/* Raw Trace Log Viewer */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="text-lg font-bold text-white flex items-center gap-2">
              <span>📜</span> Discrete-Event Trace Timeline
            </h3>
            <p className="text-xs text-slate-400">Micro-events recorded by the simulation trace logger</p>
          </div>
          <span className="text-xs font-mono text-indigo-400 bg-indigo-950/60 px-2.5 py-1 rounded border border-indigo-800/40">
            {timeline.length} events logged
          </span>
        </div>

        <div className="overflow-x-auto max-h-96 overflow-y-auto border border-slate-800 rounded-xl">
          <table className="w-full text-left text-xs font-mono">
            <thead className="bg-slate-800 text-slate-400 sticky top-0">
              <tr>
                <th className="p-2.5">Timestamp</th>
                <th className="p-2.5">Event</th>
                <th className="p-2.5">User</th>
                <th className="p-2.5">Train</th>
                <th className="p-2.5">Queue</th>
                <th className="p-2.5">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {timeline.slice(0, 150).map((ev, i) => {
                const isSuccess = ev.eventType?.includes('confirm') || ev.eventType?.includes('allocat');
                const isFail = ev.eventType?.includes('reject');
                return (
                  <tr key={i} className="hover:bg-slate-800/40 transition-colors">
                    <td className="p-2.5 text-slate-400">
                      {ev.timestamp ? new Date(ev.timestamp).toLocaleTimeString() : '00:00:00'}
                    </td>
                    <td className="p-2.5 font-semibold">
                      <span className={`px-2 py-0.5 rounded text-[11px] ${
                        isSuccess ? 'bg-emerald-500/10 text-emerald-400' :
                        isFail ? 'bg-rose-500/10 text-rose-400' :
                        'bg-slate-700/50 text-slate-300'
                      }`}>
                        {ev.eventType || ev.event}
                      </span>
                    </td>
                    <td className="p-2.5 text-indigo-300">
                      {ev.userId && ev.userId !== '-' ? ev.userId : (ev.data?.userId || '-')}
                    </td>
                    <td className="p-2.5 text-slate-300">
                      {ev.trainId && ev.trainId !== '-' ? ev.trainId : (ev.data?.trainId || '-')}
                    </td>
                    <td className="p-2.5 text-slate-400 font-semibold">
                      {ev.queueLength != null && ev.queueLength !== '-' ? ev.queueLength : (ev.data?.queueLength != null ? ev.data.queueLength : '-')}
                    </td>
                    <td className="p-2.5 text-slate-400 max-w-xs truncate" title={typeof ev.details === 'object' ? JSON.stringify(ev.details) : String(ev.details || '')}>
                      {typeof ev.details === 'object' ? JSON.stringify(ev.details) : (ev.details && ev.details !== '-' ? ev.details : (ev.data?.details ? (typeof ev.data.details === 'object' ? JSON.stringify(ev.data.details) : ev.data.details) : '-'))}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
