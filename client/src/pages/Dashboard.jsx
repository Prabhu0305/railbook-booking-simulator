import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import MetricCard from '../components/MetricCard';
import LoadingSpinner from '../components/LoadingSpinner';
import { getDatasetSummary, getSimHistory } from '../services/api';

function Dashboard() {
  const [summary, setSummary] = useState(null);
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    async function fetchData() {
      try {
        setLoading(true);
        setError(null);
        const [summaryRes, historyRes] = await Promise.allSettled([
          getDatasetSummary(),
          getSimHistory(),
        ]);

        if (summaryRes.status === 'fulfilled') {
          setSummary(summaryRes.value.data);
        }
        if (historyRes.status === 'fulfilled') {
          setHistory(historyRes.value.data.runs || historyRes.value.data || []);
        }
      } catch (err) {
        setError(err.message || 'Failed to load dashboard data');
      } finally {
        setLoading(false);
      }
    }
    fetchData();
  }, []);

  if (loading) {
    return <LoadingSpinner message="Loading dashboard..." />;
  }

  return (
    <div className="space-y-8">
      {/* Hero Section */}
      <div className="bg-gradient-to-br from-indigo-600/20 via-slate-800 to-purple-600/20 rounded-2xl p-8 border border-indigo-500/20">
        <div className="max-w-3xl">
          <h1 className="text-3xl md:text-4xl font-bold text-white mb-3">
            🚂 RailBook
          </h1>
          <p className="text-lg text-indigo-200 mb-2">
            Train Ticket Booking Simulator & Trace Analyzer
          </p>
          <p className="text-slate-400 leading-relaxed">
            Simulate and analyze different booking strategies under various demand patterns.
            Compare FCFS, Priority Queue, Round Robin, and Lottery-based approaches to find
            optimal configurations for your train ticketing system.
          </p>
        </div>
      </div>

      {/* Error Display */}
      {error && (
        <div className="bg-red-500/10 border border-red-500/30 rounded-xl p-4">
          <p className="text-red-400 text-sm">⚠️ {error}</p>
        </div>
      )}

      {/* Summary Metrics */}
      {summary && (
        <div>
          <h2 className="text-xl font-semibold text-white mb-4">Dataset Overview</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <MetricCard
              title="Total Bookings"
              value={summary.totalBookings?.toLocaleString() || '0'}
              subtitle="All recorded transactions"
              icon="🎫"
              color="indigo"
              trend="up"
            />
            <MetricCard
              title="Unique Routes"
              value={summary.uniqueRoutes?.toLocaleString() || '0'}
              subtitle="Origin-destination pairs"
              icon="🛤️"
              color="blue"
              trend="neutral"
            />
            <MetricCard
              title="Total Revenue"
              value={`£${(summary.totalRevenue || 0).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`}
              subtitle="Combined ticket revenue"
              icon="💰"
              color="green"
              trend="up"
            />
            <MetricCard
              title="Average Price"
              value={`£${(summary.averagePrice || 0).toFixed(2)}`}
              subtitle="Per ticket average"
              icon="📊"
              color="purple"
              trend="neutral"
            />
          </div>
        </div>
      )}

      {/* Quick Actions */}
      <div>
        <h2 className="text-xl font-semibold text-white mb-4">Quick Actions</h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Link
            to="/simulator"
            className="group bg-slate-800 hover:bg-indigo-600/20 border border-slate-700/50 hover:border-indigo-500/30 rounded-xl p-6 transition-all duration-200 text-center"
          >
            <span className="text-3xl block mb-3">🚀</span>
            <h3 className="text-white font-semibold mb-1 group-hover:text-indigo-300 transition-colors">
              Run New Simulation
            </h3>
            <p className="text-slate-400 text-sm">Configure and run a booking simulation</p>
          </Link>
          <Link
            to="/dataset"
            className="group bg-slate-800 hover:bg-emerald-600/20 border border-slate-700/50 hover:border-emerald-500/30 rounded-xl p-6 transition-all duration-200 text-center"
          >
            <span className="text-3xl block mb-3">📁</span>
            <h3 className="text-white font-semibold mb-1 group-hover:text-emerald-300 transition-colors">
              Explore Dataset
            </h3>
            <p className="text-slate-400 text-sm">Visualize and analyze booking data</p>
          </Link>
          <Link
            to="/compare"
            className="group bg-slate-800 hover:bg-purple-600/20 border border-slate-700/50 hover:border-purple-500/30 rounded-xl p-6 transition-all duration-200 text-center"
          >
            <span className="text-3xl block mb-3">⚖️</span>
            <h3 className="text-white font-semibold mb-1 group-hover:text-purple-300 transition-colors">
              Compare Strategies
            </h3>
            <p className="text-slate-400 text-sm">Benchmark strategies side by side</p>
          </Link>
        </div>
      </div>

      {/* Recent Simulations */}
      {history.length > 0 && (
        <div>
          <h2 className="text-xl font-semibold text-white mb-4">Recent Simulations</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {history.slice(0, 6).map((run) => (
              <Link
                key={run.runId || run._id}
                to={`/analysis/${run.runId || run._id}`}
                className="bg-slate-800 hover:bg-slate-750 border border-slate-700/50 hover:border-indigo-500/30 rounded-xl p-5 transition-all duration-200 group"
              >
                <div className="flex items-center justify-between mb-3">
                  <span className="bg-indigo-500/20 text-indigo-300 text-xs font-medium px-2.5 py-1 rounded-full">
                    {run.strategy || 'N/A'}
                  </span>
                  <span className="text-xs text-slate-500">
                    {run.timestamp
                      ? new Date(run.timestamp).toLocaleDateString()
                      : ''}
                  </span>
                </div>
                <div className="flex items-end justify-between">
                  <div>
                    <p className="text-sm text-slate-400">Success Rate</p>
                    <p
                      className={`text-xl font-bold ${
                        (run.successRate || 0) >= 80
                          ? 'text-green-400'
                          : (run.successRate || 0) >= 50
                          ? 'text-amber-400'
                          : 'text-red-400'
                      }`}
                    >
                      {(run.successRate || 0).toFixed(1)}%
                    </p>
                  </div>
                  <span className="text-slate-500 group-hover:text-indigo-400 transition-colors text-sm">
                    View →
                  </span>
                </div>
              </Link>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export default Dashboard;
