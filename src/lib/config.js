const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

function toInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isNaN(parsed) ? fallback : parsed;
}

function required(name, value) {
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

const config = {
  app: {
    port: toInt(process.env.PORT, 3000),
    logLevel: process.env.LOG_LEVEL || 'info',
  },
  postgres: {
    host: required('POSTGRES_HOST', process.env.POSTGRES_HOST),
    port: toInt(process.env.POSTGRES_PORT, 5432),
    database: required('POSTGRES_DB', process.env.POSTGRES_DB),
    user: required('POSTGRES_USER', process.env.POSTGRES_USER),
    password: required('POSTGRES_PASSWORD', process.env.POSTGRES_PASSWORD),
  },
  redis: {
    host: required('REDIS_HOST', process.env.REDIS_HOST),
    port: toInt(process.env.REDIS_PORT, 6379),
    password: process.env.REDIS_PASSWORD || undefined,
    ttlSeconds: toInt(process.env.CACHE_TTL_SECONDS, 300),
  },
  rabbitmq: {
    host: required('RABBITMQ_HOST', process.env.RABBITMQ_HOST),
    port: toInt(process.env.RABBITMQ_PORT, 5672),
    user: required('RABBITMQ_USER', process.env.RABBITMQ_USER),
    password: required('RABBITMQ_PASSWORD', process.env.RABBITMQ_PASSWORD),
    vhost: process.env.RABBITMQ_VHOST || '/',
    writeQueue: process.env.WRITE_QUEUE || 'write-mq',
    readQueue: process.env.READ_QUEUE || 'read-mq',
    readRpcTimeoutMs: toInt(process.env.READ_RPC_TIMEOUT_MS, 5000),
  },
};

function getAmqpUrl() {
  const { user, password, host, port, vhost } = config.rabbitmq;
  const encodedVhost = encodeURIComponent(vhost);
  return `amqp://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}/${encodedVhost}`;
}

module.exports = {
  config,
  getAmqpUrl,
};
