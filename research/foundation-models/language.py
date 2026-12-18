"""Randomly initialized neural autoregressive word-level language experiment."""
import re
import numpy as np
from neural import Adam,dense,softmax,cross_entropy,save,load,seed
SPECIAL=["<pad>","<unk>","<user>","<assistant>","<end>"]
# Original authored synthetic conversation pairs. The model never performs tools.
TOPICS={
 "calendar":("calendar","schedule",["i can review the calendar when you ask","i can help organize your schedule","let us check the calendar together"]),
 "notes":("notes","journal",["i can help organize your notes","let us write a clear journal entry","i can help you review the notes"]),
 "research":("research","knowledge",["let us verify the sources before accepting a claim","i can help study a question using evidence","we should record what we learn and check the sources"]),
 "diagnostics":("diagnostics","system",["i can review the system status and report uncertainty","let us check the system before making changes","i can help identify faults in the system"]),
 "conversation":("conversation","voice",["i am ready to listen","you can speak naturally when the microphone is enabled","i can listen and ask when words are unclear"]),
 "memory":("memory","facts",["i can help recall information you have confirmed","we should distinguish a remembered fact from a guess","i can help organize information in memory"]),
}
PROMPTS=[
 "could you help with the {a}","i want to review the {a}","let us work on the {b}","can we check the {b} today",
 "please help me with the {a}","i need assistance with the {b}","what can we do about the {a}","i would like to look at the {b}",
 "help me understand the {a}","can you assist with the {b}","let us discuss the {a}","i have a question about the {b}",
 "i am thinking about the {a}","would you help with the {b}","what should we consider about the {a}"]
NATURAL=[
 ("good morning","good morning. i am ready to help."),
 ("hello alfred","hello. i am listening."),
 ("hold on a moment","of course. take your time."),
 ("thank you alfred","you are welcome."),
 ("are you certain","i should not claim certainty without evidence."),
 ("i do not understand","let us clarify that together."),
 ("please wait","of course. i will wait."),
 ("that is not what i said","i may have misunderstood. please clarify."),
 ("can you think for yourself","i can evaluate bounded options but i cannot establish consciousness."),
 ("what if you do not know","i should say when information is uncertain."),
 ("i need a break","take your time."),
 ("good evening","good evening. i am ready to help."),
 ("do you know everything","no. i can make mistakes and should check evidence."),
 ("stop","of course. i will stop."),
 ("continue","of course. let us continue."),
 ("can you change yourself","model updates require tested and authorized changes."),
]
def tokenize(s):return re.findall(r"<[a-z]+>|[a-z0-9]+(?:'[a-z]+)?|[^\w\s]",s.lower())
def corpus():
    train=[];hold=[]
    for _,(a,b,replies) in TOPICS.items():
        for i,template in enumerate(PROMPTS):
            for j,reply in enumerate(replies):
                pair=(template.format(a=a,b=b),reply+".")
                (hold if i>=12 else train).append(pair)
    train+=NATURAL[:12]*3;hold+=NATURAL[12:]
    return train,hold
def prepare(pairs,vocab,context):
    lookup={w:i for i,w in enumerate(vocab)}
    x=[];y=[]
    for q,a in pairs:
        tokens=["<user>"]+tokenize(q)+["<assistant>"]+tokenize(a)+["<end>"]
        ids=[lookup.get(w,1) for w in tokens]
        start=tokens.index("<assistant>")+1
        for i in range(start,len(ids)):
            x.append(([0]*context+ids[:i])[-context:]);y.append(ids[i])
    return np.array(x,np.int64),np.array(y,np.int64)
class Language:
    def __init__(self,vocab,context=8,emb=18,hidden=56,rng=None,p=None):
        self.vocab=list(vocab);self.lookup={w:i for i,w in enumerate(self.vocab)};self.context=context
        self.p=p if p is not None else {"emb":dense(rng,len(vocab),emb),"w1":dense(rng,context*emb,hidden),"b1":np.zeros(hidden,np.float32),"w2":dense(rng,hidden,len(vocab)),"b2":np.zeros(len(vocab),np.float32)}
    def forward(self,x):
        z=self.p["emb"][x].reshape(len(x),-1);h=np.tanh(z@self.p["w1"]+self.p["b1"])
        return h@self.p["w2"]+self.p["b2"],z,h
    def train(self,x,y,rng,epochs=55):
        opt=Adam(self.p,.004)
        for _ in range(epochs):
            order=rng.permutation(len(x))
            for j in range(0,len(x),96):
                idx=order[j:j+96];batch=x[idx];target=y[idx];logits,z,h=self.forward(batch)
                grad=softmax(logits);grad[np.arange(len(target)),target]-=1;grad/=len(target)
                dh=(grad@self.p["w2"].T)*(1-h*h)
                de=(dh@self.p["w1"].T).reshape(len(batch),self.context,-1);e=np.zeros_like(self.p["emb"])
                np.add.at(e,batch,de)
                opt.update({"emb":e,"w1":z.T@dh,"b1":dh.sum(0),"w2":h.T@grad,"b2":grad.sum(0)})
    def generate(self,text,max_words=24):
        ids=[self.lookup.get(w,1) for w in ["<user>"]+tokenize(text)+["<assistant>"]];out=[]
        for _ in range(max_words):
            x=np.array([([0]*self.context+ids)[-self.context:]])
            score=self.forward(x)[0][0];score[:4]=-np.inf
            selected=int(np.argmax(score))
            if selected==4:break
            ids.append(selected);out.append(self.vocab[selected])
        return re.sub(r"\s+([.!?,;:])",r"\1"," ".join(out))
def train_model(path):
    rng=seed(101);pairs,hold=corpus()
    vocab=SPECIAL+sorted({w for q,a in pairs for w in tokenize(q)+tokenize(a)}-set(SPECIAL))
    model=Language(vocab,rng=rng);x,y=prepare(pairs,vocab,model.context);tx,ty=prepare(hold,vocab,model.context)
    initial=cross_entropy(model.forward(tx)[0],ty);model.train(x,y,rng)
    final=cross_entropy(model.forward(tx)[0],ty)
    save(path,model.p,vocab=vocab,context=model.context)
    return {"architecture":"8-token autoregressive neural language model","parameters":sum(v.size for v in model.p.values()),"training_pairs":len(pairs),"heldout_pairs":len(hold),"initial_perplexity":round(float(np.exp(initial)),3),"heldout_perplexity":round(float(np.exp(final)),3),"samples":{q:model.generate(q) for q in ["good morning","please help me with the calendar","would you help with the journal","are you certain"]}}
def restore(path):
    d=load(path);return Language(d.pop("vocab"),int(d.pop("context")),p=d)
