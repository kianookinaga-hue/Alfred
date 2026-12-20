"""Measure actual PCM arrival from the staging service, never save speech."""
import argparse
import http.client
import json
import os
import time
from urllib.request import Request, urlopen
from urllib.error import HTTPError

p=argparse.ArgumentParser()
p.add_argument("--url", default="http://127.0.0.1:7860")
p.add_argument("--wait", type=int, default=180)
args=p.parse_args()
headers={"Content-Type":"application/json", "X-Alfred-Voice-Token":os.environ["ALFRED_LAB_TOKEN"]}
if os.environ.get("HF_STAGE_AUTH"):
    headers["Authorization"]="Bearer "+os.environ["HF_STAGE_AUTH"]
end=time.monotonic()+args.wait
while True:
    try:
        with urlopen(Request(args.url+"/health",headers=headers),timeout=10) as r:
            assert json.load(r)["ready"]
        break
    except Exception:
        if time.monotonic()>end:
            raise RuntimeError("Staging health check timed out")
        time.sleep(5)
body=json.dumps({"text":"Good afternoon, sir. Your system is ready."}).encode()
unauth={k:v for k,v in headers.items() if k!="X-Alfred-Voice-Token"}
try:
    urlopen(Request(args.url+"/speech",data=body,headers=unauth),timeout=10)
except HTTPError as e:
    if e.code != 401:
        raise
else:
    raise RuntimeError("Speech accepted a missing service token")
start=time.monotonic()
with urlopen(Request(args.url+"/speech", data=body,headers=headers), timeout=90) as response:
    assert response.headers["X-Sample-Rate"]=="48000"
    assert response.headers["X-PCM-Format"]=="s16le"
    n=0; first=None; peak=0
    while True:
        data=response.read1(4096)
        if not data:
            break
        n+=len(data)
        if first is None and n>=1920:
            first=time.monotonic()-start
        peak=max(peak,max(data))
        if n>48000*2*60:
            raise RuntimeError("Oversized speech")
elapsed=time.monotonic()-start
if not first or n<48000*2*.25 or n%2 or not peak:
    raise RuntimeError("No usable PCM output")
seconds=n/(48000*2)
print(json.dumps({"first_20ms_ms":round(first*1000,1),"audio_seconds":round(seconds,2),"rtf":round(elapsed/seconds,3)}))
# Only stage a server faster than realtime in this warm test, and fail closed otherwise.
if elapsed/seconds>=1 or first>2:
    raise RuntimeError("Speech missed the initial staging performance gate")
