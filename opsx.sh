#!/usr/bin/env bash

set -Eeuo pipefail

BASE_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
FRONTEND_DIR="$BASE_DIR/frontend"
BACKEND_DIR="$BASE_DIR/backend"

RUNTIME_DIR="${XDG_RUNTIME_DIR:-/tmp}/opsx-${USER}"
FRONTEND_PID="$RUNTIME_DIR/frontend.pid"
FRONTEND_LOG="$RUNTIME_DIR/frontend.log"

API_URL="http://localhost:3000"
FRONTEND_URL="http://localhost:5173"

mkdir -p "$RUNTIME_DIR"


# ==========================================================
# DISPLAY
# ==========================================================

banner() {
    clear 2>/dev/null || true

    printf '\n'
    printf '============================================================\n'
    printf '                       OpsX Manager\n'
    printf '              Operational Assurance Platform\n'
    printf '============================================================\n'
}

ok() {
    printf '  [OK] %s\n' "$1"
}

info() {
    printf '  [INFO] %s\n' "$1"
}

warn() {
    printf '  [WARN] %s\n' "$1"
}

fail() {
    printf '  [ERROR] %s\n' "$1"
}

pause() {
    printf '\nPress Enter to continue...'
    read -r _
}


# ==========================================================
# CHECKS
# ==========================================================

have() {
    command -v "$1" >/dev/null 2>&1
}

preflight() {
    local failed=0

    have docker \
        && ok "Docker available" \
        || { fail "Docker not found"; failed=1; }

    docker compose version >/dev/null 2>&1 \
        && ok "Docker Compose available" \
        || { fail "Docker Compose not available"; failed=1; }

    have node \
        && ok "Node.js available" \
        || { fail "Node.js not found"; failed=1; }

    have npm \
        && ok "npm available" \
        || { fail "npm not found"; failed=1; }

    have curl \
        && ok "curl available" \
        || { fail "curl not found"; failed=1; }

    [ -f "$BASE_DIR/docker-compose.yml" ] \
        && ok "OpsX docker-compose.yml found" \
        || { fail "docker-compose.yml missing"; failed=1; }

    [ -f "$FRONTEND_DIR/package.json" ] \
        && ok "Frontend project found" \
        || { fail "Frontend project missing"; failed=1; }

    if [ "$failed" -ne 0 ]; then
        printf '\nFix the errors above before starting OpsX.\n'
        return 1
    fi
}


# ==========================================================
# HEALTH CHECKS
# ==========================================================

api_is_up() {
    curl -fsS "$API_URL/health" >/dev/null 2>&1
}

frontend_is_up() {
    curl -fsS "$FRONTEND_URL" >/dev/null 2>&1
}

database_is_up() {
    cd "$BASE_DIR"

    docker compose exec -T postgres \
        pg_isready -U opsx -d opsx \
        >/dev/null 2>&1
}


# ==========================================================
# BACKEND
# ==========================================================

start_backend() {
    printf '\nStarting OpsX backend services...\n\n'

    cd "$BASE_DIR"

    docker compose up -d

    info "Waiting for API..."

    for _ in $(seq 1 30); do
        if api_is_up; then
            ok "OpsX API is healthy"
            return 0
        fi

        sleep 1
    done

    warn "API has not become healthy yet."
    printf '\nRecent API logs:\n'
    docker compose logs --tail=20 api
}

stop_backend() {
    printf '\nStopping backend services...\n'

    cd "$BASE_DIR"

    docker compose down

    ok "Backend stopped"
}


# ==========================================================
# FRONTEND
# ==========================================================

start_frontend() {
    printf '\nStarting OpsX frontend...\n\n'

    if frontend_is_up; then
        ok "Frontend already running"
        return 0
    fi

    if [ ! -d "$FRONTEND_DIR/node_modules" ]; then
        info "Installing frontend dependencies..."

        (
            cd "$FRONTEND_DIR"
            npm install
        )
    fi

    rm -f "$FRONTEND_PID"

    (
        cd "$FRONTEND_DIR"

        nohup setsid \
            npm run dev -- --host 0.0.0.0 \
            >"$FRONTEND_LOG" 2>&1 \
            </dev/null &

        echo $! >"$FRONTEND_PID"
    )

    info "Waiting for frontend..."

    for _ in $(seq 1 20); do
        if frontend_is_up; then
            ok "Frontend is running"
            return 0
        fi

        sleep 1
    done

    warn "Frontend did not become ready."

    if [ -f "$FRONTEND_LOG" ]; then
        printf '\nRecent frontend logs:\n'
        tail -n 20 "$FRONTEND_LOG"
    fi
}

