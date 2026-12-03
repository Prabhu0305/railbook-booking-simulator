import axios from 'axios';

const api = axios.create({
  baseURL: '/api',
  timeout: 120000,
});

// Dataset endpoints
export const getDatasetSummary = (params) => api.get('/dataset/summary', { params });
export const getRoutes = (params) => api.get('/dataset/routes', { params });
export const getTimeAnalysis = (params) => api.get('/dataset/time-analysis', { params });
export const getPriceDistribution = (params) => api.get('/dataset/price-distribution', { params });
export const getJourneyStatus = (params) => api.get('/dataset/journey-status', { params });
export const importDataset = (data) => api.post('/dataset/import', data);
export const getTraceOptions = (params) => api.get('/trace/options', { params });
export const getTraceOverview = () => api.get('/trace/overview');
export const compareTraceWindow = (config) => api.post('/trace/compare', config);
export const getHotelOptions = () => api.get('/hotel/options');
export const getHotelOverview = () => api.get('/hotel/overview');
export const compareHotel = (config) => api.post('/hotel/compare', config);

// Simulation endpoints
export const runSimulation = (config) => api.post('/simulation/run', config);
export const getSimStatus = (runId) => api.get(`/simulation/status/${runId}`);
export const getSimResults = (runId) => api.get(`/simulation/results/${runId}`);
export const getSimHistory = () => api.get('/simulation/history');
export const compareStrategies = (config) => api.post('/simulation/compare', config);

// Trace endpoints
export const getTraceEvents = (runId) => api.get(`/traces/${runId}`);
export const getTraceAnalysis = (runId) => api.get(`/traces/${runId}/analysis`);
export const getTimeline = (runId) => api.get(`/traces/${runId}/timeline`);
export const getQueueAnalysis = (runId) => api.get(`/traces/${runId}/queue`);

export default api;
