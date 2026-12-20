"""Reproducible synthetic-only benchmark for the original Alfred codec."""
from __future__ import annotations
import json
import os
import sys
from pathlib import Path
import time
import numpy as np
from codec import *

HERE=Path(__file__).resolve().parent

def synthetic(n,seed,profile_seed):
    # Speech-like *procedural signals*, not speech recordings. Independent
    # pseudo-speaker pitch/formant profiles for train and holdout.
    rng=np.random.default_rng(seed);prng=np.random.default_rng(profile_seed)
    profiles=np.column_stack((prng.uniform(90,230,48),prng.uniform(.84,1.16,48)))
    vowels=np.array([[350,900,2300],[500,1900,2600],[700,1200,2500],[400,2200,3000],[300,800,2200]],dtype=np.float32)
    time_axis=np.arange(FRAME,dtype=np.float32)/RATE
    rows=[]
    for start in range(0,n,96):
        count=min(96,n-start)
        speaker=profiles[rng.integers(0,len(profiles),count)]
        f0=speaker[:,0]*rng.uniform(.85,1.15,count)
        form=vowels[rng.integers(0,len(vowels),count)]*speaker[:,1,None]
        k=np.arange(1,33)[None,:]
        fq=f0[:,None]*k
        # Harmonics with a glottal tilt and three broad formant peaks.
        ampl=(.13+sum(np.exp(-.5*((fq-form[:,i,None])/band)**2) for i,band in enumerate([95,150,230])))/np.sqrt(k)
        ampl*=fq<6000
        phase=rng.uniform(0,2*np.pi,(count,1,1))
        wave=np.sum(ampl[:,:,None]*np.sin(2*np.pi*fq[:,:,None]*time_axis+phase*k[:,:,None]),axis=1)
        wave=wave/np.maximum(np.max(abs(wave),axis=1,keepdims=True),1e-6)
        wave*=rng.uniform(.18,.78,(count,1))
        noise=rng.normal(0,1,(count,FRAME))
        noise=np.diff(noise,prepend=0,axis=1)*.04
        mode=rng.random(count)
        wave+=noise*.12
        wave[mode<.075]=noise[mode<.075]
        wave[(mode>=.075)&(mode<.15)]=0
        rows.append(np.clip(wave,-1,1).astype(np.float32))
    return np.concatenate(rows)

def dct_baseline(train,test):
    # A strong fixed-transform comparator: train selects 16 high-energy DCT
    # channels and per-channel scales, each stored at the same four bits.
    i=np.arange(FRAME,dtype=np.float64)[:,None]
    j=np.arange(FRAME,dtype=np.float64)[None,:]
    b=np.cos(np.pi/FRAME*(i+.5)*j)*np.sqrt(2/FRAME);b[:,0]/=np.sqrt(2)
    b=b.astype(np.float32)
    z=train@b
    ids=np.argsort(np.mean(z*z,axis=0))[-LATENT:];basis=b[:,ids];z=z[:,ids]
    scale=np.maximum(np.quantile(np.abs(z),.995,axis=0),1e-6).astype(np.float32)
    tokens=np.rint(np.clip((test@basis)/scale,-1,1)*LEVEL)
    return np.clip((tokens/LEVEL*scale)@basis.T,-1,1).astype(np.float32)

def assess(x,y):
    err=x-y; mse=float(np.mean(err**2)); power=float(np.mean(x**2))
    # log band-energy error across speech-relevant frequencies for non-silent
    # synthetic signals. It is a crude spectral proxy, not speaker similarity.
    non=np.mean(x*x,axis=1)>1e-5
    a=abs(np.fft.rfft(x[non]*np.hanning(FRAME),axis=1))**2
    b=abs(np.fft.rfft(y[non]*np.hanning(FRAME),axis=1))**2
    def energies(v):
        bounds=[0,250,500,1000,2000,4000,8000,12000]
        f=np.fft.rfftfreq(FRAME,1/RATE)
        return np.stack([np.sum(v[:,(f>=lo)&(f<hi)],axis=1) for lo,hi in zip(bounds,bounds[1:])],axis=1)
    band=float(np.mean(abs(10*np.log10(energies(a)+1e-6)-10*np.log10(energies(b)+1e-6))))
    silent=~non
    return {"mse":round(mse,8),"snr_db":round(10*np.log10(power/max(mse,1e-12)),3),
            "band_energy_error_db":round(band,3),"silence_rms":round(float(np.sqrt(np.mean(y[silent]**2))),6)}

def run(steps=1600,output=HERE):
    output=Path(output);output.mkdir(parents=True,exist_ok=True)
    train=synthetic(6000,120,1001);test=synthetic(1200,320,3003)
    p=init(20261220);untrained=assess(test,reconstruct(p,test))
    biased=init(20261220);fit(biased,train,steps=steps,bias_free=False)
    t=time.perf_counter();losses=fit(p,train,steps=steps,bias_free=True);training_s=time.perf_counter()-t
    trained=assess(test,reconstruct(p,test))
    baseline=assess(test,dct_baseline(train,test))
    codes=encode(p,test)
    assert np.array_equal(unpack(pack(codes)),codes)
    assert len(pack(codes))==len(test)*BITS_PER_FRAME//8
    export_weights(p,output/"synthetic-weights.json")
    restored=load_weights(output/"synthetic-weights.json")
    assert np.array_equal(encode(restored,test),codes)
    assert np.array_equal(decode(restored,codes),decode(p,codes))
    # Test single-frame independence; numerical tolerance accounts for BLAS.
    assert np.allclose(reconstruct(p,test[:1]),reconstruct(p,test[:2])[:1],atol=2e-6)
    timings=[]
    for i in range(250):
        start=time.perf_counter_ns();reconstruct(p,test[i:i+1]);timings.append((time.perf_counter_ns()-start)/1e6)
    metrics={"experiment":"original synthetic PCM neural codec; not a human speech model",
        "sample_rate":RATE,"frame_samples":FRAME,"bits_per_frame":BITS_PER_FRAME,"bitrate_bps":BITRATE,
        "parameters":sum(x.size for x in p.values()),"steps":steps,"train_frames":len(train),"heldout_frames":len(test),
        "train_seed":120,"test_seed":320,"initial_seed":20261220,"separate_procedural_profiles":True,
        "untrained":untrained,"fixed_dct":baseline,"learned_with_biases":assess(test,reconstruct(biased,test)),"trained":trained,
        "training_seconds":round(training_s,3),"host_encode_decode_ms":{"p50":round(float(np.percentile(timings,50)),4),"p95":round(float(np.percentile(timings,95)),4)},
        "losses":losses}
    # Improvement over random initialization is a minimal smoke gate, not a
    # guarantee of superiority to conventional codecs or perceptual quality.
    assert trained["mse"]<untrained["mse"]*.8, metrics
    assert trained["silence_rms"]==0, metrics
    (output/"results.json").write_text(json.dumps(metrics,indent=2)+"\n")
    print(json.dumps(metrics,indent=2))
    return metrics

if __name__=="__main__":
    run(steps=int(os.environ.get("ALFRED_CODEC_STEPS","1600")),output=Path(sys.argv[1]) if len(sys.argv)>1 else HERE)
