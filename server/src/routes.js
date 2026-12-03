const express = require('express');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
const csv = require('csv-parser');
const db = require('./database');
const { SimulationEngine } = require('./simulationEngine');
const { analyzeTrace, compareStrategies, analyzeOriginalDataset } = require('./traceAnalyzer');
const traceDataset = require('./traceDataset');
const hotelDataset = require('./hotelDataset');

const router = express.Router();

// In-memory store for active/completed simulations
const activeSimulations = new Map();

// ---------------------------------------------------------------------------
// Helper: parse a CSV file into an array of row objects
// ---------------------------------------------------------------------------
function parseCsvFile(filePath) {
  return new Promise((resolve, reject) => {
    const rows = [];
    fs.createReadStream(filePath)
      .on('error', (err) => reject(err))
      .pipe(csv())
      .on('data', (row) => rows.push(row))
      .on('error', (err) => reject(err))
      .on('end', () => resolve(rows));
  });
}

const csvFilePath = path.join(__dirname, '..', 'data', 'railway_bookings.csv');
const england2HrCsvPath = path.join(__dirname, '..', 'data', 'england_2hr_peak_bookings.csv');

// ---------------------------------------------------------------------------
// Synthetic IRCTC-style trace replay (source files live in the project data/)
// ---------------------------------------------------------------------------
router.get('/api/trace/options', async (req, res) => {
  try {
    const options = await traceDataset.getTraceOptions({ train: req.query.train, seatClass: req.query.seatClass });
    res.json(options);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/api/trace/overview', async (_req, res) => {
  try {
    res.json(await traceDataset.getTraceOverview());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/trace/compare', async (req, res) => {
  try {
    const result = await traceDataset.compareTraceWindow(req.body || {});
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// REAL hotel booking replay (Antonio, Almeida & Nunes 2019; data/hotel/)
// ---------------------------------------------------------------------------
router.get('/api/hotel/options', async (_req, res) => {
  try {
    res.json(await hotelDataset.getHotelOptions());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/api/hotel/overview', async (_req, res) => {
  try {
    res.json(await hotelDataset.getHotelOverview());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/hotel/compare', async (req, res) => {
  try {
    res.json(await hotelDataset.compareHotel(req.body || {}));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

function getActiveCsvPath(req) {
  const is2Hr = (req.query && (req.query.dataset === '2hr' || req.query.source === '2hr')) ||
                (req.body && (req.body.dataset === '2hr' || req.body.source === '2hr'));
  if (is2Hr && fs.existsSync(england2HrCsvPath)) {
    return england2HrCsvPath;
  }
  return csvFilePath;
}

// ===========================================================================
//  DATASET ROUTES
// ===========================================================================

// GET /api/dataset/summary
router.get('/api/dataset/summary', async (req, res) => {
  try {
    const activeCsv = getActiveCsvPath(req);
    const is2Hr = activeCsv === england2HrCsvPath;

    let summary = {};

    // Try database summary first
    try {
      summary = db.getDatasetSummary();
    } catch (_dbErr) {
      summary = {};
    }

    // Run original-dataset analysis from active CSV if available
    if (fs.existsSync(activeCsv)) {
      const rows = await parseCsvFile(activeCsv);
      const datasetAnalysis = analyzeOriginalDataset(rows);
      summary.datasetAnalysis = datasetAnalysis;
      summary.totalRecords = rows.length;
      summary.currentDataset = is2Hr ? 'England 2-Hour Peak (07:00-09:00)' : 'UK Rail Network Macro';
      summary.is2HrPeak = is2Hr;
      summary.availableDatasets = [
        { id: '2hr', name: 'Complete England Trains 2-Hour Peak Window (07:00-09:00)', records: 3600, filename: 'england_2hr_peak_bookings.csv' },
        { id: 'macro', name: 'UK National Rail Macro Dataset (8 Months)', records: 2000, filename: 'railway_bookings.csv' }
      ];
    }

    res.json(summary);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/dataset/routes
router.get('/api/dataset/routes', (req, res) => {
  try {
    const dbInstance = db.getDb();
    const routes = dbInstance.prepare(`
      SELECT
        t.train_number,
        t.from_station,
        t.to_station,
        t.departure_time,
        t.arrival_time,
        t.ticket_type,
        t.ticket_class,
        COUNT(*) as booking_count
      FROM trains t
      GROUP BY t.train_number, t.from_station, t.to_station, t.departure_time, t.arrival_time, t.ticket_type, t.ticket_class
      ORDER BY booking_count DESC
    `).all();

    res.json({ routes, count: routes.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/dataset/time-analysis
router.get('/api/dataset/time-analysis', async (req, res) => {
  try {
    if (!fs.existsSync(csvFilePath)) {
      return res.status(404).json({ error: 'CSV dataset not found' });
    }

    const rows = await parseCsvFile(csvFilePath);

    // Hourly distribution
    const hourlyDistribution = {};
    for (let h = 0; h < 24; h++) {
      hourlyDistribution[h] = 0;
    }

    // Daily distribution (day of week)
    const dailyDistribution = {
      Sunday: 0,
      Monday: 0,
      Tuesday: 0,
      Wednesday: 0,
      Thursday: 0,
      Friday: 0,
      Saturday: 0
    };

    const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

    rows.forEach((row) => {
      // Try to extract hour from departure_time or booking_time fields
      const timeField = row.departure_time || row.Departure_Time || row.booking_time || row.Booking_Time || '';
      const dateField = row.date_of_journey || row.Date_of_Journey || row.booking_date || row.Booking_Date || '';

      // Parse hour
      const timeMatch = timeField.match(/(\d{1,2}):/);
      if (timeMatch) {
        const hour = parseInt(timeMatch[1], 10);
        if (hour >= 0 && hour < 24) {
          hourlyDistribution[hour]++;
        }
      }

      // Parse day of week
      if (dateField) {
        const parsed = new Date(dateField);
        if (!isNaN(parsed.getTime())) {
          const dayName = dayNames[parsed.getDay()];
          dailyDistribution[dayName]++;
        }
      }
    });

    res.json({
      totalRecords: rows.length,
      hourlyDistribution,
      dailyDistribution
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/dataset/price-distribution
router.get('/api/dataset/price-distribution', async (req, res) => {
  try {
    if (!fs.existsSync(csvFilePath)) {
      return res.status(404).json({ error: 'CSV dataset not found' });
    }

    const rows = await parseCsvFile(csvFilePath);

    const byTicketType = {};
    const byClass = {};

    rows.forEach((row) => {
      const price = parseFloat(row.ticket_price || row.Ticket_Price || row.price || row.Price || 0);
      const ticketType = row.ticket_type || row.Ticket_Type || row.type_of_ticket || 'Unknown';
      const ticketClass = row.ticket_class || row.Ticket_Class || row.class || row.Class || 'Unknown';

      if (isNaN(price)) return;

      // By ticket type
      if (!byTicketType[ticketType]) {
        byTicketType[ticketType] = { count: 0, total: 0, min: Infinity, max: -Infinity, prices: [] };
      }
      byTicketType[ticketType].count++;
      byTicketType[ticketType].total += price;
      byTicketType[ticketType].min = Math.min(byTicketType[ticketType].min, price);
      byTicketType[ticketType].max = Math.max(byTicketType[ticketType].max, price);
      byTicketType[ticketType].prices.push(price);

      // By class
      if (!byClass[ticketClass]) {
        byClass[ticketClass] = { count: 0, total: 0, min: Infinity, max: -Infinity, prices: [] };
      }
      byClass[ticketClass].count++;
      byClass[ticketClass].total += price;
      byClass[ticketClass].min = Math.min(byClass[ticketClass].min, price);
      byClass[ticketClass].max = Math.max(byClass[ticketClass].max, price);
      byClass[ticketClass].prices.push(price);
    });

    // Compute averages and medians, remove raw prices array
    const computeStats = (group) => {
      const result = {};
      for (const [key, data] of Object.entries(group)) {
        const sorted = data.prices.sort((a, b) => a - b);
        const median = sorted.length % 2 === 0
          ? (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2
          : sorted[Math.floor(sorted.length / 2)];

        result[key] = {
          count: data.count,
          total: Math.round(data.total * 100) / 100,
          average: Math.round((data.total / data.count) * 100) / 100,
          median: Math.round(median * 100) / 100,
          min: data.min === Infinity ? 0 : data.min,
          max: data.max === -Infinity ? 0 : data.max
        };
      }
      return result;
    };

    res.json({
      totalRecords: rows.length,
      byTicketType: computeStats(byTicketType),
      byClass: computeStats(byClass)
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/dataset/journey-status
router.get('/api/dataset/journey-status', async (req, res) => {
  try {
    if (!fs.existsSync(csvFilePath)) {
      return res.status(404).json({ error: 'CSV dataset not found' });
    }

    const rows = await parseCsvFile(csvFilePath);

    const statusBreakdown = {};

    rows.forEach((row) => {
      const status = row.journey_status || row.Journey_Status || row.status || row.Status || 'Unknown';
      if (!statusBreakdown[status]) {
        statusBreakdown[status] = 0;
      }
      statusBreakdown[status]++;
    });

    // Convert to array sorted by count desc
    const breakdown = Object.entries(statusBreakdown)
      .map(([status, count]) => ({ status, count, percentage: Math.round((count / rows.length) * 10000) / 100 }))
      .sort((a, b) => b.count - a.count);

    res.json({
      totalRecords: rows.length,
      breakdown
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/dataset/import
router.post('/api/dataset/import', async (req, res) => {
  try {
    const { source } = req.body || {};
    const is2Hr = source === '2hr' || source === 'england_2hr';
    const filename = is2Hr ? 'england_2hr_peak_bookings.csv' : 'railway_bookings.csv';
    const importPath = path.join(__dirname, '..', 'data', filename);

    if (!fs.existsSync(importPath)) {
      return res.status(404).json({ error: 'CSV file not found at ' + importPath });
    }

    // Reset trains table and load selected dataset
    db.getDb().prepare('DELETE FROM trains').run();
    const result = await db.loadCsvData(importPath);

    res.json({
      message: `Successfully loaded ${is2Hr ? 'England 2-Hour Peak (07:00-09:00)' : 'UK Rail Network Macro'} dataset`,
      dataset: filename,
      is2HrPeak: is2Hr,
      result
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ===========================================================================
//  SIMULATION ROUTES
// ===========================================================================

// POST /api/simulation/run
router.post('/api/simulation/run', (req, res) => {
  try {
    const { strategy, demandPattern, duration, requestRate, paymentConfig } = req.body;

    if (!strategy) {
      return res.status(400).json({ error: 'strategy is required' });
    }

    // Get trains from database
    const dbInstance = db.getDb();
    const trains = dbInstance.prepare('SELECT * FROM trains').all();

    if (!trains || trains.length === 0) {
      return res.status(400).json({ error: 'No trains in database. Import dataset first.' });
    }

    // Create simulation engine
    const config = {
      strategy: strategy,
      demandPattern: demandPattern || 'steady',
      duration: duration || 60,
      requestRate: requestRate || 10,
      paymentConfig: paymentConfig || {},
      trains: trains
    };

    const engine = new SimulationEngine(config, trains);
    const runId = uuidv4();

    // Insert simulation run record
    dbInstance.prepare(`
      INSERT INTO simulation_runs (run_id, strategy, demand_pattern, duration, request_rate, status, started_at, config)
      VALUES (?, ?, ?, ?, ?, 'running', datetime('now'), ?)
    `).run(runId, config.strategy, config.demandPattern, config.duration, config.requestRate, JSON.stringify(config));

    // Store in active simulations map
    activeSimulations.set(runId, { engine, status: 'running', results: null });

    // Run simulation asynchronously
    (async () => {
      try {
        const results = await engine.run();
        const traceEvents = engine.getTraceEvents ? engine.getTraceEvents() : (results.traceEvents || []);

        // Analyze the trace
        const analysis = analyzeTrace(traceEvents);

        // Store trace events in database
        const insertTrace = dbInstance.prepare(`
          INSERT INTO trace_events (run_id, timestamp, event_type, user_id, train_id, details, queue_length, wait_time, data)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);

        const insertMany = dbInstance.transaction((events) => {
          for (const event of events) {
            insertTrace.run(
              runId,
              event.timestamp || new Date().toISOString(),
              event.eventType || event.type || 'unknown',
              event.userId || null,
              event.trainId || null,
              typeof event.details === 'object' ? JSON.stringify(event.details) : (event.details || null),
              event.queueLength != null ? event.queueLength : null,
              event.waitTime != null ? event.waitTime : null,
              JSON.stringify(event)
            );
          }
        });

        if (traceEvents && traceEvents.length > 0) {
          insertMany(traceEvents);
        }

        // Update simulation run record
        dbInstance.prepare(`
          UPDATE simulation_runs
          SET status = 'completed',
              completed_at = datetime('now'),
              total_requests = ?,
              successful_bookings = ?,
              failed_bookings = ?,
              avg_wait_time = ?,
              avg_queue_length = ?,
              payment_success_rate = ?,
              results = ?
          WHERE run_id = ?
        `).run(
          analysis.summary?.totalRequests || 0,
          analysis.summary?.successfulBookings || 0,
          analysis.summary?.failedBookings || 0,
          analysis.summary?.avgWaitTime || 0,
          analysis.queueAnalysis?.avgQueueLength || 0,
          analysis.paymentAnalysis?.successRate || analysis.summary?.successRate || 0,
          JSON.stringify(analysis),
          runId
        );

        activeSimulations.set(runId, { engine, status: 'completed', results: analysis });
      } catch (runErr) {
        console.error(`Simulation ${runId} failed:`, runErr);

        dbInstance.prepare(`
          UPDATE simulation_runs
          SET status = 'failed', completed_at = datetime('now'), results = ?
          WHERE run_id = ?
        `).run(JSON.stringify({ error: runErr.message }), runId);

        activeSimulations.set(runId, { engine, status: 'failed', results: { error: runErr.message } });
      }
    })();

    // Respond immediately
    res.json({ runId, status: 'started' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/simulation/status/:runId
router.get('/api/simulation/status/:runId', (req, res) => {
  try {
    const { runId } = req.params;
    const dbInstance = db.getDb();

    const run = dbInstance.prepare('SELECT * FROM simulation_runs WHERE run_id = ?').get(runId);

    if (!run) {
      return res.status(404).json({ error: 'Simulation run not found' });
    }

    const active = activeSimulations.get(runId);
    const currentStatus = (active && active.status) ? active.status : run.status;

    res.json({
      runId: run.run_id,
      strategy: run.strategy,
      demandPattern: run.demand_pattern,
      duration: run.duration,
      requestRate: run.request_rate,
      status: currentStatus,
      startedAt: run.started_at,
      completedAt: run.completed_at
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/simulation/results/:runId
router.get('/api/simulation/results/:runId', (req, res) => {
  try {
    const { runId } = req.params;
    const dbInstance = db.getDb();

    const run = dbInstance.prepare('SELECT * FROM simulation_runs WHERE run_id = ?').get(runId);

    if (!run) {
      return res.status(404).json({ error: 'Simulation run not found' });
    }

    if (run.status === 'running') {
      return res.json({ runId, status: 'running', message: 'Simulation is still running' });
    }

    let analysis = null;
    if (run.results) {
      try {
        analysis = JSON.parse(run.results);
      } catch (_) {}
    }

    if (!analysis || !analysis.summary) {
      // Load trace events from DB
      const traceEvents = dbInstance.prepare(
        'SELECT * FROM trace_events WHERE run_id = ? ORDER BY timestamp ASC'
      ).all(runId);

      const parsedEvents = traceEvents.map((e) => {
        try {
          if (e.data) return JSON.parse(e.data);
        } catch (_) {}
        return e;
      });

      analysis = analyzeTrace(parsedEvents);
    }

    res.json({
      runId: run.run_id,
      strategy: run.strategy,
      demandPattern: run.demand_pattern,
      duration: run.duration,
      requestRate: run.request_rate,
      status: run.status,
      startedAt: run.started_at,
      completedAt: run.completed_at,
      analysis
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/simulation/history
router.get('/api/simulation/history', (req, res) => {
  try {
    const dbInstance = db.getDb();

    const runs = dbInstance.prepare(`
      SELECT run_id, strategy, demand_pattern, duration, request_rate, status,
             total_requests, successful_bookings, failed_bookings, avg_wait_time,
             payment_success_rate, started_at, completed_at
      FROM simulation_runs
      ORDER BY started_at DESC
    `).all();

    res.json({ runs, count: runs.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/simulation/compare
router.post('/api/simulation/compare', async (req, res) => {
  try {
    const { strategies, demandPattern, duration, requestRate, paymentConfig } = req.body;

    if (!strategies || !Array.isArray(strategies) || strategies.length === 0) {
      return res.status(400).json({ error: 'strategies array is required' });
    }

    const dbInstance = db.getDb();
    const trains = dbInstance.prepare('SELECT * FROM trains').all();

    if (!trains || trains.length === 0) {
      return res.status(400).json({ error: 'No trains in database. Import dataset first.' });
    }

    const strategyResults = {};

    // Run simulations sequentially for each strategy
    for (const strategy of strategies) {
      const config = {
        strategy,
        demandPattern: demandPattern || 'steady',
        duration: duration || 60,
        requestRate: requestRate || 10,
        paymentConfig: paymentConfig || {},
        trains: trains
      };

      const engine = new SimulationEngine(config, trains);
      const results = await engine.run();
      const traceEvents = engine.getTraceEvents ? engine.getTraceEvents() : (results.traceEvents || []);
      const analysis = analyzeTrace(traceEvents);

      strategyResults[strategy] = {
        analysis,
        traceEvents
      };
    }

    // Compare strategies
    const comparison = compareStrategies(strategyResults);

    res.json({
      strategies,
      demandPattern: demandPattern || 'steady',
      duration: duration || 60,
      requestRate: requestRate || 10,
      comparison,
      individualResults: Object.fromEntries(
        Object.entries(strategyResults).map(([key, val]) => [key, val.analysis])
      )
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ===========================================================================
//  TRACE ROUTES
// ===========================================================================

// GET /api/traces/:runId
router.get('/api/traces/:runId', (req, res) => {
  try {
    const { runId } = req.params;
    const dbInstance = db.getDb();

    const events = dbInstance.prepare(
      'SELECT * FROM trace_events WHERE run_id = ? ORDER BY timestamp ASC'
    ).all(runId);

    if (!events || events.length === 0) {
      return res.status(404).json({ error: 'No trace events found for this run' });
    }

    const parsedEvents = events.map((e) => ({
      id: e.id,
      runId: e.run_id,
      timestamp: e.timestamp,
      eventType: e.event_type,
      data: (() => {
        try { return JSON.parse(e.data); } catch (_) { return e.data; }
      })()
    }));

    res.json({ runId, events: parsedEvents, count: parsedEvents.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/traces/:runId/analysis
router.get('/api/traces/:runId/analysis', (req, res) => {
  try {
    const { runId } = req.params;
    const dbInstance = db.getDb();

    const events = dbInstance.prepare(
      'SELECT * FROM trace_events WHERE run_id = ? ORDER BY timestamp ASC'
    ).all(runId);

    if (!events || events.length === 0) {
      return res.status(404).json({ error: 'No trace events found for this run' });
    }

    const parsedEvents = events.map((e) => {
      try { return JSON.parse(e.data); } catch (_) { return e; }
    });

    const analysis = analyzeTrace(parsedEvents);

    res.json({ runId, analysis });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/traces/:runId/timeline
router.get('/api/traces/:runId/timeline', (req, res) => {
  try {
    const { runId } = req.params;
    const dbInstance = db.getDb();

    const events = dbInstance.prepare(
      'SELECT * FROM trace_events WHERE run_id = ? ORDER BY timestamp ASC LIMIT 500'
    ).all(runId);

    if (!events || events.length === 0) {
      return res.status(404).json({ error: 'No trace events found for this run' });
    }

    const timeline = events.map((e) => {
      let parsed = {};
      try {
        parsed = typeof e.data === 'string' ? JSON.parse(e.data) : (e.data || {});
      } catch (_) {}

      const user = e.user_id || parsed.userId || '-';
      const train = e.train_id || parsed.trainId || '-';
      const qLen = e.queue_length != null ? e.queue_length : (parsed.queueLength != null ? parsed.queueLength : 0);
      const wait = e.wait_time != null ? e.wait_time : (parsed.waitTime != null ? parsed.waitTime : 0);
      let detailsVal = e.details || parsed.details || '-';
      if (typeof detailsVal === 'object') {
        detailsVal = JSON.stringify(detailsVal);
      }

      return {
        id: e.id,
        timestamp: e.timestamp,
        eventType: e.event_type || parsed.eventType,
        userId: user,
        trainId: train,
        queueLength: qLen,
        waitTime: wait,
        details: detailsVal,
        data: parsed
      };
    });

    res.json({ runId, timeline, count: timeline.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/traces/:runId/queue
router.get('/api/traces/:runId/queue', (req, res) => {
  try {
    const { runId } = req.params;
    const dbInstance = db.getDb();

    const events = dbInstance.prepare(
      "SELECT * FROM trace_events WHERE run_id = ? AND event_type IN ('queue_length', 'queue_update', 'enqueue', 'dequeue', 'QUEUE_UPDATE', 'ENQUEUE', 'DEQUEUE') ORDER BY timestamp ASC"
    ).all(runId);

    // If no specific queue events, derive from all events
    let queueData;
    if (!events || events.length === 0) {
      const allEvents = dbInstance.prepare(
        'SELECT * FROM trace_events WHERE run_id = ? ORDER BY timestamp ASC'
      ).all(runId);

      if (!allEvents || allEvents.length === 0) {
        return res.status(404).json({ error: 'No trace events found for this run' });
      }

      // Derive queue length over time from all events
      let queueLength = 0;
      queueData = allEvents.map((e) => {
        const parsed = (() => {
          try { return JSON.parse(e.data); } catch (_) { return {}; }
        })();
        const eventType = (e.event_type || '').toLowerCase();

        if (eventType === 'enqueue' || eventType === 'request_received' || eventType === 'booking_request') {
          queueLength++;
        } else if (eventType === 'dequeue' || eventType === 'booking_confirmed' || eventType === 'booking_completed' || eventType === 'booking_failed') {
          queueLength = Math.max(0, queueLength - 1);
        }

        if (parsed.queueLength !== undefined) {
          queueLength = parsed.queueLength;
        }

        return {
          timestamp: e.timestamp,
          queueLength,
          eventType: e.event_type
        };
      });
    } else {
      queueData = events.map((e) => {
        const parsed = (() => {
          try { return JSON.parse(e.data); } catch (_) { return {}; }
        })();
        return {
          timestamp: e.timestamp,
          queueLength: parsed.queueLength !== undefined ? parsed.queueLength : (parsed.length || 0),
          eventType: e.event_type
        };
      });
    }

    res.json({ runId, queueData, count: queueData.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
