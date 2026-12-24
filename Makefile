# ReadMood book data platform. Every target delegates to `uv run readmood ...`,
# so on machines without make the same commands work directly.
#   make install && make check          # lint + types + tests + config
#   DATABASE_URL=... make migrate       # apply migrations
#   make all                            # full offline pipeline (milestones 2-6)

UV ?= uv
RUN := $(UV) run
STAGES := ingest normalize match merge enrich derive embed recommend load

.PHONY: help install lint typecheck test config-check migrate migrate-status migrate-check \
        check all $(STAGES)

help:
	@echo "install lint typecheck test config-check migrate migrate-status migrate-check check"
	@echo "stages: $(STAGES)   (make all runs them in order)"

install:
	$(UV) sync --extra pipeline   # add --extra ml for embeddings (milestone 5)

lint:
	$(RUN) ruff check pipeline
	$(RUN) ruff format --check pipeline

typecheck:
	$(RUN) mypy

test:
	$(RUN) pytest -q

config-check:
	$(RUN) readmood config check

migrate:
	$(RUN) readmood db migrate

migrate-status:
	$(RUN) readmood db status

migrate-check:
	$(RUN) readmood db check

check: lint typecheck config-check test

# Each stage is idempotent and resumable, reads the previous stage's output and
# writes reports/<stage>.md. Run one with `make <stage>`, or all in order with `make all`.
ingest:
	$(RUN) readmood ingest
normalize:
	$(RUN) readmood normalize
match:
	$(RUN) readmood match
merge:
	$(RUN) readmood merge
enrich:
	$(RUN) readmood enrich
derive:
	$(RUN) readmood derive
embed:
	$(RUN) readmood embed
recommend:
	$(RUN) readmood recommend
load:
	$(RUN) readmood load

all:
	for s in $(STAGES); do $(RUN) readmood $$s || exit 1; done
