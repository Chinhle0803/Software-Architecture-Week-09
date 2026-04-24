# Node.js Event-Driven + CQRS Boilerplate

Plug-and-play boilerplate for a high-performance backend using:
- **Write-Behind** for writes
- **Read-Aside** for reads
- **Express.js + RabbitMQ + Redis + PostgreSQL**
- **Docker Compose** for full local environment

## 1) Architecture

### Write Path (Write-Behind)
`UI -> main-be -> Redis cache update -> write-mq -> write-service -> PostgreSQL`

### Read Path (Read-Aside)
`UI -> main-be -> Redis check`
- Cache Hit: return immediately
- Cache Miss: `main-be -> read-mq -> read-service -> PostgreSQL -> Redis update -> response`

## 2) Project Structure

- `src/main-be.js`: API Gateway (Express)
- `src/write-service.js`: write worker
- `src/read-service.js`: read worker
- `src/lib/config.js`: environment configuration
- `src/lib/clients.js`: Redis/RabbitMQ/PostgreSQL clients
- `src/lib/repository.js`: DB operations
- `docker-compose.yml`: infra + services orchestration
- `db/init.sql`: initial table creation

## 3) Prerequisites

- Docker + Docker Compose

## 4) Quick Start

From project root:

```bash
docker compose up --build -d
```

Check services:

```bash
docker compose ps
```

API base URL:
- `http://localhost:3000`

RabbitMQ dashboard:
- `http://localhost:15672`
- user: `appuser`
- pass: `apppassword`

## 5) Test with Postman (Step-by-step)

### 5.1 Import files

Import 2 files from `postman/`:
- `CQRS-EventDriven.postman_collection.json`
- `CQRS-Local.postman_environment.json`

Select environment **CQRS Local**.

### 5.2 Run requests in order

Run each request in this order:
1. `0. Health Check`
2. `1. Write Item (Write-Behind)`
3. `2. Read Item (Expect Cache Hit)`
4. `3. Read Item Again (Expect Cache Hit)`
5. `4. Read Unknown Item (Expect 404)`

### 5.3 What each step proves

1. **Health Check**
  - Confirms `main-be` is alive.
  - Expected: HTTP `200`.

2. **Write Item**
  - API updates Redis first and publishes message to `write-mq`.
  - Expected: HTTP `202` and response message `Write accepted...`.

3. **Read Item (first read)**
  - Usually returns from cache (because write already cached it).
  - Expected: HTTP `200`, `source` is `cache` (or `db` if cache was cleared).

4. **Read Item Again**
  - Verifies hot-key read path from Redis.
  - Expected: HTTP `200`, `source: cache`.

5. **Read Unknown**
  - Verifies not-found behavior.
  - Expected: HTTP `404`.

### 5.4 Optional: force Cache Miss test in Postman

To explicitly test Read-Aside miss path:
1. Restart Redis: `docker compose restart redis`
2. Re-run `2. Read Item (Expect Cache Hit)`
3. First call after restart should return `source: db`.
4. Next call should return `source: cache`.

## 6) Test with curl

> For Windows PowerShell, use `curl.exe` to avoid alias behavior.

### 5.1 Write Flow Test (Write-Behind)

Create/update item `u1001`:

```bash
curl.exe -X POST "http://localhost:3000/items/u1001" \
  -H "Content-Type: application/json" \
  -d "{\"value\":{\"name\":\"Alice\",\"email\":\"alice@example.com\"},\"metadata\":{\"source\":\"curl\"}}"
```

Expected:
- HTTP `202`
- Response says write accepted
- Data immediately available in Redis
- `write-service` persists to PostgreSQL asynchronously

### 5.2 Read Flow Test - Cache Hit

Immediately read the same key:

```bash
curl.exe "http://localhost:3000/items/u1001"
```

Expected:
- HTTP `200`
- `"source":"cache"`

### 5.3 Read Flow Test - Cache Miss then DB fetch

Force cache clear (simulate miss):

```bash
docker compose restart redis
```

Read again:

```bash
curl.exe "http://localhost:3000/items/u1001"
```

Expected:
- HTTP `200`
- `"source":"db"` (first read after cache clear)
- `read-service` fetched from PostgreSQL and recached in Redis

Read one more time:

```bash
curl.exe "http://localhost:3000/items/u1001"
```

Expected:
- HTTP `200`
- `"source":"cache"`

### 5.4 Not Found Test

```bash
curl.exe "http://localhost:3000/items/does-not-exist"
```

Expected:
- HTTP `404`

## 7) Observe server behavior while testing

Open 3 terminals and tail logs in parallel:

```powershell
docker compose logs -f main-be
```

```powershell
docker compose logs -f write-service
```

```powershell
docker compose logs -f read-service
```

### How to read logs step-by-step

1. Send `Write Item` from Postman.
2. Check `main-be` logs first: request accepted and message sent.
3. Check `write-service` logs: should see `persisted item <id>`.
4. Send `Read Item`.
5. If cache hit: response comes fast, `read-service` may not log anything.
6. If cache miss: `read-service` logs `processed read for <id>` and data is recached.

### Inspect queue + cache + DB state

1. **RabbitMQ queues**
  - Open `http://localhost:15672` -> Queues.
  - Confirm `write-mq` and `read-mq` exist.
  - During normal flow, queue depth should quickly return to 0.

2. **Redis check**
  - Inspect cached key:

```powershell
docker compose exec redis redis-cli GET item:u1001
```

3. **PostgreSQL check**
  - Verify persisted row:

```powershell
docker compose exec postgres psql -U appuser -d appdb -c "SELECT id, value, metadata, updated_at FROM items ORDER BY updated_at DESC LIMIT 5;"
```

### Common startup note

Right after `docker compose up`, you may briefly see `ECONNREFUSED` logs for RabbitMQ in app services. This is normal race timing while RabbitMQ is still becoming ready; services then reconnect and continue.

## 8) Useful Logs

```bash
docker compose logs -f main-be
```

```bash
docker compose logs -f write-service
```

```bash
docker compose logs -f read-service
```

## 9) Shutdown

```bash
docker compose down
```

If you also want to remove volumes:

```bash
docker compose down -v
```

## 10) Environment Variables

- `.env.example`: template for local non-Docker runs
- `.env`: default values included for convenience
- In Docker Compose, hosts are overridden to service names (`postgres`, `redis`, `rabbitmq`)
