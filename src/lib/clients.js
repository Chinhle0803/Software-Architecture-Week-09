const amqp = require('amqplib');
const Redis = require('ioredis');
const { Pool } = require('pg');
const { config, getAmqpUrl } = require('./config');

let redisClient;
let pgPool;
let rabbitConnection;
let rabbitChannel;

function getRedisClient() {
  if (!redisClient) {
    redisClient = new Redis({
      host: config.redis.host,
      port: config.redis.port,
      password: config.redis.password,
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
    });

    redisClient.on('error', (error) => {
      console.error('[redis] connection error:', error.message);
    });

    redisClient.on('connect', () => {
      console.log('[redis] connected');
    });
  }

  return redisClient;
}

function getPgPool() {
  if (!pgPool) {
    pgPool = new Pool({
      host: config.postgres.host,
      port: config.postgres.port,
      database: config.postgres.database,
      user: config.postgres.user,
      password: config.postgres.password,
      max: 20,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000,
    });

    pgPool.on('error', (error) => {
      console.error('[postgres] pool error:', error.message);
    });
  }

  return pgPool;
}

async function getRabbitChannel() {
  if (!rabbitChannel) {
    rabbitConnection = await amqp.connect(getAmqpUrl());

    rabbitConnection.on('error', (error) => {
      console.error('[rabbitmq] connection error:', error.message);
    });

    rabbitConnection.on('close', () => {
      console.error('[rabbitmq] connection closed');
      rabbitConnection = null;
      rabbitChannel = null;
    });

    rabbitChannel = await rabbitConnection.createChannel();
    await rabbitChannel.prefetch(50);
    await rabbitChannel.assertQueue(config.rabbitmq.writeQueue, { durable: true });
    await rabbitChannel.assertQueue(config.rabbitmq.readQueue, { durable: true });

    console.log('[rabbitmq] channel ready');
  }

  return rabbitChannel;
}

async function closeAllConnections() {
  const tasks = [];

  if (rabbitChannel) {
    tasks.push(rabbitChannel.close().catch(() => undefined));
  }
  if (rabbitConnection) {
    tasks.push(rabbitConnection.close().catch(() => undefined));
  }
  if (redisClient) {
    tasks.push(redisClient.quit().catch(() => undefined));
  }
  if (pgPool) {
    tasks.push(pgPool.end().catch(() => undefined));
  }

  await Promise.all(tasks);
}

module.exports = {
  getRedisClient,
  getPgPool,
  getRabbitChannel,
  closeAllConnections,
};
