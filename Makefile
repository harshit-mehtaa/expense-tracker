.PHONY: start stop restart build reset-db seed seed-demo remove-demo remove-legacy-demo generate logs shell-backend shell-db backup-db restore-db test-db start-prod build-prod stop-prod logs-prod

# The sidebar shows which commit the running app was started from.
export APP_COMMIT ?= $(shell git rev-parse --short=7 HEAD 2>/dev/null)
DBTEST_PORT ?= 55432

# ── Dev lifecycle ──────────────────────────────────────────────────────────

start:
	docker compose up -d
	@port=$$(grep -E "^APP_PORT=" .env 2>/dev/null | cut -d= -f2); \
	  echo "✓ App running at http://localhost:$${port:-8080}"
	@echo "  First login: harshit@mehta.local, password from ADMIN_INITIAL_PASSWORD in .env"
	@echo "  (or the one printed by: docker compose logs migrate | grep 'Initial password')"

stop:
	docker compose down

restart:
	docker compose down && docker compose up -d

build:
	docker compose build --no-cache

# ── Database ───────────────────────────────────────────────────────────────

reset-db:
	@echo "⚠ This will DELETE all data. Press Ctrl+C to cancel..."
	@sleep 3
	docker compose down -v
	docker compose up -d
	@port=$$(grep -E "^APP_PORT=" .env 2>/dev/null | cut -d= -f2); \
	  echo "✓ App running at http://localhost:$${port:-8080}"
	@echo "✓ Database reset complete"

seed:
	docker compose exec backend npm run prisma:seed

# The read-only demo family, in a database of its own (<db>_demo). Run again to rebuild
# it with data up to today.
seed-demo:
	docker compose run --rm migrate npm run seed:demo

# Empties the demo database; the sign-in page stops offering the demo.
remove-demo:
	docker compose run --rm migrate npm run seed:demo -- --remove

# Once, on an install that seeded the old one-member demo into the family's own database.
remove-legacy-demo:
	docker compose run --rm migrate npm run seed:demo:remove-legacy

migrate:
	docker compose exec backend npx prisma migrate dev

# Re-generate the Prisma client after editing schema.prisma while the stack is running.
# Container start already does this; tsx watch's hot-reload does not.
generate:
	docker compose exec backend npx prisma generate
	docker compose restart backend
	@echo "✓ Prisma client regenerated"

# ── Backup / Restore ───────────────────────────────────────────────────────

backup-db:
	@mkdir -p backups
	@TIMESTAMP=$$(date +%Y%m%d_%H%M%S) && \
	docker compose exec db pg_dump --clean --if-exists -U $${POSTGRES_USER:-familyfinance} $${POSTGRES_DB:-familyfinance} \
		> backups/backup_$$TIMESTAMP.sql && \
	echo "✓ Backup saved to backups/backup_$$TIMESTAMP.sql"

restore-db:
	@if [ -z "$(FILE)" ]; then echo "Usage: make restore-db FILE=backups/backup_xxx.sql"; exit 1; fi
	@echo "⚠ This will OVERWRITE the current database. Press Ctrl+C to cancel..."
	@sleep 3
	@# All or nothing: the dump drops each table before recreating it, so a failure halfway
	@# through must roll everything back rather than leave a half-dropped database.
	docker compose exec -T db psql -v ON_ERROR_STOP=1 --single-transaction -U $${POSTGRES_USER:-familyfinance} $${POSTGRES_DB:-familyfinance} < $(FILE)
	@echo "✓ Restore complete from $(FILE)"

# ── Debug ──────────────────────────────────────────────────────────────────

logs:
	docker compose logs -f

logs-backend:
	docker compose logs -f backend

shell-backend:
	docker compose exec backend sh

shell-db:
	docker compose exec db psql -U $${POSTGRES_USER:-familyfinance} $${POSTGRES_DB:-familyfinance}

# ── Testing ────────────────────────────────────────────────────────────────

# Runs backend real-Postgres integration tests and the Prisma schema drift check against
# an ephemeral tmpfs container bound to loopback only — never touches the compose `db`
# service or real/demo DBs.
test-db:
	@set -eu; \
	name="ff-dbtest-$$$$"; \
	trap 'docker rm -f "$$name" >/dev/null 2>&1 || true' EXIT; \
	trap 'exit 130' INT; \
	trap 'exit 143' TERM; \
	docker run -d --name "$$name" --tmpfs /var/lib/postgresql/data \
		-p "127.0.0.1:$(DBTEST_PORT):5432" \
		-e POSTGRES_USER=dbtest -e POSTGRES_PASSWORD=dbtest -e POSTGRES_DB=familyfinance_dbtest \
		postgres:16-alpine >/dev/null; \
	i=0; \
	until docker exec "$$name" pg_isready -h 127.0.0.1 -U dbtest -d familyfinance_dbtest >/dev/null 2>&1; do \
		i=$$((i + 1)); \
		if [ "$$i" -ge 40 ]; then \
			echo "Postgres test container did not become ready:" >&2; \
			docker logs "$$name" >&2; \
			exit 1; \
		fi; \
		sleep 0.5; \
	done; \
	cd backend && TEST_DATABASE_URL="postgresql://dbtest:dbtest@127.0.0.1:$(DBTEST_PORT)/familyfinance_dbtest" npm run test:db

# ── Production ─────────────────────────────────────────────────────────────

# The published images, built from this checkout and run as docker-compose.deploy.yml runs
# them. Their own project name keeps them off the dev stack's containers and database.
PROD = docker compose -p expense-tracker-prod -f docker-compose.deploy.yml -f docker-compose.prod.yml

start-prod:
	$(PROD) up -d --build

build-prod:
	$(PROD) build --no-cache

stop-prod:
	$(PROD) down

logs-prod:
	$(PROD) logs -f
