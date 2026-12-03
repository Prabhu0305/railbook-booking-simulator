import React, { useState } from 'react';
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer,
  CartesianGrid, Legend, RadarChart, PolarGrid, PolarAngleAxis, PolarRadiusAxis, Radar
} from 'recharts';
import { compareStrategies } from '../services/api';
import ChartContainer from '../components/ChartContainer';
import LoadingSpinner from '../components/LoadingSpinner';

const ALL_STRATEGIES = [
  { id: 'FCFS', name: 'FCFS (First-Come First-Served)', desc: 'Standard baseline FIFO queue' },
  { id: 'PriorityQueue', name: 'Priority Queue', desc: 'Prioritizes First Class & Railcard members' },
  { id: 'RoundRobin', name: 'Round Robin', desc: 'Distributes load across multiple train services' },
  { id: 'LotteryBased', name: 'Lottery-Based Draw', desc: 'Stochastic allocation during peak flash spikes' }
];

export default function StrategyComparison() {
  const [selectedStrategies, setSelectedStrategies] = useState(['FCFS', 'PriorityQueue', 'RoundRobin', 'LotteryBased']);
  const [demandPattern, setDemandPattern] = useState('burst');
  const [duration, setDuration] = useState(15);
  const [requestRate, setRequestRate] = useState(25);

  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState(null);
  const [error, setError] = useState(null);

  const toggleStrategy = (id) => {
    if (selectedStrategies.includes(id)) {
      if (selectedStrategies.length > 2) {
        setSelectedStrategies(selectedStrategies.filter(s => s !== id));
      }
    } else {
      setSelectedStrategies([...selectedStrategies, id]);
    }
  };

  const handleCompare = async (e) => {
    e.preventDefault();
    if (selectedStrategies.length < 2) {
      setError('Please select at least two strategies to compare');
      return;
    }

    try {
      setLoading(true);
      setError(null);

      const res = await compareStrategies({
        strategies: selectedStrategies,
        demandPattern,
        duration: Number(duration),
        requestRate: Number(requestRate),
        paymentConfig: {
          successRate: 0.92,
          timeoutRate: 0.04,
          declineRate: 0.04
        }
      });

      setResults(res.data.comparison || res.data);
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Comparison failed');
    } finally {
      setLoading(false);
    }
  };

  // Format data for Recharts
  const comparisonList = results?.comparison || results?.results || [];
  const metrics = results?.metrics || {};

  const barChartData = (results?.strategies || selectedStrategies).map((strat, i) => {
    const sr = metrics.successRate ? metrics.successRate[i] : 0.9;
    const wt = metrics.avgWaitTime ? metrics.avgWaitTime[i] : 0;
    const fairness = metrics.fairnessIndex ? metrics.fairnessIndex[i] : 0.95;
    const rev = metrics.revenue ? metrics.revenue[i] : 5000;
    return {
      strategy: strat,
      successRate: Number(((sr > 1 ? sr : sr * 100)).toFixed(1)),
      avgWaitTime: Number((wt).toFixed(1)),
      fairness: Number((fairness * 100).toFixed(1)),
      revenue: rev
    };
  });

  return (
    <div className="space-y-8 max-w-7xl mx-auto">
      {/* Header */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 md:p-8">
        <h1 className="text-3xl font-extrabold text-white flex items-center gap-3">
          <span>⚖️</span> Booking Strategy Benchmark & Comparative Analysis
        </h1>
        <p className="text-slate-400 mt-2 text-sm md:text-base leading-relaxed">
          Simulate multiple allocation algorithms simultaneously against identical demand traces to determine
          optimal trade-offs between booking throughput, user wait times, and Jain's fairness index.
        </p>
      </div>

      {error && (
        <div className="bg-rose-500/10 border border-rose-500/30 rounded-xl p-4 text-rose-300 text-sm">
          ⚠️ {error}
        </div>
      )}

      {/* Configuration Controls */}
      <form onSubmit={handleCompare} className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-6">
        <div>
          <label className="block text-sm font-bold text-white mb-2">Select Strategies to Benchmark (Min 2)</label>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {ALL_STRATEGIES.map((s) => {
              const active = selectedStrategies.includes(s.id);
              return (
                <div
                  key={s.id}
                  onClick={() => toggleStrategy(s.id)}
                  className={`p-4 rounded-xl border cursor-pointer transition-all ${
                    active
                      ? 'bg-indigo-600/20 border-indigo-500 text-white'
                      : 'bg-slate-800/40 border-slate-700/60 text-slate-400 hover:border-slate-600'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-semibold text-sm">{s.name}</span>
                    <span className={`w-4 h-4 rounded flex items-center justify-center text-[10px] ${active ? 'bg-indigo-600 text-white font-bold' : 'border border-slate-600'}`}>
                      {active ? '✓' : ''}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400">{s.desc}</p>
                </div>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 pt-4 border-t border-slate-800">
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-2">Demand Pattern</label>
            <select
              value={demandPattern}
              onChange={(e) => setDemandPattern(e.target.value)}
              className="w-full bg-slate-800 border border-slate-700 text-white rounded-xl p-3 text-sm focus:border-indigo-500 focus:outline-none"
            >
              <option value="steady">Steady (Uniform)</option>
              <option value="burst">Burst Traffic (Spikes)</option>
              <option value="peakHour">Peak Hour Commuter</option>
              <option value="flashSale">Flash Sale (Exponential)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-2">Duration: {duration}s</label>
            <input
              type="range"
              min="5"
              max="30"
              step="5"
              value={duration}
              onChange={(e) => setDuration(e.target.value)}
              className="w-full accent-indigo-500 bg-slate-700 h-2 rounded-lg cursor-pointer mt-3"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-2">Rate: {requestRate} req/s</label>
            <input
              type="range"
              min="10"
              max="60"
              step="5"
              value={requestRate}
              onChange={(e) => setRequestRate(e.target.value)}
              className="w-full accent-indigo-500 bg-slate-700 h-2 rounded-lg cursor-pointer mt-3"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={loading}
          className="w-full py-3.5 bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-xl shadow-lg transition-colors flex items-center justify-center gap-2"
        >
          {loading ? (
            <>
              <div className="w-4 h-4 border-2 border-white/20 border-t-white rounded-full animate-spin" />
              <span>Simulating benchmark across {selectedStrategies.length} strategies...</span>
            </>
          ) : (
            <>
              <span>⚡</span>
              <span>Execute Side-by-Side Comparison</span>
            </>
          )}
        </button>
      </form>

      {/* Comparison Results */}
      {results && (
        <div className="space-y-8">
          {/* Recommendation Banner */}
          {results.recommendation && (
            <div className="bg-gradient-to-r from-indigo-950/80 via-slate-900 to-slate-900 border border-indigo-500/40 rounded-2xl p-6">
              <h3 className="text-base font-bold text-indigo-300 flex items-center gap-2 mb-2">
                <span>💡</span> Algorithmic Performance Recommendation
              </h3>
              <p className="text-sm text-slate-300 leading-relaxed">
                {results.recommendation}
              </p>
            </div>
          )}

          {/* Comparative Charts */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Success Rate Comparison */}
            <ChartContainer
              title="Booking Success Rate Comparison (%)"
              description="Higher is better: percentage of customer requests fulfilled"
            >
              <ResponsiveContainer width="100%" height={300}>
                <BarChart data={barChartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
                  <XAxis dataKey="strategy" stroke="#94a3b8" tick={{ fontSize: 11 }} />
                  <YAxis stroke="#94a3b8" domain={[0, 100]} tick={{ fontSize: 11 }} />
                  <Tooltip
                    contentStyle={{ backgroundColor: '#1e293b', borderColor: '#475569', borderRadius: '8px', fontSize: '12px' }}
                  />
                  <Bar dataKey="successRate" fill="#10b981" radius={[4, 4, 0, 0]} name="Success Rate %" />
                </BarChart>
              </ResponsiveContainer>
            </ChartContainer>

            {/* Jain's Fairness Index */}
            <ChartContainer
              title="Jain's Fairness Index (%)"
              description="Measures equity of user waiting times (100% indicates perfectly equal wait distribution)"
            >
              <ResponsiveContainer width="100%" height={300}>
                <BarChart data={barChartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
                  <XAxis dataKey="strategy" stroke="#94a3b8" tick={{ fontSize: 11 }} />
                  <YAxis stroke="#94a3b8" domain={[0, 100]} tick={{ fontSize: 11 }} />
                  <Tooltip
                    contentStyle={{ backgroundColor: '#1e293b', borderColor: '#475569', borderRadius: '8px', fontSize: '12px' }}
                  />
                  <Bar dataKey="fairness" fill="#6366f1" radius={[4, 4, 0, 0]} name="Fairness Index %" />
                </BarChart>
              </ResponsiveContainer>
            </ChartContainer>
          </div>

          {/* Comparison Table */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6">
            <h3 className="text-lg font-bold text-white mb-4 flex items-center gap-2">
              <span>📋</span> Comparative Performance Matrix
            </h3>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs font-mono">
                <thead className="bg-slate-800 text-slate-300 font-semibold border-b border-slate-700">
                  <tr>
                    <th className="p-3">Strategy</th>
                    <th className="p-3 text-right">Success Rate</th>
                    <th className="p-3 text-right">Fairness Index</th>
                    <th className="p-3 text-right">Total Revenue</th>
                    <th className="p-3 text-left">Characteristics & Best For</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {barChartData.map((row) => (
                    <tr key={row.strategy} className="hover:bg-slate-800/40">
                      <td className="p-3 font-bold text-white">{row.strategy}</td>
                      <td className="p-3 text-right font-semibold text-emerald-400">{row.successRate}%</td>
                      <td className="p-3 text-right text-indigo-400">{row.fairness}%</td>
                      <td className="p-3 text-right text-slate-200">£{row.revenue?.toLocaleString() || '-'}</td>
                      <td className="p-3 text-slate-400 font-sans text-[11px]">
                        {row.strategy === 'FCFS' && 'Baseline standard FIFO arrival fairness'}
                        {row.strategy === 'PriorityQueue' && 'Maximizes passenger tier yield & VIP satisfaction'}
                        {row.strategy === 'RoundRobin' && 'Prevents route saturation via load balancing'}
                        {row.strategy === 'LotteryBased' && 'Anti-scalper fairness under heavy flash surges'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
