import { openStore } from './store.js';
import { createIntegrationService } from './service.js';

const token = process.env.INTEGRATION_SIMULATION_TOKEN;
const databasePath = process.env.INTEGRATION_SIMULATION_DB;
if (!databasePath) throw new Error('Set INTEGRATION_SIMULATION_DB to your local SQLite path');
const store = openStore(databasePath);
const operation = {
  validate: payload => typeof payload?.sampleId === 'string' &&
    /^[a-z0-9-]{1,60}$/.test(payload.sampleId) && Object.keys(payload).length === 1,
  deliver: async () => 'delivered'
};
const { server, runNext } = createIntegrationService({
  store,
  tenants: [{ id: 'demo', token, connectors: {
    'simulated-vendor': new Map([['send-sample', operation]])
  } }]
});

let stopping = false;
let timer;
let active;
function poll() {
  active = runNext().then(() => {
    if (!stopping) timer = setTimeout(poll, 100);
  }).catch(() => {
    console.error('Integration worker could not access its database');
    if (!stopping) timer = setTimeout(poll, 1000);
  });
}
server.listen(Number(process.env.INTEGRATION_SIMULATION_PORT ?? 8787), '127.0.0.1', poll);
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    if (stopping) return;
    stopping = true;
    clearTimeout(timer);
    server.close(async () => {
      await active;
      store.close();
    });
  });
}
