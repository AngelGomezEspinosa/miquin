import { db, env } from '#platform';

export { db };

db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS portfolios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  track_cash INTEGER NOT NULL DEFAULT 0,
  color TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS assets (
  symbol TEXT PRIMARY KEY,
  name TEXT,
  type TEXT,
  currency TEXT,
  exchange TEXT,
  isin TEXT,
  manual INTEGER NOT NULL DEFAULT 0,
  sector TEXT,
  industry TEXT,
  country TEXT,
  user_type TEXT,
  user_sector TEXT,
  user_country TEXT,
  user_name TEXT,
  meta_json TEXT,
  profile_json TEXT,
  quote_updated INTEGER,
  profile_updated INTEGER,
  history_from TEXT
);

CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  portfolio_id INTEGER NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  date TEXT NOT NULL,
  symbol TEXT,
  quantity REAL,
  price REAL,
  amount REAL,
  fees REAL DEFAULT 0,
  taxes REAL DEFAULT 0,
  currency TEXT,
  fx_rate REAL,
  note TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_tx_portfolio ON transactions(portfolio_id, date);

CREATE TABLE IF NOT EXISTS prices (
  symbol TEXT NOT NULL,
  date TEXT NOT NULL,
  close REAL NOT NULL,
  PRIMARY KEY (symbol, date)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS events (
  symbol TEXT NOT NULL,
  date TEXT NOT NULL,
  kind TEXT NOT NULL,
  value REAL NOT NULL,
  PRIMARY KEY (symbol, date, kind)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS watchlist (
  symbol TEXT PRIMARY KEY,
  added_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS goals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'goal',
  target REAL NOT NULL DEFAULT 0,
  target_date TEXT,
  initial REAL,
  monthly REAL NOT NULL DEFAULT 0,
  expected_return REAL NOT NULL DEFAULT 5,
  linked INTEGER NOT NULL DEFAULT 1,
  params TEXT,
  color TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS liabilities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'loan',
  balance REAL NOT NULL DEFAULT 0,
  currency TEXT,
  interest_rate REAL,
  monthly_payment REAL,
  updated_at TEXT DEFAULT (date('now'))
);

CREATE TABLE IF NOT EXISTS budget (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  month TEXT NOT NULL,
  kind TEXT NOT NULL,
  category TEXT NOT NULL,
  amount REAL NOT NULL,
  note TEXT
);

CREATE TABLE IF NOT EXISTS targets (
  key TEXT PRIMARY KEY,
  weight REAL NOT NULL
);

-- kind: 'above' / 'below' (price of symbol, in the base currency) or 'drift' (rebalancing deviation, percentage points)
CREATE TABLE IF NOT EXISTS alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  symbol TEXT,
  threshold REAL NOT NULL,
  note TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  triggered_at TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
`);

const DEFAULT_SETTINGS = {
  baseCurrency: 'EUR',
  autoDividends: 'true',
  withholdingTax: '0',
  riskFreeRate: '2',
  benchmark: 'URTH',
  privacy: 'false',
  userName: '',
  anthropicKey: '',
  // AI assistant: 'anthropic' (Claude) or 'local' (an OpenAI-compatible server such as Ollama or LM Studio)
  aiProvider: 'anthropic',
  localAiUrl: 'http://localhost:11434/v1',
  localAiModel: '',
  localAiKey: '',
  homeLayout: '',
  chartAbsolute: 'true',
};

export function getSettings() {
  const out = { ...DEFAULT_SETTINGS };
  for (const r of db.prepare('SELECT key, value FROM settings').all()) out[r.key] = r.value;
  return {
    baseCurrency: out.baseCurrency,
    autoDividends: out.autoDividends === 'true',
    withholdingTax: Number(out.withholdingTax) || 0,
    riskFreeRate: Number(out.riskFreeRate) || 0,
    benchmark: out.benchmark,
    privacy: out.privacy === 'true',
    userName: out.userName,
    hasAnthropicKey: !!(out.anthropicKey || env('ANTHROPIC_API_KEY')),
    aiProvider: out.aiProvider === 'local' ? 'local' : 'anthropic',
    localAiUrl: out.localAiUrl,
    localAiModel: out.localAiModel,
    hasLocalAiKey: !!out.localAiKey,
    // The assistant is ready to use with the chosen provider.
    hasAiKey: out.aiProvider === 'local' ? !!(out.localAiUrl && out.localAiModel) : !!(out.anthropicKey || env('ANTHROPIC_API_KEY')),
    homeLayout: out.homeLayout ? JSON.parse(out.homeLayout) : null,
  };
}

export const getSecret = (k) => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value || '';

export function setSettings(obj) {
  if (obj.homeLayout && typeof obj.homeLayout !== 'string') obj.homeLayout = JSON.stringify(obj.homeLayout);
  const st = db.prepare('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  for (const [k, v] of Object.entries(obj)) {
    if (k in DEFAULT_SETTINGS) st.run(k, String(v));
  }
}

export function tx(fn) {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

// Bumped on every write so cached computations are invalidated.
let version = 1;
export const dataVersion = () => version;
export const bumpVersion = () => ++version;

if (!db.prepare('SELECT 1 FROM portfolios LIMIT 1').get()) {
  db.prepare('INSERT INTO portfolios(name, track_cash, color) VALUES (?, 0, ?)').run('Mi cartera', '#5b8def');
}

// Schema upgrades for databases created by earlier versions.
try { db.exec('ALTER TABLE assets ADD COLUMN notes TEXT'); } catch { /* already present */ }
try { db.exec('ALTER TABLE transactions ADD COLUMN ext_id TEXT'); } catch { /* already present */ }
// 'out' / 'in': fund transfer (traspaso), which defers the gain to the destination fund.
try { db.exec('ALTER TABLE transactions ADD COLUMN transfer TEXT'); } catch { /* already present */ }
// Held at a broker or bank outside Spain (Modelo 720/721).
try { db.exec('ALTER TABLE portfolios ADD COLUMN abroad INTEGER NOT NULL DEFAULT 0'); } catch { /* already present */ }
db.exec('CREATE INDEX IF NOT EXISTS idx_tx_ext ON transactions(ext_id)');
