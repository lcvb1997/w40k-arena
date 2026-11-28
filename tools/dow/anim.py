import struct,math
from getanim import find
def parse(name,src='space_marine'):
    a=find(name,src); nf,dur,nb=struct.unpack_from('<IfI',a,0); o=12; bones=[]
    for _ in range(nb):
        l,=struct.unpack_from('<I',a,o); o+=4; n=a[o:o+l].decode(); o+=l
        npk,=struct.unpack_from('<I',a,o); o+=4
        pk=[struct.unpack_from('<4f',a,o+16*i) for i in range(npk)]; o+=16*npk
        nrk,=struct.unpack_from('<I',a,o); o+=4
        rk=[struct.unpack_from('<5f',a,o+20*i) for i in range(nrk)]; o+=20*nrk
        flag=a[o]; o+=1
        bones.append((n,pk,rk,flag))
    return nf,dur,bones,o,len(a)
if __name__=='__main__':
    import sys
    for n in sys.argv[1:]:
        nf,dur,b,o,L=parse(n); print(n,nf,round(dur,3),len(b),'bones consumed',o,'of',L)
        for nm,pk,rk,fl in b[:3]+b[-1:]:
            q=(rk[0][1:] if rk else (0,)); print(' ',nm,len(pk),len(rk),fl,'qnorm',round(math.sqrt(sum(x*x for x in q)),3))
