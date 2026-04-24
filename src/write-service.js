const { config } = require('./lib/config');
const { getRabbitChannel, closeAllConnections } = require('./lib/clients');
const { ensureSchema, upsertItem } = require('./lib/repository');

async function start() {
  await ensureSchema();

  const channel = await getRabbitChannel();

  await channel.consume(config.rabbitmq.writeQueue, async (message) => {
    if (!message) return;

    try {
      const payload = JSON.parse(message.content.toString('utf-8'));

      if (!payload.id || !Object.prototype.hasOwnProperty.call(payload, 'value')) {
        console.warn('[write-service] invalid payload, ack and skip');
        channel.ack(message);
        return;
      }

      await upsertItem({
        id: payload.id,
        value: payload.value,
        metadata: payload.metadata || null,
        updatedAt: payload.updatedAt,
      });

      channel.ack(message);
      console.log(`[write-service] persisted item ${payload.id}`);
    } catch (error) {
      console.error('[write-service] failed to persist message:', error.message);
      channel.nack(message, false, true);
    }
  });

  console.log(`[write-service] listening queue ${config.rabbitmq.writeQueue}`);
}

start().catch((error) => {
  console.error('[write-service] failed to start:', error);
  process.exit(1);
});

['SIGINT', 'SIGTERM'].forEach((signal) => {
  process.on(signal, async () => {
    console.log(`[write-service] received ${signal}, shutting down...`);
    await closeAllConnections();
    process.exit(0);
  });
});
