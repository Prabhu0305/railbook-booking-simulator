const fs = require('fs');
const path = require('path');

// --- Configuration ---
// 2-Hour Duration England Rail Peak Commuter Window
const NUM_ROWS = 3600; // Average 30 bookings per minute across England's mainlines
const OUTPUT_PATH = path.join(__dirname, '..', 'data', 'england_2hr_peak_bookings.csv');

// Complete England Rail Hubs & Stations
const englandStations = [
  'London Kings Cross', 'London Euston', 'London Paddington', 'London Waterloo',
  'London St Pancras', 'London Liverpool Street', 'London Victoria',
  'Manchester Piccadilly', 'Birmingham New Street', 'Leeds', 'Liverpool Lime Street',
  'Bristol Temple Meads', 'Newcastle', 'York', 'Sheffield', 'Nottingham',
  'Cambridge', 'Oxford', 'Reading', 'Brighton', 'Southampton Central',
  'Bath Spa', 'Peterborough', 'Leicester', 'Exeter St Davids'
];

// Major England Route Corridors with realistic travel minutes and base fares
const routeCorridors = [
  // West Coast Mainline
  { from: 'London Euston', to: 'Manchester Piccadilly', mins: 128, baseFare: 68.50 },
  { from: 'London Euston', to: 'Birmingham New Street', mins: 82, baseFare: 42.00 },
  { from: 'London Euston', to: 'Liverpool Lime Street', mins: 135, baseFare: 65.00 },
  
  // East Coast Mainline
  { from: 'London Kings Cross', to: 'Leeds', mins: 133, baseFare: 55.00 },
  { from: 'London Kings Cross', to: 'York', mins: 115, baseFare: 52.00 },
  { from: 'London Kings Cross', to: 'Newcastle', mins: 175, baseFare: 74.00 },
  { from: 'London Kings Cross', to: 'Peterborough', mins: 49, baseFare: 28.00 },
  { from: 'London Kings Cross', to: 'Cambridge', mins: 52, baseFare: 26.50 },

  // Great Western Mainline
  { from: 'London Paddington', to: 'Bristol Temple Meads', mins: 98, baseFare: 48.00 },
  { from: 'London Paddington', to: 'Bath Spa', mins: 80, baseFare: 44.00 },
  { from: 'London Paddington', to: 'Reading', mins: 26, baseFare: 19.50 },
  { from: 'London Paddington', to: 'Oxford', mins: 55, baseFare: 29.00 },
  { from: 'London Paddington', to: 'Exeter St Davids', mins: 130, baseFare: 62.00 },

  // South Western & Southern
  { from: 'London Waterloo', to: 'Southampton Central', mins: 75, baseFare: 36.00 },
  { from: 'London Victoria', to: 'Brighton', mins: 58, baseFare: 24.50 },

  // Midland Mainline
  { from: 'London St Pancras', to: 'Sheffield', mins: 122, baseFare: 54.00 },
  { from: 'London St Pancras', to: 'Nottingham', mins: 100, baseFare: 46.00 },
  { from: 'London St Pancras', to: 'Leicester', mins: 65, baseFare: 34.00 },

  // TransPennine & CrossCountry InterCity
  { from: 'Manchester Piccadilly', to: 'Leeds', mins: 52, baseFare: 16.50 },
  { from: 'Manchester Piccadilly', to: 'Liverpool Lime Street', mins: 38, baseFare: 12.00 },
  { from: 'Manchester Piccadilly', to: 'Sheffield', mins: 50, baseFare: 15.00 },
  { from: 'Birmingham New Street', to: 'Manchester Piccadilly', mins: 88, baseFare: 35.00 },
  { from: 'Birmingham New Street', to: 'Bristol Temple Meads', mins: 85, baseFare: 38.00 },
  { from: 'Leeds', to: 'York', mins: 24, baseFare: 11.50 },
  { from: 'Newcastle', to: 'York', mins: 58, baseFare: 24.00 }
];

