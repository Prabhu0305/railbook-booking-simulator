const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// --- Configuration ---
const NUM_ROWS = 2000;
const OUTPUT_PATH = path.join(__dirname, '..', 'data', 'railway_bookings.csv');

// --- Stations ---
const stations = [
  'London Kings Cross', 'Manchester Piccadilly', 'Edinburgh Waverley',
  'Birmingham New Street', 'Leeds', 'Bristol Temple Meads',
  'Liverpool Lime Street', 'Glasgow Central', 'York', 'Newcastle',
  'Cambridge', 'Oxford', 'Reading', 'Cardiff Central', 'Sheffield',
  'Nottingham', 'Brighton', 'Southampton', 'Bath Spa', 'Peterborough'
];

// Distance matrix (approximate miles between stations) - symmetric
const distanceMap = {
  'London Kings Cross': { 'Manchester Piccadilly': 200, 'Edinburgh Waverley': 393, 'Birmingham New Street': 120, 'Leeds': 195, 'Bristol Temple Meads': 118, 'Liverpool Lime Street': 210, 'Glasgow Central': 403, 'York': 188, 'Newcastle': 268, 'Cambridge': 58, 'Oxford': 63, 'Reading': 36, 'Cardiff Central': 148, 'Sheffield': 165, 'Nottingham': 124, 'Brighton': 53, 'Southampton': 79, 'Bath Spa': 107, 'Peterborough': 76 },
  'Manchester Piccadilly': { 'Edinburgh Waverley': 215, 'Birmingham New Street': 86, 'Leeds': 44, 'Bristol Temple Meads': 170, 'Liverpool Lime Street': 35, 'Glasgow Central': 215, 'York': 70, 'Newcastle': 130, 'Cambridge': 160, 'Oxford': 160, 'Reading': 180, 'Cardiff Central': 190, 'Sheffield': 40, 'Nottingham': 72, 'Brighton': 230, 'Southampton': 220, 'Bath Spa': 160, 'Peterborough': 130 },
  'Edinburgh Waverley': { 'Birmingham New Street': 290, 'Leeds': 210, 'Bristol Temple Meads': 380, 'Liverpool Lime Street': 220, 'Glasgow Central': 47, 'York': 200, 'Newcastle': 125, 'Cambridge': 335, 'Oxford': 370, 'Reading': 380, 'Cardiff Central': 400, 'Sheffield': 250, 'Nottingham': 280, 'Brighton': 420, 'Southampton': 410, 'Bath Spa': 370, 'Peterborough': 300 },
  'Birmingham New Street': { 'Leeds': 120, 'Bristol Temple Meads': 88, 'Liverpool Lime Street': 100, 'Glasgow Central': 300, 'York': 130, 'Newcastle': 200, 'Cambridge': 100, 'Oxford': 65, 'Reading': 90, 'Cardiff Central': 100, 'Sheffield': 80, 'Nottingham': 52, 'Brighton': 160, 'Southampton': 130, 'Bath Spa': 75, 'Peterborough': 90 },
  'Leeds': { 'Bristol Temple Meads': 210, 'Liverpool Lime Street': 75, 'Glasgow Central': 220, 'York': 25, 'Newcastle': 90, 'Cambridge': 155, 'Oxford': 180, 'Reading': 200, 'Cardiff Central': 230, 'Sheffield': 35, 'Nottingham': 72, 'Brighton': 240, 'Southampton': 240, 'Bath Spa': 200, 'Peterborough': 110 },
  'Bristol Temple Meads': { 'Liverpool Lime Street': 190, 'Glasgow Central': 380, 'York': 220, 'Newcastle': 280, 'Cambridge': 160, 'Oxford': 73, 'Reading': 60, 'Cardiff Central': 44, 'Sheffield': 170, 'Nottingham': 150, 'Brighton': 130, 'Southampton': 77, 'Bath Spa': 13, 'Peterborough': 160 },
  'Liverpool Lime Street': { 'Glasgow Central': 220, 'York': 100, 'Newcastle': 170, 'Cambridge': 190, 'Oxford': 190, 'Reading': 200, 'Cardiff Central': 180, 'Sheffield': 75, 'Nottingham': 110, 'Brighton': 250, 'Southampton': 240, 'Bath Spa': 180, 'Peterborough': 160 },
  'Glasgow Central': { 'York': 210, 'Newcastle': 150, 'Cambridge': 350, 'Oxford': 380, 'Reading': 390, 'Cardiff Central': 395, 'Sheffield': 260, 'Nottingham': 290, 'Brighton': 430, 'Southampton': 420, 'Bath Spa': 380, 'Peterborough': 320 },
  'York': { 'Newcastle': 80, 'Cambridge': 150, 'Oxford': 175, 'Reading': 190, 'Cardiff Central': 230, 'Sheffield': 55, 'Nottingham': 85, 'Brighton': 240, 'Southampton': 230, 'Bath Spa': 200, 'Peterborough': 90 },
  'Newcastle': { 'Cambridge': 230, 'Oxford': 265, 'Reading': 275, 'Cardiff Central': 310, 'Sheffield': 130, 'Nottingham': 160, 'Brighton': 310, 'Southampton': 300, 'Bath Spa': 275, 'Peterborough': 180 },
  'Cambridge': { 'Oxford': 90, 'Reading': 85, 'Cardiff Central': 180, 'Sheffield': 140, 'Nottingham': 95, 'Brighton': 100, 'Southampton': 120, 'Bath Spa': 140, 'Peterborough': 38 },
  'Oxford': { 'Reading': 27, 'Cardiff Central': 110, 'Sheffield': 155, 'Nottingham': 115, 'Brighton': 100, 'Southampton': 65, 'Bath Spa': 55, 'Peterborough': 110 },
  'Reading': { 'Cardiff Central': 110, 'Sheffield': 170, 'Nottingham': 140, 'Brighton': 65, 'Southampton': 50, 'Bath Spa': 48, 'Peterborough': 100 },
  'Cardiff Central': { 'Sheffield': 195, 'Nottingham': 180, 'Brighton': 180, 'Southampton': 110, 'Bath Spa': 40, 'Peterborough': 190 },
  'Sheffield': { 'Nottingham': 38, 'Brighton': 210, 'Southampton': 210, 'Bath Spa': 170, 'Peterborough': 90 },
  'Nottingham': { 'Brighton': 175, 'Southampton': 170, 'Bath Spa': 140, 'Peterborough': 60 },
  'Brighton': { 'Southampton': 60, 'Bath Spa': 120, 'Peterborough': 130 },
  'Southampton': { 'Bath Spa': 65, 'Peterborough': 150 },
  'Bath Spa': { 'Peterborough': 155 }
};

