const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const morgan = require('morgan');
const path = require('path');

const { config } = require('./config');
const { initDb } = require('./db');
const { createApiRouter } = require('./routes/api');

const { db, seed } = initDb();

const app = express();
app.set('trust proxy', true);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors());
app.use(morgan('dev'));
app.use(express.json({ limit: '1mb' }));

app.get('/healthz', (req, res) => {
  res.json({ ok: true });
});

app.use('/api', createApiRouter({ db }));

app.use('/', express.static(path.join(process.cwd(), 'public')));

app.use((err, req, res, next) => {
  // eslint-disable-next-line no-console
  console.error(err);
  res.status(500).json({ error: 'internal_error' });
});

app.listen(config.port, () => {
  // eslint-disable-next-line no-console
  console.log(`Server listening on :${config.port}`);
  if (seed.seeded) {
    // eslint-disable-next-line no-console
    console.log(`Seeded admin user: ${seed.username}`);
  }
});

