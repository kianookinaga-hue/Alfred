import json
import unittest
from pathlib import Path
import numpy as np
from codec import load_weights,decode,FRAME,LATENT
from dialogue import teacher,schedules,make_bank,responses,step,init,H,T,NCLASS,SHAPES
HERE=Path(__file__).resolve().parent
class DialogueTests(unittest.TestCase):
    def test_teacher_causal_and_interrupts(self):
        x=np.array([1,1,0,0,1,1,0,0,0,0,0,2,2,0,0,0,0,0])
        y=teacher(x)
        self.assertFalse(np.any(y[:9]))
        self.assertEqual(y[9],1)
        self.assertEqual(y[11],0)
        self.assertEqual(y[16],2)
        np.testing.assert_array_equal(teacher(x[:12]),y[:12])
    def test_two_stream_inputs_and_real_codec_outputs(self):
        codec=load_weights(HERE/"synthetic-weights.json")
        bank=make_bank(codec,9,8)
        replies=responses(codec)
        self.assertEqual(bank.shape,(NCLASS,8,LATENT))
        audio=decode(codec,replies)
        self.assertEqual(audio.shape,(NCLASS,FRAME))
        self.assertTrue(np.isfinite(audio).all())
        self.assertFalse(np.any(audio[0]))
        p=init(9)
        h,logits=step(p,bank[1,:1],bank[0,:1],np.zeros((1,H),np.float32))
        self.assertEqual(h.shape,(1,H));self.assertEqual(logits.shape,(1,NCLASS))
    def test_test_datasets_separated(self):
        a,y=schedules(10,1);b,z=schedules(10,2)
        self.assertEqual(a.shape,(10,T));self.assertFalse(np.array_equal(a,b))
        self.assertFalse(np.any(y[a!=0]))
        self.assertFalse(np.any(z[b!=0]))
    def test_report_preserves_interruption_failure_and_comparator(self):
        result=json.loads((HERE/"dialogue-results.json").read_text())
        t=result["trained"];s=result["ordinary_neural_loss"]
        self.assertGreater(t["yield_on_interruption"],s["yield_on_interruption"])
        self.assertLess(t["yield_on_interruption"],1)
        self.assertLess(t["false_speech_on_target_silence"],result["naive_immediate_endpointer"]["false_speech_on_target_silence"])
        self.assertGreater(t["frame_accuracy"],result["untrained"]["frame_accuracy"])
if __name__=="__main__":unittest.main()