function getDistance(s1, s2) {
  if (s1 === s2) return 0;
  if (distanceMap[s1] && distanceMap[s1][s2] !== undefined) return distanceMap[s1][s2];
  if (distanceMap[s2] && distanceMap[s2][s1] !== undefined) return distanceMap[s2][s1];
  return 150; // fallback
}

// --- Helpers ---
function seededRandom(seed) {
  let s = seed;
  return function() {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}

const rng = seededRandom(42);

function rand() {
  return rng();
}

function randInt(min, max) {
  return Math.floor(rand() * (max - min + 1)) + min;
}

function pick(arr) {
  return arr[Math.floor(rand() * arr.length)];
}

function weightedPick(options) {
  // options: [{value, weight}, ...]
  const total = options.reduce((s, o) => s + o.weight, 0);
  let r = rand() * total;
  for (const o of options) {
    r -= o.weight;
    if (r <= 0) return o.value;
  }
  return options[options.length - 1].value;
}

function formatDate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatTime(hours, minutes) {
  return String(hours).padStart(2, '0') + ':' + String(minutes).padStart(2, '0');
}

function generateTransactionId(index) {
  const hash = crypto.createHash('md5').update(`txn-${index}-salt`).digest('hex');
  return 'T' + hash.substring(0, 9).toUpperCase();
}

// --- Date range: 2024-01-01 to 2024-08-31 ---
const startDate = new Date(2024, 0, 1);
const endDate = new Date(2024, 7, 31);
const totalDays = Math.floor((endDate - startDate) / (1000 * 60 * 60 * 24)) + 1; // 244 days

// --- Generate rows ---
const rows = [];

const purchaseTypeOptions = [
  { value: 'Online', weight: 70 },
  { value: 'Station', weight: 30 }
];

const paymentMethodOptions = [
  { value: 'Credit Card', weight: 40 },
  { value: 'Debit Card', weight: 35 },
  { value: 'Contactless', weight: 25 }
];

const railcardOptions = [
  { value: 'None', weight: 60 },
  { value: 'Adult', weight: 10 },
  { value: 'Senior', weight: 10 },
  { value: 'Disabled', weight: 5 },
  { value: '16-25', weight: 15 }
];

const ticketClassOptions = [
  { value: 'Standard', weight: 80 },
  { value: 'First Class', weight: 20 }
];

const ticketTypeOptions = [
  { value: 'Advance', weight: 35 },
  { value: 'Off-Peak', weight: 30 },
  { value: 'Anytime', weight: 25 },
  { value: 'Season', weight: 10 }
];

const journeyStatusOptions = [
  { value: 'On Time', weight: 70 },
  { value: 'Delayed', weight: 20 },
  { value: 'Cancelled', weight: 10 }
];

const delayReasons = ['Signal Failure', 'Weather', 'Staff Shortage', 'Technical Issue', 'Overcrowding'];

// Generate time with peak hour bias
function generateHourMinute(peakBias) {
  // Peak hours: 07-09 and 17-19
  if (peakBias && rand() < 0.5) {
    // Peak hour
    const peakSlot = rand() < 0.5 ? randInt(7, 8) : randInt(17, 18);
    return { hour: peakSlot, minute: randInt(0, 59) };
  }
  return { hour: randInt(5, 23), minute: randInt(0, 59) };
}

function computePrice(distance, ticketClass, ticketType) {
  // Base price from distance
  let base;
  if (distance <= 50) {
    base = 8 + (distance / 50) * 25; // £8 - £33
  } else if (distance <= 150) {
    base = 25 + ((distance - 50) / 100) * 45; // £25 - £70
  } else {
    base = 50 + ((distance - 150) / 250) * 100; // £50 - £150
  }

  // Add some randomness
  base *= (0.85 + rand() * 0.3);

  // Ticket type multiplier
  switch (ticketType) {
    case 'Advance': base *= 0.6; break;
    case 'Off-Peak': base *= 0.85; break;
    case 'Anytime': base *= 1.2; break;
    case 'Season': base *= 10; break; // monthly pass
  }

  // First class
  if (ticketClass === 'First Class') {
    base *= 1.6;
  }

  // Clamp
  if (ticketType === 'Season') {
    base = Math.max(80, Math.min(2500, base));
  } else {
    base = Math.max(5, Math.min(250, base));
  }

  return Math.round(base * 100) / 100;
}

for (let i = 0; i < NUM_ROWS; i++) {
  const transactionId = generateTransactionId(i);

  // Random date of purchase
  const purchaseDayOffset = randInt(0, totalDays - 1);
  const purchaseDate = new Date(startDate);
  purchaseDate.setDate(purchaseDate.getDate() + purchaseDayOffset);
  const dateOfPurchase = formatDate(purchaseDate);

  // Time of purchase
  const purchaseTime = generateHourMinute(true);
  const timeOfPurchase = formatTime(purchaseTime.hour, purchaseTime.minute);

  const purchaseType = weightedPick(purchaseTypeOptions);
  const paymentMethod = weightedPick(paymentMethodOptions);
  const railcard = weightedPick(railcardOptions);
  const ticketClass = weightedPick(ticketClassOptions);
  const ticketType = weightedPick(ticketTypeOptions);

  // Stations (departure != arrival)
  let departure = pick(stations);
  let arrival = pick(stations);
  while (arrival === departure) {
    arrival = pick(stations);
  }

  const distance = getDistance(departure, arrival);

  const price = computePrice(distance, ticketClass, ticketType);

  // Date of journey (same day or up to 60 days after purchase)
  const journeyOffset = ticketType === 'Advance' ? randInt(1, 60) :
                         ticketType === 'Season' ? 0 :
                         randInt(0, 14);
  const journeyDate = new Date(purchaseDate);
  journeyDate.setDate(journeyDate.getDate() + journeyOffset);
  const dateOfJourney = formatDate(journeyDate);

  // Departure time with peak bias
  const depTime = generateHourMinute(true);
  const departureTime = formatTime(depTime.hour, depTime.minute);

  // Estimated journey duration in minutes based on distance (avg 60mph rail)
  const durationMinutes = Math.round((distance / 65) * 60) + randInt(-10, 20);
  const arrHour = depTime.hour + Math.floor((depTime.minute + durationMinutes) / 60);
  const arrMinute = (depTime.minute + durationMinutes) % 60;
  const arrivalHour = Math.min(arrHour % 24, 23);
  const arrivalMinute = Math.abs(arrMinute) % 60;
  const arrivalTime = formatTime(arrivalHour, arrivalMinute);

  // Journey status
  const journeyStatus = weightedPick(journeyStatusOptions);

  // Actual arrival time
  let actualArrivalTime = arrivalTime;
  let reasonForDelay = '';

  if (journeyStatus === 'Delayed') {
    const delayMinutes = randInt(5, 120);
    const actualMin = arrivalMinute + delayMinutes;
    const actualHr = (arrivalHour + Math.floor(actualMin / 60)) % 24;
    actualArrivalTime = formatTime(actualHr, actualMin % 60);
    reasonForDelay = pick(delayReasons);
  } else if (journeyStatus === 'Cancelled') {
    actualArrivalTime = '';
    reasonForDelay = pick(delayReasons);
  }

  // Refund request
  let refundRequest;
  if (journeyStatus === 'On Time') {
    refundRequest = rand() < 0.05 ? 'Yes' : 'No';
  } else if (journeyStatus === 'Delayed') {
    refundRequest = rand() < 0.4 ? 'Yes' : 'No';
  } else {
    // Cancelled
    refundRequest = rand() < 0.8 ? 'Yes' : 'No';
  }

  rows.push([
    transactionId,
    dateOfPurchase,
    timeOfPurchase,
    purchaseType,
    paymentMethod,
    railcard,
    ticketClass,
    ticketType,
    price.toFixed(2),
    departure,
    arrival,
    dateOfJourney,
    departureTime,
    arrivalTime,
    actualArrivalTime,
    journeyStatus,
    reasonForDelay,
    refundRequest
  ]);
}

// --- Write CSV ---
const header = 'Transaction_ID,Date_of_Purchase,Time_of_Purchase,Purchase_Type,Payment_Method,Railcard,Ticket_Class,Ticket_Type,Price,Departure_Station,Arrival_Station,Date_of_Journey,Departure_Time,Arrival_Time,Actual_Arrival_Time,Journey_Status,Reason_for_Delay,Refund_Request';

const csvLines = [header];
for (const row of rows) {
  csvLines.push(row.join(','));
}

const outputDir = path.dirname(OUTPUT_PATH);
if (!fs.existsSync(outputDir)) {
  fs.mkdirSync(outputDir, { recursive: true });
}

fs.writeFileSync(OUTPUT_PATH, csvLines.join('\n') + '\n', 'utf-8');
console.log(`Generated ${NUM_ROWS} rows to ${OUTPUT_PATH}`);