stop_frontend() {
    printf '\nStopping frontend...\n'

    if [ -f "$FRONTEND_PID" ]; then
        local pid
        pid="$(cat "$FRONTEND_PID")"

        if kill -0 "$pid" >/dev/null 2>&1; then
            kill -- "-$pid" >/dev/null 2>&1 \
                || kill "$pid" >/dev/null 2>&1 \
                || true

            sleep 1

            ok "Frontend stopped"
        fi

        rm -f "$FRONTEND_PID"
        return
    fi

    if frontend_is_up; then
        warn "Frontend is running but was not started by opsx.sh."
        warn "Stop the existing npm run dev process manually."
    else
        ok "Frontend already stopped"
    fi
}


# ==========================================================
# START / STOP / RESTART
# ==========================================================

start_all() {
    banner

    printf 'Starting OpsX...\n\n'

    preflight

    start_backend
    start_frontend

    printf '\n============================================================\n'
    printf '                    OpsX is running\n'
    printf '============================================================\n'
    printf 'Dashboard:  %s\n' "$FRONTEND_URL"
    printf 'API:        %s\n' "$API_URL"
    printf 'API Health: %s/health\n' "$API_URL"
    printf '============================================================\n'
}

stop_all() {
    banner

    printf 'Stopping OpsX...\n'

    stop_frontend
    stop_backend

    printf '\n'
    ok "OpsX stopped"
    printf 'Database volume was preserved.\n'
}

restart_all() {
    banner

    printf 'Restarting OpsX...\n'

    stop_frontend

    cd "$BASE_DIR"

    docker compose down
    docker compose up -d

    info "Waiting for backend..."

    for _ in $(seq 1 30); do
        if api_is_up; then
            ok "Backend restarted"
            break
        fi

        sleep 1
    done

    start_frontend

    printf '\n'
    ok "OpsX restart complete"

    printf '\nDashboard: %s\n' "$FRONTEND_URL"
}


# ==========================================================
# STATUS
# ==========================================================

status() {
    banner

    printf 'OpsX System Status\n\n'

    cd "$BASE_DIR"

    printf '%s\n' '---------------- Docker Services ----------------'
    docker compose ps -a

    printf '\n%s\n' '---------------- Health Checks -----------------'

    if database_is_up; then
        ok "PostgreSQL healthy"
    else
        fail "PostgreSQL unavailable"
    fi

    if api_is_up; then
        ok "API healthy - $API_URL"
    else
        fail "API unavailable - $API_URL"
    fi

    if frontend_is_up; then
        ok "Frontend healthy - $FRONTEND_URL"
    else
        fail "Frontend unavailable - $FRONTEND_URL"
    fi

    printf '\n%s\n' '---------------- URLs --------------------------'
    printf 'Dashboard: %s\n' "$FRONTEND_URL"
    printf 'API:       %s\n' "$API_URL"
}


# ==========================================================
# LOGS
# ==========================================================

logs_menu() {
    while :; do
        banner

        printf 'View Logs\n\n'
        printf '  1) API\n'
        printf '  2) Worker\n'
        printf '  3) PostgreSQL\n'
        printf '  4) API + Worker\n'
        printf '  5) Frontend\n'
        printf '  0) Back\n\n'

        printf 'Choose: '
        read -r choice

        case "$choice" in
            1)
                cd "$BASE_DIR"
                docker compose logs -f --tail=100 api
                ;;
            2)
                cd "$BASE_DIR"
                docker compose logs -f --tail=100 worker
                ;;
            3)
                cd "$BASE_DIR"
                docker compose logs -f --tail=100 postgres
                ;;
            4)
                cd "$BASE_DIR"
                docker compose logs -f --tail=100 api worker
                ;;
            5)
                if [ -f "$FRONTEND_LOG" ]; then
                    tail -f "$FRONTEND_LOG"
                else
                    warn "No frontend log found."
                    pause
                fi
                ;;
            0)
                return
                ;;
            *)
                warn "Invalid option"
                sleep 1
                ;;
        esac
    done
}


# ==========================================================
# BUILD + TEST
# ==========================================================

build_and_test() {
    banner

    printf 'OpsX Build & Test\n\n'

    info "Building frontend..."

    (
        cd "$FRONTEND_DIR"
        npm run build
    )

    ok "Frontend build passed"

    printf '\n'
    info "Building backend..."

    (
        cd "$BACKEND_DIR"
        npm run build
    )

    ok "Backend build passed"

    printf '\n'
    info "Running backend tests..."

    (
        cd "$BACKEND_DIR"
        npm test
    )

    ok "Backend tests passed"

    printf '\n============================================================\n'
    printf '                 All checks passed\n'
    printf '============================================================\n'
}


