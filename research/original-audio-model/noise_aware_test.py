import unittest
import numpy as np
from noise_aware import calibration, scores, novel, residual_basis
from waveform import templates, familiar_bank, unknown_bank

class NoiseAwareTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.b=templates();cls.e=residual_basis()
        cls.limits,cls.cal=calibration(cls.b,cls.e)

    def test_independent_noisy_familiar(self):
        for seed,sd in ((21100,.003),(21322,.015),(21544,.03)):
            s,q=scores(familiar_bank(seed,64,sd),self.b,self.e)
            v=novel(s,q,self.limits)
            self.assertLessEqual(int(v[1:].sum()),6)
            self.assertTrue(q[0].all())
            self.assertFalse(v[0].any())

    def test_coherent_invalid_and_broadband(self):
        for i,f in enumerate(("remote_tones","balanced_overlap","broadband_noise","nearby_offband","weak_overlap","near_floor_overlap")):
            s,q=scores(unknown_bank(f,22100+i,64),self.b,self.e)
            self.assertGreaterEqual(int(novel(s,q,self.limits)[1:].sum()),180)

    def test_silence_and_nonfinite_validation(self):
        from codec import FRAME
        s,q=scores(np.zeros((512,FRAME)),self.b,self.e)
        self.assertTrue(q.all());self.assertFalse(novel(s,q,self.limits).any())
        self.assertTrue(np.isfinite(s).all())
        for x in [np.full((1,FRAME),np.nan),np.ones((1,FRAME))*2,np.zeros((1,FRAME-1))]:
            with self.assertRaises(ValueError):scores(x,self.b,self.e)
