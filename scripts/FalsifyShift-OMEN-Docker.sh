#!/usr/bin/env bash
# Run with bash on Ubuntu from the FalsifyShift checkout. Keep the terminal open.
set +x
set -euo pipefail
umask 077
die(){ printf '%s\n' "$*" >&2; exit 1; }
expected=$(git rev-parse --verify refs/remotes/origin/main) || die "Fetch origin/main before launching."
[[ $(git rev-parse HEAD) == "$expected" ]] || die "Use the verified checkout $expected"
git diff --quiet HEAD -- || die "Use a clean checkout."
for tool in npm node systemd-inhibit tirion nvidia-smi python3 curl docker; do
  command -v "$tool" >/dev/null || die "Missing $tool"
done
[[ $(node -p 'process.versions.node.split(".")[0]') == 24 ]] || die 'Use Node 24.'
[[ -r ${1:-} && -f $1 ]] || die 'Provide the local Qwen3-4B Q4_K_M GGUF file as argument 1.'
model=$(realpath "$1")
check_power(){
  grep -qsx '1' /sys/class/power_supply/*/online || die 'No online AC supply detected.'
  nvidia-smi --query-gpu=name --format=csv,noheader | grep -q 'RTX 5050' || die 'RTX 5050 unavailable.'
}
check_power
systemd-inhibit --what=idle:sleep:handle-lid-switch true
[[ ! -e runs/night-shift.jsonl && ! -e runs/night-shift.log && ! -e runs/night-shift.sqlite ]] || die 'Existing run files found. Preserve them and use a fresh checkout.'
proof=$(mktemp -d /tmp/falsify-preflight.XXXXXXXX)
echo "Private preflight directory $proof"
unset TIRION_VORTEX_TOKEN TIRION_VORTEX_SERVER_URL TIRION_VORTEX_ORGANIZATION TIRION_VORTEX_PROJECT TIRION_VORTEX_CLOUD OMEGA_API_KEY
token=${SONAR_TOKEN:-}
unset SONAR_TOKEN
npm ci --ignore-scripts
[[ -x /usr/bin/git ]] || die "Ubuntu Git missing"
if [[ -z "$token" ]]; then
  read -rsp 'SonarQube token (hidden, local only) ' token </dev/tty
  printf '\n'
fi
[[ -n "$token" ]] || die 'Missing token.'
printf '%s' "$token" | tirion vortex setup --cloud eu --organization ananthkumar1810 --project AnanthKumar1810_wemakedevs-nightshift
tirion vortex status
export OMEGA_BASE_URL=http://127.0.0.1:8080/v1 OMEGA_MODEL=qwen3-4b OMEGA_HEALTH_URL=http://127.0.0.1:8080/health
python3 - <<'PY'
import socket
with socket.socket() as s:
    s.bind(('127.0.0.1',8080))
PY
image=ghcr.io/ggml-org/llama.cpp:server-cuda
docker info >/dev/null
docker pull "$image"
image_id=$(docker image inspect --format '{{.Id}}' "$image")
printf 'Using %s\n' "$image_id"
container=$(docker run --detach --rm --gpus all \
  --publish 127.0.0.1:8080:8080 \
  --mount "type=bind,src=$model,dst=/models/qwen.gguf,readonly" \
  "$image_id" -m /models/qwen.gguf --host 0.0.0.0 --port 8080 --alias "$OMEGA_MODEL" \
  --ctx-size 8192 --parallel 1 --n-gpu-layers 99 --jinja \
  --chat-template-kwargs '{"enable_thinking":false}')
cleanup(){
  docker logs "$container" >"$proof/server.log" 2>&1 || true
  docker stop "$container" >/dev/null 2>&1 || true
}
trap cleanup EXIT
for _ in {1..120}; do
  [[ $(docker inspect --format '{{.State.Running}}' "$container") == true ]] || die 'Server startup failed.'
  if curl -fs --max-time 2 "$OMEGA_HEALTH_URL" >/dev/null; then break; fi
  sleep 1
done
curl -fsS --max-time 3 "$OMEGA_HEALTH_URL"
nvidia-smi
docker top "$container" -eo pid | awk 'NR>1 {print $1}' > "$proof/model-pids"
nvidia-smi --query-compute-apps=pid --format=csv,noheader,nounits | grep -Fx -f "$proof/model-pids" >/dev/null || die 'Container not found on GPU.'
export SONAR_TOKEN="$token"
unset token
node --import tsx --input-type=module - "$expected" <<'JS'
import {SonarClient} from './src/adapters/sonar-client.ts';
const c=new SonarClient({organization:'ananthkumar1810',projectKey:'AnanthKumar1810_wemakedevs-nightshift',token:process.env.SONAR_TOKEN,timeoutMs:15000});
const gate=await c.fetchQualityGateStatus(process.argv[2]);
const issues=await c.fetchOpenIssues();
console.log('Gate',gate.status,gate.analyzedRevision,'issue query',issues.status,issues.issues.length);
if(!gate.passed||issues.status!=='OK'||issues.issues.length)process.exitCode=1;
JS
# Ctrl+C in a separate process group leaves the parent and model server running.
python3 - "$proof" <<'PY'
import json,os,pathlib,signal,subprocess,sys,threading
directory=pathlib.Path(sys.argv[1])
cmd=['npm','run','demo:pull-the-plug','--','--output-dir',str(directory/'live-smoke')]
def invoke(first):
    p=subprocess.Popen(cmd,stdout=subprocess.PIPE,text=True,start_new_session=True)
    def stop():
        try: os.killpg(p.pid,signal.SIGKILL)
        except ProcessLookupError: pass
    guard=threading.Timer(240,stop)
    guard.start()
    interrupted=False
    result=None
    try:
        with (directory/('interrupt.log' if first else 'resume.log')).open('w') as log:
            for line in p.stdout:
                print(line,end='',flush=True)
                log.write(line)
                if first and 'CHECKPOINT 2 SAVED TO SQLITE' in line:
                    os.killpg(p.pid,signal.SIGINT)
                    interrupted=True
                if line.startswith('{"resumed":'): result=json.loads(line)
        code=p.wait()
        if first:
            if not interrupted or code not in (-signal.SIGINT,130) or result: sys.exit('Live interruption test failed')
        elif code or not result or not result['resumed'] or result['status']!='COMPLETED' or result['skippedStages']!=['triage','investigate'] or result['executedStages']!=['repair','verify','record'] or result['verdict']!='CONFIRMED_POLLUTER':
            sys.exit('Live recovery or diagnosis failed')
    finally:
        guard.cancel()
        if p.poll() is None: stop()
invoke(True)
invoke(False)
PY
check_power
[[ $(docker inspect --format '{{.State.Running}}' "$container") == true ]] || die 'Server exited.'
curl -fsS --max-time 3 "$OMEGA_HEALTH_URL"
git diff --quiet HEAD -- || die 'Checkout changed during preflight.'
[[ $(git rev-parse HEAD) == "$expected" ]] || die 'Revision changed during preflight.'
TZ=Asia/Kolkata date '+Starting 6h15m patrol at %F %T IST'
state=$(mktemp -d)
printf 'Private recovery store %s/night-shift.sqlite\n' "$state"
systemd-inhibit --what=idle:sleep:handle-lid-switch npm run nightshift -- start --repo . --targets fixtures/patrol.json --store "$state/night-shift.sqlite" --hours 6.25 --run-id qualify-20261223 --output-dir runs
npm run verify-run -- --log runs/night-shift.jsonl
node --input-type=module <<'JS'
import fs from 'node:fs';
const rows=fs.readFileSync('runs/night-shift.jsonl','utf8').trim().split('\n').map(line=>JSON.parse(line));
for(const stage of ['triage','investigate','repair','verify','record']){
  if(!rows.some(row=>row.phase===stage))throw Error('Missing workflow stage '+stage);
}
console.log('All five stages present. Review the evidence before submission.');
JS
