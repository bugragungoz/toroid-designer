# Independent reference for the whole inductor (winding, core, leads, ideal plane): finite volumes
# for the reduced scalar potential in cylindrical coordinates, H = Hs - grad(phi). It shares no
# code and no formulation with core/src/field.rs (boundary elements). Prints the coupling of six
# loops on the board for 2xT90-26, 26 turns. Run: python docs/winding_reference.py [refinement [case ...]]
import sys
import numpy as np
from scipy.interpolate import RegularGridInterpolator
from scipy.sparse import coo_matrix, diags
from scipy.sparse.linalg import splu

MU0 = 4e-7 * np.pi
REF = float(sys.argv[1]) if len(sys.argv) > 1 else 1.0
RI, RO, H = 6.985e-3, 11.43e-3, 19.06e-3
O, N, GAP, SO = 0.86e-3, 26, np.radians(30), 1e-3
# Conductor centres (inner legs, outer legs, faces) and permeability at the DC bias, as in the app.
WI, WO, WZ, MUR = 6.2008e-3, 12.115e-3, 10.59e-3, 49.73
LOOPS = [(62, 30, 10, 5), (60, 15, 10, 5), (30, 52, 10, 5), (50, 50, 6, 6), (8, 8, 10, 5), (30, 30, 6, 6)]
CX, CY = 30e-3, 30e-3


def winding(ret, ground):
    """Closed path in core coordinates; ground(p) drops a point on the board."""
    cyl = lambda r, a, z: np.array([r * np.cos(a), r * np.sin(a), z])
    st = (2 * np.pi - GAP) / N
    p = []
    for k in range(N):
        a = GAP / 2 + k * st
        p += [cyl(WO, a, -WZ), cyl(WO, a, WZ), cyl(WI, a + st / 2, WZ), cyl(WI, a + st / 2, -WZ)]
    end = 2 * np.pi - GAP / 2
    p.append(cyl(WO, end, -WZ))
    if ret != "none":
        r, z = (np.sqrt((WI**2 + WI * WO + WO**2) / 3), WZ + O) if ret == "face" else (WO + O, 0.0)
        stop = GAP / 2 - 1.5 * O / (WO + O)
        p += [cyl(WO + O, end, -WZ), cyl(WO + O, end, z)]
        p += [cyl(r, a, z) for a in np.linspace(end, stop, 73)]
        p += [cyl(WO + O, stop, z), cyl(WO + O, stop, -WZ)]
    return np.array(p + [ground(p[-1]), ground(p[0]), p[0]])


def potential(path, x, t):
    """Component along t of the vector potential / mu0 of 1 A in the path, at the points x."""
    out = np.zeros(len(x))
    for a, b in zip(path[:-1], path[1:]):
        l = np.linalg.norm(b - a)
        if l < 1e-9:
            continue
        s = np.linalg.norm(x - a, axis=1) + np.linalg.norm(x - b, axis=1)
        out += t @ ((b - a) / l) * np.log((s + l) / np.maximum(s - l, 1e-12)) / (4 * np.pi)
    return out


GX, GW = np.polynomial.legendre.leggauss(3)


def circulation(path, a, b):
    """Integral of the potential along the straight edges a -> b."""
    return sum(w / 2 * potential(path, (a + b) / 2 + g * (b - a) / 2, b - a) for g, w in zip(GX, GW))


def grid(lo, hi, marks, d, grow=1.12):
    """Faces from lo to hi: step d between the marks, growing outside."""
    f = [np.linspace(a, b, max(2, int(np.ceil((b - a) / d)) + 1)) for a, b in zip(marks[:-1], marks[1:])]
    up, s, x = [], d, marks[-1]
    while x < hi:
        s *= grow; x += s; up.append(x)
    dn, s, x = [], d, marks[0]
    while x > lo + 1e-12:
        s *= grow; x = max(lo, x - s); dn.append(x)
    return np.unique(np.round(np.concatenate(f + [up, dn]), 10))


