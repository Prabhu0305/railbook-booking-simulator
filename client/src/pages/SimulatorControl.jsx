import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { runSimulation, getSimHistory, getSimStatus } from '../services/api';
import LoadingSpinner from '../components/LoadingSpinner';

const STRATEGIES = [
  {
    id: 'FCFS',
    name: 'First-Come, First-Served (FCFS)',
    icon: '⏱️',
    description: 'Processes booking requests strictly in arrival order. Baseline queuing model ensuring arrival fairness.',
    badge: 'Standard Baseline'
  },
  {
    id: 'PriorityQueue',
    name: 'Priority Queue (Weighted)',
    icon: '⭐',
    description: 'Prioritizes First Class passengers, Railcard holders, and Advance ticket holders to maximize value and loyalty.',
    badge: 'Class & Loyalty Priority'
  },
  {
    id: 'RoundRobin',
    name: 'Round Robin Fair Allocation',
    icon: '🔄',
    description: 'Cycles sequentially across available services and trains to prevent resource exhaustion and peak contention on single routes.',
    badge: 'Load Balancing'
  },
  {
    id: 'LotteryBased',
    name: 'Lottery-Based Stochastic Allocation',
    icon: '🎲',
    description: 'Randomized lottery draw among queued requests during oversubscribed flash sales, preventing automated bot unfairness.',
    badge: 'Anti-Flash-Bot Fairness'
  }
];

const DEMAND_PATTERNS = [
  {
    id: 'steady',
    name: 'Steady Uniform Demand',
    icon: '📈',
    description: 'Constant arrival rate following Poisson distributed inter-arrival times.'
  },
  {
    id: 'burst',
    name: 'Burst Traffic',
    icon: '💥',
    description: 'Baseline steady rate interrupted by periodic 5x spikes simulating marketing announcements or rush hours.'
  },
  {
    id: 'peakHour',
    name: 'Bimodal Peak Hour',
    icon: '🕐',
    description: 'Morning (07:00-09:00) and evening (17:00-19:00) commuter surges reflecting realistic UK rail dynamics.'
  },
  {
    id: 'flashSale',
    name: 'Flash Sale (Exponential Decay)',
    icon: '⚡',
    description: 'Extreme instantaneous impulse surge followed by power-law cooling decay.'
  }
];

