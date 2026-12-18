"""Small NumPy neural primitives. Random initialization, explicit backprop;
no pretrained weights, external inference, ML framework, or network."""
import numpy as np

def seed(s): return np.random.default_rng(s)

class Adam:
    def __init__(self, params, lr=.003):
        self.params=params; self.lr=lr; self.step=0
        self.m={k:np.zeros_like(v) for k,v in params.items()}
        self.v={k:np.zeros_like(v) for k,v in params.items()}
    def update(self, grads):
        self.step+=1
        norm=np.sqrt(sum(float(np.sum(g*g)) for g in grads.values()))
        scale=min(1.,5./max(norm,1e-8))
        for k,g in grads.items():
            g=g*scale;self.m[k]=.9*self.m[k]+.1*g;self.v[k]=.999*self.v[k]+.001*g*g
            self.params[k]-=self.lr*(self.m[k]/(1-.9**self.step))/(np.sqrt(self.v[k]/(1-.999**self.step))+1e-8)

def dense(rng,a,b):
    return (rng.normal(0,np.sqrt(2/(a+b)),(a,b))).astype(np.float32)

def softmax(x):
    z=x-x.max(axis=1,keepdims=True);p=np.exp(z)
    return p/p.sum(axis=1,keepdims=True)

def cross_entropy(logits, y):
    p=softmax(logits)
    return float(-np.log(np.maximum(1e-9,p[np.arange(len(y)),y])).mean())

class MLP:
    def __init__(self, inputs, hidden, outputs, rng, params=None):
        self.p=params if params is not None else {"w1":dense(rng,inputs,hidden),"b1":np.zeros(hidden,np.float32),"w2":dense(rng,hidden,outputs),"b2":np.zeros(outputs,np.float32)}
    def forward(self,x):
        h=np.tanh(x@self.p["w1"]+self.p["b1"])
        return h@self.p["w2"]+self.p["b2"],h
    def predict(self,x): return self.forward(x)[0]
    def gradients(self,x,y,task="classification"):
        logits,h=self.forward(x)
        if task=="classification":
            grad=softmax(logits);loss=float(-np.log(np.maximum(1e-9,grad[np.arange(len(y)),y])).mean())
            grad[np.arange(len(y)),y]-=1;grad/=len(y)
        else:
            diff=logits-y;loss=float(np.mean(diff*diff));grad=2*diff/diff.size
        dh=(grad@self.p["w2"].T)*(1-h*h)
        return loss,{"w1":x.T@dh,"b1":dh.sum(axis=0),"w2":h.T@grad,"b2":grad.sum(axis=0)}
    def train(self,x,y,rng,epochs=30,batch=64,lr=.003,task="classification"):
        opt=Adam(self.p,lr)
        for _ in range(epochs):
            ids=rng.permutation(len(x))
            for j in range(0,len(ids),batch):
                idx=ids[j:j+batch];_,g=self.gradients(x[idx],y[idx],task);opt.update(g)
        return self
    def copy(self): return MLP(0,0,0,None,{k:v.copy() for k,v in self.p.items()})

def save(path, params, **metadata):
    np.savez_compressed(path,**params,**{k:np.asarray(v) for k,v in metadata.items()})

def load(path):
    with np.load(path,allow_pickle=False) as f:return {k:f[k].copy() for k in f.files}

def mlp_from_checkpoint(path):
    data=load(path)
    return MLP(0,0,0,None,{k:data[k] for k in ("w1","b1","w2","b2")}),data
