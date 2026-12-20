import json
import unittest
import numpy as np
from codec import FRAME,RATE
from metacognition import HERE
from waveform import templates,residual,fixture,run

class WaveformTests(unittest.TestCase):
    def test_single_tone_and_overlap(self):
        basis=templates();t=np.arange(FRAME)/RATE
        tone=.5*np.sin(2*np.pi*130*t)
        mixed=tone+.05*np.sin(2*np.pi*300*t+.4)
        s,q=residual(np.stack([tone,mixed,np.zeros(FRAME)]),basis)
        self.assertLess(s[0],1e-5)
        self.assertGreater(s[1],.001)
        self.assertEqual(q.tolist(),[False,False,True])
        with self.assertRaises(ValueError):
            residual(np.full((1,FRAME),np.nan),basis)
    def test_frozen_benchmark(self):
        actual,config=run()
        expected=json.loads((HERE/"waveform-results.json").read_text())
        recorded=json.loads((HERE/"waveform-config.json").read_text())
        self.assertAlmostEqual(config.pop("residual_limit"),recorded.pop("residual_limit"),places=11)
        self.assertEqual(config,recorded)
        self.assertAlmostEqual(actual["calibration"].pop("threshold"),expected["calibration"].pop("threshold"),places=11)
        self.assertEqual(actual,expected)
        self.assertTrue(actual["criteria"]["familiar_pass"]["clean"])
        self.assertFalse(actual["criteria"]["familiar_pass"]["noise_015"])
        self.assertFalse(all(actual["criteria"]["unknown_pass"].values()))
    def test_fixture(self):
        config=json.loads((HERE/"waveform-config.json").read_text())
        expected=json.loads((HERE/"waveform-parity.json").read_text())
        actual=fixture(config)
        np.testing.assert_allclose(actual.pop("scores"),expected.pop("scores"),atol=1e-10)
        self.assertEqual(actual,expected)
        self.assertTrue(any(actual["veto"]))
        self.assertTrue(any(actual["predictions"]))
        self.assertTrue(all(not s for s,v in zip(actual["predictions"],actual["veto"]) if v))
