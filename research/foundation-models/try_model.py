"""Use the trained models locally, without a network or production integration."""
import os
os.environ.setdefault("OPENBLAS_NUM_THREADS","1")
import argparse,json,pathlib
import language,hearing,voice,learning
ROOT=pathlib.Path(__file__).resolve().parent/"checkpoints"
p=argparse.ArgumentParser();p.add_argument("--checkpoints",type=pathlib.Path,default=ROOT)
sub=p.add_subparsers(dest="task",required=True)
q=sub.add_parser("chat");q.add_argument("text")
q=sub.add_parser("transcribe");q.add_argument("wav",type=pathlib.Path)
q=sub.add_parser("speak");q.add_argument("text");q.add_argument("output",type=pathlib.Path)
q=sub.add_parser("review");q.add_argument("features",type=float,nargs=6)
args=p.parse_args()
if args.task=="chat":out={"text":language.restore(args.checkpoints/"language.npz").generate(args.text),"note":"small synthetic-trained language model; no tools"}
elif args.task=="transcribe":
    audio,rate=hearing.read_wav(args.wav);out=hearing.recognize(args.checkpoints/"hearing.npz",audio,rate)
elif args.task=="speak":out=voice.speak(args.checkpoints/"voice.npz",args.text,args.output)
else:out=learning.score(args.checkpoints/"learning.npz",args.features)
print(json.dumps(out,indent=2))
