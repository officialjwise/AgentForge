# Developer commands of ForgeRuntime. The tools are pinned in tools/go.mod and tools/buf/go.mod and
# are built into .bin/ from the Go module proxy, checked against the go.sum files.
# No target deletes anything.
export GOFLAGS ?= -p=2
BIN := $(CURDIR)/.bin
PROTO := ../../packages/protobuf

.PHONY: tools generate generate-check lint-proto breaking fmt-check vet staticcheck licenses test race limits linux-only fuzz check

tools: $(BIN)/buf $(BIN)/protoc-gen-go $(BIN)/protoc-gen-connect-go $(BIN)/staticcheck

$(BIN)/buf: tools/buf/go.mod tools/buf/go.sum
	cd tools/buf && go build -o $@ github.com/bufbuild/buf/cmd/buf
$(BIN)/protoc-gen-go: tools/go.mod tools/go.sum
	cd tools && go build -o $@ google.golang.org/protobuf/cmd/protoc-gen-go
$(BIN)/protoc-gen-connect-go: tools/go.mod tools/go.sum
	cd tools && go build -o $@ connectrpc.com/connect/cmd/protoc-gen-connect-go
$(BIN)/staticcheck: tools/go.mod tools/go.sum
	cd tools && go build -o $@ honnef.co/go/tools/cmd/staticcheck

generate: tools
	cd $(PROTO) && PATH="$(BIN):$$PATH" buf generate -o ../../services/sandbox-manager/internal/gen

# Fails when the committed code differs from what the contracts generate, or holds a file too many.
generate-check: tools
	fresh=$$(mktemp -d) && (cd $(PROTO) && PATH="$(BIN):$$PATH" buf generate -o "$$fresh") && \
	diff -r "$$fresh" internal/gen

lint-proto: tools
	cd $(PROTO) && $(BIN)/buf lint && $(BIN)/buf format --diff --exit-code

# AGAINST is a Git reference of this repository, for example a commit or branch.
AGAINST ?= origin/main
breaking: tools
	@git cat-file -e "$(AGAINST)^{commit}" || { echo "$(AGAINST) cannot be read, so nothing was compared" >&2; exit 1; }
	@if git cat-file -e "$(AGAINST):packages/protobuf/buf.yaml" 2>/dev/null; then \
	  gitdir=$$(cd "$$(git rev-parse --git-common-dir)" && pwd) && commit=$$(git rev-parse "$(AGAINST)") && \
	  cd $(PROTO) && $(BIN)/buf breaking --against "$$gitdir#format=git,ref=$$commit,subdir=packages/protobuf"; \
	else echo "No Protobuf contracts at $(AGAINST): nothing to compare"; fi

fmt-check:
	@test -z "$$(gofmt -l cmd internal migrations)" || { gofmt -l cmd internal migrations; exit 1; }
vet:
	go vet ./...
staticcheck: $(BIN)/staticcheck
	$(BIN)/staticcheck ./...
# The license of every module that is built in, compared with the reviewed inventory.
licenses:
	node tools/check-licenses.mjs
test:
	go test -count=1 ./...
race:
	go test -race -count=1 ./...
# What the race detector would falsify or make too slow: memory during a flood, and a thousand programs.
# A test that is gone or was skipped is a failure too, since "go test" is content without it.
LIMITS := TestFlood TestManyPrograms
limits:
	$(call must-pass,$(LIMITS))
# What only Linux can show, and what a program finds open there. Elsewhere this fails, since the first two are skipped.
LINUX_ONLY := TestNoNewRights TestOrphansAreReaped TestProgramGetsNothingElse TestSearchThatFails
linux-only:
	$(call must-pass,$(LINUX_ONLY))
define must-pass
	@log=$$(mktemp); status=0; for t in $(1); do \
	  go test -v -count=1 -run "^$$t$$" ./internal/supervisor >"$$log" 2>&1 || status=1; cat "$$log"; \
	  grep -q "^--- PASS: $$t " "$$log" || { echo "$$t did not pass" >&2; status=1; }; \
	done; exit $$status
endef
FUZZTIME ?= 30s
# Without a limit, most of a short run goes into making one interesting input smaller.
FUZZ := go test -run '^$$' -fuzztime $(FUZZTIME) -fuzzminimizetime 1x -fuzz
fuzz:
	$(FUZZ) FuzzNormalizePath ./internal/workspacefs
	$(FUZZ) FuzzParse ./internal/canon
	$(FUZZ) FuzzRedactor ./internal/redact
	$(FUZZ) FuzzRunSpecDecoding ./internal/wire

check: fmt-check vet staticcheck lint-proto licenses test
