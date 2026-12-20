"""Bundle the actual research JS modules and synthetic checkpoints into one offline HTML."""
from pathlib import Path
import re,sys,json
HERE=Path(__file__).resolve().parent
modules=[
 ("codec-runtime.mjs","codecRuntime",["SAMPLE_RATE","FRAME","LATENT","HIDDEN","LEVEL","SHAPES","loadCodecWeights","OriginalAudioCodec"]),
 ("dialogue-runtime.mjs","dialogueRuntime",["OriginalAcousticDialogue"]),
 ("selective-runtime.mjs","selectiveRuntime",["selectiveAudioDecision","SelectiveAcousticDialogue"]),
 ("novelty-runtime.mjs","noveltyRuntime",["SyntheticFamiliarity","NoveltyAcousticDialogue"]),
 ("waveform-runtime.mjs","waveformRuntime",["makeTemplates","WaveformFamiliarity","WaveformAcousticDialogue"]),
 ("noise-aware-runtime.mjs","noiseAwareRuntime",["NoiseAwareFamiliarity"]),
 ("response-eligibility-runtime.mjs","responseRuntime",["ResponseGuardedDialogue"]),
]
bundle=[]
names={filename:name for filename,name,_ in modules}
for filename,name,exports in modules:
    source=(HERE/filename).read_text()
    source=re.sub(r'import \{([^}]+)\} from "\./([^"]+)";',lambda m:"const {"+m[1]+"}="+names[m[2]]+";",source)
    source=re.sub(r"\bexport (?=(?:class|function|const)\b)","",source)
    bundle.append(f"const {name}=(()=>{{\n{source}\nreturn {{"+",".join(exports)+"};\n})();")
for name,filename in (("CODEC","synthetic-weights.json"),("SEQUENCE","dialogue-synthetic-weights.json"),("REFERENCE","novelty-reference.json"),("CONFIG","waveform-config.json")):
    bundle.append(f"const {name}="+(HERE/filename).read_text().strip()+";")
bundle.append("const NOISE_CONFIG="+json.dumps(json.loads((HERE/"noise-aware-results.json").read_text())["calibration"],separators=(",",":"))+";")
template=(HERE/"waveform-lab-template.html").read_text()
assert template.count("/*__BUNDLE__*/")==1
Path(sys.argv[1]).write_text(template.replace("/*__BUNDLE__*/","\n".join(bundle)))
