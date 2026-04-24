const { getPgPool } = require('./clients');

const TABLE_SQL = `
CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  metadata JSONB,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
`;

async function ensureSchema() {
  const pool = getPgPool();
  await pool.query(TABLE_SQL);
}

async function upsertItem({ id, value, metadata, updatedAt }) {
  const pool = getPgPool();

  const query = `
    INSERT INTO items (id, value, metadata, updated_at)
    VALUES ($1, $2::jsonb, $3::jsonb, $4)
    ON CONFLICT (id)
    DO UPDATE SET
      value = EXCLUDED.value,
      metadata = EXCLUDED.metadata,
      updated_at = EXCLUDED.updated_at
    RETURNING id, value, metadata, updated_at;
  `;

  const params = [
    id,
    JSON.stringify(value),
    metadata !== null && metadata !== undefined ? JSON.stringify(metadata) : null,
    updatedAt || new Date().toISOString(),
  ];

  const { rows } = await pool.query(query, params);
  return rows[0];
}

async function getItemById(id) {
  const pool = getPgPool();

  const query = `
    SELECT id, value, metadata, updated_at
    FROM items
    WHERE id = $1
    LIMIT 1;
  `;

  const { rows } = await pool.query(query, [id]);
  return rows[0] || null;
}

module.exports = {
  ensureSchema,
  upsertItem,
  getItemById,
};