export default function SimulatorControl() {
  const navigate = useNavigate();

  const [strategy, setStrategy] = useState('FCFS');
  const [demandPattern, setDemandPattern] = useState('steady');
  const [duration, setDuration] = useState(20);
  const [requestRate, setRequestRate] = useState(25);
  const [successRate, setSuccessRate] = useState(0.92);
  const [timeoutRate, setTimeoutRate] = useState(0.04);
  const [declineRate, setDeclineRate] = useState(0.04);

  const [isRunning, setIsRunning] = useState(false);
  const [runProgress, setRunProgress] = useState(null);
  const [error, setError] = useState(null);
  const [recentRuns, setRecentRuns] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(true);

  useEffect(() => {
    loadHistory();
  }, []);

  const loadHistory = async () => {
    try {
      setLoadingHistory(true);
      const res = await getSimHistory();
      const runs = res.data.runs || res.data || [];
      setRecentRuns(Array.isArray(runs) ? runs : []);
    } catch (e) {
      console.error('Failed to load history', e);
    } finally {
      setLoadingHistory(false);
    }
  };

  const handleRunSimulation = async (e) => {
    e.preventDefault();
    setIsRunning(true);
    setError(null);
    setRunProgress('Initializing simulation model and queuing engines...');

    try {
      const config = {
        strategy,
        demandPattern,
        duration: Number(duration),
        requestRate: Number(requestRate),
        paymentConfig: {
          successRate: Number(successRate),
          timeoutRate: Number(timeoutRate),
          declineRate: Number(declineRate)
        }
      };

      const res = await runSimulation(config);
      const runId = res.data.runId;

      setRunProgress('Processing trace events and executing allocation algorithm...');

      // Poll status until complete
      let attempts = 0;
      const pollInterval = setInterval(async () => {
        attempts++;
        try {
          const statusRes = await getSimStatus(runId);
          const st = statusRes.data.status;
          if (st === 'completed') {
            clearInterval(pollInterval);
            setIsRunning(false);
            navigate(`/analysis/${runId}`);
          } else if (st === 'failed' || attempts > 60) {
            clearInterval(pollInterval);
            setIsRunning(false);
            setError(statusRes.data.error || 'Simulation failed or timed out');
          }
        } catch (err) {
          // If status endpoint isn't ready, retry
          if (attempts > 60) {
            clearInterval(pollInterval);
            setIsRunning(false);
            setError('Error monitoring simulation progress');
          }
        }
      }, 1000);

    } catch (err) {
      setIsRunning(false);
      setError(err.response?.data?.error || err.message || 'Failed to start simulation');
    }
  };

  return (
    <div className="space-y-8 max-w-7xl mx-auto">
      {/* Header */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 md:p-8">
        <h1 className="text-3xl font-extrabold text-white flex items-center gap-3">
          <span>🎮</span> Booking Simulator Control Engine
        </h1>
        <p className="text-slate-400 mt-2 text-sm md:text-base leading-relaxed">
          Configure real-time trace generation parameters, algorithmic queue allocation strategies,
          and stochastic payment gateway characteristics to evaluate system throughput, queue buildup, and user wait times.
        </p>
      </div>

      {error && (
        <div className="bg-rose-500/10 border border-rose-500/30 rounded-xl p-4 text-rose-300 text-sm flex items-center justify-between">
          <span>⚠️ {error}</span>
          <button onClick={() => setError(null)} className="text-xs underline hover:text-white">Dismiss</button>
        </div>
      )}

      {/* Simulator Form */}
      <form onSubmit={handleRunSimulation} className="space-y-8">
        {/* Strategy Selection */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6">
          <h2 className="text-xl font-bold text-white mb-1 flex items-center gap-2">
            <span>⚖️</span> 1. Select Seat Allocation & Queuing Strategy
          </h2>
          <p className="text-xs text-slate-400 mb-6">Select how requests in the queue are scheduled and allocated against finite seat capacity.</p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {STRATEGIES.map((item) => {
              const selected = strategy === item.id;
              return (
                <div
                  key={item.id}
                  onClick={() => setStrategy(item.id)}
                  className={`cursor-pointer rounded-xl p-5 border transition-all duration-200 ${
                    selected
                      ? 'bg-indigo-600/15 border-indigo-500 shadow-lg shadow-indigo-500/10'
                      : 'bg-slate-800/60 border-slate-700/60 hover:bg-slate-800 hover:border-slate-600'
                  }`}
                >
                  <div className="flex items-start justify-between">
                    <div className="flex items-center gap-3">
                      <span className="text-2xl">{item.icon}</span>
                      <h3 className={`font-semibold text-base ${selected ? 'text-indigo-300' : 'text-white'}`}>
                        {item.name}
                      </h3>
                    </div>
                    <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full bg-slate-700 text-slate-300">
                      {item.badge}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 mt-3 leading-normal">{item.description}</p>
                </div>
              );
            })}
          </div>
        </div>

        {/* Demand Pattern Selection */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6">
          <h2 className="text-xl font-bold text-white mb-1 flex items-center gap-2">
            <span>🌊</span> 2. Select Demand Arrival Pattern
          </h2>
          <p className="text-xs text-slate-400 mb-6">Models the arrival distribution of concurrent user transactions over the simulated timeframe.</p>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {DEMAND_PATTERNS.map((item) => {
              const selected = demandPattern === item.id;
              return (
                <div
                  key={item.id}
                  onClick={() => setDemandPattern(item.id)}
                  className={`cursor-pointer rounded-xl p-4 border transition-all duration-200 flex flex-col justify-between ${
                    selected
                      ? 'bg-indigo-600/15 border-indigo-500 shadow-md shadow-indigo-500/10'
                      : 'bg-slate-800/60 border-slate-700/60 hover:bg-slate-800 hover:border-slate-600'
                  }`}
                >
                  <div>
                    <div className="flex items-center gap-2 mb-2">
                      <span className="text-xl">{item.icon}</span>
                      <h3 className={`font-medium text-sm ${selected ? 'text-indigo-300' : 'text-white'}`}>
                        {item.name}
                      </h3>
                    </div>
                    <p className="text-xs text-slate-400 leading-snug">{item.description}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Sliders and Configuration */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Traffic Parameters */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-6">
            <h3 className="text-lg font-bold text-white flex items-center gap-2">
              <span>⏱️</span> Load & Duration Controls
            </h3>

            <div>
              <div className="flex justify-between items-center text-sm font-medium mb-2">
                <span className="text-slate-300">Simulation Duration</span>
                <span className="text-indigo-400 font-mono font-bold bg-indigo-950/60 px-2.5 py-1 rounded-md border border-indigo-800/40">
                  {duration} seconds
                </span>
              </div>
              <input
                type="range"
                min="5"
                max="60"
                step="5"
                value={duration}
                onChange={(e) => setDuration(e.target.value)}
                className="w-full accent-indigo-500 bg-slate-700 h-2 rounded-lg cursor-pointer"
              />
              <div className="flex justify-between text-[11px] text-slate-500 mt-1">
                <span>5s (fast demo)</span>
                <span>30s (balanced)</span>
                <span>60s (stress test)</span>
              </div>
            </div>

            <div>
              <div className="flex justify-between items-center text-sm font-medium mb-2">
                <span className="text-slate-300">Base Request Rate</span>
                <span className="text-indigo-400 font-mono font-bold bg-indigo-950/60 px-2.5 py-1 rounded-md border border-indigo-800/40">
                  {requestRate} req/sec
                </span>
              </div>
              <input
                type="range"
                min="5"
                max="100"
                step="5"
                value={requestRate}
                onChange={(e) => setRequestRate(e.target.value)}
                className="w-full accent-indigo-500 bg-slate-700 h-2 rounded-lg cursor-pointer"
              />
              <div className="flex justify-between text-[11px] text-slate-500 mt-1">
                <span>5 req/s (light)</span>
                <span>50 req/s (medium)</span>
                <span>100 req/s (extreme)</span>
              </div>
            </div>

            <div className="p-3 bg-slate-800/50 rounded-lg border border-slate-700/50 text-xs text-slate-400">
              ⚡ Total projected generated requests: <span className="text-white font-mono font-semibold">{duration * requestRate}</span>
            </div>
          </div>

          {/* Payment Gateway Stochastic Settings */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-6">
            <h3 className="text-lg font-bold text-white flex items-center gap-2">
              <span>💳</span> Payment Gateway Simulation Parameters
            </h3>

            <div>
              <div className="flex justify-between items-center text-sm font-medium mb-2">
                <span className="text-slate-300">Payment Success Rate</span>
                <span className="text-emerald-400 font-mono font-bold bg-emerald-950/60 px-2.5 py-1 rounded-md border border-emerald-800/40">
                  {(successRate * 100).toFixed(0)}%
                </span>
              </div>
              <input
                type="range"
                min="0.5"
                max="1.0"
                step="0.01"
                value={successRate}
                onChange={(e) => {
                  const val = parseFloat(e.target.value);
                  setSuccessRate(val);
                  const rem = Math.max(0, 1 - val);
                  setTimeoutRate(parseFloat((rem / 2).toFixed(2)));
                  setDeclineRate(parseFloat((rem / 2).toFixed(2)));
                }}
                className="w-full accent-emerald-500 bg-slate-700 h-2 rounded-lg cursor-pointer"
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <div className="flex justify-between items-center text-xs font-medium mb-2">
                  <span className="text-slate-400">Timeout Rate</span>
                  <span className="text-amber-400 font-mono">{(timeoutRate * 100).toFixed(1)}%</span>
                </div>
                <input
                  type="range"
                  min="0.0"
                  max="0.2"
                  step="0.01"
                  value={timeoutRate}
                  onChange={(e) => setTimeoutRate(parseFloat(e.target.value))}
                  className="w-full accent-amber-500 bg-slate-700 h-2 rounded-lg cursor-pointer"
                />
              </div>

              <div>
                <div className="flex justify-between items-center text-xs font-medium mb-2">
                  <span className="text-slate-400">Bank Decline Rate</span>
                  <span className="text-rose-400 font-mono">{(declineRate * 100).toFixed(1)}%</span>
                </div>
                <input
                  type="range"
                  min="0.0"
                  max="0.2"
                  step="0.01"
                  value={declineRate}
                  onChange={(e) => setDeclineRate(parseFloat(e.target.value))}
                  className="w-full accent-rose-500 bg-slate-700 h-2 rounded-lg cursor-pointer"
                />
              </div>
            </div>

            <div className="p-3 bg-slate-800/50 rounded-lg border border-slate-700/50 text-xs text-slate-400">
              ℹ️ Unsuccessful payments automatically release held seat reservations back to the pool.
            </div>
          </div>
        </div>

        {/* Action Button */}
        <div className="flex justify-end">
          <button
            type="submit"
            disabled={isRunning}
            className={`w-full md:w-auto px-8 py-4 rounded-xl font-bold text-white shadow-xl transition-all duration-300 flex items-center justify-center gap-3 text-base ${
              isRunning
                ? 'bg-indigo-600/50 cursor-not-allowed'
                : 'bg-indigo-600 hover:bg-indigo-500 hover:shadow-indigo-500/25 active:scale-95'
            }`}
          >
            {isRunning ? (
              <>
                <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                <span>{runProgress || 'Running Simulation Engine...'}</span>
              </>
            ) : (
              <>
                <span>🚀</span>
                <span>Execute Booking Simulation</span>
              </>
            )}
          </button>
        </div>
      </form>

      {/* Historical Simulation Runs Table */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <span>📜</span> Execution History & Past Traces
          </h2>
          <button
            onClick={loadHistory}
            className="text-xs text-indigo-400 hover:text-indigo-300 hover:underline flex items-center gap-1"
          >
            <span>🔄</span> Refresh
          </button>
        </div>

        {loadingHistory ? (
          <div className="py-8 text-center text-slate-400 text-sm">Loading historical runs...</div>
        ) : recentRuns.length === 0 ? (
          <div className="py-8 text-center text-slate-500 text-sm">
            No simulations executed yet. Run your first simulation above!
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-800 text-slate-400 font-semibold border-b border-slate-700">
                <tr>
                  <th className="p-3">Run ID</th>
                  <th className="p-3">Strategy</th>
                  <th className="p-3">Pattern</th>
                  <th className="p-3 text-right">Requests</th>
                  <th className="p-3 text-right">Success Rate</th>
                  <th className="p-3 text-right">Avg Wait</th>
                  <th className="p-3 text-center">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {recentRuns.map((run) => (
                  <tr key={run.run_id || run.id} className="hover:bg-slate-800/40 transition-colors">
                    <td className="p-3 font-mono text-slate-300">
                      {String(run.run_id || run.id).substring(0, 8)}...
                    </td>
                    <td className="p-3 font-medium text-white">{run.strategy}</td>
                    <td className="p-3 text-slate-400 capitalize">{run.demand_pattern}</td>
                    <td className="p-3 text-right font-mono text-slate-300">
                      {run.total_requests || 0}
                    </td>
                    <td className="p-3 text-right">
                      <span className={`px-2 py-0.5 rounded-full font-mono text-[11px] ${
                        (run.payment_success_rate || 0) > 0.85
                          ? 'bg-emerald-500/10 text-emerald-400'
                          : 'bg-amber-500/10 text-amber-400'
                      }`}>
                        {((run.payment_success_rate || 0) * (run.payment_success_rate > 1 ? 1 : 100)).toFixed(1)}%
                      </span>
                    </td>
                    <td className="p-3 text-right font-mono text-slate-300">
                      {(run.avg_wait_time || 0).toFixed(0)} ms
                    </td>
                    <td className="p-3 text-center">
                      <button
                        onClick={() => navigate(`/analysis/${run.run_id || run.id}`)}
                        className="px-3 py-1 bg-indigo-600/20 hover:bg-indigo-600/40 text-indigo-300 rounded border border-indigo-500/30 text-xs font-medium transition-colors"
                      >
                        Inspect Trace →
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
