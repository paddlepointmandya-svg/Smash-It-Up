# Smash It Up CourtOS — developer shortcuts. `make help` lists targets.
SHELL := /bin/bash
BACKEND := backend
FRONTEND := frontend
PY := $(BACKEND)/.venv/bin

.PHONY: help install api test-api lint fmt migrate seed web test-web e2e build-web up down logs check

help: ## Show targets
	@grep -E '^[a-zA-Z_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  %-12s %s\n", $$1, $$2}'

install: ## Install backend (uv) and frontend (npm) dependencies
	cd $(BACKEND) && uv sync --extra dev
	cd $(FRONTEND) && npm ci

api: ## Run the API with reload on :8000 (needs DATABASE_URL)
	cd $(BACKEND) && .venv/bin/uvicorn app.main:app --reload --port 8000

migrate: ## Apply database migrations
	cd $(BACKEND) && .venv/bin/courtos migrate

seed: ## Seed venue + owner (OWNER_EMAIL=... ; password prompted or COURTOS_OWNER_PASSWORD)
	cd $(BACKEND) && .venv/bin/courtos seed --owner-email $(OWNER_EMAIL)

test-api: ## Backend tests (real PostgreSQL via TEST_DATABASE_URL)
	cd $(BACKEND) && .venv/bin/pytest -q

lint: ## Lint + format check (backend)
	cd $(BACKEND) && .venv/bin/ruff check app tests alembic && .venv/bin/ruff format --check app tests

fmt: ## Auto-format backend
	cd $(BACKEND) && .venv/bin/ruff format app tests && .venv/bin/ruff check --fix app tests alembic

web: ## Frontend dev server on :5173 (proxies /api to :8000)
	cd $(FRONTEND) && npm run dev

build-web: ## Type-check and build the frontend
	cd $(FRONTEND) && npm run build

test-web: ## Frontend unit tests
	cd $(FRONTEND) && npx vitest run

e2e: ## Playwright end-to-end tests (API on :8000 must be running)
	cd $(FRONTEND) && npx playwright test

check: lint test-api build-web test-web ## Everything CI runs

up: ## Build and start the Docker stack
	docker compose up -d --build

down: ## Stop the Docker stack
	docker compose down

logs: ## Tail Docker logs
	docker compose logs -f --tail=100