// Seeded PRNG for reproducible research
function seededRandom(seed) {
  let s = seed;
  return function() {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}
const rand = seededRandom(20240702);

// Two-Hour Window definition: 07:00:00 to 09:00:00 AM (120 minutes)
const DATE_OF_JOURNEY = '2024-05-15'; // Standard midweek England commuter day
const START_HOUR = 7;
const START_MINUTE = 0;
const DURATION_MINUTES = 120; // 2 hours

function formatTime(totalMins) {
  const h = Math.floor(totalMins / 60) % 24;
  const m = Math.floor(totalMins % 60);
  const s = Math.floor(rand() * 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

const railcards = ['None', 'None', 'None', 'None', '16-25 Railcard', 'Senior Railcard', 'Two Together', 'Disabled Persons Railcard'];
const paymentMethods = ['Contactless', 'Debit Card', 'Credit Card', 'Apple Pay', 'Google Pay'];
const ticketClasses = ['Standard', 'Standard', 'Standard', 'Standard', 'First Class'];
const ticketTypes = ['Anytime Peak', 'Anytime Peak', 'Advance', 'Off-Peak Day Return', 'Season Commuter'];
const delayReasons = ['Signal Failure at Didcot', 'Overcrowding', 'Points Failure at Clapham', 'Speed Restriction', 'Track Circuit Defect'];

console.log(`Generating complete England 2-Hour Peak Trains Booking Dataset (${NUM_ROWS} transactions)...`);

const header = [
  'Transaction_ID',
  'Date_of_Purchase',
  'Time_of_Purchase',
  'Purchase_Type',
  'Payment_Method',
  'Railcard',
  'Ticket_Class',
  'Ticket_Type',
  'Price',
  'Departure_Station',
  'Arrival_Station',
  'Date_of_Journey',
  'Departure_Time',
  'Arrival_Time',
  'Actual_Arrival_Time',
  'Journey_Status',
  'Reason_for_Delay',
  'Refund_Request'
].join(',');

const rows = [header];

for (let i = 1; i <= NUM_ROWS; i++) {
  const corridor = routeCorridors[Math.floor(rand() * routeCorridors.length)];
  const isReverse = rand() > 0.5;
  const depStation = isReverse ? corridor.to : corridor.from;
  const arrStation = isReverse ? corridor.from : corridor.to;

  // Transaction occurs strictly between 07:00:00 and 09:00:00 AM
  const minuteOffset = Math.floor(rand() * DURATION_MINUTES);
  const purchaseTimeMins = START_HOUR * 60 + minuteOffset;
  const purchaseTimeStr = formatTime(purchaseTimeMins);

  // Train departure is scheduled between 07:15 and 09:30 AM
  const depTimeMins = START_HOUR * 60 + 15 + Math.floor(rand() * 115);
  const arrTimeMins = depTimeMins + corridor.mins;
  const depTimeStr = `${String(Math.floor(depTimeMins / 60)).padStart(2, '0')}:${String(depTimeMins % 60).padStart(2, '0')}`;
  const arrTimeStr = `${String(Math.floor(arrTimeMins / 60) % 24).padStart(2, '0')}:${String(arrTimeMins % 60).padStart(2, '0')}`;

  const tClass = ticketClasses[Math.floor(rand() * ticketClasses.length)];
  const tType = ticketTypes[Math.floor(rand() * ticketTypes.length)];
  const pMethod = paymentMethods[Math.floor(rand() * paymentMethods.length)];
  const rCard = railcards[Math.floor(rand() * railcards.length)];

  // Calculate pricing based on class and railcard
  let price = corridor.baseFare;
  if (tClass === 'First Class') price *= 1.65;
  if (tType === 'Anytime Peak') price *= 1.25;
  if (tType === 'Advance') price *= 0.75;
  if (rCard !== 'None') price *= 0.67; // 1/3 discount
  price = Number(price.toFixed(2));

  // Reliability modeling for morning rush hour
  const statusRoll = rand();
  let jStatus = 'On Time';
  let actualArrStr = arrTimeStr;
  let delayReason = '';
  let refund = 'No';

  if (statusRoll > 0.88) {
    jStatus = 'Cancelled';
    actualArrStr = 'N/A';
    delayReason = delayReasons[Math.floor(rand() * delayReasons.length)];
    refund = 'Yes';
  } else if (statusRoll > 0.72) {
    jStatus = 'Delayed';
    const delayMins = Math.floor(rand() * 25 + 5);
    const delayedArrMins = arrTimeMins + delayMins;
    actualArrStr = `${String(Math.floor(delayedArrMins / 60) % 24).padStart(2, '0')}:${String(delayedArrMins % 60).padStart(2, '0')}`;
    delayReason = delayReasons[Math.floor(rand() * delayReasons.length)];
    refund = delayMins >= 15 ? 'Yes' : 'No';
  }

  const txnId = `ENG2H${String(i).padStart(5, '0')}`;
  const pType = rand() > 0.35 ? 'Online / App' : 'Station Kiosk';

  rows.push([
    txnId,
    DATE_OF_JOURNEY,
    purchaseTimeStr,
    pType,
    pMethod,
    rCard,
    tClass,
    tType,
    price,
    `"${depStation}"`,
    `"${arrStation}"`,
    DATE_OF_JOURNEY,
    depTimeStr,
    arrTimeStr,
    actualArrStr,
    jStatus,
    delayReason ? `"${delayReason}"` : '',
    refund
  ].join(','));
}

fs.writeFileSync(OUTPUT_PATH, rows.join('\n'), 'utf8');
console.log(`Successfully generated ${NUM_ROWS} England 2-Hour Peak Booking Records to: ${OUTPUT_PATH}`);
