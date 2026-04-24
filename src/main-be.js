const crypto = require('crypto');
const express = require('express');
const { config } = require('./lib/config');
const { getRabbitChannel, getRedisClient, closeAllConnections } = require('./lib/clients');

const app = express();
app.use(express.json({ limit: '1mb' }));

const CACHE_KEY_PREFIX = 'item:';
const pendingReadRequests = new Map();

let rabbitChannel;
let redisClient;
let replyQueueName;

function cacheKey(id) {
  return `${CACHE_KEY_PREFIX}${id}`;
}

function validateWritePayload(body) {
  return body && Object.prototype.hasOwnProperty.call(body, 'value');
}

async function initialize() {
  rabbitChannel = await getRabbitChannel();
  redisClient = getRedisClient();

  const replyQueue = await rabbitChannel.assertQueue('', { exclusive: true, autoDelete: true });
  replyQueueName = replyQueue.queue;

  await rabbitChannel.consume(
    replyQueueName,
    (message) => {
      if (!message) return;

      const correlationId = message.properties.correlationId;
      const resolver = pendingReadRequests.get(correlationId);
      if (!resolver) {
        return;
      }

      pendingReadRequests.delete(correlationId);

      try {
        const payload = JSON.parse(message.content.toString('utf-8'));
        resolver.resolve(payload);
      } catch (error) {
        resolver.reject(new Error('Invalid response payload from read-service'));
      }
    },
    { noAck: true }
  );
}

async function requestReadFromWorker(id) {
  const correlationId = crypto.randomUUID();

  const requestPayload = {
    id,
    requestedAt: new Date().toISOString(),
  };

  const responsePromise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingReadRequests.delete(correlationId);
      reject(new Error('read-service RPC timeout'));
    }, config.rabbitmq.readRpcTimeoutMs);

    pendingReadRequests.set(correlationId, {
      resolve: (data) => {
        clearTimeout(timer);
        resolve(data);
      },
      reject: (error) => {
        clearTimeout(timer);
        reject(error);
      },
    });
  });

  rabbitChannel.sendToQueue(
    config.rabbitmq.readQueue,
    Buffer.from(JSON.stringify(requestPayload)),
    {
      persistent: true,
      correlationId,
      replyTo: replyQueueName,
      contentType: 'application/json',
    }
  );

  return responsePromise;
}

app.get('/health', (_req, res) => {
  res.status(200).json({ status: 'ok', service: 'main-be' });
});

app.post('/items/:id', async (req, res) => {
  try {
    const { id } = req.params;
    if (!id || !validateWritePayload(req.body)) {
      return res.status(400).json({
        message: 'Invalid payload. Expected route param id and body field value.',
      });
    }

    const writeModel = {
      id,
      value: req.body.value,
      metadata: req.body.metadata || null,
      updatedAt: new Date().toISOString(),
    };

    await redisClient.set(cacheKey(id), JSON.stringify(writeModel), 'EX', config.redis.ttlSeconds);

    rabbitChannel.sendToQueue(
      config.rabbitmq.writeQueue,
      Buffer.from(JSON.stringify(writeModel)),
      { persistent: true, contentType: 'application/json' }
    );

    return res.status(202).json({
      message: 'Write accepted (cache updated, persistence queued).',
      data: writeModel,
    });
  } catch (error) {
    console.error('[main-be] write error:', error);
    return res.status(500).json({ message: 'Internal server error', error: error.message });
  }
});

app.get('/items/:id', async (req, res) => {
  try {
    const { id } = req.params;
    if (!id) {
      return res.status(400).json({ message: 'Missing item id in route params.' });
    }

    const cached = await redisClient.get(cacheKey(id));
    if (cached) {
      return res.status(200).json({ source: 'cache', data: JSON.parse(cached) });
    }

    const workerResponse = await requestReadFromWorker(id);

    if (!workerResponse.found) {
      return res.status(404).json({ source: 'db', message: `Item ${id} not found.` });
    }

    return res.status(200).json({ source: workerResponse.source || 'db', data: workerResponse.data });
  } catch (error) {
    console.error('[main-be] read error:', error);

    if (error.message.includes('timeout')) {
      return res.status(504).json({ message: 'Timed out waiting for read-service response.' });
    }

    return res.status(500).json({ message: 'Internal server error', error: error.message });
  }
});

async function start() {
  await initialize();

  app.listen(config.app.port, () => {
    console.log(`[main-be] listening on port ${config.app.port}`);
  });
}

start().catch((error) => {
  console.error('[main-be] failed to start:', error);
  process.exit(1);
});

['SIGINT', 'SIGTERM'].forEach((signal) => {
  process.on(signal, async () => {
    console.log(`[main-be] received ${signal}, shutting down...`);
    await closeAllConnections();
    process.exit(0);
  });
});