def solve(paths, zplane):
    d, nphi = 0.45e-3 / REF, int(312 * REF)
    grow = 1 + 0.12 / REF
    rf = grid(0, .35, [0, RI, RO, 45e-3], d, grow)
    zlow = zplane if zplane is not None else -.35
    zf = grid(zlow, .35, [max(zlow, -30e-3), -H / 2, H / 2, 24e-3], d, grow)
    nr, nz, dp = len(rf) - 1, len(zf) - 1, 2 * np.pi / nphi
    rc, zc = (rf[1:] + rf[:-1]) / 2, (zf[1:] + zf[:-1]) / 2
    hr, hz = np.diff(rf), np.diff(zf)
    core = ((rc > RI) & (rc < RO))[:, None] & (np.abs(zc) < H / 2)[None, :]
    mu = np.where(core, MUR, 1.0)
    # Face permeability across two half cells in series.
    fr = (hr[1:] + hr[:-1])[:, None] / (hr[1:, None] / mu[1:] + hr[:-1, None] / mu[:-1])
    fz = (hz[1:] + hz[:-1])[None, :] / (hz[None, 1:] / mu[:, 1:] + hz[None, :-1] / mu[:, :-1])
    # Source: (mu - 1) times the flux of Hs, from line integrals of A, so it is exactly solenoidal.
    i0, i1 = np.searchsorted(rf, RI - 1e-7), np.searchsorted(rf, RO - 1e-7)
    k0, k1 = np.searchsorted(zf, -H / 2 - 1e-7), np.searchsorted(zf, H / 2 - 1e-7)
    ph = np.arange(nphi + 1) * dp
    P = lambda r, a, z: np.stack([r * np.cos(a), r * np.sin(a), z], -1).reshape(-1, 3)
    R, Z = rf[i0:i1 + 1], zf[k0:k1 + 1]
    edge = lambda a, b: sum(circulation(q, a, b) for q in paths)
    g = np.meshgrid(R[:-1], ph[:-1], Z, indexing="ij"); g2 = np.meshgrid(R[1:], ph[:-1], Z, indexing="ij")
    er = edge(P(*g), P(*g2)).reshape(g[0].shape)
    g = np.meshgrid(R, ph[:-1], Z, indexing="ij"); g2 = np.meshgrid(R, ph[1:], Z, indexing="ij")
    ep = edge(P(*g), P(*g2)).reshape(g[0].shape)
    g = np.meshgrid(R, ph[:-1], Z[:-1], indexing="ij"); g2 = np.meshgrid(R, ph[:-1], Z[1:], indexing="ij")
    ez = edge(P(*g), P(*g2)).reshape(g[0].shape)
    nx = lambda e: np.roll(e, -1, 1)
    flr = ep[:, :, :-1] + nx(ez) - ep[:, :, 1:] - ez  # through r faces, outward
    flp = ez[:-1] + er[:, :, 1:] - ez[1:] - er[:, :, :-1]
    flz = er + ep[1:] - nx(er) - ep[:-1]
    q = np.zeros((nr, nphi, nz))
    for i in range(i0, i1 + 1):
        fl = (fr[i - 1, k0:k1] - 1)[None, :] * flr[i - i0]
        q[i - 1, :, k0:k1] -= fl; q[i, :, k0:k1] += fl
    for k in range(k0, k1 + 1):
        fl = (fz[i0:i1, k - 1] - 1)[:, None] * flz[:, :, k - k0]
        q[i0:i1, :, k - 1] -= fl; q[i0:i1, :, k] += fl
    fl = (MUR - 1) * flp
    q[i0:i1, :, k0:k1] += fl - nx(fl)
    # Flux balance, one sparse 2D system per azimuthal harmonic.
    qh = np.fft.rfft(q, axis=1)
    idx = np.arange(nr * nz).reshape(nr, nz)
    ar = fr * (rf[1:-1] * dp)[:, None] * hz[None, :] / ((hr[1:] + hr[:-1]) / 2)[:, None]
    az = fz * (rc * dp * hr)[:, None] / ((hz[1:] + hz[:-1]) / 2)[None, :]
    I = np.concatenate([idx[:-1].ravel(), idx[:, :-1].ravel()]); J = np.concatenate([idx[1:].ravel(), idx[:, 1:].ravel()])
    V = np.concatenate([ar.ravel(), az.ravel()])
    L = coo_matrix((np.concatenate([V, V, -V, -V]), (np.concatenate([I, J, I, J]), np.concatenate([I, J, J, I]))), shape=(nr * nz,) * 2).tocsc()
    b = np.zeros((nr, nz)); b[-1] += rf[-1] * dp * hz / (hr[-1] / 2); b[:, -1] += rc * dp * hr / (hz[-1] / 2)
    if zplane is None:
        b[:, 0] += rc * dp * hr / (hz[0] / 2)
    ap = mu * hr[:, None] * hz[None, :] / (rc * dp)[:, None]
    ph_ = np.zeros_like(qh)
    for m in range(qh.shape[1]):
        if m > 90:
            break
        A = L + diags((b + ap * (2 - 2 * np.cos(m * dp))).ravel())
        lu = splu(A.tocsc())
        # Net outflow of mu*(Hs - grad phi) is zero.
        s = qh[:, m].ravel()
        ph_[:, m] = (lu.solve(s.real) + 1j * lu.solve(s.imag)).reshape(nr, nz)
    phi = np.fft.irfft(ph_, nphi, axis=1)
    a = np.arange(-2, nphi + 2) * dp + dp / 2
    f = RegularGridInterpolator((rc, a, zc), np.concatenate([phi[:, -2:], phi, phi[:, :2]], 1), bounds_error=False, fill_value=None, method="linear")
    return lambda x: f(np.stack([np.hypot(x[:, 0], x[:, 1]), np.arctan2(x[:, 1], x[:, 0]) % (2 * np.pi), x[:, 2]], -1))


