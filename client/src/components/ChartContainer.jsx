import React from 'react';
import { ResponsiveContainer } from 'recharts';

function ChartContainer({ title, description, children, height }) {
  return (
    <div className="bg-slate-800 rounded-xl shadow-lg border border-slate-700/50 p-5 transition-all duration-200">
      <div className="mb-4">
        <h3 className="text-lg font-semibold text-white">{title}</h3>
        {description && (
          <p className="text-sm text-slate-400 mt-1">{description}</p>
        )}
      </div>
      <div style={{ width: '100%', height: height || 320 }}>
        <ResponsiveContainer width="100%" height="100%">
          {children}
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export default ChartContainer;
