import struct,zlib,sys,os
class SGA:
    def __init__(s,path):
        s.f=open(path,'rb'); f=s.f
        h=f.read(200); assert h[:8]==b'_ARCHIVE'
        s.ver=struct.unpack_from('<I',h,8)[0]
        s.toclen,s.dataoff=struct.unpack_from('<II',h,172)
        s.tocbase=180 if s.ver==4 else 180
        f.seek(s.tocbase); toc=f.read(s.toclen); s.toc=toc
        s.sec_o,s.sec_c,s.fol_o,s.fol_c,s.fil_o,s.fil_c,s.nam_o,s.nam_c=struct.unpack_from('<IHIHIHIH',toc,0)
        s.files=[]
        names=s.nam_o
        fol=[]
        for i in range(s.fol_c):
            no,a,b,c,d=struct.unpack_from('<IHHHH',toc,s.fol_o+12*i)
            fol.append((s.name(no),c,d))
        fsz=20
        for path_,c,d in fol:
            for j in range(c,d):
                no,fl,off,cl,dl=struct.unpack_from('<IIIII',toc,s.fil_o+fsz*j)
                s.files.append((path_.rstrip('/')+'/'+s.name(no) if path_ else s.name(no),off,cl,dl,fl))
    def name(s,o):
        p=s.nam_o+o; e=s.toc.index(b'\0',p); return s.toc[p:e].decode('latin1')
    def read(s,e):
        _,off,cl,dl,fl=e; s.f.seek(s.dataoff+off); d=s.f.read(cl)
        return zlib.decompress(d) if cl!=dl else d
if __name__=='__main__':
    a=SGA(sys.argv[1]); print(a.ver,len(a.files))
    pat=sys.argv[2].lower() if len(sys.argv)>2 else ''
    for e in a.files:
        if pat in e[0].lower(): print(e[0],e[2],e[3])
