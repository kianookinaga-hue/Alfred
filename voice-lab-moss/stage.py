"""Stage on CPU Basic only; never enable a subscription or upgrade hardware."""
import os
import secrets
import subprocess
import sys
import time
from huggingface_hub import HfApi
api=HfApi(token=os.environ["HF_TOKEN"])
repo="Vengeance2004/Alfred-Voice-Moss-Lab"
api.create_repo(repo_id=repo, repo_type="space", space_sdk="docker",
                private=True, exist_ok=True)
info=api.space_info(repo)
if not info.private:
    raise RuntimeError("Refusing to publish a private voice reference to a non-private Space")
runtime=api.get_space_runtime(repo)
hardware=getattr(runtime.hardware,"value",runtime.hardware)
requested=getattr(runtime.requested_hardware,"value",runtime.requested_hardware)
if hardware not in (None,"cpu-basic") or requested not in (None,"cpu-basic"):
    raise RuntimeError("Refusing non-basic CPU hosting")
token=secrets.token_urlsafe(32)
api.add_space_secret(repo, key="ALFRED_LAB_TOKEN", value=token)
api.upload_folder(repo_id=repo,repo_type="space", folder_path="voice-lab-moss",
                  allow_patterns=["Dockerfile","engine.py","server.py","model_profile.py","README.md","reference.mp3"])
url="https://vengeance2004-alfred-voice-moss-lab.hf.space"
env=dict(os.environ,ALFRED_LAB_TOKEN=token,HF_STAGE_AUTH=os.environ["HF_TOKEN"])
subprocess.run([sys.executable,"voice-lab-moss/smoke.py","--url",url,"--wait","720"],env=env,check=True)
print("Private CPU staging inference verified; live Alfred unchanged.")

