// Explicit production-gateway acceptance target; uses only temporary data.
process.env.E2E_PRODUCTION_GATEWAY='1';
await import('./e2e.test.js');
