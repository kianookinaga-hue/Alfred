import json
import unittest
import numpy as np
from metacognition import HERE, choose, probabilities, run, parity_fixture, load_dialogue
from codec import load_weights

class MetacognitionTests(unittest.TestCase):
    def test_abstain_only_on_uncertain_speech(self):
        logits = np.array([[0.,1.,0.,0.],[1.,0.,0.,0.],[0.,30.,0.,0.]])
        out, held = choose(logits, .8, .8)
        self.assertEqual(out.tolist(), [0,0,1])
        self.assertEqual(held.tolist(), [True,False,False])
        self.assertEqual(choose(logits, .8, 0)[0].tolist(), [1,0,1])
    def test_invalid_configuration(self):
        for temperature in (0,-1,np.nan,np.inf):
            with self.assertRaises(ValueError):
                probabilities([[1,2,3,4]],temperature)
        with self.assertRaises(ValueError):
            probabilities([[1,2,np.nan,4]],1)
        with self.assertRaises(ValueError):
            choose([[1,2,3,4]],1,1.1)
    def test_heldout_and_reproducibility(self):
        expected=json.loads((HERE/"metacognition-results.json").read_text())
        actual=run()
        self.assertEqual(actual["checkpoint_sha256"],expected["checkpoint_sha256"])
        self.assertEqual(actual["selected"],expected["selected"])
        self.assertEqual(actual["raw_gate_threshold"],expected["raw_gate_threshold"])
        self.assertEqual(actual["calibration"]["seeds"],expected["calibration"]["seeds"])
        self.assertTrue(set(actual["calibration"]["seeds"]).isdisjoint(actual["heldout"]["seeds"]))
        for mode in ("argmax","raw_gate","gate"):
            for k,v in expected["heldout"][mode].items():
                if isinstance(v,float):
                    self.assertAlmostEqual(actual["heldout"][mode][k],v,places=5)
                else:
                    self.assertEqual(actual["heldout"][mode][k],v)
        for stage in ("uncalibrated","calibrated"):
            for k,v in expected["heldout"]["confidence_on_identical_argmax_trajectory"][stage].items():
                self.assertAlmostEqual(actual["heldout"]["confidence_on_identical_argmax_trajectory"][stage][k],v,places=5)
        for name,challenge in expected["unknown_challenges"].items():
            for mode,result in challenge.items():
                for k,v in result.items():
                    self.assertAlmostEqual(actual["unknown_challenges"][name][mode][k],v,places=5)
        # Unknown acoustic signals remain unsafe to interpret despite calibration.
        self.assertGreater(actual["unknown_challenges"]["novel_tones"]["gate"]["sequences_with_unsolicited_output"],0)
    def test_parity_fixture(self):
        expected=json.loads((HERE/"metacognition-parity.json").read_text())
        codec=load_weights(HERE/"synthetic-weights.json")
        p,af=load_dialogue(HERE/"dialogue-synthetic-weights.json")
        actual=parity_fixture(codec,p,af,**expected["policy"])
        self.assertTrue(any(actual["withheld"]))
        for k in ("policy","user_tokens","predictions","withheld"):
            self.assertEqual(actual[k],expected[k])
        np.testing.assert_allclose(actual["logits"],expected["logits"],atol=3e-5)
