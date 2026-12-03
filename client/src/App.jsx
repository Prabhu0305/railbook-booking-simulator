import React, { Suspense, lazy, useState } from 'react';
import { BrowserRouter as Router, NavLink, Route, Routes } from 'react-router-dom';

const TraceReplay = lazy(() => import('./pages/TraceReplay'));
const TraceOverview = lazy(() => import('./pages/TraceOverview'));
const HotelSimulation = lazy(() => import('./pages/HotelSimulation'));
const HotelOverview = lazy(() => import('./pages/HotelOverview'));

const navItems = [
  { path: '/', label: 'Train simulation', icon: '◷', end: true },
  { path: '/dataset', label: 'Train dataset insights', icon: '▥', end: false },
  { path: '/hotel', label: 'Hotel simulation', icon: '▤', end: false },
  { path: '/hotel-data', label: 'Hotel dataset insights', icon: '▧', end: false },
];

function Sidebar({ open, onClose }) {
  return <>
    {open && <button className="rail-overlay" aria-label="Close navigation" onClick={onClose} />}
    <aside className={`rail-sidebar ${open ? 'sidebar-open' : ''}`}>
      <div className="rail-brand"><div className="rail-brand-icon">IR</div><div><strong>RailBook</strong><span>Trace Simulation Studio</span></div></div>
      <div className="rail-section-label">WORKSPACE</div>
      <nav className="rail-nav">{navItems.map((item) => <NavLink key={item.path} to={item.path} end={item.end} onClick={onClose} className={({ isActive }) => `rail-nav-link ${isActive ? 'active' : ''}`}><span className="rail-nav-icon">{item.icon}</span><span>{item.label}</span>{item.end && <i className="nav-live-dot" />}</NavLink>)}</nav>
      <div className="rail-sidebar-bottom"><div className="rail-source-card"><div className="source-card-top"><span className="source-pip" />DATA SOURCE</div><strong>Train: Tatkal-window trace</strong><small>Synthetic bookings · real trains</small><strong>Hotel: 2 real hotels</strong><small>Antonio et al. 2019 · real bookings</small></div><div className="rail-owner"><span className="rail-avatar">CS</span><div><strong>CSD · Semester 7</strong><small>Booking simulator project</small></div></div></div>
    </aside>
  </>;
}

function AppLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  return <div className="rail-app-shell"><Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} /><div className="rail-main-column"><header className="rail-mobile-header"><button aria-label="Open navigation" onClick={() => setSidebarOpen(true)}>☰</button><div className="rail-brand-icon">IR</div><strong>RailBook</strong><span className="mobile-status"><i /> DATA READY</span></header><main className="rail-page-main"><Suspense fallback={<div className="trace-loading"><span className="trace-loader" />Loading the workspace…</div>}><Routes><Route path="/" element={<TraceReplay />} /><Route path="/dataset" element={<TraceOverview />} /><Route path="/hotel" element={<HotelSimulation />} /><Route path="/hotel-data" element={<HotelOverview />} /><Route path="*" element={<TraceReplay />} /></Routes></Suspense></main><footer className="rail-app-footer"><span>RAILBOOK SIMULATION STUDIO</span><span>Reproducible workload · Explicit assumptions · Fair strategy comparison</span></footer></div></div>;
}

export default function App() {
  return <Router><AppLayout /></Router>;
}
