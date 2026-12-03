const Database = require('better-sqlite3');
const csv = require('csv-parser');
const fs = require('fs');
const path = require('path');

const DB_PATH = path.join(__dirname, '..', 'data', 'booking_simulator.db');

let db = null;

function getDb() {
  if (!db) {
    const dataDir = path.dirname(DB_PATH);
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    db = new Database(DB_PATH);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
  }
  return db;
}

function initializeDb() {
  const database = getDb();

  database.exec(`
    CREATE TABLE IF NOT EXISTS trains (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      train_id TEXT UNIQUE NOT NULL,
      departure_station TEXT NOT NULL,
      arrival_station TEXT NOT NULL,
      departure_time TEXT NOT NULL,
      arrival_time TEXT NOT NULL,
      total_seats_standard INTEGER DEFAULT 200,
      total_seats_first INTEGER DEFAULT 50,
      available_seats_standard INTEGER DEFAULT 200,
      available_seats_first INTEGER DEFAULT 50,
      base_price_standard REAL NOT NULL,
      base_price_first REAL NOT NULL,
      date TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bookings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      booking_id TEXT UNIQUE NOT NULL,
      user_id TEXT NOT NULL,
      train_id TEXT NOT NULL,
      seat_class TEXT NOT NULL,
      ticket_type TEXT NOT NULL,
      price REAL NOT NULL,
      payment_method TEXT NOT NULL,
      payment_status TEXT NOT NULL,
      booking_status TEXT NOT NULL,
      queue_position INTEGER,
      queue_wait_time REAL,
      created_at TEXT NOT NULL,
      processed_at TEXT,
      FOREIGN KEY (train_id) REFERENCES trains(train_id)
    );

    CREATE TABLE IF NOT EXISTS simulation_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id TEXT UNIQUE NOT NULL,
      strategy TEXT NOT NULL,
      demand_pattern TEXT NOT NULL,
      duration INTEGER DEFAULT 30,
      request_rate INTEGER DEFAULT 20,
      status TEXT DEFAULT 'pending',
      total_requests INTEGER DEFAULT 0,
      successful_bookings INTEGER DEFAULT 0,
      failed_bookings INTEGER DEFAULT 0,
      avg_wait_time REAL DEFAULT 0,
      avg_queue_length REAL DEFAULT 0,
      payment_success_rate REAL DEFAULT 0,
      results TEXT,
      started_at TEXT NOT NULL,
      completed_at TEXT,
      config TEXT
    );

    CREATE TABLE IF NOT EXISTS trace_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      timestamp TEXT NOT NULL,
      user_id TEXT,
      train_id TEXT,
      details TEXT,
      queue_length INTEGER,
      wait_time REAL,
      data TEXT,
      FOREIGN KEY (run_id) REFERENCES simulation_runs(run_id)
    );
  `);

  // Auto-migration for existing databases
  try {
    const simCols = database.prepare('PRAGMA table_info(simulation_runs)').all().map(c => c.name);
    if (!simCols.includes('duration')) database.prepare('ALTER TABLE simulation_runs ADD COLUMN duration INTEGER DEFAULT 30').run();
    if (!simCols.includes('request_rate')) database.prepare('ALTER TABLE simulation_runs ADD COLUMN request_rate INTEGER DEFAULT 20').run();
    if (!simCols.includes('status')) database.prepare('ALTER TABLE simulation_runs ADD COLUMN status TEXT DEFAULT "pending"').run();
    if (!simCols.includes('results')) database.prepare('ALTER TABLE simulation_runs ADD COLUMN results TEXT').run();

    const traceCols = database.prepare('PRAGMA table_info(trace_events)').all().map(c => c.name);
    if (!traceCols.includes('data')) database.prepare('ALTER TABLE trace_events ADD COLUMN data TEXT').run();
  } catch (migErr) {
    console.warn('Migration warning:', migErr.message);
  }

  return database;
}

function close() {
  if (db) {
    try {
      db.close();
    } catch (err) {
      console.error('Error closing database:', err.message);
    }
    db = null;
  }
}

