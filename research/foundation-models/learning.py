"""Bounded neural review-priority learning experiment. Offline labeled fixtures,
explicit feedback batch, held-out validation and rollback. No self-modification,
production writes, code execution, tool calls or inferred consent."""
import numpy as np
from neural import MLP,seed,save,softmax,cross_entropy,mlp_from_checkpoint
FEATURES=["recent_error","memory_uncertainty","stale_review","task_conflict","repeat_correction","resource_pressure"]
def create_examples(rng,n,drift=False):
    x=rng.uniform(0,1,(n,len(FEATURES))).astype(np.float32)
    # Engineering feedback labels only; not moral value or human emotions.
    weights=np.array([1.8,1.4,.9,1.5,2.0, .2] if drift else [1.8,1.3,1.2,1.5,.3,.4])
    score=x@weights + .25*x[:,0]*x[:,4]
    labels=(score>float(weights.sum()*.52)).astype(np.int64)
    return x,labels
def evaluate(model,x,y):
    scores=model.predict(x);return {"loss":cross_entropy(scores,y),"accuracy":float((scores.argmax(1)==y).mean())}
def propose_update(model,feedback_x,feedback_y,validation_x,validation_y,anchor_x,anchor_y,rng,replay_x=None,replay_y=None):
    if len(feedback_x)<16:raise ValueError("Minimum 16 labeled feedback examples")
    if not np.all(np.isfinite(feedback_x)) or not np.all((feedback_x>=0)&(feedback_x<=1)):raise ValueError("Invalid features")
    if set(np.unique(feedback_y))-set([0,1]):raise ValueError("Invalid labels")
    before=evaluate(model,validation_x,validation_y);anchor_before=evaluate(model,anchor_x,anchor_y)
    candidate=model.copy()
    # Rehearse a bounded sample from the ORIGINAL training set, not the holdout.
    # This reduces forgetting as the feedback distribution changes.
    train_x,train_y=feedback_x,feedback_y
    if replay_x is not None:
        sample=rng.choice(len(replay_x),min(len(replay_x),len(feedback_x)),replace=False)
        train_x=np.concatenate([feedback_x,replay_x[sample]])
        train_y=np.concatenate([feedback_y,replay_y[sample]])
    candidate.train(train_x,train_y,rng,epochs=30,batch=48,lr=.0015)
    after=evaluate(candidate,validation_x,validation_y);anchor_after=evaluate(candidate,anchor_x,anchor_y)
    # Candidate must genuinely improve newer held-out evidence without materially
    # degrading an independent anchor set. Otherwise keep the original network.
    accepted=after["loss"]<before["loss"]-.005 and after["accuracy"]>=before["accuracy"] and anchor_after["accuracy"]>=anchor_before["accuracy"]-.08 and anchor_after["loss"]<=anchor_before["loss"]+.20
    report={"accepted":bool(accepted),"validation_before":before,"validation_candidate":after,"anchor_before":anchor_before,"anchor_candidate":anchor_after}
    return (candidate if accepted else model),report
def train_model(path):
    rng=seed(505)
    x,y=create_examples(rng,1200);anchor_x,anchor_y=create_examples(rng,350)
    m=MLP(len(FEATURES),16,2,rng);m.train(x,y,rng,epochs=45,batch=64,lr=.003)
    feedback_x,feedback_y=create_examples(rng,800,True);validation_x,validation_y=create_examples(rng,350,True)
    updated,report=propose_update(m,feedback_x,feedback_y,validation_x,validation_y,anchor_x,anchor_y,rng,replay_x=x,replay_y=y)
    save(path,updated.p,features=FEATURES,version=2 if report["accepted"] else 1)
    return {"architecture":"neural review-priority scorer with validated supervised updates","parameters":sum(v.size for v in updated.p.values()),"initial_train_examples":len(x),"feedback_examples":len(feedback_x),"independent_validation_examples":len(validation_x),"anchor_examples":len(anchor_x),**report}
def score(path,values):
    m,d=mlp_from_checkpoint(path);x=np.array(values,np.float32)
    if x.shape!=(len(FEATURES),) or not np.all(np.isfinite(x)) or not np.all((x>=0)&(x<=1)):raise ValueError("Supply six normalized feature values")
    p=softmax(m.predict(x[None,:]))[0]
    return {"review_score":round(float(p[1]),4),"recommendation":"review" if p[1]>.7 else "hold","version":int(d["version"]),"note":"research score only; no action is executed"}
