"""Checkpoint and algorithm checks; no network or external models."""
import os
os.environ.setdefault("OPENBLAS_NUM_THREADS","1")
import unittest
import json
import pathlib
import tempfile
import wave
import numpy as np
from neural import MLP,seed,load,softmax
import language,hearing,voice,learning
ROOT=pathlib.Path(__file__).resolve().parent
CHECK=ROOT/"checkpoints"
class ModelTests(unittest.TestCase):
    def test_from_scratch_gradient_reduces_loss(self):
        rng=seed(1)
        x=np.array([[-1,-1],[-1,1],[1,-1],[1,1]],np.float32)
        y=np.array([0,1,1,0])
        m=MLP(2,12,2,rng)
        initial=m.gradients(x,y)[0]
        m.train(x,y,rng,epochs=300,batch=4,lr=.012)
        self.assertLess(m.gradients(x,y)[0],initial*.25)
        self.assertTrue(np.array_equal(m.predict(x).argmax(1),y))
    def test_four_trained_checkpoints(self):
        for name in ("language","hearing","voice","learning"):
            d=load(CHECK/(name+".npz"))
            for k in ("w1","b1","w2","b2"):
                self.assertIn(k,d);self.assertTrue(np.isfinite(d[k]).all())
    def test_language_checkpoint_generates_bounded_text(self):
        m=language.restore(CHECK/"language.npz")
        self.assertEqual(m.generate("good morning"),"good morning. i am ready to help.")
        self.assertLessEqual(len(language.tokenize(m.generate("unknown foreign words",max_words=12))),12)
        metrics=json.loads((CHECK/"metrics.json").read_text())["models"]["language"]
        self.assertLess(metrics["heldout_perplexity"],metrics["initial_perplexity"])
    def test_hearing_synthetic_evaluation_and_silence(self):
        # Scope-specific check, not a general human ASR accuracy claim.
        m=json.loads((CHECK/"metrics.json").read_text())["models"]["hearing"]
        self.assertGreater(m["heldout_accuracy"],.3)
        self.assertEqual(m["heldout_voice"],hearing.TEST_VOICE)
        result=hearing.recognize(CHECK/"hearing.npz",np.zeros(16000,np.float32))
        self.assertIn(result["word"],["silence","uncertain"])
        self.assertTrue(np.isfinite(hearing.features(np.zeros(1600))).all())
    def test_voice_creates_valid_bounded_pcm(self):
        with tempfile.TemporaryDirectory() as tmp:
            path=pathlib.Path(tmp)/"test.wav"
            info=voice.speak(CHECK/"voice.npz","alfred is ready",path)
            self.assertGreater(info["seconds"],.5)
            self.assertGreater(info["peak"],.01)
            with wave.open(str(path),"rb") as w:
                self.assertEqual(w.getframerate(),16000)
                self.assertEqual(w.getnchannels(),1)
                self.assertEqual(w.getsampwidth(),2)
                self.assertGreater(w.getnframes(),1600)
            with self.assertRaises(ValueError):voice.speak(CHECK/"voice.npz","notinvocabulary",path)
    def test_learning_rejects_harmful_feedback_and_keeps_weights(self):
        rng=seed(9);x,y=learning.create_examples(rng,600)
        m=MLP(len(learning.FEATURES),16,2,rng)
        m.train(x,y,rng,epochs=40,lr=.003)
        vx,vy=learning.create_examples(rng,120)
        fx,fy=learning.create_examples(rng,500)
        old={k:v.copy() for k,v in m.p.items()}
        result,report=learning.propose_update(m,fx,1-fy,vx,vy,vx,vy,rng)
        self.assertFalse(report["accepted"])
        self.assertIs(result,m)
        for k in old:self.assertTrue(np.array_equal(old[k],m.p[k]))
    def test_learning_score_does_not_act_and_enforces_feature_bounds(self):
        res=learning.score(CHECK/"learning.npz",[.8,.8,.8,.8,.8,.2])
        self.assertTrue(0<=res["review_score"]<=1)
        self.assertIn(res["recommendation"],["review","hold"])
        with self.assertRaises(ValueError):learning.score(CHECK/"learning.npz",[99,0,0,0,0,0])
if __name__=="__main__":unittest.main()
