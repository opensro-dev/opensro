# Built in the same Blender scene as the wine house. All dimensions in inn units.
# Ledger numbers match the authoritative berth order.
def harbour():
    h=-30.4
    slots=[(14,150),(-90,150),(14,220),(-90,220),(134,220),(238,220),
           (14,290),(-90,290),(134,290),(238,290)]
    def pile(x,z):
        # The deepest sampled bed beneath this pier is h=-76.6.
        post(x,-85,z,.56,85+h-.33,wood,8)
        post(x,h-1.42,z,.62,.32,iron,8)
        post(x,-36.95,z,.585,1.15,0x44332b,8)

    def planks(left,right,near,far,cross=False):
        a,b=(near,far) if cross else (left,right)
        # Continuous deck surface, including flush caulk between planks.
        rim=[(left,h,near),(right,h,near),(right,h,far),(left,h,far)]
        base=[(x,h-.65,z) for x,_,z in rim]
        face(dark,*base)
        for j in range(4):face(wood,rim[j-1],rim[j],base[j],base[j-1])
        for i in range(a,b):
            color=shade(0x98603c,rng.uniform(.84,1.16))
            for u,v,c in ((i,i+.97,color),(i+.97,i+1,dark)):
                if cross:face(c,(left,h,u),(left,h,v),(right,h,v),(right,h,u))
                else:face(c,(u,h,near),(u,h,far),(v,h,far),(v,h,near))
    def guard(x,z,u,v):
        # Separate timber sockets and a slack hemp strand. Length between
        # sockets never exceeds one trestle bay.
        n=max(1,round(sqrt((x-u)**2+(z-v)**2)/12))
        for i in range(n+1):
            a,b=x+(u-x)*i/n,z+(v-z)*i/n
            post(a,h-.33,b,.39,2.25,wood,7)
            post(a,h+1.55,b,.435,.21,iron,7)
            post(a,h+1.92,b,.42,.12,trim,7)
            if i==n:continue
            def span(t):return (a+(u-x)*t/n,h+1.41-.33*sin(pi*t),b+(v-z)*t/n)
            for j in range(3):line(span(j/3),span((j+1)/3),.083,trim)
    def quay(left,right,z):
        near=z-8 if z==120 else z-9
        planks(left,right,near,z+9)
        for s in (-1,1):
            v=near+.54 if s<0 else z+8.46
            line((left,h-.96,v),(right,h-.96,v),.58,wood)
            for x in range(left+1,right,12):
                pile(x,v)
                if x+12<right:line((x,h-5,v),(x+12,h-1,v),.29,oak)
                if s<0:line((x,h-1.19,near+.54),(x,h-1.19,z+8.46),.48,dark)
            gaps=[]
            if z==120 and s<0:gaps.append((6,22))
            if (z!=120 and s<0) or (z!=260 and s>0):gaps.append((-42,-34))
            if s>0:gaps.extend((x-6,x+6) for x,t in slots if t==z+30)
            start=left+.65
            for u,w in sorted(gaps):
                if u-start>2:guard(start,v,u,v)
                start=w
            if right-.65-start>2:guard(start,v,right-.65,v)
        for x in (left+.65,right-.65):
            line((x,h+1.65,near+.54),(x,h+1.65,z+8.46),.17,wood)
            post(x,h-.63,z,.39,2.5,wood,7)
    quay(-126,50,120)
    for z in (190,260):
        quay(-126,246,z)
        near,far=z-61,z-9
        planks(-42,-34,near,far,True)
        for x in (-41.55,-34.45):
            line((x,h-1,near),(x,h-1,far),.6,wood)
            guard(x,near+.5,x,far-.5)
            for v in range(near+2,far,12):
                pile(x,v)
                if v+12<far:line((x,h-5,v),(x,h-1,v+12),.29,oak)

    # Hinged timber plates account for the final 3.8 units to each ship
    # (ferry-boat.ts). No fixed pile enters the envelope of a rocking hull.
    for number,(x,z) in enumerate(slots,1):
        planks(x-3,x+3,z-21,z-14,True)
        for side in (-1,1):
            u=x+side*2.52
            line((u,h-.99,z-21),(u,h-.99,z-14.4),.49,wood)
            pile(u,z-15)
            box(x+side*2.88,h,z-17.5,.24,.31,7,trim)
            # Posts are on their own piles, beyond the clear walking area.
            a=x+side*4.54
            pile(a,z-20.95)
            post(a,h-.65,z-20.95,.58,2,wood,8)
            box(a,h+1.35,z-20.95,1.88,.33,.92,iron)
            for j in range(3):post(a,h+.48+j*.21,z-20.95,.64,.15,trim,8)
        # Sloped cap, bronze skirt and lacquered frame on each double-sided tally.
        a,b=x+4.54,z-20.95
        post(a,h+1.68,b,.38,1.32,wood)
        box(a,h+3,b,4,.16,.58,gold)
        box(a,h+3.16,b,3.8,3.45,.32,[red,indigo,jade][(z-150)//70])
        for s in (-1,1):box(a+1.94*s,h+3.16,b,.15,3.46,.51,dark)
        box(a,h+6.6,b,4.4,.33,1.35,slate)
        box(a,h+6.93,b,3.4,.22,1,trim)
        post(a,h+7.15,b,.61,1.52,lit,8)
        post(a,h+8.67,b,.95,.55,slate,8,.25)
        for y in (7.2,8.52):post(a,h+y,b,.66,.095,dark,8)
        lamps.append((a,-b,h+7.9,112))
        for side in (-1,1):
            for i,d in enumerate(str(number)):
                u=a-side*(1.52*(i-(len(str(number))-1)/2)-(.51 if number==1 else 0))
                mask=(63,6,91,79,102,109,125,7,127,111)[int(d)]
                for k,(dx,dy) in enumerate(((0,1.13),(.51,.56),(.51,-.56),(0,-1.13),(-.51,-.56),(-.51,.56),(0,0))):
                    if mask&(1<<k):box(u-side*dx,h+4.88+dy-(.12 if not dx else .5),b+side*.19,1.19 if not dx else .23,.24 if not dx else 1,.08,linen)

    # Low cargo ledges on the landward face, away from ship approaches.
    for centre in (-18,):
        planks(centre-7,centre+7,106,112)
        for x in (centre-6,centre+6):
            pile(x,106.7)
            line((x,h-.99,106.7),(x,h-.99,112),.52,wood)
        for i in range(2):
            x=centre-4+i*3.1
            box(x,h,108.2,3,3,3,oak)
            for side in (-1,1):
                line((x-1.5,h,108.2+side*1.52),(x+1.5,h+3,108.2+side*1.52),.14,trim)
        barrel(centre+3,h,108,1.37)
harbour()
