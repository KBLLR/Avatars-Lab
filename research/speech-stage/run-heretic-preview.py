"""Run an opt-in Speech Stage preview with an isolated, resident-only MLX lane."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import signal
import socket
import subprocess
import sys
import time
from urllib.request import urlopen


MODEL = "text/qwen3.5-4b-heretic-mlx-mxfp4"
REPOSITORY = "TheCluster/Qwen3.5-4B-Heretic-MLX-mxfp4"
REVISION = "e4b5f5774588676976564333a9a9bb68e4888ef1"
WEIGHT_SHA256 = "ffc316749f43529107b7b921801070f15c3123c5082475b1d9837cdeddff0527"
HOUSE = Path(__file__).resolve().parents[2]


def verify_snapshot(directory: Path) -> None:
    receipt = json.loads((directory / "download-receipt.json").read_text())
    if receipt["repository"] != REPOSITORY or receipt["revision"] != REVISION:
        raise ValueError("The Heretic download receipt does not match the pinned revision.")
    weights = next(row for row in receipt["files"] if row["path"] == "model.safetensors")
    if weights["sha256"] != WEIGHT_SHA256:
        raise ValueError("The Heretic receipt does not match the pinned weight hash.")
    for row in receipt["files"]:
        path = directory / row["path"]
        if path.parent != directory or path.is_symlink() or path.suffix == ".py":
            raise ValueError(f"Unexpected snapshot path: {row['path']}")
        digest = hashlib.sha256()
        with path.open("rb") as stream:
            for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                digest.update(chunk)
        if path.stat().st_size != row["bytes"] or digest.hexdigest() != row["sha256"]:
            raise ValueError(f"Snapshot verification failed: {row['path']}")


def health(port: int, path="/health"):
    with urlopen(f"http://127.0.0.1:{port}{path}", timeout=3) as response:
        return json.load(response)


def pressure_normal():
    return subprocess.check_output(
        ["/usr/sbin/sysctl", "-n", "kern.memorystatus_vm_pressure_level"], text=True
    ).strip() == "1"


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def wait_ready(process, port, matches, timeout, path="/health"):
    deadline = time.monotonic() + timeout
    while process.poll() is None and time.monotonic() < deadline:
        if not pressure_normal():
            raise RuntimeError("Memory pressure changed during preview startup.")
        try:
            if matches(health(port, path)):
                return
        except (OSError, ValueError):
            pass
        time.sleep(0.5)
    raise RuntimeError(f"Preview component on port {port} did not become ready. See its log.")


def isolated_worker(registry_path: Path, port: int):
    os.environ["COUNCIL_EVENT_BUS_URL"] = "http://127.0.0.1:0"
    from fastapi.responses import JSONResponse
    import uvicorn
    try:
        from mlx_services.shared import registry_client
    except ImportError:
        import registry_client
    from app.handler import model_handler
    from app.loaded_model_guard import create_app

    registry_client._client = registry_client.RegistryClient(registry_path)
    model_handler.MODEL_ZOO_PATH = registry_path.parent / "models"
    app = create_app()

    async def scoped_app(scope, receive, send):
        if scope["type"] == "http" and (scope["method"], scope["path"]) not in {
            ("GET", "/health"), ("POST", "/v1/responses/resident"),
        }:
            response = JSONResponse({"error": "Route unavailable in the Speech Stage worker."}, status_code=404)
            return await response(scope, receive, send)
        return await app(scope, receive, send)

    uvicorn.run(scoped_app, host="127.0.0.1", port=port, lifespan="on")


def launch(args):
    if not pressure_normal():
        raise RuntimeError("Memory pressure must be normal before starting the optional model.")
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", args.port))
    args.report_dir = args.report_dir.resolve()
    args.report_dir.mkdir(parents=True, exist_ok=True)
    if any(args.report_dir.iterdir()):
        raise ValueError("Choose a new or empty preview evidence directory.")
    volume = args.model_dir.resolve(strict=True)
    verify_snapshot(volume)
    repo = (HOUSE.parents[1] / "core-x").resolve().parent
    service_root = repo / "mlx-services"
    llm_dir = service_root / "mlx-llm"
    gateway_dir = service_root / "gateway"
    ports = {args.port}
    while len(ports) < 3:
        ports.add(free_port())
    worker_port, gateway_port = sorted(ports - {args.port})
    worker_registry = args.report_dir / "isolated-registry.json"
    gateway_routes = args.report_dir / "isolated-routes.json"
    model_link = args.report_dir / "models" / MODEL
    model_link.parent.mkdir(parents=True, exist_ok=True)
    model_link.symlink_to(volume, target_is_directory=True)
    worker_registry.write_text(json.dumps({"models": {MODEL: {
        "type": "llm", "source": {"type": "local", "repo_id": REPOSITORY},
        "local": {"path": str(volume)}, "serving": {"model_type": "lm"},
        "capabilities": ["chat"],
    }}}))
    gateway_routes.write_text(json.dumps({
        "services": {"mlx-llm": {"port": worker_port, "health": "/health"}},
        "routes": [{"path": "/v1/responses/resident", "service": "mlx-llm", "methods": ["POST"],
                    "enforce_methods": True, "streaming": True}],
    }))
    env = dict(os.environ, HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", PYTHONDONTWRITEBYTECODE="1")
    for key in ("COREX_MODEL_SWITCH_SOCKET", "COREX_INTERNAL_MODELS_ROOT", "ZOO_ENV", "MLX_ENV"):
        env.pop(key, None)
    worker_env = dict(env, MLX_LLM_DEFAULT_MODEL=MODEL,
                      PYTHONPATH=os.pathsep.join(map(str, (repo, repo / "core-x", service_root / "shared"))))
    owned = []

    def start(name, command, cwd, environment):
        with (args.report_dir / f"{name}.log").open("a") as log:
            process = subprocess.Popen(command, cwd=cwd, env=environment, stdin=subprocess.DEVNULL,
                                       stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
        owned.append(process)
        return process

    try:
        worker = start("mlx-llm", [str(llm_dir / ".venv/bin/python"), str(Path(__file__).resolve()),
                                   "--worker", str(worker_registry), str(worker_port)], llm_dir, worker_env)
        wait_ready(worker, worker_port, lambda data: data.get("model_loaded") and data.get("current_model") == MODEL, 180)
        gateway = start("gateway", [str(gateway_dir / ".venv/bin/python"), "-m", "uvicorn", "app.main:app",
                                    "--host", "127.0.0.1", "--port", str(gateway_port)], gateway_dir,
                        dict(env, MLX_GATEWAY_ROUTES_FILE=str(gateway_routes), MLX_GATEWAY_PORT=str(gateway_port)))
        wait_ready(gateway, gateway_port, lambda data: data.get("services", {}).get("mlx-llm", {}).get("current_model") == MODEL, 20)
        preview = start("avatar-labs", [shutil.which("npm"), "run", "dev:ui", "--", "--host", "127.0.0.1",
                                        "--strictPort", "--port", str(args.port)], HOUSE,
                        dict(env, AVATAR_LABS_DEV_PORT=str(args.port),
                             AVATAR_LABS_SPEECH_STAGE_HERETIC_GATEWAY_URL=f"http://127.0.0.1:{gateway_port}"))
        wait_ready(preview, args.port,
                   lambda data: data.get("services", {}).get("mlx-llm", {}).get("current_model") == MODEL,
                   20, path="/api/speech-stage/heretic/health")
        print(f"Speech Stage Heretic preview: http://127.0.0.1:{args.port}/speech-stage.html", flush=True)
        print(f"Isolated Gateway: {gateway_port}. Evidence: {args.report_dir}", flush=True)
        while all(process.poll() is None for process in owned):
            if not pressure_normal():
                raise RuntimeError("Memory pressure changed. Closing the isolated preview.")
            time.sleep(2)
        raise RuntimeError("An isolated preview component exited. See its log.")
    finally:
        for process in reversed(owned):
            if process.poll() is None:
                os.killpg(process.pid, signal.SIGTERM)
                try:
                    process.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    os.killpg(process.pid, signal.SIGKILL)
                    process.wait()


def stop_preview(_signum, _frame):
    raise KeyboardInterrupt


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "--worker":
        isolated_worker(Path(sys.argv[2]), int(sys.argv[3]))
    else:
        parser = argparse.ArgumentParser(description=__doc__)
        parser.add_argument("--model-dir", type=Path, required=True)
        parser.add_argument("--report-dir", type=Path, required=True)
        parser.add_argument("--port", type=int, default=15290)
        signal.signal(signal.SIGTERM, stop_preview)
        try:
            launch(parser.parse_args())
        except KeyboardInterrupt:
            pass
