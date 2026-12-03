import React from 'react';

function MetricCard({ title, value, subtitle, icon, trend, color }) {
  const trendColors = {
    up: 'text-green-400',
    down: 'text-red-400',
    neutral: 'text-slate-400',
  };

  const trendIcons = {
    up: '↑',
    down: '↓',
    neutral: '→',
  };

  const borderColors = {
    indigo: 'border-indigo-500/30',
    green: 'border-green-500/30',
    amber: 'border-amber-500/30',
    red: 'border-red-500/30',
    blue: 'border-blue-500/30',
    purple: 'border-purple-500/30',
  };

  const accentBg = {
    indigo: 'bg-indigo-500/10',
    green: 'bg-green-500/10',
    amber: 'bg-amber-500/10',
    red: 'bg-red-500/10',
    blue: 'bg-blue-500/10',
    purple: 'bg-purple-500/10',
  };

  const resolvedColor = color || 'indigo';

  return (
    <div
      className={`bg-slate-800 rounded-xl shadow-lg border ${
        borderColors[resolvedColor] || borderColors.indigo
      } p-5 transition-all duration-200 hover:shadow-xl hover:bg-slate-750 hover:scale-[1.02]`}
    >
      <div className="flex items-start justify-between mb-3">
        <div
          className={`w-10 h-10 rounded-lg ${
            accentBg[resolvedColor] || accentBg.indigo
          } flex items-center justify-center text-xl`}
        >
          {icon || '📊'}
        </div>
        {trend && (
          <span
            className={`text-sm font-medium ${trendColors[trend] || trendColors.neutral}`}
          >
            {trendIcons[trend] || ''}
          </span>
        )}
      </div>
      <p className="text-sm text-slate-400 mb-1">{title}</p>
      <p className="text-2xl font-bold text-white tracking-tight">{value}</p>
      {subtitle && (
        <p className="text-xs text-slate-500 mt-1">{subtitle}</p>
      )}
    </div>
  );
}

export default MetricCard;
