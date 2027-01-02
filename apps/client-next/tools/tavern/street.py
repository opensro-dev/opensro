# The western street rises towards -X and -Z. Set the dressed stone
# directly on a buried footing. Keep this grade in sync with InnFloor.
def street_ramp():
    def height(u,v):
        return max(0,(-75-u)*2-(v+17)*.95)/5
    def top(x,z):
        return (x,height(x,z),z)
    for x in range(-85,-55):
        for v in range(-24,-10):
            # One-unit flags, ashlar border and a bronze inlay at the gate.
            tint=slate if v in (-24,-11) else stone
            tone=shade(tint,.81+((x*13+v*5)%9)*.026)
            corners=[top(x,v),top(x,v+1),top(x+1,v+1),top(x+1,v)]
            inner=[top(x+dx,v+dz) for dx,dz in ((.018,.018),(.018,.982),(.982,.982),(.982,.018))]
            face(tone,*inner)
            for i,(u,h,z) in enumerate(corners):
                b,y,w=corners[i-1]
                face(shade(tone,.53),(b,y-.024,w),(u,h-.024,z),inner[i],inner[i-1])
                if (b==u and u in (-85,-55)) or (w==z and z in (-24,-10)):
                    face(shade(stone,.6),(b,y-.024,w),(u,h-.024,z),(u,-9,z),(b,-9,w))
    # Buried leading edge blends the road grade into the threshold.
    for z in range(-24,-10):
        face(stone,(-85,height(-85,z)-.024,z),(-85,height(-85,z+1)-.024,z+1),
             (-86.5,height(-85,z+1)-.3,z+1),(-86.5,height(-85,z)-.3,z))
