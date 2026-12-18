"""Offline training entrypoint. Each network starts from random parameters."""
import os
os.environ.setdefault("OPENBLAS_NUM_THREADS","1")
os.environ.setdefault("OMP_NUM_THREADS","1")
import json
import time
import pathlib
import argparse
import language,hearing,voice,learning
ROOT=pathlib.Path(__file__).resolve().parent
def train_all(output):
    output.mkdir(parents=True,exist_ok=True);report={"scope":"original randomly initialized small offline research models; synthetic datasets; no pretrained inference or production replacement","models":{}}
    for name,module in [("language",language),("hearing",hearing),("voice",voice),("learning",learning)]:
        start=time.monotonic();r=module.train_model(output/(name+".npz"));r["training_seconds"]=round(time.monotonic()-start,2);report["models"][name]=r
        print(name,json.dumps(r),flush=True)
    report["voice_sample"]=voice.speak(output/"voice.npz","hello sir alfred is ready",output/"voice-sample.wav")
    (output/"metrics.json").write_text(json.dumps(report,indent=2)+"\n")
    print("All four checkpoint files, metrics, and original synthetic voice sample saved.",flush=True)
def main():
    p=argparse.ArgumentParser();p.add_argument("--output",type=pathlib.Path,default=ROOT/"checkpoints");args=p.parse_args();train_all(args.output)
if __name__=="__main__":main()