# ==========================================================
# REBUILD
# ==========================================================

rebuild_all() {
    banner

    printf 'Rebuilding OpsX...\n\n'

    preflight

    stop_frontend

    cd "$BASE_DIR"

    docker compose down

    info "Rebuilding Docker images..."

    docker compose build --no-cache

    info "Starting backend..."

    docker compose up -d

    for _ in $(seq 1 30); do
        if api_is_up; then
            ok "API healthy"
            break
        fi

        sleep 1
    done

    start_frontend

    printf '\n'
    ok "OpsX rebuild complete"
}


# ==========================================================
# OPEN DASHBOARD
# ==========================================================

open_dashboard() {
    if ! frontend_is_up; then
        warn "Frontend is not running."
        printf 'Start OpsX first.\n'
        return
    fi

    if have cmd.exe; then
        cmd.exe /c start "$FRONTEND_URL" >/dev/null 2>&1 || true
        ok "Dashboard opened in Windows browser"
    elif have xdg-open; then
        xdg-open "$FRONTEND_URL" >/dev/null 2>&1 &
        ok "Dashboard opened"
    else
        printf '\nOpen this URL:\n%s\n' "$FRONTEND_URL"
    fi
}


# ==========================================================
# MAIN MENU
# ==========================================================

main_menu() {
    while :; do
        banner

        printf 'Select an action:\n\n'

        printf '  1) Start OpsX\n'
        printf '     Start database, API, worker and frontend\n\n'

        printf '  2) Restart OpsX\n'
        printf '     Restart the complete platform\n\n'

        printf '  3) Stop OpsX\n'
        printf '     Stop everything safely\n\n'

        printf '  4) Status / Health\n'
        printf '     Check database, API and frontend\n\n'

        printf '  5) View Logs\n'
        printf '     API, worker, database or frontend logs\n\n'

        printf '  6) Build & Test\n'
        printf '     Validate frontend and backend\n\n'

        printf '  7) Rebuild Everything\n'
        printf '     Rebuild Docker images and restart OpsX\n\n'

        printf '  8) Open Dashboard\n'
        printf '     Open OpsX in the browser\n\n'

        printf '  9) Start BOTSv3 Simulation\n'
        printf '     Start Splunk, OpsX and replay with one command\n\n'

        printf '  0) Exit\n\n'

        printf 'Choose: '
        read -r choice

        case "$choice" in
            1)
                start_all
                pause
                ;;
            2)
                restart_all
                pause
                ;;
            3)
                stop_all
                pause
                ;;
            4)
                status
                pause
                ;;
            5)
                logs_menu
                ;;
            6)
                build_and_test
                pause
                ;;
            7)
                rebuild_all
                pause
                ;;
            8)
                open_dashboard
                pause
                ;;
            9)
                bash "$BASE_DIR/scripts/lab/opsx-lab.sh" start
                pause
                ;;
            0)
                exit 0
                ;;
            *)
                warn "Choose one of the listed options."
                sleep 1
                ;;
        esac
    done
}


# ==========================================================
# COMMAND MODE
# ==========================================================

case "${1:-menu}" in
    sim|simulation)
        if (( $# > 1 )); then
            shift
            bash "$BASE_DIR/scripts/lab/opsx-lab.sh" "$@"
        else
            bash "$BASE_DIR/scripts/lab/opsx-lab.sh" start
        fi
        ;;
    start)
        start_all
        ;;
    restart)
        restart_all
        ;;
    stop)
        stop_all
        ;;
    status)
        status
        ;;
    logs)
        logs_menu
        ;;
    test)
        build_and_test
        ;;
    rebuild)
        rebuild_all
        ;;
    open)
        open_dashboard
        ;;
    menu)
        main_menu
        ;;
    *)
        printf 'Usage:\n'
        printf '  %s\n' "$0"
        printf '  %s start\n' "$0"
        printf '  %s restart\n' "$0"
        printf '  %s stop\n' "$0"
        printf '  %s status\n' "$0"
        printf '  %s logs\n' "$0"
        printf '  %s test\n' "$0"
        printf '  %s rebuild\n' "$0"
        printf '  %s open\n' "$0"
        printf '  %s sim [start|status|stop|logs|pause|resume]\n' "$0"
        exit 1
        ;;
esac
