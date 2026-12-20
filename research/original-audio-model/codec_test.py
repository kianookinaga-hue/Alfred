import json
import tempfile
import unittest
from pathlib import Path
import numpy as np
from codec import *
from train import synthetic

HERE=Path(__file__).resolve().parent
class CodecTests(unittest.TestCase):
    @classmethod
    def setUpClass(c):
        c.p=load_weights(HERE/"synthetic-weights.json")
        c.x=synthetic(32,812,7003)
    def test_registered_weights_reconstruct_and_round_trip_packets(self):
        c=encode(self.p,self.x)
        packed=pack(c)
        self.assertEqual(len(packed),32*8)
        np.testing.assert_array_equal(unpack(packed),c)
        y=decode(self.p,c)
        self.assertEqual(y.shape,self.x.shape)
        self.assertTrue(np.isfinite(y).all())
    def test_strictly_causal_frames(self):
        np.testing.assert_allclose(reconstruct(self.p,self.x[:1]),reconstruct(self.p,self.x)[:1],atol=2e-6)
    def test_exact_digital_silence(self):
        y=reconstruct(self.p,np.zeros((4,FRAME),np.float32))
        np.testing.assert_array_equal(y,np.zeros_like(y))
    def test_bad_frames_and_packets_are_rejected(self):
        for x in (np.zeros((1,FRAME-1)),np.full((1,FRAME),np.nan),np.full((1,FRAME),2.)):
            with self.assertRaises(ValueError):encode(self.p,x)
        with self.assertRaises(ValueError):unpack(b"\xff"*8)
        with self.assertRaises(ValueError):unpack(b"\x00")
        with self.assertRaises(ValueError):decode(self.p,np.full((1,LATENT),15,dtype=np.uint8))
    def test_weight_file_round_trip(self):
        with tempfile.TemporaryDirectory() as td:
            f=Path(td)/"weights.json";export_weights(self.p,f)
            q=load_weights(f)
            for k in self.p:np.testing.assert_array_equal(self.p[k],q[k])
    def test_training_learns_held_out_synthetic_waveforms(self):
        x=synthetic(512,11,20);y=synthetic(128,12,30);p=init(12)
        before=np.mean((reconstruct(p,y)-y)**2)
        fit(p,x,steps=200,batch=64,seed=13)
        after=np.mean((reconstruct(p,y)-y)**2)
        self.assertLess(after,before*.9)
    def test_measured_results_are_honest(self):
        m=json.loads((HERE/"results.json").read_text())
        self.assertEqual(m["bitrate_bps"],3200)
        self.assertEqual(m["trained"]["silence_rms"],0)
        self.assertLess(m["trained"]["mse"],m["untrained"]["mse"])

if __name__=="__main__":unittest.main()
