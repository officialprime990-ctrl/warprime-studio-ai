import time, shutil, sys
from gradio_client import Client
t=time.time()
try:
    c=Client("Lightricks/LTX-2.5", verbose=False)
    r=c.predict(prompt="Cinematic WWII battlefield at dawn, a weary soldier in a muddy helmet looks up as distant artillery flashes, slow dolly in, smoke drifting, he whispers 'Hold the line.'", image_path=None, height=512, width=896, duration_s=3, seed=42, decoder="conv", auto_len=False, randomize_seed=True, do_enhance=True, api_name="/run")
    print("OK", r, time.time()-t); shutil.copy(r[0] if isinstance(r[0],str) else r[0]['video'], "ltx25_probe.mp4")
except Exception as e:
    print("ERR", type(e).__name__, e, time.time()-t)
