# Independent reference for core/src/field_tests.rs: axisymmetric finite elements (psi = r*A_phi)
# for a 1 A loop coaxial with a mu_r ring. Prints (B_r, B_z) in tesla at the test points for two
# meshes. Run: pip install scikit-fem scipy numpy && python docs/field_reference.py
import numpy as np
from skfem import *
from skfem import solve as solve_sys
from skfem.helpers import grad,dot
mu0=4e-7*np.pi
ri,ro,h=6.985e-3,11.43e-3,19.06e-3
def solve(mur,a,z0,ref):
    d=0.3e-3/ref
    g=lambda s,e:s+(e-s)*(np.geomspace(1,1.0/0.002,int(60*ref))-1)/(1/0.002-1)
    rr=np.concatenate([np.linspace(0,ri,int(ri/d)),np.linspace(ri,ro,int((ro-ri)/d)+1),np.linspace(ro,a,max(2,int((a-ro)/d)+1)) if a>ro else [], np.linspace(max(a,ro),20e-3,int(8e-3/d)),g(20e-3,.4)])
    if a<ro: rr=np.append(rr,a)
    zz=np.concatenate([np.linspace(-h/2,h/2,int(h/d)),[z0],np.linspace(h/2,20e-3,int(10e-3/d)),np.linspace(-20e-3,-h/2,int(10e-3/d)),g(20e-3,.4),-g(20e-3,.4)])
    f=lambda v:np.unique(np.round(v,9))
    m=MeshQuad.init_tensor(f(rr),f(zz)); b=Basis(m,ElementQuad2())
    c=m.p[:,m.t].mean(1); inside=(c[0]>ri)&(c[0]<ro)&(abs(c[1])<h/2)
    nu=np.where(inside,1/mur,1.0)[:,None]
    A=BilinearForm(lambda u,v,w:nu/w.x[0]*dot(grad(u),grad(v))).assemble(b)
    i=np.argmin((m.p[0]-a)**2+(m.p[1]-z0)**2); assert abs(m.p[:,i]-[a,z0]).max()<2e-9
    F=np.zeros(b.N); F[b.nodal_dofs[0,i]]=mu0
    D=b.get_dofs().flatten(); x=solve_sys(*condense(A,x=np.zeros(b.N),b=F,D=D))
    def B(r,z):
        e=1e-5; P=b.probes(np.array([[r+e,r-e],[z,z]]))@x; Q=b.probes(np.array([[r,r],[z+e,z-e]]))@x
        return -(Q[0]-Q[1])/(2*e)/r,(P[0]-P[1])/(2*e)/r
    return B
for mur,a,z0 in [(1,9.31e-3,11e-3),(50,9.31e-3,11e-3),(50,12.5e-3,3e-3)]:
  for ref in (1,2):
    B=solve(mur,a,z0,ref); print(mur,a,z0,ref,*["(%.4e,%.4e)"%B(r,z) for r,z in [(2e-3,-12e-3),(25e-3,-10e-3),(16e-3,5e-3),(15e-3,-11e-3)]])
