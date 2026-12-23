"""Trains the doodle reader and writes ../doodles.js.   python train.py [minutes]

Downloads about 220 MB of Quick, Draw! pictures into data/ the first time.
Three stages: ordinary weights, then weights rounded to 8 levels while training,
then the rounded weights are frozen a few at a time while the rest adjust.
"""
import json, os, subprocess, sys, time, urllib.request
import numpy as np, torch, torch.nn as nn, torch.nn.functional as F

WORDS = {"cat": "cat", "fish": "fish", "house": "house", "flower": "flower", "bicycle": "bicycle", "eyeglasses": "glasses",
         "umbrella": "umbrella", "snowman": "snowman", "sailboat": "boat", "clock": "clock", "butterfly": "butterfly", "guitar": "guitar"}
C1, C2, C3, K = 6, 12, 16, len(WORDS)
MINUTES = float(sys.argv[1]) if len(sys.argv) > 1 else 12
here = os.path.dirname(os.path.abspath(__file__)); data = os.path.join(here, "data"); os.makedirs(data, exist_ok=True)

def pictures(name):
    path = os.path.join(data, name + ".npy")
    if not os.path.exists(path):
        url = f"https://storage.googleapis.com/quickdraw_dataset/full/numpy_bitmap/{name}.npy"
        req = urllib.request.Request(url, headers={"Range": f"bytes=0-{80 + 24000 * 784 - 1}"})
        with urllib.request.urlopen(req) as r: open(path, "wb").write(r.read())
    return np.fromfile(path, dtype=np.uint8)[80:80 + 24000 * 784].reshape(-1, 1, 28, 28)

P = [pictures(n) for n in WORDS]
split = lambda a, b: (torch.tensor(np.concatenate([p[a:b] for p in P])), torch.arange(K).repeat_interleave(b - a))
X, Y = split(0, 20000)          # to learn from
VX, VY = split(20000, 22000)    # to compare runs
TX, TY = split(22000, 24000)    # for the final score only

def rounded(w, bits):
    n = 2 ** bits / 2; v = w.clamp(-1, 1); r = ((v * n - .5).round().clamp(-n, n - 1) + .5) / n
    return v + (r - v).detach()
def even(x): return x / (x.pow(2).mean((1, 2, 3), keepdim=True) + 1e-4).sqrt()

class Net(nn.Module):
    def __init__(s):
        super().__init__(); p = lambda *a: nn.Parameter(torch.randn(*a) * .5); s.rounding = False
        s.w = nn.ParameterList([p(C1, 1, 3, 3), p(C1, 1, 3, 3), p(C2, C1, 1, 1), p(C2, 1, 3, 3), p(C3, C2, 1, 1), p(C3, 1, 4, 4), p(K, C3, 1, 1)])
        s.b = nn.ParameterList([nn.Parameter(torch.zeros(c)) for c in (C1, C2, C3, C3)]); s.gain = nn.Parameter(torch.tensor(1.))
    def forward(s, x):
        w = [rounded(a, 3) if s.rounding else a for a in s.w]; b = [(rounded(a, 4) if s.rounding else a)[:, None, None] for a in s.b]
        x = F.relu(even(F.conv2d(x, w[0], stride=2, padding=1)) + b[0])
        x = F.relu(even(F.conv2d(F.conv2d(x, w[1], stride=2, padding=1, groups=C1), w[2])) + b[1])
        x = F.relu(even(F.conv2d(F.conv2d(x, w[3], stride=2, padding=1, groups=C2), w[4])) + b[2])
        x = F.relu(even(F.conv2d(x, w[5], groups=C3)) + b[3])
        return x[:, :, 0, 0] @ w[6].flatten(1).T * s.gain

def score(m, x, y):
    with torch.no_grad(): return sum((m(x[i:i + 2000].float() / 255).argmax(1) == y[i:i + 2000]).sum().item() for i in range(0, len(x), 2000)) / len(x)

def fit(m, seconds, lr, batch, freeze):
    opt = torch.optim.Adam(m.parameters(), lr=lr); t0 = time.time()
    if freeze:
        ps = [(p, 3) for p in m.w] + [(p, 4) for p in m.b]
        order = [torch.rand_like(p) for p, _ in ps]; done = [torch.zeros_like(p, dtype=torch.bool) for p, _ in ps]; fixed = [torch.zeros_like(p) for p, _ in ps]
    while (e := (time.time() - t0) / seconds) < 1:
        m.rounding = freeze or e > .35
        for g in opt.param_groups: g["lr"] = lr * (1 - e) + 1e-5
        i = torch.randint(len(X), (batch,)); loss = F.cross_entropy(m(X[i].float() / 255), Y[i], label_smoothing=.05)
        opt.zero_grad(); loss.backward(); opt.step()
        with torch.no_grad():
            for w in m.w: w.clamp_(-1.2, 1.2)
            if freeze:
                for (p, bits), o, d, f in zip(ps, order, done, fixed):
                    new = (o < e * 1.1) & ~d; f[new] = rounded(p, bits)[new]; d |= new; p[d] = f[d]
    m.rounding = True

torch.manual_seed(0); m = Net()
fit(m, MINUTES * 60 * .6, .01, 128, False); print("rounded:  %.2f%% on the comparison set" % (100 * score(m, VX, VY)))
fit(m, MINUTES * 60 * .4, .006, 256, True); print("frozen:   %.2f%%" % (100 * score(m, VX, VY)))
print("final:    %.2f%% on 24,000 drawings it never saw" % (100 * score(m, TX, TY)))
net = {"words": list(WORDS.values()), "gain": m.gain.item(), "w": [p.flatten().tolist() for p in [*m.w[:6], *m.b, m.w[6]]]}
js = """const B=require(process.argv[1]),b=B.pack(JSON.parse(require('fs').readFileSync(0)));
process.stdout.write('// '+b.length+' bytes: a doodle reader. The page loads this file only when you press Play.\\nDOODLES = "'+Buffer.from(b).toString('base64')+'";\\n')"""
out = subprocess.run(["node", "-e", js, os.path.join(here, "../src/brain.js")], input=json.dumps(net), capture_output=True, text=True, check=True).stdout
open(os.path.join(here, "../doodles.js"), "w").write(out)
