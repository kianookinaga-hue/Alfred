import unittest,json
import numpy as np
from codec import LATENT
from metacognition import HERE,load_dialogue
from response_eligibility import eligible_rollout,run,fixture

class ResponseEligibilityTests(unittest.TestCase):
    def test_idle_is_silent_in_both_modes(self):
        p,af=load_dialogue(HERE/"dialogue-synthetic-weights.json")
        x=np.zeros((2,512,LATENT),np.float32);q=np.ones((2,512),bool)
        for mode in (True,False):
            o,permit,veto,held=eligible_rollout(p,x,af,q,~q,reset_idle=mode)
            self.assertFalse(o.any());self.assertFalse(permit.any())
    def test_fixed_results(self):
        self.assertEqual(run(),json.loads((HERE/"response-eligibility-results.json").read_text()))
        self.assertEqual(run(context_guard=True),json.loads((HERE/"response-context-results.json").read_text()))
    def test_trace(self):
        self.assertEqual(fixture(),json.loads((HERE/"response-eligibility-parity.json").read_text()))
