import json
import unittest
import numpy as np
from codec import load_weights,LATENT,LEVEL
from metacognition import HERE,load_dialogue
from novelty import distance,fit,parity_fixture,run,gate_rollout,recovery_episodes

class NoveltyTests(unittest.TestCase):
    def test_exact_distance(self):
        ref=np.stack([np.ones(LATENT,dtype=np.uint8)*3,np.ones(LATENT,dtype=np.uint8)*10])
        x=np.stack([ref[0],ref[0]+1,ref[1]-2])
        self.assertEqual(distance(x,ref).tolist(),[0,LATENT,4*LATENT])
        with self.assertRaises(ValueError):
            distance(np.ones((1,LATENT))*15,ref)
        with self.assertRaises(ValueError):
            distance(np.ones((1,LATENT),dtype=np.uint8)*15,ref)
    def test_fixed_experiment_reproduces(self):
        actual,ref=run()
        expected=json.loads((HERE/"novelty-results.json").read_text())
        self.assertEqual(actual,expected)
        self.assertEqual(ref,json.loads((HERE/"novelty-reference.json").read_text()))
        self.assertEqual(actual["criteria"]["familiar_retention_pass"],True)
        # Keep the negative results visible: no authorization for production.
        self.assertFalse(all(actual["criteria"]["unknown_pass_by_family"].values()))
        self.assertFalse(all(actual["criteria"]["recovery_pass_by_family"].values()))
    def test_verification_trace(self):
        codec=load_weights(HERE/"synthetic-weights.json")
        p,af=load_dialogue(HERE/"dialogue-synthetic-weights.json")
        ref,limit,_=fit(codec)
        trace=parity_fixture(codec,p,af,ref,limit)
        self.assertEqual(trace,json.loads((HERE/"novelty-parity.json").read_text()))
        self.assertTrue(any(trace["novel"]))
        self.assertTrue(any(trace["veto"]))
        self.assertTrue(any(trace["predictions"]))
        self.assertTrue(all(a==0 for a,b in zip(trace["predictions"],trace["veto"]) if b))
