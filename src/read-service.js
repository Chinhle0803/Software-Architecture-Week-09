const { config } = require('./lib/config');
const { getRabbitChannel, getRedisClient, closeAllConnections } = require('./lib/clients');
const { ensureSchema, getItemById } = require('./lib/repository');

const CACHE_KEY_PREFIX = 'item:';

function cacheKey(id) {
  return `${CACHE_KEY_PREFIX}${id}`;
}

async function start() {
  await ensureSchema();

  const channel = await getRabbitChannel();
  const redisClient = getRedisClient();

  await channel.consume(config.rabbitmq.readQueue, async (message) => {
    if (!message) return;

    let response;

    try {
      const payload = JSON.parse(message.content.toString('utf-8'));
      const itemId = payload.id;

      if (!itemId) {
        throw new Error('Invalid read request payload: missing id');
      }

      const row = await getItemById(itemId);

      if (!row) {
        response = {
          found: false,
          data: null,
          source: 'db',
        };
      } else {
        const data = {
          id: row.id,
          value: row.value,
          metadata: row.metadata,
          updatedAt: new Date(row.updated_at).toISOString(),
        };

        await redisClient.set(cacheKey(itemId), JSON.stringify(data), 'EX', config.redis.ttlSeconds);

        response = {
          found: true,
          data,
          source: 'db',
        };
      }

      if (message.properties.replyTo) {
        channel.sendToQueue(
          message.properties.replyTo,
          Buffer.from(JSON.stringify(response)),
          {
            correlationId: message.properties.correlationId,
            contentType: 'application/json',
          }
        );
      }

      channel.ack(message);
      console.log(`[read-service] processed read for ${itemId}`);
    } catch (error) {
      console.error('[read-service] failed to process read message:', error.message);

      if (message.properties.replyTo) {
        const errorPayload = {
          found: false,
          error: error.message,
        };

        channel.sendToQueue(
          message.properties.replyTo,
          Buffer.from(JSON.stringify(errorPayload)),
          {
            correlationId: message.properties.correlationId,
            contentType: 'application/json',
          }
        );
      }

      channel.ack(message);
    }
  });

  console.log(`[read-service] listening queue ${config.rabbitmq.readQueue}`);
}

start().catch((error) => {
  console.error('[read-service] failed to start:', error);
  process.exit(1);
});

['SIGINT', 'SIGTERM'].forEach((signal) => {
  process.on(signal, async () => {
    console.log(`[read-service] received ${signal}, shutting down...`);
    await closeAllConnections();
    process.exit(0);
  });
});
