const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const db = require('./src/database');
const routes = require('./src/routes');

const app = express();
const PORT = process.env.PORT || 5001;
const HOST = process.env.HOST || '0.0.0.0';

app.use(cors());
app.use(express.json());

// Path to built React frontend
const clientDistPath = path.join(__dirname, '../client/dist');
const clientIndexHtml = path.join(clientDistPath, 'index.html');

// Serve static assets from built React client
if (fs.existsSync(clientDistPath)) {
  app.use(express.static(clientDistPath));
}

// Health check
app.get('/health', (req, res) => res.json({ status: 'ok', service: 'RailBook Server' }));

// Mount API routes
app.use('/', routes);

// SPA fallback: for any route not handled by API, serve React UI or welcome dashboard
app.use((req, res) => {
  if (req.method !== 'GET') {
    return res.status(404).json({ error: 'Endpoint not found' });
  }

  if (fs.existsSync(clientIndexHtml)) {
    return res.sendFile(clientIndexHtml);
  }
  
  res.send(`
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>RailBook Server</title>
      <style>
        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #0f172a; color: #f8fafc; margin: 0; padding: 40px; display: flex; justify-content: center; align-items: center; min-height: 80vh; }
        .card { background: #1e293b; max-width: 650px; width: 100%; padding: 36px; border-radius: 20px; border: 1px solid #334155; box-shadow: 0 20px 40px rgba(0,0,0,0.4); }
        h1 { color: #818cf8; margin-top: 0; display: flex; align-items: center; gap: 10px; font-size: 26px; }
        p { color: #94a3b8; line-height: 1.6; font-size: 14px; }
        .actions { margin: 25px 0; display: flex; gap: 12px; flex-wrap: wrap; }
        .btn { padding: 10px 18px; background: #6366f1; color: white; text-decoration: none; border-radius: 10px; font-weight: 600; font-size: 13px; transition: background 0.2s; }
        .btn:hover { background: #4f46e5; }
        .btn-sec { background: #334155; }
        .btn-sec:hover { background: #475569; }
        .endpoints { text-align: left; background: #0f172a; padding: 18px 24px; border-radius: 12px; border: 1px solid #334155; margin-top: 20px; }
        .endpoints h3 { margin-top: 0; font-size: 13px; text-transform: uppercase; letter-spacing: 0.05em; color: #64748b; }
        ul { list-style: none; padding: 0; margin: 0; }
        li { margin: 10px 0; font-size: 13px; color: #cbd5e1; display: flex; justify-content: space-between; }
        code { color: #38bdf8; font-family: ui-monospace, monospace; }
        .desc { color: #94a3b8; }
      </style>
    </head>
    <body>
      <div class="card">
        <h1><span>🚂</span> RailBook Backend API Server</h1>
        <p>The Express simulation server is running on <strong>port ${PORT}</strong>.</p>
        <p>Start the Vite frontend with <code>npm run dev:client</code> from the project root, then open the UI on port 3000.</p>
        
        <div class="actions">
          <a class="btn" href="http://localhost:3000" target="_blank">Open React UI (Port 3000)</a>
          <a class="btn btn-sec" href="/health">Health Check</a>
          <a class="btn btn-sec" href="/api/dataset/summary">Dataset Summary API</a>
        </div>

        <div class="endpoints">
          <h3>Available REST Endpoints</h3>
          <ul>
            <li><code>GET /health</code> <span class="desc">Server heartbeat</span></li>
            <li><code>GET /api/trace/overview</code> <span class="desc">Synthetic trace profile</span></li>
            <li><code>GET /api/dataset/routes</code> <span class="desc">Unique extracted routes</span></li>
            <li><code>POST /api/simulation/run</code> <span class="desc">Execute booking simulation</span></li>
            <li><code>GET /api/simulation/history</code> <span class="desc">Past simulation runs</span></li>
            <li><code>POST /api/simulation/compare</code> <span class="desc">Benchmark strategies</span></li>
          </ul>
        </div>
      </div>
    </body>
    </html>
  `);
});

// Initialize
async function start() {
  try {
    db.initializeDb();
    console.log('Database initialized');

    console.log('Synthetic trace data will be loaded on the first trace API request.');

    app.listen(PORT, HOST, () => {
      console.log(`RailBook server listening on ${HOST}:${PORT}`);
      if (fs.existsSync(clientIndexHtml)) {
        console.log(`Serving React UI at http://localhost:${PORT}/ (LAN devices: http://<this-PC-LAN-IP>:${PORT}/)`);
      } else {
        console.log(`React client build not found at ${clientDistPath}. In dev mode visit http://localhost:3000/ (LAN devices: http://<this-PC-LAN-IP>:3000/).`);
      }
    });
  } catch (err) {
    console.error('Failed to start server:', err);
    process.exit(1);
  }
}

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('Shutting down...');
  db.close();
  process.exit(0);
});

start();