function loadCsvData(csvFilePath) {
  return new Promise((resolve, reject) => {
    const resolvedPath = path.resolve(csvFilePath);
    if (!fs.existsSync(resolvedPath)) {
      return reject(new Error(`CSV file not found: ${resolvedPath}`));
    }

    const database = getDb();
    const routeMap = new Map();

    const stream = fs.createReadStream(resolvedPath).pipe(csv());

    stream.on('data', (rawRow) => {
      // Normalize row keys (lowercase, remove spaces and underscores)
      const row = {};
      for (const k of Object.keys(rawRow)) {
        row[k.toLowerCase().replace(/[\s_]/g, '')] = rawRow[k];
      }

      const departureStation = (row['departurestation'] || '').trim();
      const arrivalStation = (row['arrivalstation'] || '').trim();
      const departureTime = (row['departuretime'] || '').trim();
      const arrivalTime = (row['arrivaltime'] || '').trim();
      const date = (row['dateofjourney'] || row['date'] || '').trim();
      const price = parseFloat(row['ticketprice'] || row['price'] || 0);

      if (!departureStation || !arrivalStation || !departureTime) {
        return;
      }

      const key = `${departureStation}|${arrivalStation}|${departureTime}|${date}`;

      if (!routeMap.has(key)) {
        routeMap.set(key, {
          departureStation,
          arrivalStation,
          departureTime,
          arrivalTime,
          date,
          prices: [],
        });
      }

      if (!isNaN(price) && price > 0) {
        routeMap.get(key).prices.push(price);
      }
    });

    stream.on('error', (err) => {
      reject(new Error(`Error reading CSV file: ${err.message}`));
    });

    stream.on('end', () => {
      try {
        const insertStmt = database.prepare(`
          INSERT OR IGNORE INTO trains
            (train_id, departure_station, arrival_station, departure_time, arrival_time,
             total_seats_standard, total_seats_first, available_seats_standard, available_seats_first,
             base_price_standard, base_price_first, date)
          VALUES
            (@train_id, @departure_station, @arrival_station, @departure_time, @arrival_time,
             200, 50, 200, 50,
             @base_price_standard, @base_price_first, @date)
        `);

        const insertMany = database.transaction((routes) => {
          let count = 0;
          for (const route of routes) {
            const avgPrice = route.prices.length > 0
              ? route.prices.reduce((sum, p) => sum + p, 0) / route.prices.length
              : 50;

            const basePriceStandard = Math.round(avgPrice * 100) / 100;
            const basePriceFirst = Math.round(avgPrice * 1.6 * 100) / 100;

            const trainId = `TRN-${route.departureStation.substring(0, 3).toUpperCase()}-${route.arrivalStation.substring(0, 3).toUpperCase()}-${count + 1}`;

            insertStmt.run({
              train_id: trainId,
              departure_station: route.departureStation,
              arrival_station: route.arrivalStation,
              departure_time: route.departureTime,
              arrival_time: route.arrivalTime || '',
              base_price_standard: basePriceStandard,
              base_price_first: basePriceFirst,
              date: route.date || new Date().toISOString().split('T')[0],
            });
            count++;
          }
          return count;
        });

        const routes = Array.from(routeMap.values());
        const insertedCount = insertMany(routes);

        console.log(`Loaded ${insertedCount} unique train routes from CSV`);
        resolve({
          totalRows: routes.length,
          insertedTrains: insertedCount,
        });
      } catch (err) {
        reject(new Error(`Error inserting CSV data into database: ${err.message}`));
      }
    });
  });
}

function getDatasetSummary() {
  const database = getDb();

  try {
    const totalTrains = database.prepare('SELECT COUNT(*) AS count FROM trains').get().count;
    const routes = database.prepare('SELECT COUNT(DISTINCT departure_station || "-" || arrival_station) AS count FROM trains').get().count;
    const stations = database.prepare(`
      SELECT COUNT(DISTINCT station) AS count FROM (
        SELECT departure_station AS station FROM trains
        UNION
        SELECT arrival_station AS station FROM trains
      )
    `).get().count;
    const priceStats = database.prepare(`
      SELECT
        MIN(base_price_standard) AS min_price,
        MAX(base_price_standard) AS max_price,
        AVG(base_price_standard) AS avg_price
      FROM trains
    `).get();
    const dateRange = database.prepare(`
      SELECT MIN(date) AS earliest, MAX(date) AS latest FROM trains
    `).get();

    return {
      totalTrains,
      uniqueRoutes: routes,
      uniqueStations: stations,
      priceRange: {
        min: priceStats.min_price || 0,
        max: priceStats.max_price || 0,
        avg: Math.round((priceStats.avg_price || 0) * 100) / 100,
      },
      dateRange: {
        earliest: dateRange.earliest || 'N/A',
        latest: dateRange.latest || 'N/A',
      },
    };
  } catch (err) {
    console.error('Error getting dataset summary:', err.message);
    return {
      totalTrains: 0,
      uniqueRoutes: 0,
      uniqueStations: 0,
      priceRange: { min: 0, max: 0, avg: 0 },
      dateRange: { earliest: 'N/A', latest: 'N/A' },
    };
  }
}

function getTrainsByRoute(departure, arrival) {
  const database = getDb();
  try {
    return database.prepare(`
      SELECT * FROM trains
      WHERE departure_station = ? AND arrival_station = ?
      ORDER BY departure_time
    `).all(departure, arrival);
  } catch (err) {
    console.error('Error querying trains by route:', err.message);
    return [];
  }
}

function getAllRoutes() {
  const database = getDb();
  try {
    return database.prepare(`
      SELECT departure_station, arrival_station, COUNT(*) AS train_count
      FROM trains
      GROUP BY departure_station, arrival_station
      ORDER BY train_count DESC
    `).all();
  } catch (err) {
    console.error('Error querying routes:', err.message);
    return [];
  }
}