def case(mount, ret, depth):
    """Coupling [pH] of the loops; depth: ideal infinite plane that far below the board, or None."""
    if mount == "flat":
        zc = SO + WZ + O / 2
        to = lambda p: p - np.array([CX, CY, zc])
        ground = lambda p: np.array([p[0], p[1], -zc])
        n = np.array([0, 0, 1.0])
    else:
        zc = SO + WO + O / 2 + (O if ret == "outside" else 0)
        # Board (x, y, z) = (local y, -local z, -local x) + centre.
        to = lambda p: np.stack([-(p[:, 2] - zc), p[:, 0] - CX, -(p[:, 1] - CY)], -1)
        ground = lambda p: np.array([zc, p[1], p[2]])
        n = np.array([-1.0, 0, 0])
    w = winding(ret, ground)
    paths, zp = [w], None
    if depth is not None:
        zp = -zc - depth
        im = w.copy(); im[:, 2] = 2 * zp - im[:, 2]
        paths.append(im[::-1])
    phi = solve(paths, zp)
    out = []
    for x, y, a, b in LOOPS:
        c = np.array([[x - a / 2, y - b / 2, 0], [x + a / 2, y - b / 2, 0], [x + a / 2, y + b / 2, 0], [x - a / 2, y + b / 2, 0]]) * 1e-3
        c = to(c)
        fl = 0
        for i in range(4):
            u = np.linspace(0, 1, 9)[:, None]; e = c[i] + (c[(i + 1) % 4] - c[i]) * u
            fl += sum(circulation(q, e[:-1], e[1:]).sum() for q in paths)
        g = (np.arange(16) + .5) / 16
        s = np.array([[x + a * (i - .5), y + b * (j - .5), 0] for i in g for j in g]) * 1e-3
        s = to(s); h = 0.45e-3
        fl -= ((phi(s + n * h) - phi(s - n * h)) / (2 * h)).mean() * a * b * 1e-6
        out.append(MU0 * fl * 1e12)
    return np.array(out)


if __name__ == "__main__":
    CASES = [("flat", "none", None), ("flat", "face", None), ("flat", "outside", None), ("upright", "none", None), ("flat", "none", 1.6e-3), ("flat", "face", 1.6e-3)]
    for c in [CASES[int(i)] for i in sys.argv[2:]] or CASES:
        print(*c, np.round(case(*c), 2), flush=True)
