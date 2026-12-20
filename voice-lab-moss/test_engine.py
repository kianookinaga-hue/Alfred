import unittest
import threading
import numpy as np
from engine import SpeechEngine, Busy

class Decoder:
    def reset(self): pass
    def run_frames(self, rows):
        return np.full((1,2,len(rows)*960),0.25,dtype=np.float32),len(rows)*960
class Runtime:
    codec_meta={"codec_config":{"sample_rate":48000}}
    codec_streaming_session=Decoder()
    def __init__(self): self.encodes=0
    def encode_reference_audio(self, path):
        self.encodes+=1
        return [[1,2]]
    def split_voice_clone_text(self,text,max_tokens): return [text]
    def build_voice_clone_request_rows(self,ref,txt): return {"text":txt}
    def encode_text(self,txt): return [1]
    def generate_audio_frames(self, rows, on_frame):
        for i in range(3): on_frame([],i,[1,2])
        return [[1,2]]*3
    def estimate_voice_clone_inter_chunk_pause_seconds(self,txt): return .10

class EngineTest(unittest.TestCase):
    def test_cache_and_pcm(self):
        rt=Runtime()
        e=SpeechEngine(rt,"synthetic")
        for i in range(2):
            result=b"".join(e.begin("Hello"))
            self.assertEqual(len(result),5760)
            self.assertTrue(np.all(np.frombuffer(result,dtype="<i2")==8191))
        self.assertEqual(rt.encodes,1)
    def test_reject_busy(self):
        rt=Runtime()
        e=SpeechEngine(rt,"synthetic")
        e.lock.acquire()
        try:
            with self.assertRaises(Busy): e.begin("Hello")
        finally:
            e.lock.release()
    def test_no_audio_fails(self):
        rt=Runtime()
        rt.generate_audio_frames=lambda rows,on_frame: []
        e=SpeechEngine(rt,"synthetic")
        with self.assertRaisesRegex(RuntimeError,"Speech generation failed"):
            b"".join(e.begin("Hello"))
    def test_invalid_sample_rate(self):
        rt=Runtime();rt.codec_meta={"codec_config":{"sample_rate":24000}}
        with self.assertRaisesRegex(RuntimeError,"sample rate"):
            SpeechEngine(rt,"synthetic")

if __name__=="__main__":unittest.main()