function insertSimulationRun(runData) {
  const database = getDb();
  try {
    const stmt = database.prepare(`
      INSERT INTO simulation_runs
        (run_id, strategy, demand_pattern, total_requests, successful_bookings,
         failed_bookings, avg_wait_time, avg_queue_length, payment_success_rate,
         started_at, completed_at, config)
      VALUES
        (@run_id, @strategy, @demand_pattern, @total_requests, @successful_bookings,
         @failed_bookings, @avg_wait_time, @avg_queue_length, @payment_success_rate,
         @started_at, @completed_at, @config)
    `);

    return stmt.run({
      run_id: runData.run_id || runData.runId,
      strategy: runData.strategy,
      demand_pattern: runData.demand_pattern || runData.demandPattern || 'normal',
      total_requests: runData.total_requests || runData.totalRequests || 0,
      successful_bookings: runData.successful_bookings || runData.successfulBookings || 0,
      failed_bookings: runData.failed_bookings || runData.failedBookings || 0,
      avg_wait_time: runData.avg_wait_time || runData.avgWaitTime || 0,
      avg_queue_length: runData.avg_queue_length || runData.avgQueueLength || 0,
      payment_success_rate: runData.payment_success_rate || runData.paymentSuccessRate || 0,
      started_at: runData.started_at || runData.startedAt || new Date().toISOString(),
      completed_at: runData.completed_at || runData.completedAt || null,
      config: typeof runData.config === 'string' ? runData.config : JSON.stringify(runData.config || {}),
    });
  } catch (err) {
    console.error('Error inserting simulation run:', err.message);
    throw err;
  }
}

function updateSimulationRun(runId, updates) {
  const database = getDb();
  try {
    const fields = [];
    const values = {};

    const allowedFields = [
      'strategy', 'demand_pattern', 'duration', 'request_rate', 'status', 'results',
      'total_requests', 'successful_bookings', 'failed_bookings', 'avg_wait_time',
      'avg_queue_length', 'payment_success_rate', 'completed_at', 'config',
    ];

    for (const field of allowedFields) {
      const camelCase = field.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
      const value = updates[field] !== undefined ? updates[field] : updates[camelCase];
      if (value !== undefined) {
        fields.push(`${field} = @${field}`);
        values[field] = field === 'config' && typeof value !== 'string' ? JSON.stringify(value) : value;
      }
    }

    if (fields.length === 0) {
      return { changes: 0 };
    }

    values.run_id = runId;
    const stmt = database.prepare(`UPDATE simulation_runs SET ${fields.join(', ')} WHERE run_id = @run_id`);
    return stmt.run(values);
  } catch (err) {
    console.error('Error updating simulation run:', err.message);
    throw err;
  }
}

function getSimulationRun(runId) {
  const database = getDb();
  try {
    return database.prepare('SELECT * FROM simulation_runs WHERE run_id = ?').get(runId) || null;
  } catch (err) {
    console.error('Error getting simulation run:', err.message);
    return null;
  }
}

function getSimulationHistory() {
  const database = getDb();
  try {
    return database.prepare('SELECT * FROM simulation_runs ORDER BY started_at DESC').all();
  } catch (err) {
    console.error('Error getting simulation history:', err.message);
    return [];
  }
}

function insertTraceEvents(runId, events) {
  const database = getDb();
  try {
    const stmt = database.prepare(`
      INSERT INTO trace_events
        (run_id, event_type, timestamp, user_id, train_id, details, queue_length, wait_time)
      VALUES
        (@run_id, @event_type, @timestamp, @user_id, @train_id, @details, @queue_length, @wait_time)
    `);

    const insertMany = database.transaction((evts) => {
      let count = 0;
      for (const evt of evts) {
        stmt.run({
          run_id: runId,
          event_type: evt.event_type || evt.eventType || 'unknown',
          timestamp: evt.timestamp || new Date().toISOString(),
          user_id: evt.user_id || evt.userId || null,
          train_id: evt.train_id || evt.trainId || null,
          details: typeof evt.details === 'string' ? evt.details : JSON.stringify(evt.details || null),
          queue_length: evt.queue_length || evt.queueLength || null,
          wait_time: evt.wait_time || evt.waitTime || null,
        });
        count++;
      }
      return count;
    });

    return insertMany(events);
  } catch (err) {
    console.error('Error inserting trace events:', err.message);
    throw err;
  }
}

function getTraceEvents(runId) {
  const database = getDb();
  try {
    return database.prepare('SELECT * FROM trace_events WHERE run_id = ? ORDER BY timestamp ASC').all(runId);
  } catch (err) {
    console.error('Error getting trace events:', err.message);
    return [];
  }
}

function resetTrainAvailability() {
  const database = getDb();
  try {
    const result = database.prepare(`
      UPDATE trains
      SET available_seats_standard = total_seats_standard,
          available_seats_first = total_seats_first
    `).run();
    console.log(`Reset seat availability for ${result.changes} trains`);
    return result;
  } catch (err) {
    console.error('Error resetting train availability:', err.message);
    throw err;
  }
}

module.exports = {
  getDb,
  initializeDb,
  close,
  loadCsvData,
  getDatasetSummary,
  getTrainsByRoute,
  getAllRoutes,
  insertSimulationRun,
  updateSimulationRun,
  getSimulationRun,
  getSimulationHistory,
  insertTraceEvents,
  getTraceEvents,
  resetTrainAvailability,
};
