import importlib.util
import io
import tempfile
import unittest
import wave
from pathlib import Path
from array import array

spec=importlib.util.spec_from_file_location("speaker",Path(__file__).resolve().parents[1]/"scripts"/"alfred-speaker-server.py")
speaker=importlib.util.module_from_spec(spec)
spec.loader.exec_module(speaker)

def audio(value,seconds=12):
    f=io.BytesIO()
    with wave.open(f,"wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(16000)
        w.writeframes(array("h",[value]*int(seconds*16000)).tobytes())
    return f.getvalue()

def segmented_audio(values):
    f=io.BytesIO()
    with wave.open(f,"wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(16000)
        w.writeframes(array("h",[value for value in values for _ in range(16000)]).tobytes())
    return f.getvalue()

class ProfileTest(unittest.TestCase):
    def test_enroll_verify_reject_and_protect(self):
        with tempfile.TemporaryDirectory() as root:
            path=Path(root)/"profile.json"
            p=speaker.OwnerProfile(path,lambda samples:[1,0] if samples[0]>0 else [0,1])
            self.assertFalse(p.status())
            p.enroll(audio(5000))
            self.assertTrue(p.status())
            self.assertTrue(p.verify(audio(5000,2)))
            self.assertFalse(p.verify(audio(-5000,2)))
            mixed=speaker.OwnerProfile(path,lambda samples:[1,0] if sum(samples)>0 else [0,1])
            self.assertFalse(mixed.verify(segmented_audio([5000,5000,-5000,-5000])))
            with self.assertRaises(FileExistsError): p.enroll(audio(-5000))
            self.assertEqual(path.stat().st_mode&0o777,0o600)
    def test_bad_audio(self):
        for raw in [audio(0),audio(10000,0.2),b"not wav"]:
            with self.assertRaises((ValueError,wave.Error,EOFError)):
                speaker.decode_wav(raw)
    def test_score(self):
        self.assertAlmostEqual(speaker.similarity([2,0],[4,0]),1)
        self.assertAlmostEqual(speaker.similarity([2,0],[0,4]),0)
        with self.assertRaises(ValueError): speaker.similarity([0,0],[1,0])

if __name__=="__main__": unittest.main()
